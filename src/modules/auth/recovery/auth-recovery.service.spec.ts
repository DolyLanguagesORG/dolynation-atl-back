import * as argon2 from 'argon2';
import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type { AppConfigService } from '../../../config/env.config';
import type { DrizzleDb } from '../../../database/database.module';
import type { UsersService, UserWithRole } from '../../users/users.service';
import type { AuthEmailTokenService } from '../auth-email-token.service';
import { AuthRecoveryService } from './auth-recovery.service';
import { MockPhoneRecoveryProvider } from './mock-phone-recovery.provider';

function buildUser(overrides: Partial<UserWithRole> = {}): UserWithRole {
  return {
    id: 7,
    email: 'student@dolynation.test',
    fullName: 'Estudiante Prueba',
    password: '$argon2id$dummy-password-hash',
    roleId: 1,
    role: 'student',
    subscriptionTier: 'dolly',
    stripeCustomerId: null,
    currentStreak: 0,
    lastStreakDate: null,
    emailVerifiedAt: new Date(),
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
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

describe('AuthRecoveryService', () => {
  const createHarness = (options?: {
    nodeEnv?: 'development' | 'production' | 'test';
    providerMode?: 'mock' | 'disabled';
  }) => {
    const updates: unknown[] = [];
    const inserts: unknown[] = [];
    const selectQueue: unknown[][] = [];

    const updateMock = jest.fn().mockImplementation(() => ({
      set: jest.fn().mockImplementation((payload: unknown) => {
        updates.push(payload);
        return {
          where: jest.fn().mockImplementation(() => ({
            returning: jest.fn().mockResolvedValue([{ id: 101, targetPhoneE164: '+525512345678' }]),
          })),
        };
      }),
    }));

    const db = {
      update: updateMock,
      insert: jest.fn().mockImplementation(() => ({
        values: jest.fn().mockImplementation((payload: unknown) => {
          inserts.push(payload);
          return Promise.resolve([]);
        }),
      })),
      select: jest.fn().mockImplementation(() => ({
        from: jest.fn().mockImplementation(() => ({
          where: jest.fn().mockImplementation(() => ({
            orderBy: jest.fn().mockImplementation(() => ({
              limit: jest.fn().mockImplementation(() => Promise.resolve(selectQueue.shift() ?? [])),
            })),
          })),
        })),
      })),
    } as unknown as DrizzleDb;

    const users = {
      findById: jest.fn(),
      findByEmailInsensitive: jest.fn(),
      verifyPassword: jest.fn(),
    } as unknown as jest.Mocked<
      Pick<UsersService, 'findById' | 'findByEmailInsensitive' | 'verifyPassword'>
    >;

    const emailTokens = {
      issue: jest.fn().mockResolvedValue('issued-reset-token-abc'),
    } as unknown as jest.Mocked<Pick<AuthEmailTokenService, 'issue'>>;

    const config = {
      nodeEnv: options?.nodeEnv ?? 'development',
    } as AppConfigService;

    const provider = new MockPhoneRecoveryProvider(options?.providerMode ?? 'mock');
    const service = new AuthRecoveryService(
      db,
      users as unknown as UsersService,
      emailTokens as unknown as AuthEmailTokenService,
      config,
      provider,
    );

    return { service, db, users, emailTokens, provider, selectQueue, updates, inserts, updateMock };
  };

  it('oculta devCode cuando nodeEnv es production aunque el proveedor sea mock', async () => {
    const h = createHarness({ nodeEnv: 'production', providerMode: 'mock' });
    const user = buildUser({ phoneE164: '+525512345678', phoneVerifiedAt: new Date() });
    h.users.findByEmailInsensitive.mockResolvedValue(user);

    const res = await h.service.requestPhoneRecoveryCode(user.email, 'sms');
    expect(res.sent).toBe(true);
    expect(res.channel).toBe('sms');
    expect(res.maskedPhone).toBe('+52••••••5678');
    expect(res.devCode).toBeUndefined();
    expect(h.provider.sent).toHaveLength(1);
  });

  it('devuelve devCode en development/test con mock y rechaza canal cuando phoneProvider=disabled', async () => {
    const hDev = createHarness({ nodeEnv: 'development', providerMode: 'mock' });
    const user = buildUser();
    hDev.users.findById.mockResolvedValue(user);
    hDev.users.verifyPassword.mockResolvedValue(true);

    const enroll = await hDev.service.startPhoneEnrollment(user.id, {
      phoneE164: '+525512345678',
      channel: 'voice',
      currentPassword: 'Secret123!',
    });
    expect(enroll.sent).toBe(true);
    expect(enroll.channel).toBe('voice');
    expect(enroll.devCode).toMatch(/^\d{6}$/);

    const hDisabled = createHarness({ nodeEnv: 'development', providerMode: 'disabled' });
    hDisabled.users.findById.mockResolvedValue(user);
    hDisabled.users.verifyPassword.mockResolvedValue(true);

    const disabledErr = await hDisabled.service
      .startPhoneEnrollment(user.id, {
        phoneE164: '+525512345678',
        channel: 'sms',
        currentPassword: 'Secret123!',
      })
      .then(
        () => null,
        (err: unknown) => err as AppHttpException,
      );
    expect(disabledErr).toBeInstanceOf(AppHttpException);
    expect(disabledErr?.getResponse()).toMatchObject({
      code: ErrorCode.AUTH_RECOVERY_CHANNEL_UNAVAILABLE,
    });
  });

  it('valida la respuesta secreta normalizada y rechaza respuestas incorrectas', async () => {
    const h = createHarness();
    const answerHash = await argon2.hash('perro firulais', { type: argon2.argon2id });
    const user = buildUser({
      securityQuestion: 'first_pet',
      securityAnswerHash: answerHash,
      securityQuestionUpdatedAt: new Date(),
    });
    h.users.findByEmailInsensitive.mockResolvedValue(user);

    const ok = await h.service.verifySecurityQuestion(user.email, '  PERRO   Firuláis ');
    expect(ok.resetToken).toBe('issued-reset-token-abc');
    expect(ok.expiresInMinutes).toBe(15);

    const invalidAnswerErr = await h.service.verifySecurityQuestion(user.email, 'incorrecta').then(
      () => null,
      (err: unknown) => err as AppHttpException,
    );
    expect(invalidAnswerErr).toBeInstanceOf(AppHttpException);
    expect(invalidAnswerErr?.getResponse()).toMatchObject({
      code: ErrorCode.AUTH_RECOVERY_INVALID_ANSWER,
    });

    h.users.findByEmailInsensitive.mockResolvedValue(null);
    await expect(
      h.service.verifySecurityQuestion('missing@dolynation.test', 'perro firulais'),
    ).rejects.toBeInstanceOf(AppHttpException);
  });

  it('bloquea cuentas solo-OAuth al intentar configurar pregunta secreta', async () => {
    const h = createHarness();
    h.users.findById.mockResolvedValue(buildUser({ password: null }));

    const oauthErr = await h.service
      .setSecurityQuestion(7, {
        questionKey: 'first_pet',
        answer: 'Luna',
        currentPassword: 'any',
      })
      .then(
        () => null,
        (err: unknown) => err as AppHttpException,
      );
    expect(oauthErr).toBeInstanceOf(AppHttpException);
    expect(oauthErr?.getResponse()).toMatchObject({
      code: ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED,
    });
  });

  it('bloquea cuentas solo-OAuth al intentar confirmar un teléfono de recuperación', async () => {
    const h = createHarness();
    h.users.findById.mockResolvedValue(buildUser({ password: null }));

    const oauthErr = await h.service.confirmPhoneEnrollment(7, '123456').then(
      () => null,
      (err: unknown) => err as AppHttpException,
    );
    expect(oauthErr).toBeInstanceOf(AppHttpException);
    expect(oauthErr?.getResponse()).toMatchObject({
      code: ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED,
    });
    expect(h.updateMock).not.toHaveBeenCalled();
  });
});
