import { Inject, Injectable, Optional } from '@nestjs/common';
import { DRIZZLE } from '../../database/database.tokens';
import type { DrizzleDb } from '../../database/database.module';
import { roles, users, userSettings, readings } from '../../database/drizzle/schema';
import { and, asc, eq, gte, isNull, sql, type SQL } from 'drizzle-orm';
import { type NewUser, type User } from '../../database/drizzle/types';
import * as argon2 from 'argon2';
import { AppHttpException } from '../../common/errors/app-http.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { isPgUniqueViolation } from '../../common/errors/pg-errors';
import { AuditLogService } from '../logs';
import type { LanguageId } from '../settings/settings.constants';
import {
  resolveActiveLanguages,
  sanitizeSelectedLanguages,
} from '../settings/language-selection.helpers';
import {
  getDateKeyInTimeZone,
  getMaxLanguagesForTier,
  getStartOfDayInTimeZone,
  TIMEZONE_RESET,
} from '../subscriptions/subscriptions.constants';

/** Cantidad de milisegundos en un día usada para calcular rachas entre fechas de negocio. */
const MS_PER_DAY = 86_400_000;

/**
 * Fecha calendario (`YYYY-MM-DD`) del día de negocio. La racha usa el mismo día que las
 * cuotas diarias (`America/Mexico_City`), no el día UTC, que cambia a las 18:00 en CDMX.
 */
function businessDateKey(instant: Date): string {
  return getDateKeyInTimeZone(TIMEZONE_RESET, instant);
}

