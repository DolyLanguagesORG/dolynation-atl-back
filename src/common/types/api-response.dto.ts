import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from '@nestjs/swagger';

/**
 * Sobre común utilizado por todas las respuestas exitosas (HTTP 2xx).
 *
 * El tipo del campo `data` es intencionalmente abierto (`object`). La documentación
 * de cada endpoint reemplaza el esquema inline de `data` con un `$ref` hacia el
 * modelo real (ver `api-envelope.decorators.ts`). Usar un genérico `TData` aquí
 * dispara la detección de dependencias circulares de NestJS Swagger porque el
 * generador de esquemas no resuelve el tipo concreto.
 */
export class ApiSuccessEnvelopeDto {
  @ApiProperty({
    example: 'Reading generated successfully',
    description: 'Mensaje de estado legible para humanos',
  })
  message!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Estructura del recurso (o lista de recursos) devuelto.',
  })
  data!: object;

  @ApiProperty({
    nullable: true,
    description:
      'Siempre es null en respuestas exitosas. Cuando ocurre un error, sigue la forma de ApiErrorDto.',
  })
  error!: ApiErrorDto | null;
}

/**
 * Representación documental cuando un endpoint 204 No Content no devuelve cuerpo,
 * manteniendo la consistencia visual en Scalar.
 */
export class ApiNoContentResponseDto {
  @ApiProperty({
    example: { ok: true },
    description:
      'Marcador de respuesta vacía para mantener uniforme el esquema en la documentación.',
  })
  noContent!: Record<string, never>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Autenticación
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Vista pública del usuario incluida en `/auth/me`, `/auth/register` y `/auth/login`.
 * Nunca expone el hash de la contraseña.
 */
export class AuthUserViewDto {
  @ApiProperty({ example: 42, description: 'Identificador único del usuario' })
  id!: number;

  @ApiProperty({ example: 'sebastian@example.com', description: 'Correo electrónico de la cuenta' })
  email!: string;

  @ApiProperty({
    example: 'Sebastián Rodríguez',
    nullable: true,
    description: 'Nombre completo del usuario o nulo si aún no está configurado',
  })
  fullName!: string | null;

  @ApiProperty({
    example: 'student',
    enum: ['student', 'admin'],
    description: 'System role assigned to the user account',
  })
  role!: string;

  @ApiProperty({
    example: 'dolly',
    nullable: true,
    enum: ['dolly', 'dolly_plus', 'dolly_pro'],
    description: 'Nivel de suscripción actual (`dolly`, `dolly_plus`, `dolly_pro` o nulo)',
  })
  subscriptionTier!: string | null;

  @ApiProperty({ example: 5, description: 'Racha activa actual en días consecutivos.' })
  currentStreak!: number;

  @ApiProperty({
    example: null,
    nullable: true,
    description: 'Última fecha en la que se extendió la racha.',
  })
  lastStreakDate!: string | null;

  @ApiProperty({
    example: '2026-08-31T15:16:43.474Z',
    format: 'date-time',
    description: 'Fecha y hora de creación de la cuenta',
  })
  createdAt!: Date;

  @ApiProperty({
    example: '2026-08-31T15:20:11.902Z',
    format: 'date-time',
    nullable: true,
    description:
      'Momento en que el usuario confirmó su correo. Es nulo mientras la cuenta siga sin verificar',
  })
  emailVerifiedAt!: Date | null;

  @ApiProperty({
    example: 'es',
    enum: ['es', 'en'],
    description:
      'Locale de interfaz del usuario. Determina el idioma de los correos transaccionales',
  })
  locale!: string;

  @ApiProperty({
    example: false,
    description: 'Indica si la autenticación multifactor (TOTP) está activada en la cuenta',
  })
  mfaEnabled!: boolean;
}

/**
 * Par de tokens JWT devuelto por `/auth/register`, `/auth/login` y `/auth/refresh`.
 */
export class AuthTokensDto {
  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
    description: 'Token JWT de acceso para autenticar peticiones',
  })
  accessToken!: string;

  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
    description: 'Token JWT de actualización para renovar la sesión',
  })
  refreshToken!: string;

  @ApiProperty({
    example: 300,
    description: 'Tiempo de vida del token de acceso en segundos.',
  })
  expiresIn!: number;
}

/**
 * Estructura de `data` para `/auth/register` y `/auth/login` (201 / 200).
 */
export class AuthResponseDto {
  @ApiProperty({
    type: () => AuthUserViewDto,
    description: 'Perfil público del usuario autenticado',
  })
  user!: AuthUserViewDto;

