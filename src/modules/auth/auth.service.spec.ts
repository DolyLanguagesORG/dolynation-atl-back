import { Test } from '@nestjs/testing';
import { AppHttpException } from '../../common/errors/app-http.exception';
import { AppConfigService } from '../../config/env.config';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { UsersService, type PublicUser } from '../users/users.service';
import { AuthEventLogService } from '../readings/prompt-logs';
import { createHash } from 'node:crypto';
import { DRIZZLE } from '../../database/database.tokens';
import { authAccessTokens } from '../../database/drizzle/schema';
import { MailService } from '../mail/mail.service';
import { AuthEmailTokenService } from './auth-email-token.service';
import { ErrorCode } from '../../common/errors/error-codes';

describe('AuthService', () => {
  let service: AuthService;
  let usersService: jest.Mocked<
    Pick<
      UsersService,
      | 'findByEmailInsensitive'
      | 'findById'
      | 'create'
      | 'verifyPassword'
      | 'toPublic'
      | 'updatePassword'
      | 'markEmailVerified'
      | 'incrementTokenVersion'
    >
  >;
  let jwtService: jest.Mocked<Pick<JwtService, 'signAsync' | 'verifyAsync'>>;
  let authEventLogService: jest.Mocked<Pick<AuthEventLogService, 'logAuthEvent'>>;
  let mailService: jest.Mocked<
    Pick<
      MailService,
      | 'sendAccountConfirmation'
      | 'sendPasswordReset'
      | 'sendOAuthAccountLinked'
      | 'sendOAuthOnlyPasswordAttempt'
    >
  >;
  let emailTokenService: jest.Mocked<
    Pick<AuthEmailTokenService, 'issue' | 'consume' | 'revokeActive'>
  >;
  const db = { insert: jest.fn(), select: jest.fn(), update: jest.fn() };

  /** Permite alternar el flag `EMAIL_VERIFICATION_REQUIRED` entre pruebas. */
  let verificationRequired: boolean;

  const publicUserFixture: PublicUser = {
    id: 1,
    email: 'a@b.c',
    fullName: 'A B',
    role: 'student',
    subscriptionTier: null,
    currentStreak: 0,
    lastStreakDate: null,
    emailVerifiedAt: null,
    locale: 'es',
    mfaEnabled: false,
    createdAt: new Date(),
  };

  const userRowFixture = {
    id: 1,
    email: 'a@b.c',
    password: 'hash' as string | null,
    fullName: 'A B',
    roleId: 1,
    role: 'student' as const,
    currentStreak: 0,
    lastStreakDate: null,
    subscriptionTier: null,
    stripeCustomerId: null,
    emailVerifiedAt: null as Date | null,
    locale: 'es',
    tokenVersion: 1,
    mfaEnabled: false,
    mfaSecretEncrypted: null as string | null,
    mfaEnabledAt: null as Date | null,
    securityQuestion: null as string | null,
    securityAnswerHash: null as string | null,
    securityQuestionUpdatedAt: null as Date | null,
    phoneE164: null as string | null,
    phoneVerifiedAt: null as Date | null,
    createdAt: new Date(),
    updatedAt: null,
    deletedAt: null,
  };

  beforeEach(async () => {
    verificationRequired = false;
    db.insert.mockReset();
    db.select.mockReset();
    db.update.mockReset();
    db.insert.mockReturnValue({ values: jest.fn().mockResolvedValue(undefined) });
    usersService = {
      findByEmailInsensitive: jest.fn(),
      findById: jest.fn(),
      create: jest.fn(),
      verifyPassword: jest.fn(),
      toPublic: jest.fn(),
      updatePassword: jest.fn(),
      markEmailVerified: jest.fn().mockResolvedValue(undefined),
      incrementTokenVersion: jest.fn().mockResolvedValue(2),
    };

    jwtService = {
      signAsync: jest.fn(),
      verifyAsync: jest.fn(),
    } as never;

    authEventLogService = {
      logAuthEvent: jest.fn().mockResolvedValue(undefined),
    };

    mailService = {
      sendAccountConfirmation: jest.fn().mockResolvedValue(undefined),
      sendPasswordReset: jest.fn().mockResolvedValue(undefined),
      sendOAuthAccountLinked: jest.fn().mockResolvedValue(undefined),
      sendOAuthOnlyPasswordAttempt: jest.fn().mockResolvedValue(undefined),
    };

    emailTokenService = {
      issue: jest.fn().mockResolvedValue('token-en-claro'),
      consume: jest.fn(),
      revokeActive: jest.fn().mockResolvedValue(undefined),
    };

    const configMock = {
      jwt: { accessTtl: '5m', refreshTtl: '30d' },
      mfa: { encryptionKey: 'a'.repeat(64), issuer: 'DolyNation', challengeTtl: '5m' },
      get mail() {
        return {
          verificationRequired,
        };
      },
    } as unknown as AppConfigService;

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: AppConfigService, useValue: configMock },
        { provide: AuthEventLogService, useValue: authEventLogService },
        { provide: DRIZZLE, useValue: db },
        { provide: MailService, useValue: mailService },
        { provide: AuthEmailTokenService, useValue: emailTokenService },
      ],
    }).compile();

    service = moduleRef.get(AuthService);
  });

  describe('register', () => {
    it('creates a user, logs the event, and returns tokens', async () => {
      const userRow = {
        ...userRowFixture,
      };
      usersService.findByEmailInsensitive.mockResolvedValue(null);
      usersService.create.mockResolvedValue(userRow);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      const result = await service.register({
        email: 'a@b.c',
        password: 'secret123',
        fullName: 'A B',
      });

      expect(usersService.create).toHaveBeenCalledWith({
        email: 'a@b.c',
        password: 'secret123',
        fullName: 'A B',
        locale: 'es',
      });
      expect(authEventLogService.logAuthEvent).toHaveBeenCalledWith('user_registered', 1);
      expect(result.tokens?.accessToken).toBe('access.jwt');
      expect(result.tokens?.refreshToken).toBe('refresh.jwt');
      expect(result.emailVerificationRequired).toBe(false);
      expect(result.user.email).toBe('a@b.c');
    });

    it('sends the account confirmation email with a verification token', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(null);
      usersService.create.mockResolvedValue(userRowFixture);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      await service.register({ email: 'a@b.c', password: 'secret123', fullName: 'A B' });

      expect(emailTokenService.issue).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 1, type: 'email_verification' }),
      );
      expect(mailService.sendAccountConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'a@b.c', token: 'token-en-claro', locale: 'es' }),
      );
    });

    it('keeps the locale sent by the client so the email is written in that language', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(null);
      usersService.create.mockResolvedValue({ ...userRowFixture, locale: 'en' });
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      await service.register({
        email: 'a@b.c',
        password: 'secret123',
        fullName: 'A B',
        locale: 'en',
      });

      expect(usersService.create).toHaveBeenCalledWith(expect.objectContaining({ locale: 'en' }));
      expect(mailService.sendAccountConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ locale: 'en' }),
      );
    });

    it('does not fail the registration when the email cannot be delivered', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(null);
      usersService.create.mockResolvedValue(userRowFixture);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');
      mailService.sendAccountConfirmation.mockRejectedValue(new Error('SMTP down'));

      const result = await service.register({
        email: 'a@b.c',
        password: 'secret123',
        fullName: 'A B',
      });

      expect(result.tokens?.accessToken).toBe('access.jwt');
      expect(result.user.email).toBe('a@b.c');
    });

    it('does not issue tokens when the email verification is required', async () => {
      verificationRequired = true;
      usersService.findByEmailInsensitive.mockResolvedValue(null);
      usersService.create.mockResolvedValue(userRowFixture);
      usersService.toPublic.mockReturnValue(publicUserFixture);

      const result = await service.register({
        email: 'a@b.c',
        password: 'secret123',
        fullName: 'A B',
      });

      expect(result.tokens).toBeNull();
      expect(result.emailVerificationRequired).toBe(true);
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('throws ConflictException if email already exists', async () => {
      const existing = { id: 1, email: 'a@b.c' };
      usersService.findByEmailInsensitive.mockResolvedValue(existing as never);
      await expect(
        service.register({ email: 'a@b.c', password: 'secret123', fullName: 'A B' }),
      ).rejects.toBeInstanceOf(AppHttpException);
      expect(usersService.create).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('returns tokens for valid credentials', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);
      usersService.verifyPassword.mockResolvedValue(true);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      const result = await service.login({ email: 'a@b.c', password: 'secret123' });

      expect(result.mfaRequired).toBe(false);
      expect(result.tokens?.accessToken).toBe('access.jwt');
      expect(result.tokens?.expiresIn).toBe(300);
      expect(authEventLogService.logAuthEvent).toHaveBeenCalledWith('user_login', 1);
    });

    it('persists only a SHA-256 hash of the refresh token', async () => {
      const values = jest.fn().mockResolvedValue(undefined);
      db.insert.mockReturnValue({ values });

      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);
      usersService.verifyPassword.mockResolvedValue(true);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      await service.login({ email: 'a@b.c', password: 'secret123' });

      expect(db.insert).toHaveBeenCalledWith(authAccessTokens);
      expect(values).toHaveBeenCalledWith(
        expect.objectContaining({
          tokenableId: 1,
          type: 'refresh',
          hash: createHash('sha256').update('refresh.jwt').digest('hex'),
          abilities: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      );
    });

    it('throws UnauthorizedException for unknown email after dummy hash check', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(null);
      await expect(service.login({ email: 'a@b.c', password: 'x' })).rejects.toBeInstanceOf(
        AppHttpException,
      );
      expect(usersService.verifyPassword).toHaveBeenCalledTimes(1);
    });

    it('throws UnauthorizedException for wrong password', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);
      usersService.verifyPassword.mockResolvedValue(false);
      await expect(service.login({ email: 'a@b.c', password: 'wrong' })).rejects.toBeInstanceOf(
        AppHttpException,
      );
    });

    it('rejects password login cleanly with dummy hash check for OAuth-only accounts (password=null)', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue({ ...userRowFixture, password: null });
      usersService.verifyPassword.mockResolvedValue(false);

      const error = await service.login({ email: 'a@b.c', password: 'any-password' }).then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );

      expect(error).toBeInstanceOf(AppHttpException);
      expect(error?.getResponse()).toMatchObject({
        code: ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED,
      });
      expect(usersService.verifyPassword).toHaveBeenCalledTimes(1);
    });

    it('emails the owner of an OAuth-only account on password login attempt, and throttles repeats', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue({ ...userRowFixture, password: null });
      usersService.verifyPassword.mockResolvedValue(false);
      db.select.mockReturnValue({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            limit: jest.fn().mockResolvedValue([{ provider: 'microsoft' }]),
          }),
        }),
      });

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await expect(
          service.login({ email: 'a@b.c', password: 'any-password' }),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED }),
        });
      }
      await new Promise((resolve) => setImmediate(resolve));

      // Mismo límite que forgot-password: no sirve para inundar la bandeja del dueño.
      expect(mailService.sendOAuthOnlyPasswordAttempt).toHaveBeenCalledTimes(3);
      expect(mailService.sendOAuthOnlyPasswordAttempt).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'a@b.c', providerName: 'Microsoft' }),
      );
    });

    it('does not email anyone when the password of a normal account is wrong', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);
      usersService.verifyPassword.mockResolvedValue(false);

      await expect(service.login({ email: 'a@b.c', password: 'wrong' })).rejects.toBeInstanceOf(
        AppHttpException,
      );
      await new Promise((resolve) => setImmediate(resolve));

      expect(mailService.sendOAuthOnlyPasswordAttempt).not.toHaveBeenCalled();
    });

    it('blocks the login of an unverified account when the verification is required', async () => {
      verificationRequired = true;
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        emailVerifiedAt: null,
      });
      usersService.verifyPassword.mockResolvedValue(true);

      const error = await service.login({ email: 'a@b.c', password: 'secret123' }).then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );

      expect(error).toBeInstanceOf(AppHttpException);
      expect(error?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_EMAIL_NOT_VERIFIED });
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('allows the login of a verified account when the verification is required', async () => {
      verificationRequired = true;
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        emailVerifiedAt: new Date(),
      });
      usersService.verifyPassword.mockResolvedValue(true);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      const result = await service.login({ email: 'a@b.c', password: 'secret123' });

      expect(result.tokens?.accessToken).toBe('access.jwt');
    });

    it('allows the login of an unverified account when the verification is not required', async () => {
      verificationRequired = false;
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        emailVerifiedAt: null,
      });
      usersService.verifyPassword.mockResolvedValue(true);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      jwtService.signAsync.mockResolvedValueOnce('refresh.jwt').mockResolvedValueOnce('access.jwt');

      const result = await service.login({ email: 'a@b.c', password: 'secret123' });

      expect(result.tokens?.accessToken).toBe('access.jwt');
    });

    it('returns an MFA challenge instead of session tokens when mfaEnabled is true', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        mfaEnabled: true,
        tokenVersion: 4,
      });
      usersService.verifyPassword.mockResolvedValue(true);
      usersService.toPublic.mockReturnValue({ ...publicUserFixture, mfaEnabled: true });
      jwtService.signAsync.mockResolvedValueOnce('mfa.challenge.jwt');

      const result = await service.login({ email: 'a@b.c', password: 'secret123' });

      expect(result.tokens).toBeNull();
      expect(result.mfaRequired).toBe(true);
      expect(result.mfaChallengeToken).toBe('mfa.challenge.jwt');
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 1, type: 'mfa_challenge', tv: 4 }),
        expect.any(Object),
      );
      expect(db.insert).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('rejects a valid JWT that is not stored in the database', async () => {
      const limit = jest.fn().mockResolvedValue([]);
      const where = jest.fn().mockReturnValue({ limit });
      const from = jest.fn().mockReturnValue({ where });
      db.select.mockReturnValue({ from });

      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'a@b.c',
        type: 'refresh',
      });
      jwtService.signAsync
        .mockResolvedValueOnce('new.refresh.jwt')
        .mockResolvedValueOnce('new.access.jwt');

      await expect(service.refresh('valid.refresh.jwt')).rejects.toBeInstanceOf(AppHttpException);
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('revokes the stored refresh token and persists the replacement', async () => {
      const oldToken = 'valid.refresh.jwt';
      const activeToken = {
        id: 7,
        tokenableId: 1,
        type: 'refresh',
        hash: createHash('sha256').update(oldToken).digest('hex'),
        abilities: '["refresh"]',
        createdAt: new Date(),
        updatedAt: null,
        lastUsedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        deletedAt: null,
        name: null,
      };

      const limit = jest.fn().mockResolvedValue([activeToken]);
      const whereSelect = jest.fn().mockReturnValue({ limit });
      const from = jest.fn().mockReturnValue({ where: whereSelect });
      db.select.mockReturnValue({ from });

      const returning = jest.fn().mockResolvedValue([{ id: 7 }]);
      const whereUpdate = jest.fn().mockReturnValue({ returning });
      const set = jest.fn().mockReturnValue({ where: whereUpdate });
      db.update.mockReturnValue({ set });

      const values = jest.fn().mockResolvedValue(undefined);
      db.insert.mockReturnValue({ values });

      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'a@b.c',
        type: 'refresh',
      });
      jwtService.signAsync
        .mockResolvedValueOnce('new.refresh.jwt')
        .mockResolvedValueOnce('new.access.jwt');

      const result = await service.refresh(oldToken);

      expect(result.accessToken).toBe('new.access.jwt');
      expect(result.refreshToken).toBe('new.refresh.jwt');
      expect(result.refreshToken).not.toBe(oldToken);
      expect(db.update).toHaveBeenCalledWith(authAccessTokens);
      expect(set).toHaveBeenCalledWith(expect.objectContaining({ deletedAt: expect.any(Date) }));
      expect(whereUpdate).toHaveBeenCalled();
      expect(db.insert).toHaveBeenCalledWith(authAccessTokens);
      expect(values).toHaveBeenCalledWith(
        expect.objectContaining({
          tokenableId: 1,
          type: 'refresh',
          hash: createHash('sha256').update('new.refresh.jwt').digest('hex'),
        }),
      );
    });
  });

  describe('logout', () => {
    it('invalidates only the supplied refresh token for the current user', async () => {
      const where = jest.fn().mockResolvedValue(undefined);
      const set = jest.fn().mockReturnValue({ where });
      db.update.mockReturnValue({ set });
      const refreshToken = 'current.session.refresh.jwt';

      await service.logout(1, refreshToken);

      expect(db.update).toHaveBeenCalledWith(authAccessTokens);
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({
          deletedAt: expect.any(Date),
          updatedAt: expect.any(Date),
        }),
      );
      expect(where).toHaveBeenCalled();
      expect(jwtService.verifyAsync).not.toHaveBeenCalled();
    });

    it('invalidates all refresh tokens for the current user and increments tokenVersion', async () => {
      const where = jest.fn().mockResolvedValue(undefined);
      const set = jest.fn().mockReturnValue({ where });
      db.update.mockReturnValue({ set });

      await service.logoutAll(1);

      expect(db.update).toHaveBeenCalledWith(authAccessTokens);
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({
          deletedAt: expect.any(Date),
          updatedAt: expect.any(Date),
        }),
      );
      expect(where).toHaveBeenCalled();
      expect(usersService.incrementTokenVersion).toHaveBeenCalledWith(1);
    });
  });

  describe('sessions management', () => {
    it('lists active sessions sorted with isCurrent first', async () => {
      const older = new Date('2026-11-28T10:00:00Z');
      const newer = new Date('2026-11-30T10:00:00Z');
      const expires = new Date('2026-12-30T10:00:00Z');
      db.select.mockReturnValue({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([
            {
              id: 10,
              deviceLabel: 'Firefox en Linux',
              name: 'Firefox en Linux',
              ipAddress: '198.51.100.2',
              userAgent: 'Firefox/132.0',
              createdAt: newer,
              lastUsedAt: newer,
              expiresAt: expires,
            },
            {
              id: 5,
              deviceLabel: null,
              name: null,
              ipAddress: '203.0.113.5',
              userAgent: 'Chrome/131.0 Windows',
              createdAt: older,
              lastUsedAt: older,
              expiresAt: expires,
            },
          ]),
        }),
      });

      const res = await service.listSessions(1, 5);
      expect(res.sessions).toHaveLength(2);
      expect(res.sessions[0]).toMatchObject({
        id: 5,
        isCurrent: true,
        deviceLabel: 'Chrome en Windows',
      });
      expect(res.sessions[1]).toMatchObject({
        id: 10,
        isCurrent: false,
      });
    });

    it('revokes a specific session or throws RESOURCE_NOT_FOUND when not found', async () => {
      const returning = jest.fn();
      db.update.mockReturnValue({
        set: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({ returning }),
        }),
      });

      returning.mockResolvedValueOnce([{ id: 12 }]);
      const revoked = await service.revokeSession(1, 12, 5);
      expect(revoked).toEqual({ revoked: true, sessionId: 12, isCurrentSession: false });

      returning.mockResolvedValueOnce([]);
      const err = await service.revokeSession(1, 999, 5).then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );
      expect(err?.getResponse()).toMatchObject({ code: ErrorCode.RESOURCE_NOT_FOUND });
    });

    it('rejects refresh when tokenVersion does not match the current user version', async () => {
      const oldToken = 'stale.refresh.jwt';
      const activeToken = {
        id: 7,
        tokenableId: 1,
        type: 'refresh',
        hash: createHash('sha256').update(oldToken).digest('hex'),
        abilities: '["refresh"]',
        createdAt: new Date(),
        updatedAt: null,
        lastUsedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        deletedAt: null,
        name: null,
      };
      db.select.mockReturnValue({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({ limit: jest.fn().mockResolvedValue([activeToken]) }),
        }),
      });
      db.update.mockReturnValue({
        set: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({ returning: jest.fn().mockResolvedValue([{ id: 7 }]) }),
        }),
      });
      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'a@b.c',
        type: 'refresh',
        tv: 1,
      });
      usersService.findById.mockResolvedValue({ ...userRowFixture, tokenVersion: 2 });

      const err = await service.refresh(oldToken).then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );
      expect(err?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_TOKEN_INVALID });
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });
  });

  describe('me', () => {
    it('returns the public user view', async () => {
      usersService.findById.mockResolvedValue(userRowFixture);
      usersService.toPublic.mockReturnValue(publicUserFixture);
      const me = await service.me(1);
      expect(me.email).toBe('a@b.c');
    });

    it('throws UnauthorizedException if user no longer exists', async () => {
      usersService.findById.mockResolvedValue(null);
      await expect(service.me(1)).rejects.toBeInstanceOf(AppHttpException);
    });
  });

  describe('verifyEmail', () => {
    it('consumes the token, marks the account as verified and issues session tokens', async () => {
      const verifiedAt = new Date();
      emailTokenService.consume.mockResolvedValue({ userId: 7 });
      usersService.findById.mockResolvedValue({
        ...userRowFixture,
        id: 7,
        emailVerifiedAt: verifiedAt,
      });
      usersService.toPublic.mockReturnValue({
        ...publicUserFixture,
        id: 7,
        emailVerifiedAt: verifiedAt,
      });
      jwtService.signAsync
        .mockResolvedValueOnce('verify.refresh')
        .mockResolvedValueOnce('verify.access');

      const result = await service.verifyEmail('token-en-claro');

      expect(emailTokenService.consume).toHaveBeenCalledWith(
        'token-en-claro',
        'email_verification',
      );
      expect(usersService.markEmailVerified).toHaveBeenCalledWith(7);
      expect(usersService.findById).toHaveBeenCalledWith(7);
      expect(result.emailVerified).toBe(true);
      expect(result.user.id).toBe(7);
      expect(result.tokens.accessToken).toBe('verify.access');
      expect(result.tokens.refreshToken).toBe('verify.refresh');
      expect(authEventLogService.logAuthEvent).toHaveBeenCalledWith('user_login', 7);
    });

    it('rejects an invalid, expired or already used token', async () => {
      emailTokenService.consume.mockResolvedValue(null);

      const error = await service.verifyEmail('token-invalido').then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );

      expect(error).toBeInstanceOf(AppHttpException);
      expect(error?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_EMAIL_TOKEN_INVALID });
      expect(usersService.markEmailVerified).not.toHaveBeenCalled();
    });
  });

  describe('forgotPassword', () => {
    it('does not send password reset mail or issue a token for OAuth-only accounts', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        password: null,
      });

      const result = await service.forgotPassword('a@b.c');

      expect(result).toEqual({ emailSent: true });
      expect(emailTokenService.issue).not.toHaveBeenCalled();
      expect(mailService.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('sends the reset email to an existing account', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);

      const result = await service.forgotPassword('a@b.c');

      expect(emailTokenService.issue).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 1, type: 'password_reset' }),
      );
      expect(mailService.sendPasswordReset).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'a@b.c', token: 'token-en-claro' }),
      );
      expect(result.emailSent).toBe(true);
    });

    it('answers exactly the same for an unknown account and sends nothing', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(null);

      const result = await service.forgotPassword('nadie@example.com');

      expect(result).toEqual({ emailSent: true });
      expect(mailService.sendPasswordReset).not.toHaveBeenCalled();
      expect(emailTokenService.issue).not.toHaveBeenCalled();
    });

    it('still answers successfully when the email cannot be delivered', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);
      mailService.sendPasswordReset.mockRejectedValue(new Error('SMTP down'));

      const result = await service.forgotPassword('a@b.c');

      expect(result).toEqual({ emailSent: true });
    });

    it('stops sending emails once the request limit is reached', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(userRowFixture);

      for (let attempt = 0; attempt < 3; attempt += 1) {
        await service.forgotPassword('a@b.c');
      }
      expect(mailService.sendPasswordReset).toHaveBeenCalledTimes(3);

      const result = await service.forgotPassword('a@b.c');

      expect(result).toEqual({ emailSent: true });
      expect(mailService.sendPasswordReset).toHaveBeenCalledTimes(3);
    });
  });

  describe('resendVerification', () => {
    it('sends a new confirmation email while the account is unverified', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        emailVerifiedAt: null,
      });

      const result = await service.resendVerification('a@b.c');

      expect(mailService.sendAccountConfirmation).toHaveBeenCalledTimes(1);
      expect(result.emailSent).toBe(true);
    });

    it('sends nothing when the account is already verified', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue({
        ...userRowFixture,
        emailVerifiedAt: new Date(),
      });

      const result = await service.resendVerification('a@b.c');

      expect(mailService.sendAccountConfirmation).not.toHaveBeenCalled();
      expect(result.emailSent).toBe(true);
    });

    it('answers exactly the same for an unknown account', async () => {
      usersService.findByEmailInsensitive.mockResolvedValue(null);

      const result = await service.resendVerification('nadie@example.com');

      expect(result).toEqual({ emailSent: true });
      expect(mailService.sendAccountConfirmation).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('rejects password reset for an OAuth-only account', async () => {
      emailTokenService.consume.mockResolvedValue({ userId: 7 });
      usersService.findById.mockResolvedValue({
        ...userRowFixture,
        id: 7,
        password: null,
      });

      const error = await service.resetPassword('token', 'newSecret123').then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );

      expect(error).toBeInstanceOf(AppHttpException);
      expect(error?.getResponse()).toMatchObject({
        code: ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED,
      });
      expect(usersService.updatePassword).not.toHaveBeenCalled();
    });

    it('updates the password and revokes every active session', async () => {
      emailTokenService.consume.mockResolvedValue({ userId: 7 });
      usersService.findById.mockResolvedValue({
        ...userRowFixture,
        id: 7,
        password: 'hash',
      });
      const where = jest.fn().mockResolvedValue(undefined);
      const set = jest.fn().mockReturnValue({ where });
      db.update.mockReturnValue({ set });

      const result = await service.resetPassword('token-en-claro', 'newSecret123');

      expect(emailTokenService.consume).toHaveBeenCalledWith('token-en-claro', 'password_reset');
      expect(usersService.updatePassword).toHaveBeenCalledWith(7, 'newSecret123');
      expect(db.update).toHaveBeenCalledWith(authAccessTokens);
      expect(emailTokenService.revokeActive).toHaveBeenCalledWith(7, 'password_reset');
      expect(result.passwordUpdated).toBe(true);
    });

    it('rejects an invalid, expired or already used token', async () => {
      emailTokenService.consume.mockResolvedValue(null);

      const error = await service.resetPassword('token-invalido', 'newSecret123').then(
        () => null,
        (caught: unknown) => caught as AppHttpException,
      );

      expect(error).toBeInstanceOf(AppHttpException);
      expect(error?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_EMAIL_TOKEN_INVALID });
      expect(usersService.updatePassword).not.toHaveBeenCalled();
    });
  });
});
