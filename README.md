# DolyNation Backend — `dolynation-atl-back` (`v1.1.0`)

API REST para la aplicación DolyNation, construida con **NestJS 11** sobre
**PostgreSQL 15** con **Drizzle ORM**. Autenticación por JWT con
`token_version`, refresh tokens rotados con metadatos por dispositivo, **MFA
TOTP (RFC 6238)** + códigos de respaldo SHA-256, recuperación de contraseña
multi-canal (correo, pregunta secreta, SMS y llamada telefónica Twilio), OAuth
PKCE (Google y Microsoft Entra ID), hashing Argon2id y documentación OpenAPI
servida con Scalar.

> Este repositorio contiene **solo el backend**. El frontend web vive en
> [`dolynation-tonatiuh-front`](https://github.com/DolyLanguagesORG/dolynation-tonatiuh-front),
> la landing pública en
> [`dolynation-tetl-landing`](https://github.com/DolyLanguagesORG/dolynation-tetl-landing),
> la infraestructura y el **schema SQL (24 tablas)** en
> [`dolynation-tlalli-infra`](https://github.com/DolyLanguagesORG/dolynation-tlalli-infra)
> y la documentación central en
> [`dolynation-ehecatl-docs`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs).

## Stack

- **Runtime**: Node.js ≥ 22, npm ≥ 11
- **Framework**: NestJS 11 + Express
- **ORM / BD**: Drizzle ORM + node-postgres sobre **PostgreSQL 15**
- **Auth y seguridad**: Passport JWT (`token_version`), Argon2id, MFA TOTP cifrado AES-256-GCM, OAuth Google / Microsoft, Cloudflare Turnstile, Helmet, Compression, CORS
- **Proveedores IA**: MiniMax-M3 y Google Gemini (`AIProviderFactory`)
- **Pagos y correo**: Stripe (Checkout, Portal y Webhooks idempotentes) + Brevo SMTP
- **Validación**: `class-validator` + `class-transformer` + Zod (env)
- **Documentación API**: OpenAPI 3.1 + Scalar API Reference
- **Logging**: `nestjs-pino` (JSON en prod/staging, pretty en dev) + tablas `audit_logs` y `error_logs`

## Arquitectura

```
Bootstrap (main.ts: helmet, CORS, rawBody, Scalar)
  → AppModule → CommonModule (AllExceptionsFilter incl. HTTP 413, LoggingInterceptor, guards globales)
  → 19 módulos de negocio e integración:
      access-requests, admin, auth (mfa/ + oauth/ + sessions), billing, content,
      evaluation, friendships, health, history, ia, logs, mail, moderation,
      readings, security, settings, subscriptions, users, version
  → Drizzle ORM (PostgreSQL 15 · 24 tablas) + MiniMax / Google + Stripe + Brevo + Twilio + Turnstile
```

Detalle completo de arquitectura, ciclo de vida de peticiones y **patrones de
diseño** en la
[documentación de arquitectura](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/architecture/overview.md).

## Quick start

Requisitos: Node ≥ 22, Docker.

```bash
# 1. Instalar
npm ci

# 2. Configurar entorno
cp .env.example .env
# Editar .env según las variables requeridas (BD, JWT, llaves locales de prueba)

# 3. Levantar Postgres. El compose y el schema viven en dolynation-tlalli-infra:
#    git clone https://github.com/DolyLanguagesORG/dolynation-tlalli-infra ../dolynation-tlalli-infra
#    cd ../dolynation-tlalli-infra && docker compose -f docker-compose.test.yml up -d && cd -

# 4. Arrancar el backend
npm run start:dev

# 5. Verificar
curl http://localhost:3333/api/v1/health/live
open http://localhost:3333/docs
```

## Estructura del proyecto (`src/`)

```
src/
├── main.ts                          # Bootstrap (helmet, CORS, rawBody, Scalar)
├── app.module.ts                    # Composition root
├── config/                          # env.config.ts, env.validation.ts (Zod)
├── common/                          # Concerns transversales
│   ├── decorators/                  # @Public(), @AllowWithoutSubscription(), @CurrentUser(), @AdminOnly()
│   ├── errors/                      # AllExceptionsFilter (incl. 413), ErrorCode, AppHttpException
│   ├── guards/                      # JwtAuthGuard (token_version), SubscriptionGuard
│   ├── interceptors/                # LoggingInterceptor
│   └── types/                       # ApiResponse, ApiSuccessEnvelopeDto, envelope decorators
├── database/                        # @Global con Drizzle ORM (24 tablas)
│   └── drizzle/                     # schema.ts, relations.ts, types.ts
└── modules/                         # 19 módulos:
    ├── access-requests/             # Solicitudes manuales de plan o desbloqueo de idioma
    ├── admin/                       # Panel admin, usuarios, solicitudes y consulta de logs
    ├── auth/                        # register, login, refresh, logout, sessions, mfa/ (TOTP), recovery/ y oauth/
    ├── billing/                     # Stripe Checkout/Portal, PaymentSheet, webhooks e historial
    ├── content/                     # Catálogos y recursos compartidos
    ├── evaluation/                  # Evaluación PNL de comprensión lectora
    ├── friendships/                 # Solicitudes de amistad, enlaces, bloqueos y rachas compartidas
    ├── health/                      # /health/live, /health/ready (Terminus)
    ├── history/                     # Historial de lecturas y puntajes
    ├── ia/                          # MiniMax-M3 y Google Gemini (AIProviderFactory)
    ├── logs/                        # AuditLogService, ErrorLogService y RequestContextMiddleware
    ├── mail/                        # Brevo SMTP y plantillas multi-idioma
    ├── moderation/                  # Moderación multi-capa de categorías (regex + IA + caché)
    ├── readings/                    # Lecturas, reading-cache.service.ts (prompt_hash), glosario y prompt-logs
    ├── security/                    # CaptchaGuard (Turnstile) y IpRateLimitGuard
    ├── settings/                    # Idiomas, categorías y cambio anual / créditos
    ├── subscriptions/               # Reglas y cuotas por plan (dolly, dolly_plus, dolly_pro)
    ├── users/                       # Perfil, racha diaria y preferencias
    └── version/                     # Metadatos de versión y build (`GET /api/v1/version`)
```

## Scripts

| Script | Qué hace |
| --- | --- |
| `npm run start` | Inicia el servidor en modo producción (`dist/main.js`) |
| `npm run start:dev` | Modo desarrollo con hot-reload (`nest start --watch`) |
| `npm run start:debug` | Modo desarrollo con Node debugger |
| `npm run build` | Compila TypeScript → `dist/` |
| `npm run lint` | ESLint con `--fix` |
| `npm run lint:check` | ESLint sin `--fix` (para CI) |
| `npm run format` | Prettier con `--write` |
| `npm run format:check` | Prettier con `--check` (para CI) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test` | Jest unitarias (`81` suites, `690` tests) |
| `npm run test:watch` | Jest en modo watch |
| `npm run test:cov` | Jest con cobertura (umbral bloqueante **`>= 70 %`** en líneas y sentencias) |
| `npm run test:e2e` | Solo E2E con PostgreSQL 15 (`test/jest-e2e.json`: `20` suites, `117` tests) |
| `npm run test:e2e:staging` | Suite E2E contra ambiente `staging` desplegado (`scripts/e2e-staging.mjs`) |
| `npm run test:load:smoke` | Prueba de carga sostenida (`scripts/load-smoke.mjs`) |
| `npm run verify` | `typecheck` + `lint:check` + `format:check` + `test` (todo en uno) |
| `npm run verify:fix` | `format` + `lint` + `typecheck` + `test` |

## API docs

- **Scalar UI**: <http://localhost:3333/docs>
- **OpenAPI JSON**: <http://localhost:3333/api/v1/openapi.json>

Auth: Bearer JWT en header `Authorization: Bearer <token>`.

Las descripciones de DTOs, parámetros y operaciones están en **inglés**.
Ver [`conventions/api-contracts.md`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/api-contracts.md).

## Environment

Variables documentadas en
[`conventions/environment.md`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/environment.md).
Template editable en [`.env.example`](./.env.example).

La **caché de lecturas** (reutilizar lecturas con idéntico `prompt_hash`) tiene
su política y variables (`READING_CACHE_ENABLED`, `READING_CACHE_TTL_SECONDS`)
en [`docs/reading-cache.md`](./docs/reading-cache.md).

La recuperación de contraseñas multi-canal (correo electrónico, pregunta secreta,
SMS y llamada telefónica) usa `RECOVERY_PHONE_PROVIDER` (`mock` en desarrollo,
`twilio` en staging/producción con `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` y
`TWILIO_VERIFY_SERVICE_SID` o `TWILIO_FROM_NUMBER`, o `disabled`).

## Testing y Seguridad

```bash
npm run verify      # typecheck + lint:check + format:check + unit tests
npm run test:cov    # valida umbral mínimo de 70 % en sentencias y líneas
npm run test:e2e    # requiere PostgreSQL 15 (incluye password-recovery, mfa-and-sessions y security-xss-sqli)
```

- Política de pruebas central: [`PLAN-DE-PRUEBAS.md`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/plan/PLAN-DE-PRUEBAS.md)
- Reporte de QA y seguridad: [`QA-SEGURIDAD.md`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/plan/QA-SEGURIDAD.md)
- Diccionario de datos (24 tablas, 301 columnas): [`diccionario-de-datos.md`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/diagrams/diccionario-de-datos.md)
- Guard anti-secretos en CI: `bash scripts/check-no-real-keys.sh src test .github scripts .env.example`

## CI/CD

Workflows activos en `.github/workflows/`:

| Workflow | Checks | Qué valida |
| --- | --- | --- |
| `ci-backend.yml` | `workflow-lint`, `unit-and-static`, `e2e`, `build` | Sintaxis de workflows, tipos, lint, formato, cobertura >= 70 %, no-real-keys, E2E con PostgreSQL 15 y compilación |
| `openapi-guard.yml` | `openapi-guard` | Cobertura OpenAPI, `ApiSuccessEnvelopeDto` y orden de bootstrap (`bootstrap-ordering.e2e-spec.ts`) |
| `build-images.yml` | Construcción de imagen | Publica imagen inmutable en GHCR tras merge en `develop` |
| `deploy-dev.yml` | Despliegue dev | Autodespliegue del backend en `dev` (VPN) |
| `pr-title.yml` | `pr-title`, `pr-target` | Título Conventional Commit del PR y ramas base/origen |
| `pr-labels.yml` | `pr-labels` | Copia al PR las etiquetas `sprint-*` y `area:*` del issue |
| `kanban.yml` | Sincronizar tablero | Vincula issues y PRs al Project de la organización |
| `release-please.yml` / `release-guard.yml` | Versionado y guardas | PRs de release semántico y guardas de liberación |

> Los jobs `e2e` y `openapi-guard` aplican el **schema SQL (`01-init.sql`)**, que
> vive en `dolynation-tlalli-infra`, mediante checkout adicional del
> repositorio de infraestructura.

## Conventions

Todas las reglas centrales viven en
[`dolynation-ehecatl-docs/conventions/`](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/tree/develop/conventions):

- [Git workflow](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/git-workflow.md) — flujo de ramas
- [Commits](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/commits.md) — Conventional Commits (cabecera <= 100 caracteres vía `commitlint`)
- [API contracts](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/api-contracts.md) — envelope + `ErrorCode` catalog
- [Code style](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/code-style.md) — TypeScript estricto
- [Security](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/security.md) — auth, headers, secretos
- [Database](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/conventions/database.md) — schema y migraciones

## Contributing

Lee la
[guía para hacer un PR](https://github.com/DolyLanguagesORG/dolynation-ehecatl-docs/blob/develop/operations/COMO-HACER-UN-PR.md)
y las [convenciones locales](./docs/conventions/README.md).

## License

`UNLICENSED`. El repositorio es público, pero no se ha definido una licencia
abierta, así que todos los derechos quedan reservados.