  @ApiProperty({
    type: () => AuthTokensDto,
    nullable: true,
    description:
      'Par de tokens emitidos para la sesión. Es nulo cuando se requiere completar verificación MFA',
  })
  tokens!: AuthTokensDto | null;

  @ApiPropertyOptional({
    example: false,
    description: 'Indica si la cuenta requiere completar un reto MFA antes de emitir tokens',
  })
  mfaRequired?: boolean;

  @ApiPropertyOptional({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
    description: 'Token temporal de reto MFA para enviar a POST /auth/mfa/verify',
  })
  mfaChallengeToken?: string;
}

/**
 * Estructura de `data` para `/auth/register` (201).
 *
 * `tokens` es `null` cuando la verificación de correo es obligatoria: en ese
 * caso la cuenta queda pendiente de confirmar y no se emite ninguna sesión.
 */
export class RegisterResponseDto {
  @ApiProperty({
    type: () => AuthUserViewDto,
    description: 'Perfil público del usuario recién creado',
  })
  user!: AuthUserViewDto;

  @ApiProperty({
    type: () => AuthTokensDto,
    nullable: true,
    description:
      'Par de tokens emitidos para la sesión. Es nulo cuando el usuario debe confirmar su correo antes de poder entrar',
  })
  tokens!: AuthTokensDto | null;

  @ApiProperty({
    example: false,
    description: 'Indica que el usuario debe confirmar su correo antes de poder iniciar sesión',
  })
  emailVerificationRequired!: boolean;
}

/**
 * Estructura de `data` para `/auth/verify-email` (200).
 */
export class EmailVerifiedDto {
  @ApiProperty({ example: true, description: 'Siempre `true`: el correo quedó confirmado' })
  emailVerified!: boolean;

  @ApiProperty({
    type: AuthUserViewDto,
    description: 'Perfil público actualizado del usuario autenticado',
  })
  user!: AuthUserViewDto;

  @ApiProperty({
    type: AuthTokensDto,
    description: 'Par de tokens JWT emitidos tras confirmar el correo para continuar el onboarding',
  })
  tokens!: AuthTokensDto;
}

/**
 * Estructura de `data` para `/auth/forgot-password` y `/auth/resend-verification` (200).
 *
 * El valor es siempre `true`, exista o no la cuenta, para no permitir
 * enumerar qué correos están registrados.
 */
export class EmailSentDto {
  @ApiProperty({
    example: true,
    description: 'Siempre `true`. Si la cuenta existe, se envió el correo correspondiente',
  })
  emailSent!: boolean;
}

/**
 * Estructura de `data` para `/auth/reset-password` (200).
 */
export class PasswordUpdatedDto {
  @ApiProperty({ example: true, description: 'Siempre `true`: la contraseña quedó actualizada' })
  passwordUpdated!: boolean;
}

/**
 * Configuración pública de un proveedor OAuth 2.0 / OIDC expuesta en `/auth/oauth/providers`.
 */
export class OAuthProviderConfigDto {
  @ApiProperty({
    example: 'google',
    enum: ['google', 'microsoft'],
    description: 'Identificador del proveedor OAuth 2.0 / OIDC',
  })
  provider!: string;

  @ApiProperty({
    example: true,
    description: 'Indica si el proveedor está configurado y habilitado en el entorno actual',
  })
  enabled!: boolean;

  @ApiPropertyOptional({
    example: 'https://accounts.google.com/o/oauth2/v2/auth',
    description: 'Endpoint público de autorización OAuth 2.0 del proveedor',
  })
  authorizationEndpoint?: string;

  @ApiPropertyOptional({
    example: '1234567890-abc.apps.googleusercontent.com',
    description: 'Client ID público configurado para este entorno',
  })
  clientId?: string;

  @ApiPropertyOptional({
    example: 'https://play.dolynation.app/api/auth/oauth/google/callback',
    description: 'URI de redirección autorizada para el callback',
  })
  redirectUri?: string;

  @ApiPropertyOptional({
    example: ['openid', 'email', 'profile'],
    type: [String],
    description: 'Scopes OIDC solicitados al proveedor',
  })
  scopes?: string[];
}

/**
 * Estructura de `data` para `GET /auth/oauth/providers` (200).
 */
export class OAuthProvidersResponseDto {
  @ApiProperty({
    type: () => [OAuthProviderConfigDto],
    description: 'Lista de proveedores OAuth soportados y su estado de habilitación',
  })
  providers!: OAuthProviderConfigDto[];
}

/**
 * Estructura de `data` para `POST /auth/oauth/{provider}/exchange` (200).
 */
export class OAuthAuthResponseDto {
  @ApiProperty({
    type: () => AuthUserViewDto,
    description: 'Perfil público del usuario autenticado',
  })
  user!: AuthUserViewDto;

