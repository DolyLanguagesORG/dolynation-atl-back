import { Inject, Injectable, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { AppConfigService } from '../../../config/env.config';
import type { DrizzleDb } from '../../../database/database.module';
import { DRIZZLE } from '../../../database/database.tokens';
import { userMfaBackupCodes, users } from '../../../database/drizzle/schema';
import { AuditLogService } from '../../logs';
import { UsersService, type UserWithRole } from '../../users/users.service';
import { AuthService } from '../auth.service';
import type { AuthTokens, AuthUserView } from '../auth.types';
import {
  buildOtpAuthUri,
  decryptMfaSecret,
  encryptMfaSecret,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCode,
} from './totp.util';

interface MfaChallengePayload {
  sub: number;
  email: string;
  type: 'mfa_challenge';
  tv?: number;
}

export interface MfaStatusResult {
  enabled: boolean;
  enabledAt: Date | null;
  backupCodesRemaining: number;
}

export interface MfaSetupResult {
  secret: string;
  otpauthUrl: string;
  issuer: string;
  accountName: string;
}

export interface MfaConfirmResult {
  enabled: boolean;
  backupCodes: string[];
}

export interface MfaBackupCodesResult {
  backupCodes: string[];
}

export interface MfaDisabledResult {
  enabled: boolean;
}

export interface MfaVerifyResult {
  user: AuthUserView;
  tokens: AuthTokens;
  mfaRequired: false;
}

/**
 * Servicio encargado del ciclo de vida MFA (TOTP RFC 6238 y códigos de respaldo de un solo uso).
 */
@Injectable()
export class AuthMfaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly auth: AuthService,
    @Optional() private readonly auditLogs?: AuditLogService,
  ) {}

  /** Devuelve si MFA está activo, la fecha de activación y cuántos códigos de respaldo quedan sin usar. */
  async getStatus(userId: number): Promise<MfaStatusResult> {
    const user = await this.requireActiveUser(userId);
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(userMfaBackupCodes)
      .where(and(eq(userMfaBackupCodes.userId, userId), isNull(userMfaBackupCodes.usedAt)));
    const countRow = rows.at(0);

    return {
      enabled: Boolean(user.mfaEnabled),
      enabledAt: user.mfaEnabledAt ?? null,
      backupCodesRemaining: countRow ? Number(countRow.count) : 0,
    };
  }

  /** Inicia o regenera un secreto TOTP cifrado pendiente de confirmación en la cuenta. */
  async setup(userId: number): Promise<MfaSetupResult> {
    const user = await this.requireActiveUser(userId);
    if (user.mfaEnabled) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_ALREADY_ENABLED);
    }

    const secret = generateTotpSecret();
    const encryptedSecret = encryptMfaSecret(secret, this.config.mfa.encryptionKey);
    const now = new Date();

    await this.db
      .update(users)
      .set({
        mfaSecretEncrypted: encryptedSecret,
        mfaEnabled: false,
        mfaEnabledAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.auditLogs?.logEvent({
      module: 'auth',
      action: 'AUTH',
      event: 'auth.mfa_setup_initiated',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} initiated TOTP MFA setup`,
    });

    const issuer = this.config.mfa.issuer;
    return {
      secret,
      otpauthUrl: buildOtpAuthUri({
        issuer,
        accountName: user.email,
        secret,
      }),
      issuer,
      accountName: user.email,
    };
  }

  /** Confirma el primer código TOTP, activa MFA y emite 8 códigos de respaldo de un solo uso. */
  async confirm(userId: number, code: string): Promise<MfaConfirmResult> {
    const user = await this.requireActiveUser(userId);
    if (user.mfaEnabled) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_ALREADY_ENABLED);
    }
    if (!user.mfaSecretEncrypted) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_SETUP_REQUIRED);
    }

    const secret = decryptMfaSecret(user.mfaSecretEncrypted, this.config.mfa.encryptionKey);
    if (!verifyTotpCode(secret, code)) {
      await this.auditLogs?.logEvent({
        module: 'auth',
        action: 'AUTH',
        event: 'auth.mfa_confirm_failed',
        entityType: 'users',
        entityId: userId,
        actorUserId: userId,
        actorEmail: user.email,
        actorRole: user.role,
        targetUserId: userId,
        summary: `User #${userId} submitted an invalid TOTP code during MFA confirmation`,
      });
      throw new AppHttpException(ErrorCode.AUTH_MFA_INVALID_CODE);
    }

    const now = new Date();
    const backupCodes = await this.replaceBackupCodes(userId, now);

    await this.db
      .update(users)
      .set({
        mfaEnabled: true,
        mfaEnabledAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'auth',
      event: 'auth.mfa_enabled',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} enabled TOTP MFA`,
      beforeState: { mfaEnabled: false },
      afterState: { mfaEnabled: true, mfaEnabledAt: now, backupCodesIssued: backupCodes.length },
    });

    return {
      enabled: true,
      backupCodes,
    };
  }

  /** Verifica el token temporal de reto MFA con un código TOTP o código de respaldo y emite sesión completa. */
  async verifyChallenge(challengeToken: string, code: string): Promise<MfaVerifyResult> {
    let payload: MfaChallengePayload;
    try {
      payload = await this.jwt.verifyAsync<MfaChallengePayload>(challengeToken);
    } catch {
      throw new AppHttpException(ErrorCode.AUTH_MFA_CHALLENGE_INVALID);
    }

    if ((payload as { type?: string }).type !== 'mfa_challenge') {
      throw new AppHttpException(ErrorCode.AUTH_MFA_CHALLENGE_INVALID);
    }

    const user = await this.users.findById(payload.sub);
    if (
      user?.deletedAt !== null ||
      !user.mfaEnabled ||
      !user.mfaSecretEncrypted ||
      (typeof payload.tv === 'number' && payload.tv !== user.tokenVersion)
    ) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_CHALLENGE_INVALID);
    }

    if (this.config.mail.verificationRequired && !user.emailVerifiedAt) {
      throw new AppHttpException(ErrorCode.AUTH_EMAIL_NOT_VERIFIED);
    }

    const { valid, method } = await this.verifyTotpOrBackupCode(user, code);
    if (!valid) {
      await this.auditLogs?.logEvent({
        module: 'auth',
        action: 'AUTH',
        event: 'auth.mfa_verify_failed',
        entityType: 'users',
        entityId: user.id,
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        targetUserId: user.id,
        summary: `Failed MFA challenge verification for user #${user.id}`,
      });
      throw new AppHttpException(ErrorCode.AUTH_MFA_INVALID_CODE);
    }

    const session = await this.auth.issueAuthenticatedSession(user, {
      event: 'auth.mfa_verified',
      summary: `User #${user.id} (${user.email}) completed MFA login (${method})`,
      metadata: { method },
    });

    return {
      ...session,
      mfaRequired: false,
    };
  }

  /** Reemplaza los códigos de respaldo existentes generando 8 nuevos tras validar un TOTP vigente. */
  async regenerateBackupCodes(userId: number, code: string): Promise<MfaBackupCodesResult> {
    const user = await this.requireActiveUser(userId);
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_NOT_ENABLED);
    }

    const secret = decryptMfaSecret(user.mfaSecretEncrypted, this.config.mfa.encryptionKey);
    if (!verifyTotpCode(secret, code)) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_INVALID_CODE);
    }

    const backupCodes = await this.replaceBackupCodes(userId, new Date());

    await this.auditLogs?.logEvent({
      module: 'auth',
      action: 'AUTH',
      event: 'auth.mfa_backup_codes_regenerated',
      entityType: 'user_mfa_backup_codes',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} regenerated MFA backup codes`,
      metadata: { count: backupCodes.length },
    });

    return { backupCodes };
  }

  /** Desactiva MFA exigiendo contraseña vigente (si la cuenta usa contraseña) y un TOTP o backup code. */
  async disable(userId: number, code: string, password?: string): Promise<MfaDisabledResult> {
    const user = await this.requireActiveUser(userId);
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_NOT_ENABLED);
    }

    if (user.password) {
      if (!password) {
        throw new AppHttpException(ErrorCode.AUTH_INVALID_CREDENTIALS);
      }
      const passwordOk = await this.users.verifyPassword(password, user.password);
      if (!passwordOk) {
        throw new AppHttpException(ErrorCode.AUTH_INVALID_CREDENTIALS);
      }
    }

    const { valid } = await this.verifyTotpOrBackupCode(user, code);
    if (!valid) {
      throw new AppHttpException(ErrorCode.AUTH_MFA_INVALID_CODE);
    }

    const now = new Date();
    await this.db
      .update(users)
      .set({
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaEnabledAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.db.delete(userMfaBackupCodes).where(eq(userMfaBackupCodes.userId, userId));

    await this.auditLogs?.logUpdate({
      module: 'auth',
      event: 'auth.mfa_disabled',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} disabled TOTP MFA`,
      beforeState: { mfaEnabled: true },
      afterState: { mfaEnabled: false, mfaEnabledAt: null },
    });

    return { enabled: false };
  }

  private async requireActiveUser(userId: number): Promise<UserWithRole> {
    const user = await this.users.findById(userId);
    if (user?.deletedAt !== null) {
      throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND, { resource: 'User' });
    }
    return user;
  }

  private async verifyTotpOrBackupCode(
    user: UserWithRole,
    code: string,
  ): Promise<{ valid: boolean; method: 'totp' | 'backup_code' | null }> {
    if (!user.mfaSecretEncrypted) {
      return { valid: false, method: null };
    }
    const secret = decryptMfaSecret(user.mfaSecretEncrypted, this.config.mfa.encryptionKey);
    if (verifyTotpCode(secret, code)) {
      return { valid: true, method: 'totp' };
    }

    const codeHash = hashBackupCode(code);
    const consumedRows = await this.db
      .update(userMfaBackupCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(userMfaBackupCodes.userId, user.id),
          eq(userMfaBackupCodes.codeHash, codeHash),
          isNull(userMfaBackupCodes.usedAt),
        ),
      )
      .returning({ id: userMfaBackupCodes.id });

    if (consumedRows.length > 0) {
      return { valid: true, method: 'backup_code' };
    }

    return { valid: false, method: null };
  }

  private async replaceBackupCodes(userId: number, now: Date): Promise<string[]> {
    const codes = generateBackupCodes(8);
    await this.db.delete(userMfaBackupCodes).where(eq(userMfaBackupCodes.userId, userId));
    await this.db.insert(userMfaBackupCodes).values(
      codes.map((plainCode) => ({
        userId,
        codeHash: hashBackupCode(plainCode),
        createdAt: now,
      })),
    );
    return codes;
  }
}
