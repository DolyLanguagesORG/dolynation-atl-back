import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AppConfigService } from '../../config/env.config';
import type { DrizzleDb } from '../../database/database.module';
import type { Reading } from '../../database/drizzle/types';
import { ReadingCacheService } from './reading-cache.service';

const dialect = new PgDialect();

/** Renderiza la condición que el servicio le pasó a `where` como SQL legible. */
const render = (condition: SQL | undefined): { sql: string; params: unknown[] } => {
  if (!condition) {
    return { sql: '', params: [] };
  }
  const query = dialect.sqlToQuery(condition);
  return { sql: query.sql, params: query.params };
};

const readingRow = (overrides: Partial<Reading> = {}): Reading => ({
  id: 10,
  userId: 7,
  originType: 'personal',
  sourceReadingId: null,
  friendStreakDayId: null,
  title: 'A reading',
  description: 'A reading',
  content: 'A reading',
  category: 'technology',
  difficulty: 'medium',
  language: 'en',
  wordCount: 100,
  status: 'pending',
  score: null,
  passed: null,
  userResponse: null,
  feedback: null,
  evaluationOperationId: null,
  promptHash: 'hash-1',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: null,
  deletedAt: null,
  ...overrides,
});

describe('ReadingCacheService', () => {
  let rows: Reading[];
  let capturedWhere: SQL | undefined;
  let capturedUpdate: { set: unknown; where: SQL | undefined };
  let db: {
    select: jest.Mock;
    update: jest.Mock;
  };
  let config: { readingCache: { enabled: boolean; ttlSeconds: number } };
  let service: ReadingCacheService;

  beforeEach(() => {
    rows = [];
    capturedWhere = undefined;
    capturedUpdate = { set: undefined, where: undefined };

    db = {
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn((condition: SQL) => {
            capturedWhere = condition;
            return {
              orderBy: jest.fn(() => ({
                limit: jest.fn().mockResolvedValue(rows),
              })),
            };
          }),
        })),
      })),
      update: jest.fn(() => ({
        set: jest.fn((values: unknown) => {
          capturedUpdate = { set: values, where: undefined };
          return {
            where: jest.fn((condition: SQL) => {
              capturedUpdate.where = condition;
              return Promise.resolve(undefined);
            }),
          };
        }),
      })),
    };

    config = { readingCache: { enabled: true, ttlSeconds: 3600 } };
    service = new ReadingCacheService(
      config as unknown as AppConfigService,
      db as unknown as DrizzleDb,
    );
  });

  describe('find', () => {
    it('devuelve la lectura cuando hay una entrada vigente (hit)', async () => {
      const cached = readingRow();
      rows = [cached];

      const found = await service.find(7, 'hash-1');

      expect(found).toBe(cached);
    });

    it('devuelve null cuando no hay ninguna entrada (miss)', async () => {
      rows = [];

      await expect(service.find(7, 'hash-1')).resolves.toBeNull();
    });

    it('filtra por usuario, hash, origen propio y lectura no borrada', async () => {
      await service.find(7, 'hash-1');

      const { sql, params } = render(capturedWhere);
      expect(sql).toContain('"readings"."user_id" = $1');
      expect(sql).toContain('"readings"."prompt_hash" = $2');
      expect(sql).toContain('"readings"."origin_type" = $3');
      expect(sql).toContain('"readings"."deleted_at" is null');
      expect(params.slice(0, 3)).toEqual([7, 'hash-1', 'personal']);
    });

    it('nunca mezcla usuarios: la búsqueda siempre lleva el user_id', async () => {
      await service.find(999, 'hash-1');

      const { params } = render(capturedWhere);
      expect(params).toContain(999);
      expect(params).not.toContain(7);
    });

    it('caduca la entrada cuando el TTL está activo', async () => {
      config.readingCache.ttlSeconds = 60;

      await service.find(7, 'hash-1');

      const { sql, params } = render(capturedWhere);
      expect(sql).toContain('"readings"."created_at" >= $4');
      const expiresBefore = new Date(params[3] as string).getTime();
      expect(expiresBefore).toBeLessThanOrEqual(Date.now());
      expect(expiresBefore).toBeGreaterThan(Date.now() - 120_000);
    });

    it('no caduca cuando el TTL es 0 (mientras la lectura siga vigente)', async () => {
      config.readingCache.ttlSeconds = 0;

      await service.find(7, 'hash-1');

      const { sql } = render(capturedWhere);
      expect(sql).not.toContain('"readings"."created_at"');
    });

    it('ordena por la más reciente y se queda con una sola', async () => {
      const limit = jest.fn().mockResolvedValue([]);
      const orderBy = jest.fn(() => ({ limit }));
      db.select = jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(() => ({ orderBy })),
        })),
      }));

      await service.find(7, 'hash-1');

      expect(orderBy).toHaveBeenCalledTimes(1);
      expect(limit).toHaveBeenCalledWith(1);
    });
  });

  describe('store', () => {
    it('escribe el prompt_hash de la lectura', async () => {
      await service.store(10, 'hash-1');

      expect(capturedUpdate.set).toEqual({ promptHash: 'hash-1' });
      const { sql, params } = render(capturedUpdate.where);
      expect(sql).toContain('"readings"."id" = $1');
      expect(sql).toContain('"readings"."prompt_hash" is null');
      expect(params).toEqual([10]);
    });
  });

  describe('invalidate', () => {
    it('marca la lectura como borrada lógicamente (y con eso, fuera de la caché)', async () => {
      const deletedAt = new Date('2026-02-02T10:00:00.000Z');

      await service.invalidate(10, 7, deletedAt);

      expect(capturedUpdate.set).toEqual({ deletedAt });
      const { sql, params } = render(capturedUpdate.where);
      expect(sql).toContain('"readings"."id" = $1');
      expect(sql).toContain('"readings"."user_id" = $2');
      expect(params).toEqual([10, 7]);
    });

    it('no invalida la lectura de otro usuario', async () => {
      await service.invalidate(10, 999);

      const { params } = render(capturedUpdate.where);
      expect(params).toEqual([10, 999]);
    });
  });

  describe('configuración', () => {
    it('expone si la caché está activa y su TTL', () => {
      expect(service.enabled).toBe(true);
      expect(service.ttlSeconds).toBe(3600);

      config.readingCache.enabled = false;
      config.readingCache.ttlSeconds = 0;
      expect(service.enabled).toBe(false);
      expect(service.ttlSeconds).toBe(0);
    });

    it('calcula el hash con la misma utilidad que el servicio', () => {
      const hash = service.computeHash({
        language: 'en',
        category: 'technology',
        difficulty: 'medium',
        size: 'short',
      });

      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