  @ApiProperty({
    type: () => AuthTokensDto,
    nullable: true,
    description:
      'Par de tokens emitidos para la sesión. Es nulo cuando se requiere completar verificación MFA',
  })
  tokens!: AuthTokensDto | null;

  @ApiPropertyOptional({
    example: false,
    description: 'Indica si la cuenta requiere completar verificación MFA antes de emitir tokens',
  })
  mfaRequired?: boolean;

  @ApiPropertyOptional({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
    description: 'Token temporal de reto MFA para enviar a POST /auth/mfa/verify',
  })
  mfaChallengeToken?: string;

  @ApiProperty({
    example: 'google',
    enum: ['google', 'microsoft'],
    description: 'Proveedor OAuth utilizado para autenticar la sesión',
  })
  provider!: string;

  @ApiProperty({
    example: false,
    description: 'Indica si se creó una nueva cuenta de usuario durante esta autenticación',
  })
  isNewUser!: boolean;

  @ApiProperty({
    example: false,
    description:
      'Indica si la identidad OAuth se vinculó automáticamente a una cuenta existente con el mismo correo',
  })
  linkedExistingAccount!: boolean;
}

/**
 * Sesión activa por dispositivo devuelta por `GET /auth/sessions`.
 */
export class AuthSessionItemDto {
  @ApiProperty({ example: 18, description: 'Identificador único de la sesión' })
  id!: number;

  @ApiProperty({ example: 'Chrome en Windows', description: 'Etiqueta legible del dispositivo' })
  deviceLabel!: string;

  @ApiProperty({
    example: '203.0.113.10',
    nullable: true,
    description: 'Dirección IP registrada para la sesión',
  })
  ipAddress!: string | null;

  @ApiProperty({
    example: 'Mozilla/5.0 ...',
    nullable: true,
    description: 'Cabecera User-Agent registrada para la sesión',
  })
  userAgent!: string | null;

  @ApiProperty({
    example: '2026-11-30T10:00:00.000Z',
    format: 'date-time',
    nullable: true,
    description: 'Fecha de creación de la sesión',
  })
  createdAt!: Date | null;

  @ApiProperty({
    example: '2026-11-30T10:15:00.000Z',
    format: 'date-time',
    nullable: true,
    description: 'Último uso o rotación registrada de la sesión',
  })
  lastUsedAt!: Date | null;

  @ApiProperty({
    example: '2026-12-30T10:00:00.000Z',
    format: 'date-time',
    nullable: true,
    description: 'Fecha de expiración del refresh token de la sesión',
  })
  expiresAt!: Date | null;

  @ApiProperty({ example: true, description: 'Indica si corresponde a la sesión de esta petición' })
  isCurrent!: boolean;
}

/**
 * Estructura de `data` para `GET /auth/sessions` (200).
 */
export class AuthSessionsListDto {
  @ApiProperty({
    type: () => [AuthSessionItemDto],
    description: 'Listado de sesiones activas del usuario autenticado',
  })
  sessions!: AuthSessionItemDto[];
}

/**
 * Estructura de `data` para `DELETE /auth/sessions/{id}` (200).
 */
export class AuthSessionRevokedDto {
  @ApiProperty({ example: true, description: 'Indica que la sesión quedó revocada' })
  revoked!: boolean;

  @ApiProperty({ example: 18, description: 'Identificador de la sesión revocada' })
  sessionId!: number;

  @ApiProperty({
    example: false,
    description: 'Indica si la sesión revocada era la sesión desde la cual se hizo la petición',
  })
  isCurrentSession!: boolean;
}

/**
 * Estructura de `data` para `GET /auth/mfa/status` (200).
 */
export class MfaStatusDto {
  @ApiProperty({ example: false, description: 'Indica si MFA está habilitado en la cuenta' })
  enabled!: boolean;

  @ApiProperty({
    example: null,
    format: 'date-time',
    nullable: true,
    description: 'Fecha y hora en que se confirmó MFA',
  })
  enabledAt!: Date | null;

  @ApiProperty({
    example: 8,
    description: 'Cantidad de códigos de respaldo de un solo uso disponibles sin consumir',
  })
  backupCodesRemaining!: number;
}

/**
 * Estructura de `data` para `POST /auth/mfa/setup` (200).
 */
export class MfaSetupDto {
  @ApiProperty({
    example: 'JBSWY3DPEHPK3PXP',
    description: 'Secreto TOTP en Base32 para carga manual en la app autenticadora',
  })
  secret!: string;

