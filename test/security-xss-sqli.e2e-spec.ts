// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports
const supertest: typeof import('supertest') = require('supertest');
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import helmet from 'helmet';
import type { DrizzleDb } from '../src/database/database.module';
import { DRIZZLE } from '../src/database/database.tokens';
import { authAccessTokens, readings, users } from '../src/database/drizzle/schema';
import { MailService } from '../src/modules/mail/mail.service';

jest.setTimeout(25_000);

const SQL_ERROR_PATTERNS = [
  /syntax error at or near/i,
  /unterminated quoted string/i,
  /pg_[a-z_]+/i,
  /relation\s+"[^"]+"\s+does not exist/i,
  /invalid input syntax for type/i,
  /SELECT\s+[^\n]+\s+FROM\s+users/i,
];

function assertNoSqlErrorLeakage(payloadText: string): void {
  for (const pattern of SQL_ERROR_PATTERNS) {
    expect(payloadText).not.toMatch(pattern);
  }
}

describe('Active security hardening: SQLi, XSS, Helmet headers, mass-assignment & payload limits (e2e)', () => {
  let app: NestExpressApplication;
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
    process.env.CATEGORY_MODERATION_ENABLED = 'true';
    process.env.CATEGORY_MODERATION_AI_ENABLED = 'false';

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

    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
      bodyParser: false,
    });
    app.useBodyParser('json', { limit: '256kb' });
    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: {
            defaultSrc: ["'self'"],
            baseUri: ["'self'"],
            fontSrc: ["'self'", 'https:', 'data:'],
            formAction: ["'self'"],
            frameAncestors: ["'self'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            objectSrc: ["'none'"],
            scriptSrc: ["'self'", 'https://cdn.jsdelivr.net', "'unsafe-inline'"],
            scriptSrcAttr: ["'none'"],
            styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
            upgradeInsecureRequests: [],
          },
        },
        crossOriginEmbedderPolicy: false,
      }),
    );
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

  async function registerSubscribedStudent(suffix: string): Promise<{
    userId: number;
    email: string;
    accessToken: string;
  }> {
    const email = `sec-${suffix}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const password = 'SecurePassword123!';

    const regRes = await supertest(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'Security Probe Student' })
      .expect(201);

    const regBody = regRes.body as {
      data: {
        user: { id: number };
        tokens: { accessToken: string };
      };
    };

    const accessToken = regBody.data.tokens.accessToken;
    const userId = regBody.data.user.id;

    await supertest(app.getHttpServer())
      .post('/api/v1/user/subscription')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ tier: 'dolly' })
      .expect(201);

    return { userId, email, accessToken };
  }

  it('blocks SQL injection payloads on POST /api/v1/auth/login without issuing tokens or leaking SQL errors', async () => {
    const { email } = await registerSubscribedStudent('sqli-login');

    const sqliAttempts: Array<{ email: string; password: string }> = [
      { email: "' OR '1'='1", password: "' OR '1'='1" },
      { email: "admin' --", password: 'anything' },
      {
        email: "' UNION SELECT id, email, password_hash FROM users --",
        password: 'pw',
      },
      { email, password: "' OR '1'='1" },
      { email, password: "'; DROP TABLE users;--" },
    ];

    for (const attempt of sqliAttempts) {
      const res = await supertest(app.getHttpServer()).post('/api/v1/auth/login').send(attempt);

      expect([400, 401]).toContain(res.status);
      const rawBody = JSON.stringify(res.body);
      expect(rawBody).not.toContain('accessToken');
      expect(rawBody).not.toContain('refreshToken');
      assertNoSqlErrorLeakage(rawBody);
    }
  });

  it('neutralizes SQL injection payloads across profile, readings, glossary, and friend queries while preserving table integrity', async () => {
    const { userId, accessToken } = await registerSubscribedStudent('sqli-ops');
    const sqliName = "Robert'); DROP TABLE users;--";

    const patchRes = await supertest(app.getHttpServer())
      .patch('/api/v1/user/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ fullName: sqliName })
      .expect(200);

    const patchBody = patchRes.body as { data: { fullName: string } };
    expect(patchBody.data.fullName).toBe(sqliName);

    const profileRes = await supertest(app.getHttpServer())
      .get('/api/v1/user/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const profileBody = profileRes.body as { data: { fullName: string } };
    expect(profileBody.data.fullName).toBe(sqliName);

    const sqliReads = [
      supertest(app.getHttpServer())
        .get('/api/v1/readings/completed')
        .set('Authorization', `Bearer ${accessToken}`),
      supertest(app.getHttpServer())
        .get('/api/v1/readings/glossary')
        .query({ search: "'; DROP TABLE readings;--" })
        .set('Authorization', `Bearer ${accessToken}`),
      supertest(app.getHttpServer())
        .get('/api/v1/readings/1%20OR%201=1')
        .set('Authorization', `Bearer ${accessToken}`),
      supertest(app.getHttpServer())
        .post('/api/v1/friends/requests/by-email')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ email: "' OR 1=1 --" }),
    ];

    const responses = await Promise.all(sqliReads);
    for (const res of responses) {
      expect(res.status).toBeLessThan(500);
      assertNoSqlErrorLeakage(JSON.stringify(res.body));
    }

    // Confirm tables remain intact via Drizzle after all SQLi probes
    const [existingUser] = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(eq(users.id, userId));
    expect(existingUser?.id).toBe(userId);
    expect(existingUser?.fullName).toBe(sqliName);

    const activeTokens = await db
      .select({ id: authAccessTokens.id })
      .from(authAccessTokens)
      .where(eq(authAccessTokens.tokenableId, userId));
    expect(activeTokens.length).toBeGreaterThan(0);

    await db.select({ id: readings.id }).from(readings).limit(1);
  });

  it('enforces Helmet security headers and serves active XSS payloads safely as JSON (never text/html)', async () => {
    const { accessToken } = await registerSubscribedStudent('xss');

    const healthRes = await supertest(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    const csp = String(healthRes.headers['content-security-policy'] ?? '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['x-frame-options']).toBe('SAMEORIGIN');

    const xssVectors = ["<script>alert('xss')</script>", '<img src=x onerror=alert(1)>'];

    for (const vector of xssVectors) {
      const profileRes = await supertest(app.getHttpServer())
        .patch('/api/v1/user/profile')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ fullName: vector });
      expect(profileRes.status).toBe(200);
      expect(String(profileRes.headers['content-type'] ?? '')).toMatch(/application\/json/i);
      expect(profileRes.headers['x-content-type-options']).toBe('nosniff');

      const categoryRes = await supertest(app.getHttpServer())
        .post('/api/v1/settings/categories/validate')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ category: vector });
      expect(categoryRes.status).toBe(400);
      const catBody = categoryRes.body as { error?: { code?: string } };
      expect(catBody.error?.code).toBe('CATEGORY_MODERATION_REJECTED');
      expect(String(categoryRes.headers['content-type'] ?? '')).toMatch(/application\/json/i);
      expect(categoryRes.headers['x-content-type-options']).toBe('nosniff');
    }

    const reflectedProbe = await supertest(app.getHttpServer()).get(
      '/api/v1/%3Cscript%3Ealert(1)%3C/script%3E',
    );
    expect(reflectedProbe.status).toBe(404);
    expect(String(reflectedProbe.headers['content-type'] ?? '')).toMatch(/application\/json/i);
    expect(String(reflectedProbe.headers['content-type'] ?? '')).not.toMatch(/text\/html/i);
    expect(reflectedProbe.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects mass-assignment fields with 400 and oversized JSON payloads (>256kb) with 413', async () => {
    const { accessToken } = await registerSubscribedStudent('hardening');

    const registerPrivilegeRes = await supertest(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: `priv-${Date.now()}@example.com`,
        password: 'SecurePassword123!',
        fullName: 'Privilege Escalation Probe',
        role: 'admin',
      })
      .expect(400);
    const registerPrivBody = registerPrivilegeRes.body as { error?: { code?: string } };
    expect(registerPrivBody.error?.code).toBe('VALIDATION_ERROR');

    const profilePrivilegeRes = await supertest(app.getHttpServer())
      .patch('/api/v1/user/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        fullName: 'Legit Name',
        role: 'admin',
        subscriptionTier: 'dolly_pro',
      })
      .expect(400);
    const profilePrivBody = profilePrivilegeRes.body as { error?: { code?: string } };
    expect(profilePrivBody.error?.code).toBe('VALIDATION_ERROR');

    const oversizedString = 'A'.repeat(300 * 1024);
    await supertest(app.getHttpServer())
      .patch('/api/v1/user/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ fullName: oversizedString })
      .expect(413);
  });
});
