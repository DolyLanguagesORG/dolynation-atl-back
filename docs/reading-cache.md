# Caché de lecturas por hash de parámetros (RNF-04)

> Issue: [`dolynation-atl-back#9`](https://github.com/DolyLanguagesORG/dolynation-atl-back/issues/9)
> · Schema: `dolynation-tlalli-infra#20` (columna `readings.prompt_hash` e
> índice `idx_readings_user_prompt_hash`).

## Qué resuelve

Cada lectura nueva le **cuesta dinero** al proyecto: es una llamada al
proveedor de IA. Si alguien pide dos veces una lectura con los mismos
parámetros (idioma, categoría, dificultad y longitud), la segunda es
**exactamente el mismo texto**: se está pagando dos veces por lo mismo.

Con la caché activada, la segunda petición **no llama a la IA**: devuelve la
lectura que ya existe.

## Variables de entorno

| Variable                     | Tipo    | Por defecto | Qué hace |
| ---------------------------- | ------- | ----------- | -------- |
| `READING_CACHE_ENABLED`      | boolean | `false`     | Activa la caché. **Desactivada por defecto**: activarla cambia el comportamiento de `POST /readings`. |
| `READING_CACHE_TTL_SECONDS`  | entero ≥ 0 | `3600`   | Cuánto vive una entrada. `0` = no caduca (mientras la lectura siga vigente). |

Están validadas con Zod en `src/config/env.validation.ts` (si el TTL es
negativo o no es entero, la app **no arranca**) y documentadas en
[`.env.example`](../.env.example).

## El hash

`src/modules/readings/reading-prompt-hash.ts` calcula un SHA-256 (64
caracteres en hexadecimal, lo que cabe en `readings.prompt_hash`) de los
cuatro parámetros de la generación:

```
v=v1|language=en|category=technology|difficulty=medium|size=short
```

- La **categoría** se normaliza con `canonicalCategoryKey`: sin acentos, sin
  mayúsculas, sin guiones ni espacios repetidos. "Ciencia de Datos" y
  "ciencia de datos" son la misma categoría.
- El idioma, la dificultad y la longitud se normalizan con `trim` +
  minúsculas.
- El **orden de las propiedades del objeto no importa**: la cadena se arma con
  un orden fijo.
- El hash **no incluye al usuario**: la búsqueda es por
  `(user_id, prompt_hash)`, así que dos personas con los mismos parámetros
  nunca comparten la lectura.

La cadena empieza por `v=v1`: si cambia la normalización (o el guion del
prompt), **subir esa versión invalida todas las entradas guardadas**.

## La política

| Regla | Cómo se cumple |
| --- | --- |
| Solo lecturas propias | La búsqueda filtra `origin_type = 'personal'`. Las lecturas de racha de amigos (`friend_streak`) no se reutilizan: son una pieza del juego social, no una lectura pedida. |
| Aislamiento por usuario | La búsqueda siempre filtra `user_id`. Nunca se devuelve la lectura de otra persona. |
| Solo lecturas vigentes | La búsqueda filtra `deleted_at IS NULL`. |
| Invalidación | El borrado lógico (`DELETE /readings/:id`) marca `deleted_at`: la lectura deja de servirse desde la caché. |
| Caducidad | Con `READING_CACHE_TTL_SECONDS > 0`, una lectura más vieja que el TTL deja de servirse (se mide desde `created_at`). |
| Cuota | Una lectura cacheada **no** consume cuota diaria ni cupo pendiente: no crea fila. Por eso la consulta a la caché se hace **antes** de esos dos límites. |

## Dónde vive el código

| Pieza | Archivo |
| --- | --- |
| Hash determinista | `src/modules/readings/reading-prompt-hash.ts` |
| Servicio de caché (`find` / `store` / `invalidate`) | `src/modules/readings/reading-cache.service.ts` |
| Integración con la generación | `src/modules/readings/readings.service.ts` (`generateCancellable`) |
| Configuración | `src/config/env.validation.ts`, `src/config/env.config.ts` |

## Qué se ve cuando funciona

- **Log**: `Reading cache hit: user #7 reuses reading #42 (hash a1b2c3d4e5f6…) without calling the AI provider`.
- **Auditoría**: un evento `reading.cache_hit` en `audit_logs` con el `promptHash` y los parámetros con los que se pidió.
- **Base de datos**: la lectura creada queda con su `prompt_hash` (aunque la
  caché esté apagada: así, si mañana se activa, ya hay entradas que
  reutilizar).

## Pruebas

- Unitarias: `src/modules/readings/reading-prompt-hash.spec.ts` (determinismo,
  orden de claves, normalización) y
  `src/modules/readings/reading-cache.service.spec.ts` (hit, miss, aislamiento,
  invalidación, TTL).
- De integración: `src/modules/readings/readings.service.spec.ts` (con caché
  apagada, encendida, hit y miss).
- End-to-end contra PostgreSQL: `test/reading-cache.e2e-spec.ts` (hit sin
  segunda llamada a la IA, miss, aislamiento entre usuarios, invalidación por
  borrado, caducidad por TTL y existencia del índice).

## Ojo: la caché está apagada a propósito

Con la caché apagada, dos peticiones iguales crean **dos lecturas distintas**
(que es lo que espera el flujo de "máximo 3 pendientes" y el de la cuota
diaria). Al activarla, la segunda petición devuelve la primera.

Por eso `READING_CACHE_ENABLED` está en `false` y hay que encenderla a
propósito, ambiente por ambiente.