  @ApiProperty({
    example:
      'otpauth://totp/DolyNation:user%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=DolyNation',
    description: 'URI otpauth estándar para generar el código QR',
  })
  otpauthUrl!: string;

  @ApiProperty({ example: 'DolyNation', description: 'Nombre del emisor TOTP' })
  issuer!: string;

  @ApiProperty({
    example: 'user@example.com',
    description: 'Identificador de cuenta mostrado en TOTP',
  })
  accountName!: string;
}

/**
 * Estructura de `data` para `POST /auth/mfa/confirm` (200).
 */
export class MfaConfirmDto {
  @ApiProperty({ example: true, description: 'Confirma que MFA quedó habilitado' })
  enabled!: boolean;

  @ApiProperty({
    type: [String],
    example: ['ABCD-EFGH'],
    description: 'Códigos de respaldo de un solo uso generados al activar MFA',
  })
  backupCodes!: string[];
}

/**
 * Estructura de `data` para `POST /auth/mfa/backup-codes/regenerate` (200).
 */
export class MfaBackupCodesDto {
  @ApiProperty({
    type: [String],
    example: ['ABCD-EFGH'],
    description: 'Nuevos códigos de respaldo de un solo uso que reemplazan los anteriores',
  })
  backupCodes!: string[];
}

/**
 * Estructura de `data` para `POST /auth/mfa/disable` (200).
 */
export class MfaDisabledDto {
  @ApiProperty({ example: false, description: 'Confirma que MFA quedó deshabilitado' })
  enabled!: boolean;
}

/**
 * Password recovery configuration state returned by `GET /auth/recovery/status` (200).
 */
export class RecoveryStatusDto {
  @ApiProperty({
    example: true,
    description: 'Indicates whether the account has a local password eligible for recovery',
  })
  hasLocalPassword!: boolean;

  @ApiProperty({
    example: true,
    description: 'Indicates whether email password recovery is available for this account',
  })
  emailRecoveryAvailable!: boolean;

  @ApiProperty({
    example: true,
    description: 'Indicates whether a secret security question and answer are configured',
  })
  securityQuestionConfigured!: boolean;

  @ApiProperty({
    example: 'first_pet',
    nullable: true,
    description: 'Catalog key of the configured security question',
  })
  securityQuestionKey!: string | null;

  @ApiProperty({
    example: '2026-11-30T10:30:00.000Z',
    format: 'date-time',
    nullable: true,
    description: 'Timestamp when the security question was last configured',
  })
  securityQuestionUpdatedAt!: Date | null;

  @ApiProperty({
    example: true,
    description: 'Indicates whether a verified phone number is configured for SMS/voice recovery',
  })
  phoneConfigured!: boolean;

  @ApiProperty({
    example: '+52••••••5678',
    nullable: true,
    description: 'Masked E.164 phone number associated with recovery',
  })
  maskedPhone!: string | null;

  @ApiProperty({
    example: '2026-11-30T10:32:00.000Z',
    format: 'date-time',
    nullable: true,
    description: 'Timestamp when the recovery phone number was verified',
  })
  phoneVerifiedAt!: Date | null;

  @ApiProperty({
    example: true,
    description: 'Indicates whether SMS and voice channels are enabled on this server environment',
  })
  phoneChannelsAvailable!: boolean;

  @ApiProperty({
    example: 'mock',
    enum: ['disabled', 'mock', 'twilio'],
    description: 'Active phone recovery delivery adapter configured on the backend',
  })
  phoneProviderMode!: string;
}

/**
 * Response payload when dispatching a phone verification or recovery OTP via SMS or voice call.
 */
export class RecoveryPhoneCodeSentDto {
  @ApiProperty({ example: true, description: 'Indicates the OTP request was processed' })
  sent!: boolean;

  @ApiProperty({
    example: 'sms',
    enum: ['sms', 'voice'],
    description: 'Delivery channel used for the code',
  })
  channel!: string;

  @ApiProperty({
    example: '+52••••••5678',
    nullable: true,
    description: 'Masked target phone number when applicable',
  })
  maskedPhone!: string | null;

  @ApiProperty({ example: 10, description: 'Expiration window of the OTP code in minutes' })
  expiresInMinutes!: number;

  @ApiPropertyOptional({
    example: '123456',
    description: 'Test/development OTP returned only when running in mock non-production mode',
  })
  devCode?: string;
}

/**
 * Public password recovery channel availability for a given email address (`POST /auth/recovery/options`).
 */
export class RecoveryPublicOptionsDto {
  @ApiProperty({ example: true, description: 'Indicates email link recovery is available' })
  email!: boolean;

