/**
 * E2E de la caché de lecturas por hash de parámetros (RNF-04 / back#9).
 *
 * Comprueba, contra PostgreSQL de verdad, que pedir dos veces una lectura con
 * los mismos parámetros **no** vuelve a llamar a la IA: la segunda petición
 * devuelve la lectura que ya existe.
 *
 * La caché va activada en este archivo (`READING_CACHE_ENABLED=true`). En el
 * resto de las pruebas end-to-end sigue apagada (que es lo de fábrica): así los
 * flujos que dependen de crear varias lecturas iguales (el tope de 3
 * pendientes, la cuota diaria) siguen siendo los de siempre.
 */
import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import supertest from 'supertest';
import { DRIZZLE } from '../src/database/database.tokens';
import type { DrizzleDb } from '../src/database/database.module';
import { moderatedCategories, readings, users } from '../src/database/drizzle/schema';
import { canonicalCategoryKey } from '../src/modules/moderation/category-normalizer';
import { AIProviderFactory } from '../src/modules/ia/providers/ai-provider.factory';
import type { ChatMessage } from '../src/modules/ia/providers/ai-provider.interface';
import { GoogleDecisionsService } from '../src/modules/ia/decisions/google-decisions.service';
import { MailService } from '../src/modules/mail/mail.service';

jest.setTimeout(60_000);

const CATEGORY = 'arquitectura de software';

