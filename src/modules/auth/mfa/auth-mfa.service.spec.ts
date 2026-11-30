import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { AppConfigService } from '../../../config/env.config';
import { DRIZZLE } from '../../../database/database.tokens';
import { AuditLogService } from '../../logs';
import { UsersService, type PublicUser, type UserWithRole } from '../../users/users.service';
import { AuthService } from '../auth.service';
import { AuthMfaService } from './auth-mfa.service';
import { encryptMfaSecret, generateTotpCode, hashBackupCode } from './totp.util';

describe('AuthMfaService', () => {
  let service: AuthMfaService;
  let dbMock: {
    select: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    insert: jest.Mock;
  };
  let usersService: jest.Mocked<Pick<UsersService, 'findById' | 'verifyPassword'>>;
  let jwtService: jest.Mocked<Pick<JwtService, 'verifyAsync'>>;
  let authService: jest.Mocked<Pick<AuthService, 'issueAuthenticatedSession'>>;
  let auditLogs: { logEvent: jest.Mock; logUpdate: jest.Mock };
  let verificationRequired = false;

  const encryptionKey = 'a'.repeat(64);
  const totpSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  const baseUser: UserWithRole = {
    id: 42,
    email: 'user@example.com',
    fullName: 'Test User',
    password: 'argon2-password-hash',
    roleId: 1,
    role: 'student',
    subscriptionTier: 'dolly',
    stripeCustomerId: null,
    currentStreak: 0,
    lastStreakDate: null,
    emailVerifiedAt: new Date('2026-11-20T00:00:00Z'),
    locale: 'es',
    tokenVersion: 1,
    mfaEnabled: false,
    mfaSecretEncrypted: null,
    mfaEnabledAt: null,
    securityQuestion: null,
    securityAnswerHash: null,
    securityQuestionUpdatedAt: null,
    phoneE164: null,
    phoneVerifiedAt: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: null,
    deletedAt: null,
  };

  const publicUser: PublicUser = {
    id: 42,
    email: 'user@example.com',
    fullName: 'Test User',
    role: 'student',
    subscriptionTier: 'dolly',
    currentStreak: 0,
    lastStreakDate: null,
    emailVerifiedAt: baseUser.emailVerifiedAt,
    locale: 'es',
    mfaEnabled: true,
    createdAt: baseUser.createdAt,
  };

  beforeEach(async () => {
    verificationRequired = false;
    dbMock = {
      select: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      insert: jest.fn(),
    };
    dbMock.update.mockReturnValue({
      set: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({
          returning: jest.fn().mockResolvedValue([]),
        }),
      }),
    });
    dbMock.delete.mockReturnValue({
      where: jest.fn().mockResolvedValue(undefined),
    });
    dbMock.insert.mockReturnValue({
      values: jest.fn().mockResolvedValue(undefined),
    });

    usersService = {
      findById: jest.fn(),
      verifyPassword: jest.fn(),
    };
    jwtService = {
      verifyAsync: jest.fn(),
    };
    authService = {
      issueAuthenticatedSession: jest.fn(),
    };
    auditLogs = {
      logEvent: jest.fn().mockResolvedValue(undefined),
      logUpdate: jest.fn().mockResolvedValue(undefined),
    };

    const configMock = {
      mfa: { encryptionKey, issuer: 'DolyNation', challengeTtl: '5m' },
      get mail() {
        return { verificationRequired };
      },
    } as unknown as AppConfigService;

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthMfaService,
        { provide: DRIZZLE, useValue: dbMock },
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: AppConfigService, useValue: configMock },
        { provide: AuthService, useValue: authService },
        { provide: AuditLogService, useValue: auditLogs },
      ],
    }).compile();

    service = moduleRef.get(AuthMfaService);
  });

  it('returns MFA status and backup code count', async () => {
    const enabledAt = new Date('2026-11-25T10:00:00Z');
    usersService.findById.mockResolvedValue({
      ...baseUser,
      mfaEnabled: true,
      mfaEnabledAt: enabledAt,
    });
    dbMock.select.mockReturnValue({
      from: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue([{ count: 6 }]),
      }),
    });

    const status = await service.getStatus(42);
    expect(status).toEqual({
      enabled: true,
      enabledAt,
      backupCodesRemaining: 6,
    });
  });

  it('initiates setup with encrypted secret and rejects if MFA is already enabled', async () => {
    usersService.findById.mockResolvedValueOnce(baseUser);
    const setup = await service.setup(42);
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.otpauthUrl).toContain('otpauth://totp/DolyNation:user%40example.com');
    expect(dbMock.update).toHaveBeenCalled();

    usersService.findById.mockResolvedValueOnce({ ...baseUser, mfaEnabled: true });
    const err = await service.setup(42).then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );
    expect(err?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_MFA_ALREADY_ENABLED });
  });

  it('requires setup before confirm and enables MFA with 8 backup codes on valid TOTP', async () => {
    usersService.findById.mockResolvedValueOnce(baseUser);
    const missingSetup = await service.confirm(42, '123456').then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );
    expect(missingSetup?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_MFA_SETUP_REQUIRED });

    const encrypted = encryptMfaSecret(totpSecret, encryptionKey);
    usersService.findById.mockResolvedValueOnce({ ...baseUser, mfaSecretEncrypted: encrypted });
    const invalidErr = await service.confirm(42, '000000').then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );
    expect(invalidErr?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_MFA_INVALID_CODE });

    usersService.findById.mockResolvedValueOnce({ ...baseUser, mfaSecretEncrypted: encrypted });
    const validCode = generateTotpCode(totpSecret);
    const confirmed = await service.confirm(42, validCode);
    expect(confirmed.enabled).toBe(true);
    expect(confirmed.backupCodes).toHaveLength(8);
    expect(dbMock.delete).toHaveBeenCalled();
    expect(dbMock.insert).toHaveBeenCalled();
  });

  it('verifies MFA challenge with TOTP or single-use backup code', async () => {
    const encrypted = encryptMfaSecret(totpSecret, encryptionKey);
    const mfaUser: UserWithRole = {
      ...baseUser,
      mfaEnabled: true,
      mfaSecretEncrypted: encrypted,
    };

    jwtService.verifyAsync.mockResolvedValueOnce({
      sub: 42,
      email: 'user@example.com',
      type: 'mfa_challenge',
      tv: 1,
    });
    usersService.findById.mockResolvedValueOnce(mfaUser);
    authService.issueAuthenticatedSession.mockResolvedValueOnce({
      user: publicUser,
      tokens: { accessToken: 'a.jwt', refreshToken: 'r.jwt', expiresIn: 300 },
    });

    const totpRes = await service.verifyChallenge('challenge.jwt', generateTotpCode(totpSecret));
    expect(totpRes.mfaRequired).toBe(false);
    expect(totpRes.tokens.accessToken).toBe('a.jwt');

    // Now test backup code fallback
    jwtService.verifyAsync.mockResolvedValueOnce({
      sub: 42,
      email: 'user@example.com',
      type: 'mfa_challenge',
      tv: 1,
    });
    usersService.findById.mockResolvedValueOnce(mfaUser);
    dbMock.update.mockReturnValueOnce({
      set: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({
          returning: jest.fn().mockResolvedValue([{ id: 99 }]),
        }),
      }),
    });
    authService.issueAuthenticatedSession.mockResolvedValueOnce({
      user: publicUser,
      tokens: { accessToken: 'b.jwt', refreshToken: 'r2.jwt', expiresIn: 300 },
    });

    const backupRes = await service.verifyChallenge('challenge.jwt', 'ABCD-EFGH');
    expect(backupRes.tokens.accessToken).toBe('b.jwt');
    expect(hashBackupCode('ABCD-EFGH')).toHaveLength(64);
  });

  it('rejects tampered or stale challenge tokens and invalid codes', async () => {
    jwtService.verifyAsync.mockRejectedValueOnce(new Error('expired'));
    const badJwtErr = await service.verifyChallenge('bad.jwt', '123456').then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );
    expect(badJwtErr?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_MFA_CHALLENGE_INVALID });

    jwtService.verifyAsync.mockResolvedValueOnce({
      sub: 42,
      email: 'user@example.com',
      type: 'mfa_challenge',
      tv: 1,
    });
    usersService.findById.mockResolvedValueOnce({
      ...baseUser,
      tokenVersion: 2,
      mfaEnabled: true,
      mfaSecretEncrypted: encryptMfaSecret(totpSecret, encryptionKey),
    });
    const staleTvErr = await service.verifyChallenge('stale.jwt', '123456').then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );
    expect(staleTvErr?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_MFA_CHALLENGE_INVALID });
  });

  it('regenerates backup codes and disables MFA with password + TOTP', async () => {
    const encrypted = encryptMfaSecret(totpSecret, encryptionKey);
    const mfaUser: UserWithRole = {
      ...baseUser,
      mfaEnabled: true,
      mfaSecretEncrypted: encrypted,
    };

    usersService.findById.mockResolvedValueOnce(mfaUser);
    const regen = await service.regenerateBackupCodes(42, generateTotpCode(totpSecret));
    expect(regen.backupCodes).toHaveLength(8);

    usersService.findById.mockResolvedValueOnce(mfaUser);
    usersService.verifyPassword.mockResolvedValueOnce(false);
    const wrongPassErr = await service.disable(42, generateTotpCode(totpSecret), 'wrong').then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );
    expect(wrongPassErr?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_INVALID_CREDENTIALS });

    usersService.findById.mockResolvedValueOnce(mfaUser);
    usersService.verifyPassword.mockResolvedValueOnce(true);
    const disabled = await service.disable(42, generateTotpCode(totpSecret), 'correct');
    expect(disabled).toEqual({ enabled: false });
    expect(dbMock.delete).toHaveBeenCalled();
  });
});