  @ApiProperty({
    example: true,
    description: 'Indicates whether security question recovery is configured for the account',
  })
  securityQuestion!: boolean;

  @ApiProperty({
    example: 'first_pet',
    nullable: true,
    description: 'Catalog key of the security question when configured',
  })
  securityQuestionKey!: string | null;

  @ApiProperty({
    example: true,
    description: 'Indicates whether SMS OTP recovery is ready for this account',
  })
  sms!: boolean;

  @ApiProperty({
    example: true,
    description: 'Indicates whether voice call OTP recovery is ready for this account',
  })
  voice!: boolean;

  @ApiProperty({
    example: '+52••••••5678',
    nullable: true,
    description: 'Masked recovery phone number when configured and verified',
  })
  maskedPhone!: string | null;

  @ApiProperty({
    example: true,
    description: 'Indicates whether server phone delivery channels are enabled',
  })
  phoneChannelsAvailable!: boolean;
}

/**
 * Short-lived single-use reset token issued after passing security question or SMS/voice OTP recovery.
 */
export class RecoveryResetTokenDto {
  @ApiProperty({
    example: 'doly-reset-token-base64url',
    description: 'Single-use password reset token accepted by POST /auth/reset-password',
  })
  resetToken!: string;

  @ApiProperty({ example: 15, description: 'Token lifetime in minutes' })
  expiresInMinutes!: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Lecturas
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Subtema de categoría devuelto dentro de cada categoría en `/readings/options`.
 */
export class ReadingSubcategoryDto {
  @ApiProperty({
    example: 'web_development',
    description: 'Identificador interno de la subcategoría',
  })
  id!: string;

  @ApiProperty({ example: 'Web Development', description: 'Nombre legible de la subcategoría' })
  name!: string;
}

/**
 * Entrada de categoría devuelta por `/readings/options`.
 */
export class ReadingCategoryDto {
  @ApiProperty({
    example: 'programming',
    enum: ['technology', 'history', 'education', 'programming', 'culture', 'pop_culture'],
    description: 'Identificador interno de la categoría',
  })
  id!: string;

  @ApiProperty({ example: 'Programming', description: 'Nombre legible de la categoría' })
  name!: string;

  @ApiProperty({
    example: [
      { id: 'web_development', name: 'Web Development' },
      { id: 'databases', name: 'Databases' },
    ],
    description: 'Subtemas en los que el LLM puede enfocarse dentro de esta categoría.',
    type: [ReadingSubcategoryDto],
  })
  subcategories!: ReadingSubcategoryDto[];
}

/**
 * Configuración predefinida de tamaño de lectura devuelta por `/readings/options`.
 */
export class ReadingSizeDto {
  @ApiProperty({
    example: 'short',
    enum: ['short', 'medium', 'long'],
    description: 'Identificador del tamaño',
  })
  id!: string;

  @ApiProperty({ example: 'Short', description: 'Etiqueta legible del tamaño' })
  label!: string;

  @ApiProperty({ example: '80-120 words', description: 'Rango aproximado de palabras' })
  wordRange!: string;

  @ApiProperty({ example: '~1 min', description: 'Tiempo estimado de lectura' })
  readingTime!: string;
}

/**
 * Estructura de `data` para `/readings/options` (200). Devuelve el catálogo necesario
 * para poblar los selectores de la interfaz: categorías con subtemas, los tres niveles
 * de dificultad, los tres tamaños predefinidos y los niveles CEFR informativos.
 */
export class ReadingOptionsDto {
  @ApiProperty({
    description: 'Todas las categorías disponibles junto con sus subtemas',
    type: [ReadingCategoryDto],
  })
  categories!: ReadingCategoryDto[];

  @ApiProperty({
    example: ['easy', 'medium', 'hard'],
    type: [String],
    description: 'Niveles de dificultad disponibles',
  })
  difficulties!: string[];

  @ApiProperty({
    description: 'Tamaños predefinidos de lectura — controlan la extensión y tiempo estimado',
    type: [ReadingSizeDto],
  })
  sizes!: ReadingSizeDto[];

  @ApiProperty({
    example: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
    type: [String],
    description: 'Niveles del Marco Común Europeo de Referencia (CEFR) de referencia',
  })
  cefrLevels!: string[];
}

/**
 * Entidad de lectura devuelta por los endpoints de `/readings`.
 * Refleja una fila de la tabla `readings` en Drizzle, documentada explícitamente
 * para que Scalar muestre cada campo.
 */
export class ReadingDto {
  @ApiProperty({ example: 42, description: 'Identificador único de la lectura' })
  id!: number;

  @ApiProperty({ example: 7, description: 'Identificador del usuario propietario' })
  userId!: number;

