import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { AppConfigService } from '../../config/env.config';
import { DRIZZLE } from '../../database/database.tokens';
import type { DrizzleDb, DrizzleExecutor } from '../../database/database.module';
import { readings } from '../../database/drizzle/schema';
import type { Reading } from '../../database/drizzle/types';
import { computeReadingPromptHash, type ReadingPromptParams } from './reading-prompt-hash';

/**
 * Servicio de caché de lecturas por hash de parámetros (RNF-04).
 *
 * La app cobra por cada llamada a la IA. Pedir dos veces una lectura con los
 * mismos parámetros (idioma, categoría, dificultad y longitud) produce el
 * mismo texto, así que la segunda se puede resolver desde la base de datos:
 * **sin llamada al proveedor y sin gastar cuota**.
 *
 * Reglas del servicio:
 *
 * - **Aislamiento estricto por usuario**: la búsqueda siempre filtra por
 *   `user_id`. Nunca se devuelve la lectura de otra persona.
 * - **Solo lecturas propias**: se filtra `origin_type = 'personal'`. Las
 *   lecturas de racha de amigos (`friend_streak`) no son reutilizables: son
 *   una pieza del juego social, no una lectura pedida por la persona.
 * - **Solo lecturas vigentes**: `deleted_at IS NULL`. Borrar una lectura la
 *   invalida (el borrado es lógico, así que la fila sigue ahí pero deja de
 *   servir).
 * - **Caducidad opcional**: con `READING_CACHE_TTL_SECONDS > 0`, una lectura
 *   más vieja que el TTL deja de servir. Con `0` no caduca (mientras siga
 *   vigente).
 *
 * La caché está **desactivada por defecto** (`READING_CACHE_ENABLED=false`):
 * activarla cambia el comportamiento de `POST /readings` y hay que activarla
 * a propósito, en cada ambiente.
 */
@Injectable()
export class ReadingCacheService {
  private readonly logger = new Logger(ReadingCacheService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
  ) {}

  /** Si la caché está activa en este ambiente. */
  get enabled(): boolean {
    return this.config.readingCache.enabled;
  }

  /** Segundos de vida de una entrada. `0` significa que no caduca. */
  get ttlSeconds(): number {
    return this.config.readingCache.ttlSeconds;
  }

  /** Calcula el hash determinista de los parámetros de generación. */
  computeHash(params: ReadingPromptParams): string {
    return computeReadingPromptHash(params);
  }

  /**
   * Busca una lectura reutilizable del **mismo usuario** con el mismo hash.
   *
   * Devuelve `null` si no hay ninguna vigente (o si ya caducó por TTL).
   */
  async find(
    userId: number,
    promptHash: string,
    client: DrizzleExecutor = this.db,
  ): Promise<Reading | null> {
    const conditions = [
      eq(readings.userId, userId),
      eq(readings.promptHash, promptHash),
      eq(readings.originType, 'personal'),
      isNull(readings.deletedAt),
    ];

    // Con TTL 0 la entrada no caduca: solo manda que la lectura siga vigente.
    if (this.ttlSeconds > 0) {
      const expiresBefore = new Date(Date.now() - this.ttlSeconds * 1000);
      conditions.push(gte(readings.createdAt, expiresBefore));
    }

    const rows = await client
      .select()
      .from(readings)
      .where(and(...conditions))
      .orderBy(desc(readings.createdAt))
      .limit(1);

    return rows[0] ?? null;
  }

  /**
   * Registra una lectura como reutilizable: le escribe su `prompt_hash`.
   *
   * Se llama dentro de la misma transacción que el `INSERT`, así que la
   * lectura entra en la caché en el mismo instante en que existe (y si la
   * transacción falla, tampoco queda cacheada).
   */
  async store(
    readingId: number,
    promptHash: string,
    client: DrizzleExecutor = this.db,
  ): Promise<void> {
    await client
      .update(readings)
      .set({ promptHash })
      .where(and(eq(readings.id, readingId), isNull(readings.promptHash)));
  }

  /**
   * Invalida la entrada de caché de una lectura con el mismo borrado lógico
   * que usa la app (`deleted_at`): la fila deja de contar como vigente y, por
   * tanto, deja de servirse desde la caché.
   */
  async invalidate(
    readingId: number,
    userId: number,
    deletedAt: Date = new Date(),
    client: DrizzleExecutor = this.db,
  ): Promise<void> {
    await client
      .update(readings)
      .set({ deletedAt })
      .where(and(eq(readings.id, readingId), eq(readings.userId, userId)));
  }

  /** Avisa en el log que una lectura se resolvió desde la caché. */
  logHit(userId: number, promptHash: string, reading: Reading): void {
    this.logger.log(
      `Reading cache hit: user #${userId} reuses reading #${reading.id} (hash ${promptHash.slice(0, 12)}…) without calling the AI provider`,
    );
  }
}