/** Días calendario entre dos fechas `YYYY-MM-DD` (positivo si `toKey` es posterior). */
function daysBetweenKeys(fromKey: string, toKey: string): number {
  return Math.round(
    (Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / MS_PER_DAY,
  );
}

/** Suma `days` días calendario a una fecha `YYYY-MM-DD`. */
function shiftDateKey(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}
import { DEFAULT_UI_LOCALE } from '../../common/types/locale';
import { DEFAULT_USER_ROLE, isUserRole, type UserRole } from '../../common/types/user-role';

/** Campos permitidos al actualizar el perfil de usuario. */
export interface UpdateProfileInput {
  fullName?: string;
}

/** Registro de usuario enriquecido con el nombre del rol resuelto desde `roles`. */
export type UserWithRole = User & { role: UserRole };

/** Representación pública y segura de un usuario (sin hash de contraseña ni campos internos). */
export interface PublicUser {
  id: number;
  email: string;
  fullName: string | null;
  role: UserRole;
  subscriptionTier: string | null;
  currentStreak: number;
  lastStreakDate: string | null;
  /** Marca de verificación del correo; `null` si la cuenta todavía no lo confirmó. */
  emailVerifiedAt: Date | null;
  /** Locale de interfaz del usuario (`es` | `en`), usado en los correos transaccionales. */
  locale: string;
  /** Indica si la autenticación multifactor (MFA / TOTP) está activa en la cuenta. */
  mfaEnabled: boolean;
  createdAt: Date;
}

/** Perfil completo devuelto en `/user/profile` con los idiomas activos permitidos para generar lecturas. */
export interface UserProfile extends PublicUser {
  selectedLanguages: LanguageId[];
}

/**
 * Servicio de gestión de cuentas de usuario, credenciales Argon2id, perfil público y rachas.
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    @Optional() private readonly auditLogs?: AuditLogService,
  ) {}

  /** Busca un usuario por su correo electrónico junto con su rol. */
  async findByEmail(email: string): Promise<UserWithRole | null> {
    return this.findOneWithRole(eq(users.email, email));
  }

  /**
   * Busca un usuario por correo ignorando mayúsculas/minúsculas. Prefiere la fila guardada
   * ya en minúsculas; si solo existen variantes antiguas, devuelve la más antigua para que
   * el resultado no dependa del orden físico de la tabla.
   */
  async findByEmailInsensitive(email: string): Promise<UserWithRole | null> {
    const normalized = email.trim().toLowerCase();
    const exact = await this.findOneWithRole(eq(users.email, normalized));
    if (exact) return exact;
    return this.findOneWithRole(sql`lower(${users.email}) = ${normalized}`, asc(users.id));
  }

  /**
   * Elimina la contraseña de la cuenta. Se usa cuando la contraseña la fijó alguien que
   * nunca demostró ser dueño del correo.
   */
  async clearPassword(userId: number): Promise<void> {
    await this.db
      .update(users)
      .set({ password: null, updatedAt: new Date() })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'users',
      event: 'user.password_cleared',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      targetUserId: userId,
      summary: `Password removed for user #${userId}: it was set before the email ownership was proven`,
      beforeState: { id: userId, password: '[REDACTED]' },
      afterState: { id: userId, password: null },
    });
  }

  /** Busca un usuario por su identificador primario junto con su rol. */
  async findById(id: number): Promise<UserWithRole | null> {
    return this.findOneWithRole(eq(users.id, id));
  }

  /** Consulta un usuario con su rol y normaliza roles ausentes o desconocidos al rol predeterminado. */
  private async findOneWithRole(whereClause: SQL, orderBy?: SQL): Promise<UserWithRole | null> {
    const filtered = this.db
      .select({
        user: users,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(whereClause);
    const rows = await (orderBy ? filtered.orderBy(orderBy) : filtered).limit(1);
    const row = rows[0];
    if (!row) return null;
    const rawUser = 'user' in row ? row.user : (row as unknown as User);
    const rawRole = 'roleName' in row ? row.roleName : (row as unknown as { role?: string }).role;
    return {
      ...rawUser,
      role: isUserRole(rawRole) ? rawRole : DEFAULT_USER_ROLE,
    };
  }

  /** Busca el identificador de rol por defecto para asignarlo al crear una cuenta estudiantil. */
  private async resolveStudentRoleId(): Promise<number | undefined> {
    const roleRows = await this.db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.name, DEFAULT_USER_ROLE))
      .limit(1);
    return roleRows[0]?.id;
  }

  /**
   * Crea un nuevo usuario generando el hash Argon2id de la contraseña e inicializando su racha en 0.
   *
   * @param input Datos de la alta. `locale` es el locale de interfaz del usuario
   *              (`es` | `en`) y determina el idioma de los correos transaccionales.
   */
  async create(input: {
    email: string;
    password: string;
    fullName: string;
    locale?: string;
  }): Promise<UserWithRole> {
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const now = new Date();
    const studentRoleId = await this.resolveStudentRoleId();

    const row: NewUser = {
      email: input.email.trim().toLowerCase(),
      password: passwordHash,
      ...(studentRoleId !== undefined ? { roleId: studentRoleId } : {}),
      currentStreak: 0,
      locale: input.locale ?? DEFAULT_UI_LOCALE,
      createdAt: now,
    };
    let inserted: User | undefined;
    try {
      [inserted] = await this.db.insert(users).values(row).returning();
    } catch (error) {
      // Dos registros simultáneos con el mismo correo pasan el `findByEmail` previo.
      if (isPgUniqueViolation(error)) {
        throw new AppHttpException(ErrorCode.AUTH_EMAIL_ALREADY_EXISTS);
      }
      throw error;
    }
    if (!inserted) throw new Error('User insert returned no row');
    let createdUser: UserWithRole = { ...inserted, role: DEFAULT_USER_ROLE };
    if (input.fullName.length > 0) {
      await this.db
        .update(users)
        .set({ fullName: input.fullName })
        .where(eq(users.id, inserted.id));
      createdUser = { ...inserted, fullName: input.fullName, role: DEFAULT_USER_ROLE };
    }

    await this.auditLogs?.logCreate({
      module: 'users',
      event: 'user.created',
      entityType: 'users',
      entityId: createdUser.id,
      actorUserId: createdUser.id,
      actorEmail: createdUser.email,
      actorRole: createdUser.role,
      targetUserId: createdUser.id,
      summary: `User #${createdUser.id} (${createdUser.email}) created`,
      afterState: { ...this.toPublic(createdUser) },
    });

    return createdUser;
  }

  /**
   * Crea una cuenta nueva autenticada mediante OAuth 2.0 / OIDC (sin contraseña local y con correo verificado).
   */
  async createOAuthUser(input: {
    email: string;
    fullName: string | null;
    locale?: string;
    emailVerifiedAt: Date;
  }): Promise<UserWithRole> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const rawTrimmedName = input.fullName?.trim() ?? '';
    const trimmedName = rawTrimmedName.length > 0 ? rawTrimmedName : null;
    const now = new Date();
    const studentRoleId = await this.resolveStudentRoleId();

    const row: NewUser = {
      email: normalizedEmail,
      password: null,
      fullName: trimmedName,
      ...(studentRoleId !== undefined ? { roleId: studentRoleId } : {}),
      currentStreak: 0,
      emailVerifiedAt: input.emailVerifiedAt,
      locale: input.locale ?? DEFAULT_UI_LOCALE,
      createdAt: now,
    };
    const [inserted] = await this.db.insert(users).values(row).returning();
    if (!inserted) throw new Error('User insert returned no row');
    const createdUser: UserWithRole = { ...inserted, role: DEFAULT_USER_ROLE };

    await this.auditLogs?.logCreate({
      module: 'users',
      event: 'user.created',
      entityType: 'users',
      entityId: createdUser.id,
      actorUserId: createdUser.id,
      actorEmail: createdUser.email,
      actorRole: createdUser.role,
      targetUserId: createdUser.id,
      summary: `User #${createdUser.id} (${createdUser.email}) created via OAuth`,
      afterState: { ...this.toPublic(createdUser) },
      metadata: { authMethod: 'oauth' },
    });

    return createdUser;
  }

  /** Verifica una contraseña en texto plano frente al hash almacenado. */
  async verifyPassword(plain: string, hash: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  /** Proyecta una entidad `User` de base de datos al formato público expuesto por la API. */
  toPublic(user: User & { role?: string }): PublicUser {
    const role: UserRole = isUserRole(user.role) ? user.role : DEFAULT_USER_ROLE;
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role,
      subscriptionTier: user.subscriptionTier ?? null,
      currentStreak: this.effectiveStreakCount(user.lastStreakDate, user.currentStreak),
      lastStreakDate: user.lastStreakDate,
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      locale: user.locale,
      mfaEnabled: Boolean(user.mfaEnabled),
      createdAt: user.createdAt,
    };
  }

  /**
   * Incrementa `token_version` para invalidar de inmediato todos los JWT activos
   * emitidos previamente para la cuenta.
   */
  async incrementTokenVersion(userId: number): Promise<number> {
    const [updated] = await this.db
      .update(users)
      .set({
        tokenVersion: sql`${users.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({ tokenVersion: users.tokenVersion });
    return updated?.tokenVersion ?? 1;
  }

  /**
   * Actualiza la contraseña de una cuenta generando un nuevo hash Argon2id.
   *
   * Se usa en el flujo de restablecimiento de contraseña. Lanza
   * `RESOURCE_NOT_FOUND` si la cuenta ya no existe.
   */
  async updatePassword(userId: number, plainPassword: string): Promise<void> {
    const passwordHash = await argon2.hash(plainPassword, { type: argon2.argon2id });
    const now = new Date();
    const [updated] = await this.db
      .update(users)
      .set({ password: passwordHash, updatedAt: now })
      .where(eq(users.id, userId))
      .returning({ id: users.id });

    if (!updated) {
      throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND);
    }

    await this.auditLogs?.logUpdate({
      module: 'users',
      event: 'user.password_updated',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      targetUserId: userId,
      summary: `Password updated for user #${userId}`,
      beforeState: { id: userId, password: '[REDACTED]' },
      afterState: { id: userId, password: '[REDACTED]', updatedAt: now },
    });
  }

  /**
   * Marca el correo de la cuenta como verificado.
   *
   * Es idempotente: volver a llamarla no cambia la marca original.
   */
  async markEmailVerified(userId: number): Promise<void> {
    const now = new Date();
    await this.db
      .update(users)
      .set({ emailVerifiedAt: now, updatedAt: now })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'users',
      event: 'user.email_verified_marked',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      targetUserId: userId,
      summary: `Email verification timestamp recorded for user #${userId}`,
      beforeState: { id: userId, emailVerifiedAt: null },
      afterState: { id: userId, emailVerifiedAt: now, updatedAt: now },
    });
  }

  /**
   * Calcula la racha actual de un usuario de forma pura (sin escribir en base de datos).
   */
  computeStreak(lastStreakDate: string | null, today: Date, currentStreak: number): number {
    if (!lastStreakDate) return 0;
    const diffDays = daysBetweenKeys(lastStreakDate, businessDateKey(today));
    if (diffDays === 0) return currentStreak;
    if (diffDays === 1) return currentStreak + 1;
    return 0;
  }

  /**
   * Devuelve el perfil del usuario autenticado incluyendo sus idiomas activos para lecturas.
   * Lanza `RESOURCE_NOT_FOUND` si el registro fue eliminado entre la emisión del token y la petición.
   */
  async getProfile(userId: number): Promise<UserProfile> {
    const user = await this.findById(userId);
    if (!user) throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND);
    return this.toProfile(user);
  }

  /**
   * Actualiza los campos editables del perfil. Solo se acepta `fullName`; el correo y la
   * contraseña se modifican mediante flujos dedicados (no implementados aquí).
   * Se permiten peticiones PATCH sin cambios y devuelven el registro actual.
   */
  async updateProfile(userId: number, input: UpdateProfileInput): Promise<UserProfile> {
    const user = await this.findById(userId);
    if (!user) throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND);

    const patch: { fullName?: string; updatedAt: Date } = { updatedAt: new Date() };
    if (input.fullName !== undefined) {
      patch.fullName = input.fullName.trim();
    }

    if (patch.fullName === undefined) {
      return this.toProfile(user);
    }

    const [updated] = await this.db
      .update(users)
      .set(patch)
      .where(eq(users.id, userId))
      .returning();
    if (!updated) throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND);

    await this.auditLogs?.logUpdate({
      module: 'users',
      event: 'user.profile_updated',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `Profile updated for user #${userId}`,
      beforeState: {
        id: user.id,
        fullName: user.fullName,
        updatedAt: user.updatedAt,
      },
      afterState: {
        id: updated.id,
        fullName: updated.fullName,
        updatedAt: updated.updatedAt,
      },
    });

    return this.toProfile({ ...updated, role: user.role });
  }

  /** Añade al perfil público los idiomas activos permitidos por el plan de suscripción. */
  private async toProfile(user: UserWithRole): Promise<UserProfile> {
    const selectedLanguages = await this.getActiveSelectedLanguages(
      user.id,
      user.subscriptionTier ?? null,
    );
    return {
      ...this.toPublic(user),
      selectedLanguages,
    };
  }

  /** Lee los idiomas guardados, los normaliza y limita a los cupos activos del plan. */
  private async getActiveSelectedLanguages(
    userId: number,
    subscriptionTier: string | null,
  ): Promise<LanguageId[]> {
    const maxLanguages = getMaxLanguagesForTier(subscriptionTier);
    if (maxLanguages <= 0) {
      return [];
    }

    const rows = await this.db
      .select({ selectedLanguages: userSettings.selectedLanguages })
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1);
    const saved = sanitizeSelectedLanguages(rows[0]?.selectedLanguages);
    return resolveActiveLanguages(saved, maxLanguages);
  }

  /**
   * Evalúa si la racha almacenada sigue vigente respecto a `today` (actividad hoy o ayer).
   */
  private effectiveStreakCount(
    lastStreakDate: string | null,
    currentStreak: number,
    today = new Date(),
  ): number {
    if (!lastStreakDate || currentStreak <= 0) return 0;
    const diffDays = daysBetweenKeys(lastStreakDate, businessDateKey(today));
    return diffDays >= 0 && diffDays <= 1 ? currentStreak : 0;
  }

  /**
   * Registra actividad de estudio completada hoy actualizando `currentStreak` y `lastStreakDate`.
   */
  async recordDailyActivity(userId: number, today = new Date()): Promise<void> {
    const user = await this.findById(userId);
    if (!user) return;

    const todayStr = businessDateKey(today);

    let nextStreak = 1;
    if (user.lastStreakDate) {
      const diffDays = daysBetweenKeys(user.lastStreakDate, todayStr);
      if (diffDays < 0) {
        return;
      }
      if (diffDays === 0) {
        nextStreak = Math.max(1, user.currentStreak);
        if (user.currentStreak >= 1 && user.lastStreakDate === todayStr) {
          return;
        }
      } else if (diffDays === 1) {
        nextStreak = Math.max(0, user.currentStreak) + 1;
      } else {
        nextStreak = 1;
      }
    }

    await this.db
      .update(users)
      .set({
        currentStreak: nextStreak,
        lastStreakDate: todayStr,
        updatedAt: today,
      })
      .where(eq(users.id, userId));

    await this.auditLogs?.logUpdate({
      module: 'users',
      event: 'user.streak_updated',
      entityType: 'users',
      entityId: userId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      targetUserId: userId,
      summary: `Daily study streak updated for user #${userId} (${user.currentStreak} -> ${nextStreak})`,
      beforeState: {
        currentStreak: user.currentStreak,
        lastStreakDate: user.lastStreakDate,
      },
      afterState: {
        currentStreak: nextStreak,
        lastStreakDate: todayStr,
      },
    });
  }

  /**
   * Genera la serie de actividad reciente por día para la ventana solicitada.
   */
  async activeStreakFor(userId: number, days = 7, today = new Date()): Promise<number[]> {
    const windowDays = Math.max(1, Math.min(365, Math.floor(days)));
    const todayKey = businessDateKey(today);
    const windowDates = Array.from({ length: windowDays }, (_, idx) =>
      shiftDateKey(todayKey, idx - (windowDays - 1)),
    );
    // Medianoche local del primer día de la ventana; el mediodía UTC cae dentro de ese día en CDMX.
    const windowStart = getStartOfDayInTimeZone(
      TIMEZONE_RESET,
      new Date(`${windowDates[0] ?? todayKey}T12:00:00Z`),
    );
    const windowSet = new Set(windowDates);
    const activeDates = new Set<string>();

    const [user, completedRows] = await Promise.all([
      this.findById(userId),
      this.db
        .select({
          updatedAt: readings.updatedAt,
          createdAt: readings.createdAt,
        })
        .from(readings)
        .where(
          and(
            eq(readings.userId, userId),
            eq(readings.status, 'completed'),
            isNull(readings.deletedAt),
            gte(sql`COALESCE(${readings.updatedAt}, ${readings.createdAt})`, windowStart),
          ),
        ),
    ]);

    for (const row of completedRows) {
      const activityDate = businessDateKey(row.updatedAt ?? row.createdAt);
      if (windowSet.has(activityDate)) {
        activeDates.add(activityDate);
      }
    }

    if (user?.lastStreakDate && user.currentStreak > 0) {
      const span = Math.min(windowDays, user.currentStreak);
      for (let offset = 0; offset < span; offset++) {
        const dayStr = shiftDateKey(user.lastStreakDate, -offset);
        if (windowSet.has(dayStr)) {
          activeDates.add(dayStr);
        }
      }
    }

    return windowDates.map((day) => (activeDates.has(day) ? 1 : 0));
  }
}