describe('Caché de lecturas por hash de parámetros (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDb;
  const readingCalls: string[] = [];
  const createdUserIds: number[] = [];
  const createdCategoryKeys = new Set<string>();

  const uniqueEmail = (tag: string): string =>
    `qa-cache-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

  const registerUser = async (tag: string) => {
    const email = uniqueEmail(tag);
    const res = await supertest(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password: 'QaPassword123!', fullName: `QA ${tag}` })
      .expect(201);
    const created = res.body.data.user as { id: number };
    createdUserIds.push(created.id);
    const tokens = res.body.data.tokens as { accessToken: string };
    await supertest(app.getHttpServer())
      .post('/api/v1/user/subscription')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ tier: 'dolly_pro' })
      .expect(201);
    await supertest(app.getHttpServer())
      .put('/api/v1/settings/languages')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ languages: ['en'] })
      .expect(200);
    await supertest(app.getHttpServer())
      .put('/api/v1/settings/categories')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ categories: [CATEGORY, 'history', 'technology'] })
      .expect(200);
    createdCategoryKeys.add(canonicalCategoryKey(CATEGORY));
    createdCategoryKeys.add(canonicalCategoryKey('history'));
    createdCategoryKeys.add(canonicalCategoryKey('technology'));
    return { tokens, auth: `Bearer ${tokens.accessToken}` };
  };

  const generate = async (
    auth: string,
    body: Record<string, unknown> = {},
  ): Promise<{ id: number; title: string }> => {
    const res = await supertest(app.getHttpServer())
      .post('/api/v1/readings')
      .set('Authorization', auth)
      .send({
        category: CATEGORY,
        language: 'en',
        difficulty: 'medium',
        size: 'short',
        ...body,
      })
      .expect(201);
    return res.body.data as { id: number; title: string };
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.API_PREFIX = 'api/v1';
    process.env.JWT_ACCESS_TTL = '5m';
    process.env.JWT_REFRESH_TTL = '30d';
    process.env.LOG_LEVEL = 'silent';
    process.env.EMAIL_VERIFICATION_REQUIRED = 'false';
    process.env.ACCESS_REQUESTS_ENABLED = 'false';
    process.env.BILLING_PROVIDER = 'manual';
    process.env.CATEGORY_MODERATION_ENABLED = 'true';
    process.env.CATEGORY_MODERATION_AI_ENABLED = 'true';
    process.env.CATEGORY_MODERATION_AI_PROVIDER = 'minimax';
    process.env.AI_DEFAULT_PROVIDER = 'minimax';
    process.env.MINIMAX_API_KEY = 'test-key';
    process.env.OPENAI_API_KEY = '';
    // La caché de lecturas, activada solo para este archivo.
    process.env.READING_CACHE_ENABLED = 'true';
    process.env.READING_CACHE_TTL_SECONDS = '3600';

    const aiStub = {
      getFullResponse: jest.fn((messages: ChatMessage[]): Promise<string> => {
        const systemPrompt = messages.find((m) => m.role === 'system')?.content ?? '';

        if (systemPrompt.includes('You moderate user-requested reading categories')) {
          const rawJson = messages
            .find((m) => m.role === 'user')
            ?.content.replace(/^Categories:\s*/i, '')
            .trim();
          const list = JSON.parse(rawJson ?? '[]') as string[];
          return Promise.resolve(
            JSON.stringify({
              results: list.map((category) => ({ category, allowed: true, reason: 'ok' })),
            }),
          );
        }

        if (systemPrompt.includes('"subtopic"') && systemPrompt.includes('"keyConcepts"')) {
          return Promise.resolve(
            JSON.stringify({
              subtopic: 'Fundamentos y arquitectura',
              perspective: 'process and vocabulary analysis',
              uniqueFocusElement: 'how terminology structures the discipline',
              keyConcepts: ['concept-1', 'concept-2', 'concept-3'],
            }),
          );
        }

        if (systemPrompt.includes('"title"') && systemPrompt.includes('"content"')) {
          readingCalls.push(systemPrompt);
          return Promise.resolve(
            JSON.stringify({
              title: 'Principios de la arquitectura de software',
              description: 'Un texto expositivo sobre los fundamentos de la disciplina.',
              content:
                'La arquitectura de software organiza los componentes de un sistema y sus responsabilidades. ' +
                'Sus fundamentos incluyen los patrones de diseño, la separación de responsabilidades y la ' +
                'evolución incremental de las bases de código.',
              category: CATEGORY,
              difficulty: 'medium',
            }),
          );
        }

        return Promise.resolve('{}');
      }),
    };

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AIProviderFactory)
      .useValue(aiStub)
      .overrideProvider(GoogleDecisionsService)
      .useValue({ isConfigured: () => false })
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
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    if (createdCategoryKeys.size > 0) {
      await db
        .delete(moderatedCategories)
        .where(inArray(moderatedCategories.canonicalKey, Array.from(createdCategoryKeys)));
    }
    await app.close();
    delete process.env.READING_CACHE_ENABLED;
    delete process.env.READING_CACHE_TTL_SECONDS;
  });

  it('la misma combinación de parámetros devuelve la lectura existente sin llamar a la IA', async () => {
    const { auth } = await registerUser('hit');
    const callsBefore = readingCalls.length;

    const first = await generate(auth);
    expect(readingCalls.length).toBe(callsBefore + 1);

    const second = await generate(auth);

    // Misma lectura (mismo id) y **ninguna** llamada nueva a la IA.
    expect(second.id).toBe(first.id);
    expect(second.title).toBe(first.title);
    expect(readingCalls.length).toBe(callsBefore + 1);
  });

  it('la lectura guardada queda con su prompt_hash (para poder reutilizarla)', async () => {
    const { auth } = await registerUser('hash');
    const created = await generate(auth);

    const rows = await db
      .select({ promptHash: readings.promptHash })
      .from(readings)
      .where(eq(readings.id, created.id));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.promptHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('parámetros distintos generan una lectura nueva (miss)', async () => {
    const { auth } = await registerUser('miss');
    const callsBefore = readingCalls.length;

    const first = await generate(auth);
    const other = await generate(auth, { size: 'long' });

    expect(other.id).not.toBe(first.id);
    expect(readingCalls.length).toBe(callsBefore + 2);
  });

  it('otro usuario nunca recibe la lectura de otro', async () => {
    const { auth: authA } = await registerUser('iso-a');
    const { auth: authB } = await registerUser('iso-b');
    const callsBefore = readingCalls.length;

    const readingA = await generate(authA);
    const readingB = await generate(authB);

    expect(readingB.id).not.toBe(readingA.id);
    // Cada usuario genera la suya: la caché no cruza personas.
    expect(readingCalls.length).toBe(callsBefore + 2);

    // Y el usuario B tampoco recibe la de A al repetir su petición.
    const repeated = await generate(authB);
    expect(repeated.id).toBe(readingB.id);
    expect(readingCalls.length).toBe(callsBefore + 2);
  });

  it('una lectura borrada deja de servirse desde la caché', async () => {
    const { auth } = await registerUser('borrada');
    const callsBefore = readingCalls.length;

    const created = await generate(auth);
    await supertest(app.getHttpServer())
      .delete(`/api/v1/readings/${created.id}`)
      .set('Authorization', auth)
      .expect(204);

    const afterDelete = await generate(auth);

    expect(afterDelete.id).not.toBe(created.id);
    expect(readingCalls.length).toBe(callsBefore + 2);
  });

  it('una entrada más vieja que el TTL deja de servirse', async () => {
    const { auth } = await registerUser('ttl');
    const callsBefore = readingCalls.length;

    const created = await generate(auth);

    // Envejecemos la lectura más que el TTL (3600 s): ya no puede servirse.
    await db.execute(
      sql`UPDATE readings SET created_at = created_at - interval '2 hours' WHERE id = ${created.id}`,
    );

    const afterTtl = await generate(auth);

    expect(afterTtl.id).not.toBe(created.id);
    expect(readingCalls.length).toBe(callsBefore + 2);
  });

  it('la consulta de la caché tiene índice propio en la base de datos', async () => {
    const indexes = await db.execute<{ indexname: string }>(
      sql`SELECT indexname FROM pg_indexes WHERE tablename = 'readings'`,
    );

    expect(indexes.rows.map((row) => row.indexname)).toContain('idx_readings_user_prompt_hash');
  });
});