  @ApiProperty({ example: 'The Rise of TypeScript', description: 'Título de la lectura' })
  title!: string;

  @ApiProperty({
    example: 'How a small Microsoft project became the default for web backends.',
    description: 'Resumen breve introductorio de la lectura',
  })
  description!: string;

  @ApiProperty({
    description: 'Cuerpo completo de la lectura en texto plano.',
    example: 'TypeScript was first released in 2012...',
  })
  content!: string;

  @ApiProperty({
    example: 'technology',
    nullable: true,
    description: 'Categoría temática de la lectura',
  })
  category!: string | null;

  @ApiProperty({
    example: 'medium',
    nullable: true,
    description: 'Nivel de dificultad aplicado al generar la lectura',
  })
  difficulty!: string | null;

  @ApiProperty({
    example: 'en',
    enum: ['es', 'en', 'fr', 'it'],
    description: 'Idioma objetivo en el que fue generada la lectura (`es`, `en`, `fr` o `it`)',
  })
  language!: string;

  @ApiProperty({
    example: 280,
    description: 'Conteo total de palabras de la lectura generada',
    nullable: true,
  })
  wordCount!: number | null;

  @ApiProperty({
    example: 'pending',
    enum: ['pending', 'completed'],
    description: 'Estado actual de la lectura (`pending` o `completed`)',
  })
  status!: string;

  @ApiProperty({
    example: 87,
    nullable: true,
    description:
      'Calificación obtenida tras evaluar la comprensión (0–100); null si sigue pendiente.',
  })
  score!: number | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description: 'Retroalimentación generada por IA tras la evaluación; null si sigue pendiente.',
  })
  feedback!: string | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Resumen escrito por el usuario al enviar la evaluación. Es null hasta que se evalúa.',
  })
  userResponse!: string | null;

  @ApiProperty({
    example: false,
    nullable: true,
    description: 'Indica si el usuario aprobó (score >= 80). Es null hasta la evaluación.',
  })
  passed!: boolean | null;

  @ApiProperty({
    example: '2026-08-31T15:16:43.474Z',
    format: 'date-time',
    description: 'Fecha y hora de creación de la lectura',
  })
  createdAt!: Date;

  @ApiProperty({
    example: null,
    nullable: true,
    format: 'date-time',
    description: 'Fecha y hora de la última actualización',
  })
  updatedAt!: Date | null;

  @ApiProperty({
    example: null,
    nullable: true,
    format: 'date-time',
    description: 'Marca temporal de borrado lógico (soft-delete).',
  })
  deletedAt!: Date | null;
}

/**
 * Estructura de `data` para `/readings/{id}/evaluate` (200).
 */
export class EvaluationResultDto {
  @ApiProperty({
    example: 87,
    minimum: 0,
    maximum: 100,
    description: 'Puntuación de comprensión lectora de 0 a 100',
  })
  score!: number;

  @ApiProperty({ example: true, description: 'Es true cuando la puntuación es >= 80' })
  passed!: boolean;

  @ApiProperty({
    example: 'Your summary captured the main point about TypeScript adoption.',
    description: 'Retroalimentación generada por la IA para el usuario',
  })
  feedback!: string;

  @ApiProperty({
    example: 'TypeScript adoption grew because of better tooling and gradual typing.',
    description: 'Copia del resumen enviado por el usuario para comodidad del cliente.',
  })
  userResponse!: string;

  @ApiProperty({
    type: () => ReadingDto,
    description: 'Registro actualizado de la lectura evaluada',
  })
  reading!: ReadingDto;
}

/**
 * Elemento individual del desglose palabra por palabra de una consulta contextual.
 */
export class WordBreakdownItemDto {
  @ApiProperty({
    example: 'parta',
    description: 'Token exactly as it appears in the selected word or expression',
  })
  token!: string;

  @ApiProperty({
    example: 'partir',
    description: 'Dictionary base form (lemma) of the token',
  })
  lemma!: string;

  @ApiProperty({
    example: 'verbo',
    description: 'Grammatical category written in the reading target language',
  })
  partOfSpeech!: string;

  @ApiProperty({
    example: 'Dividir algo en partes o golpear con fuerza.',
    description: 'Concise dictionary definition of the token in the reading target language',
  })
  literalDefinition!: string;

  @ApiProperty({
    required: false,
    example: 'verbo principal en presente de subjuntivo dentro de la exclamación',
    description: 'Optional grammatical or semantic role of the token inside the phrase',
  })
  roleInPhrase?: string;
}

/**
 * Alternativa natural de expresión en el mismo idioma objetivo.
 */
