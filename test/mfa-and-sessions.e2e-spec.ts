// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports
const supertest: typeof import('supertest') = require('supertest');
import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '../src/database/database.module';
import { DRIZZLE } from '../src/database/database.tokens';
import { users } from '../src/database/drizzle/schema';
import { generateTotpCode } from '../src/modules/auth/mfa/totp.util';
import { MailService } from '../src/modules/mail/mail.service';

jest.setTimeout(20_000);

describe('MFA (TOTP + backup codes) & per-device sessions (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDb;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.API_PREFIX = 'api/v1';
    process.env.JWT_ACCESS_TTL = '5m';
    process.env.JWT_REFRESH_TTL = '30d';
    process.env.LOG_LEVEL = 'silent';
    process.env.EMAIL_VERIFICATION_REQUIRED = 'false';
    process.env.ACCESS_REQUESTS_ENABLED = 'false';
    process.env.CAPTCHA_PROVIDER = 'disabled';
    process.env.IP_RATE_LIMIT_ENABLED = 'false';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({
        sendAccountConfirmation: () => Promise.resolve(),
        sendPasswordReset: () => Promise.resolve(),
      })
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    db = app.get<DrizzleDb>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists multi-device sessions, revokes individual remote sessions immediately, and invalidates all via logout-all', async () => {
    const email = `sessions-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const password = 'secure-pass-123';
    const desktopUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
    const mobileUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';

    const reg = await supertest(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('User-Agent', desktopUa)
      .set('x-real-ip', '203.0.113.10')
      .send({ email, password, fullName: 'Multi Session User' })
      .expect(201);
    const desktopTokens = reg.body.data.tokens as {
      accessToken: string;
      refreshToken: string;
    };

    await supertest(app.getHttpServer())
      .post('/api/v1/user/subscription')
      .set('Authorization', `Bearer ${desktopTokens.accessToken}`)
      .send({ tier: 'dolly' })
      .expect(201);

    const mobileLogin = await supertest(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', mobileUa)
      .set('x-real-ip', '198.51.100.42')
      .send({ email, password })
      .expect(200);
    const mobileTokens = mobileLogin.body.data.tokens as {
      accessToken: string;
      refreshToken: string;
    };

    const sessionsRes = await supertest(app.getHttpServer())
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${desktopTokens.accessToken}`)
      .expect(200);
    const sessions = sessionsRes.body.data.sessions as Array<{
      id: number;
      deviceLabel: string;
      ipAddress: string | null;
      isCurrent: boolean;
    }>;

    expect(sessions).toHaveLength(2);
    const currentSession = sessions.find((s) => s.isCurrent);
    const remoteSession = sessions.find((s) => !s.isCurrent);
    expect(currentSession?.deviceLabel).toBe('Chrome en Windows');
    expect(remoteSession?.deviceLabel).toBe('Safari en iPhone');
    expect(remoteSession?.ipAddress).toBe('198.51.100.42');

    // Another user cannot revoke this user's session (anti-IDOR -> 404)
    const otherReg = await supertest(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: `other-sessions-${Date.now()}@example.com`,
        password,
        fullName: 'Other User',
      })
      .expect(201);
    await supertest(app.getHttpServer())
      .delete(`/api/v1/auth/sessions/${remoteSession!.id}`)
      .set('Authorization', `Bearer ${otherReg.body.data.tokens.accessToken as string}`)
      .expect(404);

    // Owner revokes remote mobile session
    const revokeRes = await supertest(app.getHttpServer())
      .delete(`/api/v1/auth/sessions/${remoteSession!.id}`)
      .set('Authorization', `Bearer ${desktopTokens.accessToken}`)
      .expect(200);
    expect(revokeRes.body.data).toEqual({
      revoked: true,
      sessionId: remoteSession!.id,
      isCurrentSession: false,
    });

    // Remote mobile access AND refresh tokens are immediately rejected
    await supertest(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${mobileTokens.accessToken}`)
      .expect(401);
    await supertest(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: mobileTokens.refreshToken })
      .expect(401);

    // Desktop session continues operating normally
    const afterRevokeList = await supertest(app.getHttpServer())
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${desktopTokens.accessToken}`)
      .expect(200);
    expect(afterRevokeList.body.data.sessions).toHaveLength(1);

    // Re-login mobile, then trigger logout-all from desktop -> immediate 401 everywhere
    const mobileLogin2 = await supertest(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', mobileUa)
      .send({ email, password })
      .expect(200);
    const mobile2Access = mobileLogin2.body.data.tokens.accessToken as string;

    await supertest(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${desktopTokens.accessToken}`)
      .expect(200);

    await supertest(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${mobile2Access}`)
      .expect(401);
    await supertest(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${desktopTokens.accessToken}`)
      .expect(401);
  });

  it('completes full MFA TOTP lifecycle: setup, confirm, challenge login, TOTP verify, single-use backup code, regenerate, and disable', async () => {
    const email = `mfa-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const password = 'secure-pass-123';

    const reg = await supertest(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'MFA E2E User' })
      .expect(201);
    const userId = reg.body.data.user.id as number;
    const accessToken = reg.body.data.tokens.accessToken as string;

    await supertest(app.getHttpServer())
      .post('/api/v1/user/subscription')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ tier: 'dolly' })
      .expect(201);

    const statusBefore = await supertest(app.getHttpServer())
      .get('/api/v1/auth/mfa/status')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(statusBefore.body.data).toEqual({
      enabled: false,
      enabledAt: null,
      backupCodesRemaining: 0,
    });

    const confirmWithoutSetup = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code: '123456' })
      .expect(400);
    expect(confirmWithoutSetup.body.error.code).toBe('AUTH_MFA_SETUP_REQUIRED');

    const setupRes = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const { secret, otpauthUrl, issuer } = setupRes.body.data as {
      secret: string;
      otpauthUrl: string;
      issuer: string;
    };
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(otpauthUrl).toContain('otpauth://totp/');
    expect(issuer).toBe('DolyNation');

    // Secret must be encrypted at rest in PostgreSQL, never stored in plaintext
    const dbUsers = await db
      .select({ mfaSecretEncrypted: users.mfaSecretEncrypted })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const dbUser = dbUsers.at(0);
    expect(dbUser?.mfaSecretEncrypted).toBeTruthy();
    expect(dbUser?.mfaSecretEncrypted).not.toBe(secret);
    expect(dbUser?.mfaSecretEncrypted?.startsWith('v1:')).toBe(true);

    // Wrong code fails confirmation
    const badConfirm = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code: '000000' })
      .expect(401);
    expect(badConfirm.body.error.code).toBe('AUTH_MFA_INVALID_CODE');

    // Valid TOTP confirms MFA and returns 8 backup codes
    const confirmRes = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code: generateTotpCode(secret) })
      .expect(200);
    expect(confirmRes.body.data.enabled).toBe(true);
    const backupCodes = confirmRes.body.data.backupCodes as string[];
    expect(backupCodes).toHaveLength(8);

    const meRes = await supertest(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(meRes.body.data.mfaEnabled).toBe(true);

    // Password login now issues MFA challenge without tokens
    const challengeLogin = await supertest(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    expect(challengeLogin.body.data.tokens).toBeNull();
    expect(challengeLogin.body.data.mfaRequired).toBe(true);
    const challengeToken = challengeLogin.body.data.mfaChallengeToken as string;
    expect(challengeToken).toBeTruthy();

    // Invalid code rejected on challenge verify
    const badChallenge = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .send({ challengeToken, code: '000000' })
      .expect(401);
    expect(badChallenge.body.error.code).toBe('AUTH_MFA_INVALID_CODE');

    // Valid TOTP completes challenge and issues tokens
    const verifiedTotp = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .send({ challengeToken, code: generateTotpCode(secret) })
      .expect(200);
    expect(verifiedTotp.body.data.mfaRequired).toBe(false);
    expect(verifiedTotp.body.data.tokens.accessToken).toBeTruthy();
    const mfaAccessToken = verifiedTotp.body.data.tokens.accessToken as string;

    await supertest(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${mfaAccessToken}`)
      .expect(200);

    // Backup code works once, decrements remaining count, and cannot be reused
    const login2 = await supertest(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const verifyBackup = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .send({
        challengeToken: login2.body.data.mfaChallengeToken as string,
        code: backupCodes[0],
      })
      .expect(200);
    expect(verifyBackup.body.data.tokens.accessToken).toBeTruthy();

    const statusAfterBackup = await supertest(app.getHttpServer())
      .get('/api/v1/auth/mfa/status')
      .set('Authorization', `Bearer ${mfaAccessToken}`)
      .expect(200);
    expect(statusAfterBackup.body.data.backupCodesRemaining).toBe(7);

    const login3 = await supertest(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .send({
        challengeToken: login3.body.data.mfaChallengeToken as string,
        code: backupCodes[0],
      })
      .expect(401);

    // Regenerate backup codes restores 8 fresh codes
    const regenRes = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/backup-codes/regenerate')
      .set('Authorization', `Bearer ${mfaAccessToken}`)
      .send({ code: generateTotpCode(secret) })
      .expect(200);
    expect(regenRes.body.data.backupCodes).toHaveLength(8);

    // Disable requires valid password + TOTP
    await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/disable')
      .set('Authorization', `Bearer ${mfaAccessToken}`)
      .send({ code: generateTotpCode(secret), password: 'wrong-password' })
      .expect(401);

    const disabledRes = await supertest(app.getHttpServer())
      .post('/api/v1/auth/mfa/disable')
      .set('Authorization', `Bearer ${mfaAccessToken}`)
      .send({ code: generateTotpCode(secret), password })
      .expect(200);
    expect(disabledRes.body.data.enabled).toBe(false);

    // Subsequent login returns direct session tokens without MFA challenge
    const directLogin = await supertest(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    expect(directLogin.body.data.mfaRequired).toBe(false);
    expect(directLogin.body.data.tokens.accessToken).toBeTruthy();
  });
});
