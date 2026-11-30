import {
  buildReadingPromptCanonicalString,
  computeReadingPromptHash,
  normalizeReadingPromptParams,
  READING_PROMPT_HASH_VERSION,
} from './reading-prompt-hash';

/**
 * El hash es la clave de la caché: si cambia sin querer, todas las lecturas
 * guardadas dejan de encontrar su pareja (y la caché se vacía sin que nadie se
 * entere). Por eso hay una prueba con el valor exacto.
 */
describe('computeReadingPromptHash', () => {
  it('es determinista ante el mismo conjunto de parámetros', () => {
    const params = {
      language: 'en',
      category: 'technology',
      difficulty: 'medium',
      size: 'short',
    };

    expect(computeReadingPromptHash(params)).toBe(computeReadingPromptHash(params));
  });

  it('no depende del orden de las propiedades del objeto', () => {
    const uno = {
      language: 'en',
      category: 'technology',
      difficulty: 'medium',
      size: 'short',
    };
    const otro = {
      size: 'short',
      difficulty: 'medium',
      category: 'technology',
      language: 'en',
    };

    expect(computeReadingPromptHash(uno)).toBe(computeReadingPromptHash(otro));
  });

  it('normaliza mayúsculas, espacios y acentos de la categoría', () => {
    const base = { language: 'en', difficulty: 'medium', size: 'short' };

    const hash = computeReadingPromptHash({ ...base, category: 'technology' });

    expect(computeReadingPromptHash({ ...base, category: '  Technology  ' })).toBe(hash);
    expect(computeReadingPromptHash({ ...base, category: 'TECHNOLOGY' })).toBe(hash);
    expect(computeReadingPromptHash({ ...base, category: 'science' })).not.toBe(hash);
  });

  it('trata igual una categoría escrita con y sin acentos', () => {
    const base = { language: 'es', difficulty: 'medium', size: 'short' };

    const conAcento = computeReadingPromptHash({ ...base, category: 'Ciencia de Datos' });
    const sinAcento = computeReadingPromptHash({ ...base, category: 'ciencia de datos' });

    expect(conAcento).toBe(sinAcento);
  });

  it('normaliza el idioma, la dificultad y la longitud', () => {
    const base = { category: 'technology', size: 'short' };

    expect(computeReadingPromptHash({ ...base, language: ' EN ', difficulty: 'medium' })).toBe(
      computeReadingPromptHash({ ...base, language: 'en', difficulty: 'MEDIUM' }),
    );
    expect(computeReadingPromptHash({ ...base, language: 'en', difficulty: 'medium' })).not.toBe(
      computeReadingPromptHash({ ...base, language: 'fr', difficulty: 'medium' }),
    );
    expect(computeReadingPromptHash({ ...base, language: 'en', difficulty: 'medium' })).not.toBe(
      computeReadingPromptHash({
        category: 'technology',
        language: 'en',
        difficulty: 'medium',
        size: 'long',
      }),
    );
  });

  it('cambia cuando cambia cualquiera de los parámetros', () => {
    const base = {
      language: 'en',
      category: 'technology',
      difficulty: 'medium',
      size: 'short',
    };
    const hash = computeReadingPromptHash(base);

    expect(computeReadingPromptHash({ ...base, language: 'fr' })).not.toBe(hash);
    expect(computeReadingPromptHash({ ...base, category: 'history' })).not.toBe(hash);
    expect(computeReadingPromptHash({ ...base, difficulty: 'hard' })).not.toBe(hash);
    expect(computeReadingPromptHash({ ...base, size: 'long' })).not.toBe(hash);
  });

  it('devuelve un SHA-256 en hexadecimal de 64 caracteres (lo que cabe en la columna)', () => {
    const hash = computeReadingPromptHash({
      language: 'en',
      category: 'technology',
      difficulty: 'medium',
      size: 'short',
    });

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('mantiene el valor exacto (si cambia, se vacía la caché guardada)', () => {
    expect(
      computeReadingPromptHash({
        language: 'en',
        category: 'technology',
        difficulty: 'medium',
        size: 'short',
      }),
    ).toBe('6cc6259cba065202592ce0b6f77872a595a3fbbecf646b52ad7d8f4e876e531a');
  });

  it('incluye la versión del esquema: subirla invalida las entradas guardadas', () => {
    expect(READING_PROMPT_HASH_VERSION).toBe('v1');
    expect(
      buildReadingPromptCanonicalString({
        language: 'en',
        category: 'technology',
        difficulty: 'medium',
        size: 'short',
      }),
    ).toBe('v=v1|language=en|category=technology|difficulty=medium|size=short');
  });

  it('arma la cadena canónica con un orden fijo de campos', () => {
    expect(
      buildReadingPromptCanonicalString({
        size: 'short',
        difficulty: 'medium',
        category: 'technology',
        language: 'en',
      }),
    ).toBe('v=v1|language=en|category=technology|difficulty=medium|size=short');
  });
});

describe('normalizeReadingPromptParams', () => {
  it('devuelve los parámetros ya normalizados', () => {
    expect(
      normalizeReadingPromptParams({
        language: ' EN ',
        category: '  Ciencia de Datos ',
        difficulty: 'Medium',
        size: 'SHORT',
      }),
    ).toEqual({
      language: 'en',
      category: 'ciencia de datos',
      difficulty: 'medium',
      size: 'short',
    });
  });
});
