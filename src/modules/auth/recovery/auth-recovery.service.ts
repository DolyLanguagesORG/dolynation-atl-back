import { Inject, Injectable, Optional } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import * as argon2 from 'argon2';
import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { AppConfigService } from '../../../config/env.config';
import type { DrizzleDb } from '../../../database/database.module';
import { DRIZZLE } from '../../../database/database.tokens';
import {
  authRecoveryOtps,
  type RecoveryOtpChannel,
  type RecoveryOtpPurpose,
  users,
} from '../../../database/drizzle/schema';
import type { AuthRecoveryOtp } from '../../../database/drizzle/types';
import { AuditLogService } from '../../logs';
import { EMAIL_TOKEN_TYPE_PASSWORD_RESET } from '../../mail/mail.constants';
import { UsersService, type UserWithRole } from '../../users/users.service';
import { AuthEmailTokenService } from '../auth-email-token.service';
import {
  PHONE_RECOVERY_PROVIDER,
  type PhoneDeliveryChannel,
  type PhoneRecoveryMode,
  type PhoneRecoveryProvider,
} from './phone-recovery-provider.interface';
import {
  generateSixDigitOtp,
  hashRecoveryOtp,
  maskPhoneE164,
  normalizeSecurityAnswer,
  RECOVERY_OTP_MAX_ATTEMPTS,
  RECOVERY_OTP_TTL_MINUTES,
  RECOVERY_RESET_TOKEN_TTL_MINUTES,
  type SecurityQuestionKey,
  timingSafeOtpMatch,
} from './recovery.constants';

/**
 * Hash Argon2id de relleno para mantener constante el tiempo de respuesta cuando una cuenta
 * no existe o no tiene pregunta secreta configurada.
 */
const DUMMY_ANSWER_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$CE2w4hZYapxMoptUfZgR2A$aqYoxIk1Q60/npauPIakLwYea5vjzxNBxSFT4mIsNwY';

export interface RecoveryStatusResult {
  hasLocalPassword: boolean;
  emailRecoveryAvailable: boolean;
  securityQuestionConfigured: boolean;
  securityQuestionKey: string | null;
  securityQuestionUpdatedAt: Date | null;
  phoneConfigured: boolean;
  maskedPhone: string | null;
  phoneVerifiedAt: Date | null;
  phoneChannelsAvailable: boolean;
  phoneProviderMode: PhoneRecoveryMode;
}

export interface RecoveryPhoneCodeSentResult {
  sent: boolean;
  channel: PhoneDeliveryChannel;
  maskedPhone: string | null;
  expiresInMinutes: number;
  devCode?: string;
}

export interface RecoveryPublicOptionsResult {
  email: boolean;
  securityQuestion: boolean;
  securityQuestionKey: string | null;
  sms: boolean;
  voice: boolean;
  maskedPhone: string | null;
  phoneChannelsAvailable: boolean;
}

export interface RecoveryResetTokenResult {
  resetToken: string;
  expiresInMinutes: number;
}

/**
 * Orquesta los canales adicionales de recuperación de contraseña (Criterio 12):
 * pregunta secreta, verificación telefónica y despacho OTP por SMS y llamada de voz.
 */
