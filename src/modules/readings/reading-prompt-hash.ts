import { createHash } from 'node:crypto';
import { canonicalCategoryKey } from '../moderation/category-normalizer';

/**
 * Parámetros que determinan el contenido de una lectura generada.
 *
 * Son los mismos cuatro que acepta `POST /readings` (más `language`, que es
 * obligatorio): idioma, categoría, dificultad y longitud. Con esos cuatro, la
 * lectura es la misma para todo el mundo; por eso son los que se hashean.
 */
export interface ReadingPromptParams {
  /** Idioma meta de la lectura (`es`, `en`, `fr`, `it`). */
  language: string;
  /** Categoría temática elegida por la persona. */
  category: string;
  /** Dificultad objetivo (`easy`, `medium`, `hard`). */
  difficulty: string;
  /** Longitud deseada (`short`, `medium`, `long`). */
  size: string;
}

/** Parámetros ya normalizados: son los que se hashean. */
export interface NormalizedReadingPromptParams {
  language: string;
  category: string;
  difficulty: string;
  size: string;
}

/**
 * Versión del esquema del hash.
 *
 * Está en la cadena que se hashea, así que subirla invalida **todas** las
 * entradas de la caché guardadas: es la palanca para cuando cambie el guion
 * del prompt (una lectura vieja ya no representa lo que hoy genera la IA).
 */
export const READING_PROMPT_HASH_VERSION = 'v1';

/**
 * Normaliza los parámetros de generación para que dos peticiones equivalentes
 * produzcan el mismo hash.
 *
 * - `language`, `difficulty` y `size`: espacios fuera y minúsculas.
 * - `category`: la clave canónica (`canonicalCategoryKey`), que además ignora
 *   acentos, mayúsculas, guiones y espacios repetidos: "Ciencia de Datos" y
 *   "ciencia  de datos" son la misma categoría y deben compartir caché.
 */
export function normalizeReadingPromptParams(
  params: ReadingPromptParams,
): NormalizedReadingPromptParams {
  return {
    language: params.language.trim().toLowerCase(),
    category: canonicalCategoryKey(params.category),
    difficulty: params.difficulty.trim().toLowerCase(),
    size: params.size.trim().toLowerCase(),
  };
}

/**
 * Arma la cadena canónica que se hashea.
 *
 * El orden de los campos es **fijo** (no el del objeto): por eso el hash no
 * depende de en qué orden lleguen las propiedades.
 */
export function buildReadingPromptCanonicalString(params: ReadingPromptParams): string {
  const normalized = normalizeReadingPromptParams(params);
  return [
    `v=${READING_PROMPT_HASH_VERSION}`,
    `language=${normalized.language}`,
    `category=${normalized.category}`,
    `difficulty=${normalized.difficulty}`,
    `size=${normalized.size}`,
  ].join('|');
}

/**
 * Calcula el hash determinista de los parámetros de generación (SHA-256 en
 * hexadecimal: 64 caracteres, justo lo que cabe en `readings.prompt_hash`).
 *
 * El hash **no** depende del orden en que lleguen las propiedades: la cadena
 * que se hashea se arma con un orden fijo (`language`, `category`,
 * `difficulty`, `size`), no con el orden del objeto.
 *
 * Tampoco depende del usuario: la caché se busca por `(user_id, prompt_hash)`,
 * así que dos personas con los mismos parámetros nunca comparten la lectura.
 */
export function computeReadingPromptHash(params: ReadingPromptParams): string {
  return createHash('sha256')
    .update(buildReadingPromptCanonicalString(params), 'utf8')
    .digest('hex');
}
