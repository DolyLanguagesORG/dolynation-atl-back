// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports
const supertest: typeof import('supertest') = require('supertest');
import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../src/database/database.tokens';
import type { DrizzleDb } from '../src/database/database.module';
import { authRecoveryOtps, users } from '../src/database/drizzle/schema';
import { MailService } from '../src/modules/mail/mail.service';

class FakeMailService {
  readonly sent: { type: 'confirmation' | 'reset'; to: string; token: string; locale: string }[] =
    [];

  sendAccountConfirmation(input: {
    to: string;
    fullName: string | null;
    token: string;
    locale: string;
  }): Promise<void> {
    this.sent.push({
      type: 'confirmation',
      to: input.to,
      token: input.token,
      locale: input.locale,
    });
    return Promise.resolve();
  }

  sendPasswordReset(input: {
    to: string;
    fullName: string | null;
    token: string;
    locale: string;
  }): Promise<void> {
    this.sent.push({ type: 'reset', to: input.to, token: input.token, locale: input.locale });
    return Promise.resolve();
  }

  lastResetToken(): string | null {
    const resets = this.sent.filter((item) => item.type === 'reset');
    return resets.length > 0 ? (resets[resets.length - 1]?.token ?? null) : null;
  }
}

describe('Multi-channel password recovery (e2e)', () => {
  let app: INestApplication;
  let mail: FakeMailService;
  let db: DrizzleDb;

  const baseUrl = '/api/v1/auth';
  const uniqueEmail = (): string =>
    `recovery-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.API_PREFIX = 'api/v1';
    process.env.JWT_ACCESS_TTL = '5m';
    process.env.JWT_REFRESH_TTL = '30d';
    process.env.LOG_LEVEL = 'silent';
    process.env.EMAIL_VERIFICATION_REQUIRED = 'false';
    process.env.RECOVERY_PHONE_PROVIDER = 'mock';

    const { AppModule } = await import('../src/app.module');
    mail = new FakeMailService();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue(mail)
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
    db = moduleRef.get(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('recovers password through all 4 channels: email, security question, SMS and voice call', async () => {
    const email = uniqueEmail();
    const passwordV1 = 'RecoveryPass1!';
    const passwordV2 = 'RecoveryPass2!';
    const passwordV3 = 'RecoveryPass3!';
    const passwordV4 = 'RecoveryPass4!';
    const passwordV5 = 'RecoveryPass5!';

    const reg = await supertest(app.getHttpServer())
      .post(`${baseUrl}/register`)
      .send({ email, password: passwordV1, fullName: 'Multi Channel User', locale: 'es' })
      .expect(201);
    const token1 = String(reg.body.data.tokens.accessToken);
    const userId = Number(reg.body.data.user.id);

    // Estado inicial en perfil
    const initialStatus = await supertest(app.getHttpServer())
      .get(`${baseUrl}/recovery/status`)
      .set('Authorization', `Bearer ${token1}`)
      .expect(200);
    expect(initialStatus.body.data.hasLocalPassword).toBe(true);
    expect(initialStatus.body.data.securityQuestionConfigured).toBe(false);
    expect(initialStatus.body.data.phoneConfigured).toBe(false);
    expect(initialStatus.body.data.phoneChannelsAvailable).toBe(true);

    // 1) Configurar pregunta secreta (requiere contraseña actual)
    await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/security-question`)
      .set('Authorization', `Bearer ${token1}`)
      .send({
        questionKey: 'first_pet',
        answer: 'Firuláis',
        currentPassword: 'WrongPassword!',
      })
      .expect(401);

    const setQ = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/security-question`)
      .set('Authorization', `Bearer ${token1}`)
      .send({
        questionKey: 'first_pet',
        answer: 'Firuláis',
        currentPassword: passwordV1,
      })
      .expect(200);
    expect(setQ.body.data.securityQuestionConfigured).toBe(true);
    expect(setQ.body.data.securityQuestionKey).toBe('first_pet');

    // En BD se guarda hash Argon2id (nunca en claro)
    const [storedAfterQ] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    expect(storedAfterQ.securityAnswerHash).toMatch(/^\$argon2id\$/);

    // 2) Enrolar y verificar teléfono para SMS / Llamada (bloquea OTP tras 5 intentos fallidos)
    const enroll = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/start`)
      .set('Authorization', `Bearer ${token1}`)
      .send({
        phoneE164: '+525512345678',
        channel: 'sms',
        currentPassword: passwordV1,
      })
      .expect(200);
    expect(enroll.body.data.sent).toBe(true);
    expect(enroll.body.data.devCode).toMatch(/^\d{6}$/);

    for (let i = 0; i < 5; i++) {
      await supertest(app.getHttpServer())
        .post(`${baseUrl}/recovery/phone/confirm`)
        .set('Authorization', `Bearer ${token1}`)
        .send({ code: '000000' })
        .expect(401);
    }

    // Al agotar intentos, incluso el código previo queda bloqueado y debe solicitar uno nuevo
    await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/confirm`)
      .set('Authorization', `Bearer ${token1}`)
      .send({ code: String(enroll.body.data.devCode) })
      .expect(401);

    const enroll2 = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/start`)
      .set('Authorization', `Bearer ${token1}`)
      .send({
        phoneE164: '+525512345678',
        channel: 'voice',
        currentPassword: passwordV1,
      })
      .expect(200);
    const verifiedPhone = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/confirm`)
      .set('Authorization', `Bearer ${token1}`)
      .send({ code: String(enroll2.body.data.devCode) })
      .expect(200);
    expect(verifiedPhone.body.data.phoneConfigured).toBe(true);
    expect(verifiedPhone.body.data.maskedPhone).toBe('+52••••••5678');

    // Consulta pública de opciones habilitadas
    const options = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/options`)
      .send({ email })
      .expect(200);
    expect(options.body.data).toMatchObject({
      email: true,
      securityQuestion: true,
      securityQuestionKey: 'first_pet',
      sms: true,
      voice: true,
      maskedPhone: '+52••••••5678',
      phoneChannelsAvailable: true,
    });

    // CANAL A: Correo electrónico
    await supertest(app.getHttpServer())
      .post(`${baseUrl}/forgot-password`)
      .send({ email })
      .expect(200);
    const emailResetToken = mail.lastResetToken();
    expect(emailResetToken).toBeTruthy();
    await supertest(app.getHttpServer())
      .post(`${baseUrl}/reset-password`)
      .send({ token: emailResetToken, password: passwordV2 })
      .expect(200);

    // Token previo queda revocado por incremento de token_version
    await supertest(app.getHttpServer())
      .get(`${baseUrl}/me`)
      .set('Authorization', `Bearer ${token1}`)
      .expect(401);

    // CANAL B: Pregunta secreta (tolerante a acentos, mayúsculas y espacios)
    await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/security-question/verify`)
      .send({ email, answer: 'respuesta equivocada' })
      .expect(401);

    const qReset = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/security-question/verify`)
      .send({ email, answer: '  FIRULAIS  ' })
      .expect(200);
    expect(qReset.body.data.resetToken).toBeTruthy();

    await supertest(app.getHttpServer())
      .post(`${baseUrl}/reset-password`)
      .send({ token: String(qReset.body.data.resetToken), password: passwordV3 })
      .expect(200);

    // CANAL C: SMS OTP
    const smsReq = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/request`)
      .send({ email, channel: 'sms' })
      .expect(200);
    expect(smsReq.body.data.devCode).toMatch(/^\d{6}$/);

    const smsVerify = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/verify`)
      .send({ email, channel: 'sms', code: String(smsReq.body.data.devCode) })
      .expect(200);
    expect(smsVerify.body.data.resetToken).toBeTruthy();

    await supertest(app.getHttpServer())
      .post(`${baseUrl}/reset-password`)
      .send({ token: String(smsVerify.body.data.resetToken), password: passwordV4 })
      .expect(200);

    // CANAL D: Llamada telefónica (Voice) OTP
    const voiceReq = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/request`)
      .send({ email, channel: 'voice' })
      .expect(200);
    expect(voiceReq.body.data.devCode).toMatch(/^\d{6}$/);

    const voiceVerify = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/verify`)
      .send({ email, channel: 'voice', code: String(voiceReq.body.data.devCode) })
      .expect(200);
    expect(voiceVerify.body.data.resetToken).toBeTruthy();

    await supertest(app.getHttpServer())
      .post(`${baseUrl}/reset-password`)
      .send({ token: String(voiceVerify.body.data.resetToken), password: passwordV5 })
      .expect(200);

    // Verificar en BD que todos los OTPs se almacenan con hash SHA-256 (64 hex chars) y consumidos
    const otpRows = await db
      .select()
      .from(authRecoveryOtps)
      .where(eq(authRecoveryOtps.userId, userId));
    expect(otpRows.length).toBeGreaterThanOrEqual(4);
    for (const row of otpRows) {
      expect(row.codeHash).toMatch(/^[a-f0-9]{64}$/);
      expect(row.consumedAt).not.toBeNull();
    }

    // Login final exitoso con la quinta contraseña y remoción limpia de pregunta y teléfono
    const finalLogin = await supertest(app.getHttpServer())
      .post(`${baseUrl}/login`)
      .send({ email, password: passwordV5 })
      .expect(200);
    const finalToken = String(finalLogin.body.data.tokens.accessToken);

    const removedQ = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/security-question/remove`)
      .set('Authorization', `Bearer ${finalToken}`)
      .send({ currentPassword: passwordV5 })
      .expect(200);
    expect(removedQ.body.data.securityQuestionConfigured).toBe(false);

    const removedPhone = await supertest(app.getHttpServer())
      .post(`${baseUrl}/recovery/phone/remove`)
      .set('Authorization', `Bearer ${finalToken}`)
      .send({ currentPassword: passwordV5 })
      .expect(200);
    expect(removedPhone.body.data.phoneConfigured).toBe(false);
  });
});