@Injectable()
export class AuthRecoveryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly users: UsersService,
    private readonly emailTokens: AuthEmailTokenService,
    private readonly config: AppConfigService,
    @Inject(PHONE_RECOVERY_PROVIDER) private readonly phoneProvider: PhoneRecoveryProvider,
    @Optional() private readonly auditLogs?: AuditLogService,
  ) {}

  /** Devuelve el estado de configuración de recuperación de contraseña de la cuenta autenticada. */
  async getStatus(userId: number): Promise<RecoveryStatusResult> {
    const user = await this.requireActiveUser(userId);
    return this.toStatusResult(user);
  }

  /** Configura o actualiza la pregunta secreta y su respuesta (hasheada con Argon2id). */
  async setSecurityQuestion(
    userId: number,
    input: { questionKey: SecurityQuestionKey; answer: string; currentPassword?: string },
  ): Promise<RecoveryStatusResult> {
    const user = await this.requireLocalPasswordAndVerify(userId, input.currentPassword);
    const normalized = normalizeSecurityAnswer(input.answer);
    if (normalized.length < 2) {
      throw new AppHttpException(ErrorCode.VALIDATION_ERROR, {
        fields: [{ field: 'answer', messages: ['answer must contain at least 2 characters'] }],
      });
    }

    const answerHash = await argon2.hash(normalized, { type: argon2.argon2id });
    const now = new Date();
    await this.db
      .update(users)
      .set({
        securityQuestion: input.questionKey,
        securityAnswerHash: answerHash,
        securityQuestionUpdatedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'auth',
      event: 'auth.recovery_security_question_updated',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} configured password recovery security question`,
      beforeState: { securityQuestion: user.securityQuestion ?? null },
      afterState: { securityQuestion: input.questionKey },
    });

    return this.getStatus(userId);
  }

  /** Elimina la pregunta secreta configurada en la cuenta. */
  async removeSecurityQuestion(
    userId: number,
    currentPassword?: string,
  ): Promise<RecoveryStatusResult> {
    const user = await this.requireLocalPasswordAndVerify(userId, currentPassword);
    const now = new Date();

    await this.db
      .update(users)
      .set({
        securityQuestion: null,
        securityAnswerHash: null,
        securityQuestionUpdatedAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'auth',
      event: 'auth.recovery_security_question_removed',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} removed password recovery security question`,
      beforeState: { securityQuestion: user.securityQuestion ?? null },
      afterState: { securityQuestion: null },
    });

    return this.getStatus(userId);
  }

  /** Envía un OTP por SMS o llamada telefónica para verificar y registrar el teléfono de recuperación. */
  async startPhoneEnrollment(
    userId: number,
    input: { phoneE164: string; channel: PhoneDeliveryChannel; currentPassword?: string },
  ): Promise<RecoveryPhoneCodeSentResult> {
    const user = await this.requireLocalPasswordAndVerify(userId, input.currentPassword);
    this.ensurePhoneProviderConfigured();

    const phoneE164 = input.phoneE164.trim();
    const { code } = await this.issueAndDispatchOtp({
      user,
      purpose: 'phone_verify',
      channel: input.channel,
      phoneE164,
    });

    const maskedPhone = maskPhoneE164(phoneE164);
    await this.auditLogs?.logEvent({
      module: 'auth',
      action: 'AUTH',
      event: 'auth.recovery_phone_enrollment_started',
      entityType: 'auth_recovery_otps',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} requested phone verification code via ${input.channel}`,
      metadata: { channel: input.channel, maskedPhone, provider: this.phoneProvider.mode },
    });

    return {
      sent: true,
      channel: input.channel,
      maskedPhone,
      expiresInMinutes: RECOVERY_OTP_TTL_MINUTES,
      ...(this.shouldExposeDevCode() ? { devCode: code } : {}),
    };
  }

  /** Confirma el código OTP de verificación y guarda el teléfono E.164 verificado en el usuario. */
  async confirmPhoneEnrollment(userId: number, code: string): Promise<RecoveryStatusResult> {
    const user = await this.requireActiveUser(userId);
    if (!user.password) {
      throw new AppHttpException(ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED);
    }
    const otpRecord = await this.verifyAndConsumeLatestOtp(user.id, 'phone_verify', code);
    if (!otpRecord) {
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_OTP_INVALID);
    }

    const now = new Date();
    await this.db
      .update(users)
      .set({
        phoneE164: otpRecord.targetPhoneE164,
        phoneVerifiedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'auth',
      event: 'auth.recovery_phone_verified',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} verified recovery phone number`,
      beforeState: { phoneVerifiedAt: user.phoneVerifiedAt ?? null },
      afterState: {
        maskedPhone: maskPhoneE164(otpRecord.targetPhoneE164),
        phoneVerifiedAt: now,
      },
    });

    return this.getStatus(userId);
  }

  /** Elimina el teléfono verificado e invalida cualquier OTP de recuperación telefónica activo. */
  async removePhone(userId: number, currentPassword?: string): Promise<RecoveryStatusResult> {
    const user = await this.requireLocalPasswordAndVerify(userId, currentPassword);
    const now = new Date();

    await this.db
      .update(users)
      .set({
        phoneE164: null,
        phoneVerifiedAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId));

    await this.revokeActiveOtps(userId, 'phone_verify', now);
    await this.revokeActiveOtps(userId, 'password_reset', now);

    await this.auditLogs?.logUpdate({
      module: 'auth',
      event: 'auth.recovery_phone_removed',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `User #${userId} removed recovery phone number`,
      beforeState: { phoneConfigured: Boolean(user.phoneE164) },
      afterState: { phoneConfigured: false },
    });

    return this.getStatus(userId);
  }

  /** Consulta qué métodos de recuperación tiene habilitados una cuenta para `/forgot-password`. */
  async getRecoveryOptions(email: string): Promise<RecoveryPublicOptionsResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.users.findByEmailInsensitive(normalizedEmail);
    const hasLocalPassword = this.hasEligibleLocalPassword(user);
    const phoneReady = Boolean(
      hasLocalPassword &&
      user?.phoneE164 &&
      user.phoneVerifiedAt &&
      this.phoneProvider.isConfigured,
    );
    const questionReady = Boolean(
      hasLocalPassword && user?.securityQuestion && user.securityAnswerHash,
    );

    return {
      email: true,
      securityQuestion: questionReady,
      securityQuestionKey: questionReady && user ? user.securityQuestion : null,
      sms: phoneReady,
      voice: phoneReady,
      maskedPhone: phoneReady && user?.phoneE164 ? maskPhoneE164(user.phoneE164) : null,
      phoneChannelsAvailable: this.phoneProvider.isConfigured,
    };
  }

  /** Verifica la respuesta secreta en tiempo constante y emite un token temporal de restablecimiento. */
  async verifySecurityQuestion(email: string, answer: string): Promise<RecoveryResetTokenResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedAnswer = normalizeSecurityAnswer(answer);
    const user = await this.users.findByEmailInsensitive(normalizedEmail);

    const eligible =
      this.hasEligibleLocalPassword(user) &&
      Boolean(user.securityQuestion && user.securityAnswerHash);
    const targetHash =
      eligible && user?.securityAnswerHash ? user.securityAnswerHash : DUMMY_ANSWER_HASH;
    const answerMatches = await this.verifyArgonHash(normalizedAnswer, targetHash);

    if (!eligible || !user || !answerMatches) {
      await this.auditLogs?.logEvent({
        module: 'auth',
        action: 'AUTH',
        event: 'auth.recovery_security_question_failed',
        entityType: 'users',
        entityId: user?.id,
        targetUserId: user?.id,
        summary: `Failed security question recovery attempt for ${normalizedEmail}`,
        metadata: { accountEligible: eligible },
      });
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_INVALID_ANSWER);
    }

    const resetToken = await this.emailTokens.issue({
      userId: user.id,
      type: EMAIL_TOKEN_TYPE_PASSWORD_RESET,
      ttlMinutes: RECOVERY_RESET_TOKEN_TTL_MINUTES,
    });

    await this.auditLogs?.logEvent({
      module: 'auth',
      action: 'AUTH',
      event: 'auth.recovery_security_question_verified',
      entityType: 'auth_email_tokens',
      entityId: user.id,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: user.id,
      summary: `User #${user.id} passed security question recovery check`,
    });

    return {
      resetToken,
      expiresInMinutes: RECOVERY_RESET_TOKEN_TTL_MINUTES,
    };
  }

  /** Despacha un OTP por SMS o llamada telefónica para restablecer la contraseña (con anti-enumeración). */
  async requestPhoneRecoveryCode(
    email: string,
    channel: PhoneDeliveryChannel,
  ): Promise<RecoveryPhoneCodeSentResult> {
    this.ensurePhoneProviderConfigured();
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.users.findByEmailInsensitive(normalizedEmail);

    if (!this.hasEligibleLocalPassword(user) || !user.phoneE164 || !user.phoneVerifiedAt) {
      return {
        sent: true,
        channel,
        maskedPhone: null,
        expiresInMinutes: RECOVERY_OTP_TTL_MINUTES,
      };
    }

    const { code } = await this.issueAndDispatchOtp({
      user,
      purpose: 'password_reset',
      channel,
      phoneE164: user.phoneE164,
    });

    const maskedPhone = maskPhoneE164(user.phoneE164);
    await this.auditLogs?.logEvent({
      module: 'auth',
      action: 'AUTH',
      event: 'auth.recovery_phone_code_requested',
      entityType: 'auth_recovery_otps',
      entityId: user.id,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: user.id,
      summary: `Password recovery code sent via ${channel} for user #${user.id}`,
      metadata: { channel, maskedPhone, provider: this.phoneProvider.mode },
    });

    return {
      sent: true,
      channel,
      maskedPhone,
      expiresInMinutes: RECOVERY_OTP_TTL_MINUTES,
      ...(this.shouldExposeDevCode() ? { devCode: code } : {}),
    };
  }

  /** Valida el OTP recibido por SMS o llamada y emite un token temporal de un solo uso para `/reset-password`. */
  async verifyPhoneRecoveryCode(
    email: string,
    channel: PhoneDeliveryChannel,
    code: string,
  ): Promise<RecoveryResetTokenResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.users.findByEmailInsensitive(normalizedEmail);
    if (!this.hasEligibleLocalPassword(user) || !user.phoneE164 || !user.phoneVerifiedAt) {
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_OTP_INVALID);
    }

    const consumed = await this.verifyAndConsumeLatestOtp(user.id, 'password_reset', code, channel);
    if (!consumed) {
      await this.auditLogs?.logEvent({
        module: 'auth',
        action: 'AUTH',
        event: 'auth.recovery_phone_code_failed',
        entityType: 'auth_recovery_otps',
        entityId: user.id,
        targetUserId: user.id,
        summary: `Failed ${channel} OTP verification for user #${user.id}`,
      });
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_OTP_INVALID);
    }

    const resetToken = await this.emailTokens.issue({
      userId: user.id,
      type: EMAIL_TOKEN_TYPE_PASSWORD_RESET,
      ttlMinutes: RECOVERY_RESET_TOKEN_TTL_MINUTES,
    });

    await this.auditLogs?.logEvent({
      module: 'auth',
      action: 'AUTH',
      event: 'auth.recovery_phone_code_verified',
      entityType: 'auth_recovery_otps',
      entityId: consumed.id,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: user.id,
      summary: `User #${user.id} passed ${channel} OTP recovery verification`,
    });

    return {
      resetToken,
      expiresInMinutes: RECOVERY_RESET_TOKEN_TTL_MINUTES,
    };
  }

  private ensurePhoneProviderConfigured(): void {
    if (!this.phoneProvider.isConfigured) {
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_CHANNEL_UNAVAILABLE);
    }
  }

  private shouldExposeDevCode(): boolean {
    return this.phoneProvider.mode === 'mock' && this.config.nodeEnv !== 'production';
  }

  private hasEligibleLocalPassword(user: UserWithRole | null): user is UserWithRole {
    return user?.deletedAt === null && Boolean(user.password);
  }

  private async requireActiveUser(userId: number): Promise<UserWithRole> {
    const user = await this.users.findById(userId);
    if (user?.deletedAt !== null) {
      throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND, { resource: 'User' });
    }
    return user;
  }

  private async requireLocalPasswordAndVerify(
    userId: number,
    currentPassword?: string,
  ): Promise<UserWithRole> {
    const user = await this.requireActiveUser(userId);
    if (!user.password) {
      throw new AppHttpException(ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED);
    }
    if (!currentPassword) {
      throw new AppHttpException(ErrorCode.AUTH_INVALID_CREDENTIALS);
    }
    const valid = await this.users.verifyPassword(currentPassword, user.password);
    if (!valid) {
      throw new AppHttpException(ErrorCode.AUTH_INVALID_CREDENTIALS);
    }
    return user;
  }

  private async verifyArgonHash(plain: string, hash: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  private async issueAndDispatchOtp(input: {
    user: UserWithRole;
    purpose: RecoveryOtpPurpose;
    channel: RecoveryOtpChannel;
    phoneE164: string;
  }): Promise<{ code: string }> {
    const now = new Date();
    const code = generateSixDigitOtp();
    const codeHash = hashRecoveryOtp(code);
    const expiresAt = new Date(now.getTime() + RECOVERY_OTP_TTL_MINUTES * 60_000);

    await this.revokeActiveOtps(input.user.id, input.purpose, now);

    const dispatch = await this.phoneProvider.sendCode({
      phoneE164: input.phoneE164,
      channel: input.channel,
      code,
      locale: input.user.locale,
    });

    await this.db.insert(authRecoveryOtps).values({
      userId: input.user.id,
      purpose: input.purpose,
      channel: input.channel,
      targetPhoneE164: input.phoneE164,
      codeHash,
      provider: this.phoneProvider.mode,
      providerRef: dispatch.providerRef ?? null,
      attempts: 0,
      maxAttempts: RECOVERY_OTP_MAX_ATTEMPTS,
      expiresAt,
      createdAt: now,
    });

    return { code };
  }

  private async verifyAndConsumeLatestOtp(
    userId: number,
    purpose: RecoveryOtpPurpose,
    code: string,
    expectedChannel?: RecoveryOtpChannel,
  ): Promise<AuthRecoveryOtp | null> {
    const now = new Date();
    const conditions = [
      eq(authRecoveryOtps.userId, userId),
      eq(authRecoveryOtps.purpose, purpose),
      isNull(authRecoveryOtps.consumedAt),
      gt(authRecoveryOtps.expiresAt, now),
    ];
    if (expectedChannel) {
      conditions.push(eq(authRecoveryOtps.channel, expectedChannel));
    }

    const rows = await this.db
      .select()
      .from(authRecoveryOtps)
      .where(and(...conditions))
      .orderBy(desc(authRecoveryOtps.createdAt), desc(authRecoveryOtps.id))
      .limit(1);
    const stored = rows.at(0);

    if (!stored || stored.attempts >= stored.maxAttempts) {
      return null;
    }

    let valid = false;
    if (
      stored.provider === 'twilio' &&
      this.phoneProvider.mode === 'twilio' &&
      this.phoneProvider.usesExternalVerification &&
      this.phoneProvider.verifyExternalCode
    ) {
      valid = await this.phoneProvider.verifyExternalCode({
        phoneE164: stored.targetPhoneE164,
        code,
      });
    } else {
      valid = timingSafeOtpMatch(stored.codeHash, code);
    }

    if (!valid) {
      const nextAttempts = stored.attempts + 1;
      await this.db
        .update(authRecoveryOtps)
        .set({
          attempts: sql`${authRecoveryOtps.attempts} + 1`,
          ...(nextAttempts >= stored.maxAttempts ? { consumedAt: now } : {}),
        })
        .where(and(eq(authRecoveryOtps.id, stored.id), isNull(authRecoveryOtps.consumedAt)));
      return null;
    }

    const [consumed] = await this.db
      .update(authRecoveryOtps)
      .set({ consumedAt: now })
      .where(and(eq(authRecoveryOtps.id, stored.id), isNull(authRecoveryOtps.consumedAt)))
      .returning();

    return consumed ?? null;
  }

  private async revokeActiveOtps(
    userId: number,
    purpose: RecoveryOtpPurpose,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(authRecoveryOtps)
      .set({ consumedAt: now })
      .where(
        and(
          eq(authRecoveryOtps.userId, userId),
          eq(authRecoveryOtps.purpose, purpose),
          isNull(authRecoveryOtps.consumedAt),
        ),
      );
  }

  private toStatusResult(user: UserWithRole): RecoveryStatusResult {
    const hasLocalPassword = Boolean(user.password);
    const phoneConfigured = Boolean(user.phoneE164 && user.phoneVerifiedAt);
    return {
      hasLocalPassword,
      emailRecoveryAvailable: hasLocalPassword,
      securityQuestionConfigured: Boolean(user.securityQuestion && user.securityAnswerHash),
      securityQuestionKey: user.securityQuestion ?? null,
      securityQuestionUpdatedAt: user.securityQuestionUpdatedAt ?? null,
      phoneConfigured,
      maskedPhone: phoneConfigured && user.phoneE164 ? maskPhoneE164(user.phoneE164) : null,
      phoneVerifiedAt: user.phoneVerifiedAt ?? null,
      phoneChannelsAvailable: this.phoneProvider.isConfigured,
      phoneProviderMode: this.phoneProvider.mode,
    };
  }
}