export class AlternativeExpressionDto {
  @ApiProperty({
    example: '¡Qué mala suerte tengo!',
    description: 'Natural alternative expression in the same target language',
  })
  expression!: string;

  @ApiProperty({
    required: false,
    example: 'coloquial',
    description: 'Optional register or tone label in the reading target language',
  })
  register?: string;

  @ApiProperty({
    example: 'Expresa frustración cotidiana sin sonar agresivo.',
    description: 'Short usage note in the reading target language',
  })
  note!: string;
}

/**
 * Otro contexto real de uso para la palabra o expresión consultada.
 */
export class UsageContextDto {
  @ApiProperty({
    example: 'Algo muy improbable',
    description: 'Short label for the alternative situation or context',
  })
  contextLabel!: string;

  @ApiProperty({
    example: 'Se emplea para enfatizar incredulidad o apostar a que algo no ocurrirá.',
    description: 'Explanation of how the expression shifts meaning in this context',
  })
  explanation!: string;

  @ApiProperty({
    example: 'Si llega puntual hoy, que me parta un rayo.',
    description: 'Natural example sentence strictly in the reading target language',
  })
  example!: string;
}

/**
 * Entrada persistida de explicación o elemento del glosario personal del usuario.
 */
export class GlossaryEntryDto {
  @ApiProperty({ example: 15, description: 'Unique explanation identifier' })
  id!: number;

  @ApiProperty({ example: 42, description: 'Identifier of the source reading' })
  readingId!: number;

  @ApiProperty({
    example: 'Una tarde inesperada en el barrio',
    description: 'Title of the source reading where the term was consulted',
  })
  readingTitle!: string;

  @ApiProperty({
    example: true,
    description: 'Indicates whether the source reading is still active and available to open',
  })
  readingAvailable!: boolean;

  @ApiProperty({
    example: 'que me parta un rayo',
    description: 'Original selected word, phrase, or sentence',
  })
  word!: string;

  @ApiProperty({
    example: 'que me parta un rayo',
    description: 'Normalized lookup key used for deduplication and caching',
  })
  normalizedWord!: string;

  @ApiProperty({
    enum: ['word', 'phrase'],
    example: 'phrase',
    description: 'Whether the consulted item is a single word or a multi-word phrase/sentence',
  })
  entryType!: 'word' | 'phrase';

  @ApiProperty({
    example: 'es',
    description: 'ISO target language code of the source reading',
  })
  language!: string;

  @ApiProperty({
    example: 'medium',
    description: 'Reading difficulty level used to adapt the explanation depth',
  })
  difficulty!: string;

  @ApiProperty({
    type: 'string',
    nullable: true,
    example: 'Juan miró la tormenta y dijo que me parta un rayo.',
    description: 'Optional surrounding excerpt captured from the reading',
  })
  context!: string | null;

  @ApiProperty({
    type: 'string',
    nullable: true,
    example: 'Literalmente significa recibir el impacto directo de un rayo.',
    description: 'Literal word-for-word meaning contrasted with the idiomatic sense',
  })
  literalMeaning!: string | null;

  @ApiProperty({
    example: 'En este pasaje expresa enojo o frustración exagerada ante una situación inesperada.',
    description: 'Contextual explanation grounded in the generated reading',
  })
  explanation!: string;

  @ApiProperty({
    type: () => [WordBreakdownItemDto],
    description: 'Word-by-word dictionary breakdown of the consulted term',
  })
  wordBreakdown!: WordBreakdownItemDto[];

  @ApiProperty({
    type: () => [AlternativeExpressionDto],
    description: 'Alternative ways to express the same idea in the target language',
  })
  otherWaysToSay!: AlternativeExpressionDto[];

  @ApiProperty({
    type: () => [UsageContextDto],
    description: 'Other real-world situations and examples where this expression is used',
  })
  otherContexts!: UsageContextDto[];

  @ApiProperty({
    example: true,
    description: 'Indicates whether the user bookmarked this entry in their personal glossary',
  })
  isSaved!: boolean;

  @ApiProperty({
    example: '2026-11-13T03:00:00.000Z',
    nullable: true,
    format: 'date-time',
    description: 'Timestamp when the entry was saved to the glossary',
  })
  savedAt!: Date | null;

  @ApiProperty({
    example: '2026-11-13T02:55:00.000Z',
    format: 'date-time',
    description: 'Timestamp when the explanation was created',
  })
  createdAt!: Date;

  @ApiProperty({
    example: '2026-11-13T03:00:00.000Z',
    format: 'date-time',
    description: 'Timestamp of the last update to this explanation entry',
  })
  updatedAt!: Date;
}

/**
 * Estructura de `data` para `/readings/{id}/explanations` (201).
 */
export class ExplanationResultDto {
  @ApiProperty({
    example: 15,
    nullable: true,
    required: false,
    description: 'Identifier of the persisted explanation record',
  })
  id?: number | null;

  @ApiProperty({
    example: 'que me parta un rayo',
    description: 'Selected word, expression, or sentence that was explained',
  })
  word!: string;

  @ApiProperty({
    enum: ['word', 'phrase'],
    example: 'phrase',
    description: 'Whether the consulted item is a single word or a multi-word phrase/sentence',
  })
  entryType!: 'word' | 'phrase';

  @ApiProperty({
    example: 'es',
    description: 'Target language code of the explanation',
  })
  language!: string;

  @ApiProperty({
    example: 'medium',
    description: 'Difficulty level to which the explanation was adapted',
  })
  difficulty!: string;

  @ApiProperty({
    type: 'string',
    nullable: true,
    example: 'Literalmente significa recibir el impacto de un rayo.',
    description: 'Literal meaning before idiomatic or contextual interpretation',
  })
  literalMeaning!: string | null;

  @ApiProperty({
    example: 'In this context, "release" means publishing a new version of software.',
    description: 'Contextual explanation of the consulted word or expression',
  })
  explanation!: string;

  @ApiProperty({
    type: () => [WordBreakdownItemDto],
    description: 'Word-by-word dictionary breakdown in the target language',
  })
  wordBreakdown!: WordBreakdownItemDto[];

  @ApiProperty({
    type: () => [AlternativeExpressionDto],
    description: 'Natural alternative ways to express the same idea in the target language',
  })
  otherWaysToSay!: AlternativeExpressionDto[];

  @ApiProperty({
    type: () => [UsageContextDto],
    description: 'Other real-world usage contexts and example sentences',
  })
  otherContexts!: UsageContextDto[];

  @ApiProperty({
    example: false,
    description: 'Indicates whether this entry is currently saved in the user personal glossary',
  })
  isSaved!: boolean;

  @ApiProperty({
    example: false,
    description: 'Indicates whether the response was served from the cached reading explanation',
  })
  cached!: boolean;

  @ApiProperty({ type: () => ReadingDto, description: 'Lectura asociada a la consulta' })
  reading!: ReadingDto;
}

// ─────────────────────────────────────────────────────────────────────────────
// IA
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Estructura de `data` para `/ia/chat` (200).
 */
export class ChatResponseDto {
  @ApiProperty({
    example: 'TypeScript was first released in 2012 by Microsoft...',
    description: 'Respuesta en texto plano generada por el proveedor de IA',
  })
  text!: string;
}

/**
 * Estructura de `data` para `POST /readings/:id/explanations/deep` (200).
 */
export class DeepExplanationResultDto {
  @ApiProperty({
    example:
      'En este contexto, "que me parta un rayo" funciona como un juramento informal para reforzar una promesa...',
    description: 'Explicación detallada en el idioma de la lectura, generada por la IA',
  })
  text!: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Salud del servicio (Health)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Estructura de `data` para `/health/live` y `/health/ready` (200).
 * Refleja el formato `HealthCheckResult` de `@nestjs/terminus`.
 */
export class HealthCheckResultDto {
  @ApiProperty({
    description:
      'Mapa de estado por dependencia. Las claves identifican cada dependencia (p. ej. "app", "db").',
    type: 'object',
    additionalProperties: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['up', 'down'] },
      },
    },
    example: {
      app: { status: 'up', uptime: 12345 },
      db: { status: 'up' },
    },
  })
  info!: Record<string, Record<string, unknown> & { status: 'up' | 'down' }>;

  @ApiProperty({
    description: 'Cuando una dependencia falla, indica la clave afectada y el motivo.',
    type: 'object',
    nullable: true,
    example: null,
    additionalProperties: { type: 'string' },
  })
  error!: Record<string, Record<string, unknown>> | null;

  @ApiProperty({
    example: 'up',
    enum: ['up', 'down'],
    description: 'Estado global de salud de la aplicación',
  })
  status!: 'up' | 'down';
}

// Reexporta ApiPropertyOptions para que el archivo sea autocontenido para consumidores externos.
export type { ApiPropertyOptions };

// ─────────────────────────────────────────────────────────────────────────────
// Sobre estándar de error (reutilizado desde common/errors/api-error.dto.ts)
// El tipo en tiempo de ejecución debe importarse para que los consumidores del spec
// puedan referenciarlo desde una ruta única.
// ─────────────────────────────────────────────────────────────────────────────

import { ApiErrorDto } from '../errors/api-error.dto';
export { ApiErrorDto };
