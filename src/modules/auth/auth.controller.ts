import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorDto } from '../../common/errors/api-error.dto';
import {
  AuthResponseDto,
  AuthSessionRevokedDto,
  AuthSessionsListDto,
  AuthTokensDto,
  AuthUserViewDto,
  EmailSentDto,
  EmailVerifiedDto,
  MfaBackupCodesDto,
  MfaConfirmDto,
  MfaDisabledDto,
  MfaSetupDto,
  MfaStatusDto,
  OAuthAuthResponseDto,
  OAuthProvidersResponseDto,
  PasswordUpdatedDto,
  RecoveryPhoneCodeSentDto,
  RecoveryPublicOptionsDto,
  RecoveryResetTokenDto,
  RecoveryStatusDto,
  RegisterResponseDto,
} from '../../common/types/api-response.dto';
import {
  ApiCreatedResponseOf,
  ApiOkResponseEmpty,
  ApiOkResponseOf,
} from '../../common/types/api-envelope.decorators';
import { AuthService } from './auth.service';
import { AuthMfaService } from './mfa/auth-mfa.service';
import { AuthRecoveryService } from './recovery/auth-recovery.service';
import { AuthOAuthService } from './oauth/auth-oauth.service';
import {
  RegisterDto,
  LoginDto,
  RefreshTokenDto,
  VerifyEmailDto,
  ForgotPasswordDto,
  ResendVerificationDto,
  ResetPasswordDto,
  OAuthExchangeDto,
  MfaCodeDto,
  MfaVerifyChallengeDto,
  MfaDisableDto,
} from './dto/auth.dto';
import {
  ConfirmPhoneEnrollmentDto,
  RecoveryCurrentPasswordDto,
  RecoveryOptionsQueryDto,
  RequestPhoneRecoveryDto,
  SetSecurityQuestionDto,
  StartPhoneEnrollmentDto,
  VerifyPhoneRecoveryDto,
  VerifySecurityQuestionDto,
} from './dto/recovery.dto';
import { Public } from '../../common/decorators/public.decorator';
import { AllowWithoutSubscription } from '../../common/decorators/allow-without-subscription.decorator';
import { AllowAdminSession } from '../../common/decorators/admin-only.decorator';
import { AppHttpException } from '../../common/errors/app-http.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { apiOk, type ApiResponse } from '../../common/types/api-response.type';
import { CAPTCHA_ACTIONS, RateLimitByIp, RequireCaptcha } from '../security';

/**
 * Controlador de autenticación y gestión de sesiones (`/auth`).
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly oauth: AuthOAuthService,
    private readonly mfa: AuthMfaService,
    private readonly recovery: AuthRecoveryService,
  ) {}

  /**
   * Registra un usuario nuevo y devuelve su perfil público junto con el par de tokens.
   *
   * Cuando la verificación de correo es obligatoria, `tokens` llega `null` y el
   * usuario debe confirmar su correo antes de poder iniciar sesión.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.REGISTER)
  @RateLimitByIp({ action: 'auth_register', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a new account and return access and refresh tokens',
    description:
      'When email verification is required, `tokens` is `null` and `emailVerificationRequired` is `true`: the account must confirm its email address before signing in.',
  })
  @ApiCreatedResponseOf(RegisterResponseDto)
  @ApiConflictResponse({
    description: 'El correo electrónico ya está en uso',
    type: ApiErrorDto,
  })
  @ApiBadRequestResponse({ description: 'Error de validación', type: ApiErrorDto })
  async register(@Body() dto: RegisterDto): Promise<ApiResponse<RegisterResponseDto>> {
    const result = await this.auth.register(dto);
    return apiOk('User registered successfully', result);
  }

  /**
   * Confirma el correo de una cuenta con el token recibido por correo.
   */
  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm the email address of an account',
    description:
      'Consumes the single-use token delivered by email. The token expires 24 hours after it was issued.',
  })
  @ApiOkResponseOf(EmailVerifiedDto)
  @ApiBadRequestResponse({
    description: 'The token is invalid, expired or has already been used',
    type: ApiErrorDto,
  })
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<ApiResponse<EmailVerifiedDto>> {
    const result = await this.auth.verifyEmail(dto.token);
    return apiOk('Email verified successfully', result);
  }

  /**
   * Solicita el envío del correo de restablecimiento de contraseña.
   *
   * La respuesta es idéntica exista o no la cuenta, para no permitir enumerar
   * los correos registrados.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.FORGOT_PASSWORD)
  @RateLimitByIp({ action: 'auth_forgot_password', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request a password reset email',
    description:
      'The response is always the same, whether or not the account exists, so that registered email addresses cannot be discovered.',
  })
  @ApiOkResponseOf(EmailSentDto)
  @ApiBadRequestResponse({ description: 'Error de validación', type: ApiErrorDto })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<ApiResponse<EmailSentDto>> {
    const result = await this.auth.forgotPassword(dto.email);
    return apiOk('If the account exists, a password reset email has been sent', result);
  }

  /**
   * Reenvía el correo de confirmación de cuenta si esta sigue sin verificarse.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.RESEND_VERIFICATION)
  @RateLimitByIp({ action: 'auth_resend_verification', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resend the account confirmation email',
    description:
      'The response is always the same, whether or not the account exists or is already verified.',
  })
  @ApiOkResponseOf(EmailSentDto)
  @ApiBadRequestResponse({ description: 'Error de validación', type: ApiErrorDto })
  async resendVerification(@Body() dto: ResendVerificationDto): Promise<ApiResponse<EmailSentDto>> {
    const result = await this.auth.resendVerification(dto.email);
    return apiOk(
      'If the account exists and is unverified, a confirmation email has been sent',
      result,
    );
  }

  /**
   * Establece una nueva contraseña usando un token de restablecimiento válido.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.RESET_PASSWORD)
  @RateLimitByIp({ action: 'auth_reset_password', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set a new password using a password reset token',
    description:
      'The token is single-use and expires 60 minutes after it was issued. All active sessions of the account are revoked.',
  })
  @ApiOkResponseOf(PasswordUpdatedDto)
  @ApiBadRequestResponse({
    description: 'The token is invalid, expired or has already been used',
    type: ApiErrorDto,
  })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<ApiResponse<PasswordUpdatedDto>> {
    const result = await this.auth.resetPassword(dto.token, dto.password);
    return apiOk('Password updated successfully', result);
  }

  /**
   * Autentica al usuario con correo y contraseña y devuelve su perfil público junto con los tokens.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.LOGIN)
  @RateLimitByIp({ action: 'auth_login', maxRequests: 20, windowMs: 15 * 60_000 })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Autenticar usuario con correo electrónico y contraseña' })
  @ApiOkResponseOf(AuthResponseDto)
  @ApiUnauthorizedResponse({ description: 'Credenciales inválidas', type: ApiErrorDto })
  @ApiForbiddenResponse({
    description: 'This account uses an OAuth provider and cannot sign in with a password',
    type: ApiErrorDto,
  })
  @ApiBadRequestResponse({ description: 'Error de validación', type: ApiErrorDto })
  async login(@Body() dto: LoginDto): Promise<ApiResponse<AuthResponseDto>> {
    const result = await this.auth.login(dto);
    return apiOk('Login successful', result);
  }

  /**
   * Lista los proveedores OAuth registrados y devuelve su estado y configuración pública.
   */
  @Public()
  @Get('oauth/providers')
  @ApiOperation({
    summary: 'List configured external OAuth 2.0 / OIDC providers and their public client metadata',
  })
  @ApiOkResponseOf(OAuthProvidersResponseDto)
  listOAuthProviders(): ApiResponse<OAuthProvidersResponseDto> {
    const result = this.oauth.listProviders();
    return apiOk('Available OAuth providers', result);
  }

  /**
   * Canjea el código de autorización y el verificador PKCE del proveedor para iniciar una sesión en DolyNation.
   */
  @Public()
  @Post('oauth/:provider/exchange')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange an OAuth authorization code + PKCE verifier for DolyNation session tokens',
  })
  @ApiParam({
    name: 'provider',
    enum: ['google', 'microsoft'],
    description: 'External OAuth provider identifier',
  })
  @ApiOkResponseOf(OAuthAuthResponseDto)
  @ApiBadRequestResponse({
    description: 'Unsupported provider, invalid authorization code, or validation error',
    type: ApiErrorDto,
  })
  @ApiConflictResponse({
    description: 'An account with this email exists but has not explicitly linked this provider',
    type: ApiErrorDto,
  })
  @ApiForbiddenResponse({
    description:
      'OAuth provider email is unverified or administrator accounts are blocked from OAuth',
    type: ApiErrorDto,
  })
  @ApiBadGatewayResponse({
    description: 'External OAuth provider returned an unexpected upstream error',
    type: ApiErrorDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'OAuth provider is not configured on this environment',
    type: ApiErrorDto,
  })
  async exchangeOAuthCode(
    @Param('provider') provider: string,
    @Body() dto: OAuthExchangeDto,
  ): Promise<ApiResponse<OAuthAuthResponseDto>> {
    const result = await this.oauth.exchangeCode(provider, dto);
    return apiOk('OAuth login successful', result);
  }

  /**
   * Valida y rota el refresh token para devolver un nuevo par de tokens.
   */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Intercambiar un refresh token por un nuevo par de tokens de acceso y actualización',
  })
  @ApiOkResponseOf(AuthTokensDto)
  @ApiUnauthorizedResponse({
    description: 'Refresh token inválido o expirado',
    type: ApiErrorDto,
  })
  async refresh(@Body() dto: RefreshTokenDto): Promise<ApiResponse<AuthTokensDto>> {
    const tokens = await this.auth.refresh(dto.refreshToken);
    return apiOk('Token refreshed', tokens);
  }

  /**
   * Invalida el refresh token indicado para cerrar esta sesión; el access token actual conserva su vigencia hasta expirar.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cerrar la sesión actual invalidando su refresh token',
  })
  @ApiOkResponseEmpty()
  @ApiUnauthorizedResponse({
    description: 'Autenticación faltante o inválida',
    type: ApiErrorDto,
  })
  @ApiBadRequestResponse({ description: 'Error de validación', type: ApiErrorDto })
  async logout(
    @CurrentUser() current: AuthUser,
    @Body() dto: RefreshTokenDto,
  ): Promise<ApiResponse<null>> {
    await this.auth.logout(current.id, dto.refreshToken);
    return apiOk('Logged out', null);
  }

  /**
   * Invalida todos los refresh tokens activos del usuario e incrementa `token_version`
   * para revocar de inmediato todas las sesiones en todos los dispositivos.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cerrar todas las sesiones invalidando de inmediato todos los tokens de acceso y actualización del usuario',
  })
  @ApiOkResponseEmpty()
  @ApiUnauthorizedResponse({
    description: 'Autenticación faltante o inválida',
    type: ApiErrorDto,
  })
  async logoutAll(@CurrentUser() current: AuthUser): Promise<ApiResponse<null>> {
    await this.auth.logoutAll(current.id);
    return apiOk('Logged out from all sessions', null);
  }

  /**
   * Lista las sesiones activas por dispositivo de la cuenta autenticada.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Get('sessions')
  @ApiOperation({
    summary: 'List active sessions and device metadata for the authenticated user',
  })
  @ApiOkResponseOf(AuthSessionsListDto)
  @ApiUnauthorizedResponse({
    description: 'Autenticación faltante o inválida',
    type: ApiErrorDto,
  })
  async listSessions(@CurrentUser() current: AuthUser): Promise<ApiResponse<AuthSessionsListDto>> {
    const result = await this.auth.listSessions(current.id, current.sessionId);
    return apiOk('Active sessions', result);
  }

  /**
   * Revoca de forma remota e inmediata una sesión específica del usuario.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Delete('sessions/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Revoke a specific active session by ID (immediate remote logout)',
  })
  @ApiParam({ name: 'id', type: Number, description: 'Session ID returned by GET /auth/sessions' })
  @ApiOkResponseOf(AuthSessionRevokedDto)
  @ApiUnauthorizedResponse({
    description: 'Autenticación faltante o inválida',
    type: ApiErrorDto,
  })
  async revokeSession(
    @CurrentUser() current: AuthUser,
    @Param('id', ParseIntPipe) sessionId: number,
  ): Promise<ApiResponse<AuthSessionRevokedDto>> {
    const result = await this.auth.revokeSession(current.id, sessionId, current.sessionId);
    return apiOk('Session revoked', result);
  }

  /**
   * Consulta el estado actual de MFA (TOTP) y códigos de respaldo disponibles.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Get('mfa/status')
  @ApiOperation({ summary: 'Get MFA (TOTP) status and remaining backup codes count' })
  @ApiOkResponseOf(MfaStatusDto)
  @ApiUnauthorizedResponse({
    description: 'Autenticación faltante o inválida',
    type: ApiErrorDto,
  })
  async getMfaStatus(@CurrentUser() current: AuthUser): Promise<ApiResponse<MfaStatusDto>> {
    const result = await this.mfa.getStatus(current.id);
    return apiOk('MFA status', result);
  }

  /**
   * Inicia la configuración MFA generando un secreto TOTP y su URI otpauth para código QR.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Initiate TOTP MFA setup and return QR otpauth URI' })
  @ApiOkResponseOf(MfaSetupDto)
  @ApiConflictResponse({ description: 'MFA is already enabled', type: ApiErrorDto })
  @ApiUnauthorizedResponse({ description: 'Autenticación faltante o inválida', type: ApiErrorDto })
  async setupMfa(@CurrentUser() current: AuthUser): Promise<ApiResponse<MfaSetupDto>> {
    const result = await this.mfa.setup(current.id);
    return apiOk('MFA setup initiated', result);
  }

  /**
   * Confirma el código TOTP inicial, activa MFA y devuelve los códigos de respaldo.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('mfa/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm TOTP setup code, enable MFA, and issue backup codes' })
  @ApiOkResponseOf(MfaConfirmDto)
  @ApiBadRequestResponse({
    description: 'MFA setup required or validation error',
    type: ApiErrorDto,
  })
  @ApiUnauthorizedResponse({ description: 'Invalid TOTP code', type: ApiErrorDto })
  @ApiConflictResponse({ description: 'MFA is already enabled', type: ApiErrorDto })
  async confirmMfa(
    @CurrentUser() current: AuthUser,
    @Body() dto: MfaCodeDto,
  ): Promise<ApiResponse<MfaConfirmDto>> {
    const result = await this.mfa.confirm(current.id, dto.code);
    return apiOk('MFA enabled successfully', result);
  }

  /**
   * Completa el inicio de sesión validando el reto MFA con TOTP o código de respaldo.
   */
  @Public()
  @RateLimitByIp({ action: 'auth_mfa_verify', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete sign-in by verifying an MFA challenge with TOTP or backup code',
  })
  @ApiOkResponseOf(AuthResponseDto)
  @ApiUnauthorizedResponse({
    description: 'Invalid/expired MFA challenge or invalid verification code',
    type: ApiErrorDto,
  })
  @ApiBadRequestResponse({ description: 'Error de validación', type: ApiErrorDto })
  async verifyMfaChallenge(
    @Body() dto: MfaVerifyChallengeDto,
  ): Promise<ApiResponse<AuthResponseDto>> {
    const result = await this.mfa.verifyChallenge(dto.challengeToken, dto.code);
    return apiOk('MFA verification successful', result);
  }

  /**
   * Regenera los 8 códigos de respaldo de un solo uso tras confirmar un código TOTP vigente.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('mfa/backup-codes/regenerate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Regenerate single-use MFA backup codes' })
  @ApiOkResponseOf(MfaBackupCodesDto)
  @ApiBadRequestResponse({ description: 'MFA is not enabled', type: ApiErrorDto })
  @ApiUnauthorizedResponse({ description: 'Invalid TOTP code', type: ApiErrorDto })
  async regenerateBackupCodes(
    @CurrentUser() current: AuthUser,
    @Body() dto: MfaCodeDto,
  ): Promise<ApiResponse<MfaBackupCodesDto>> {
    const result = await this.mfa.regenerateBackupCodes(current.id, dto.code);
    return apiOk('Backup codes regenerated', result);
  }

  /**
   * Desactiva MFA validando código TOTP/respaldo y contraseña vigente cuando aplique.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable TOTP MFA for the authenticated account' })
  @ApiOkResponseOf(MfaDisabledDto)
  @ApiBadRequestResponse({ description: 'MFA is not enabled', type: ApiErrorDto })
  @ApiUnauthorizedResponse({
    description: 'Invalid password or verification code',
    type: ApiErrorDto,
  })
  async disableMfa(
    @CurrentUser() current: AuthUser,
    @Body() dto: MfaDisableDto,
  ): Promise<ApiResponse<MfaDisabledDto>> {
    const result = await this.mfa.disable(current.id, dto.code, dto.password);
    return apiOk('MFA disabled', result);
  }

  /**
   * Devuelve el estado de configuración de recuperación de contraseña de la cuenta autenticada.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Get('recovery/status')
  @ApiOperation({ summary: 'Get account password recovery configuration status' })
  @ApiOkResponseOf(RecoveryStatusDto)
  @ApiUnauthorizedResponse({ description: 'Missing or invalid authentication', type: ApiErrorDto })
  async getRecoveryStatus(
    @CurrentUser() current: AuthUser,
  ): Promise<ApiResponse<RecoveryStatusDto>> {
    const result = await this.recovery.getStatus(current.id);
    return apiOk('Recovery status', result);
  }

  /**
   * Configura o actualiza la pregunta secreta de recuperación tras validar la contraseña actual.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('recovery/security-question')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Configure or update account password recovery security question' })
  @ApiOkResponseOf(RecoveryStatusDto)
  @ApiBadRequestResponse({ description: 'Validation error', type: ApiErrorDto })
  @ApiUnauthorizedResponse({ description: 'Invalid current password', type: ApiErrorDto })
  @ApiForbiddenResponse({
    description: 'Password recovery is unavailable for OAuth-only accounts',
    type: ApiErrorDto,
  })
  async setRecoverySecurityQuestion(
    @CurrentUser() current: AuthUser,
    @Body() dto: SetSecurityQuestionDto,
  ): Promise<ApiResponse<RecoveryStatusDto>> {
    const result = await this.recovery.setSecurityQuestion(current.id, dto);
    return apiOk('Security question updated', result);
  }

  /**
   * Elimina la pregunta secreta configurada tras validar la contraseña vigente.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('recovery/security-question/remove')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove configured password recovery security question' })
  @ApiOkResponseOf(RecoveryStatusDto)
  @ApiUnauthorizedResponse({ description: 'Invalid current password', type: ApiErrorDto })
  async removeRecoverySecurityQuestion(
    @CurrentUser() current: AuthUser,
    @Body() dto: RecoveryCurrentPasswordDto,
  ): Promise<ApiResponse<RecoveryStatusDto>> {
    const result = await this.recovery.removeSecurityQuestion(current.id, dto.currentPassword);
    return apiOk('Security question removed', result);
  }

  /**
   * Envía un código OTP por SMS o llamada telefónica para verificar y vincular un número de recuperación.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @RateLimitByIp({ action: 'auth_recovery_phone_enroll', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('recovery/phone/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send SMS or voice OTP to verify a recovery phone number' })
  @ApiOkResponseOf(RecoveryPhoneCodeSentDto)
  @ApiBadRequestResponse({ description: 'Validation error', type: ApiErrorDto })
  @ApiUnauthorizedResponse({ description: 'Invalid current password', type: ApiErrorDto })
  @ApiBadGatewayResponse({
    description: 'Upstream phone delivery provider error',
    type: ApiErrorDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'Phone recovery channels are not enabled',
    type: ApiErrorDto,
  })
  async startPhoneEnrollment(
    @CurrentUser() current: AuthUser,
    @Body() dto: StartPhoneEnrollmentDto,
  ): Promise<ApiResponse<RecoveryPhoneCodeSentDto>> {
    const result = await this.recovery.startPhoneEnrollment(current.id, dto);
    return apiOk('Phone verification code sent', result);
  }

  /**
   * Confirma el código OTP de verificación y guarda el número telefónico verificado.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @RateLimitByIp({ action: 'auth_recovery_phone_confirm', maxRequests: 15, windowMs: 15 * 60_000 })
  @Post('recovery/phone/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify OTP code and save recovery phone number' })
  @ApiOkResponseOf(RecoveryStatusDto)
  @ApiUnauthorizedResponse({ description: 'Invalid or expired OTP code', type: ApiErrorDto })
  async confirmPhoneEnrollment(
    @CurrentUser() current: AuthUser,
    @Body() dto: ConfirmPhoneEnrollmentDto,
  ): Promise<ApiResponse<RecoveryStatusDto>> {
    const result = await this.recovery.confirmPhoneEnrollment(current.id, dto.code);
    return apiOk('Recovery phone verified', result);
  }

  /**
   * Elimina el teléfono verificado de recuperación tras validar la contraseña vigente.
   */
  @ApiBearerAuth('access-token')
  @AllowWithoutSubscription()
  @AllowAdminSession()
  @Post('recovery/phone/remove')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove verified recovery phone number' })
  @ApiOkResponseOf(RecoveryStatusDto)
  @ApiUnauthorizedResponse({ description: 'Invalid current password', type: ApiErrorDto })
  async removeRecoveryPhone(
    @CurrentUser() current: AuthUser,
    @Body() dto: RecoveryCurrentPasswordDto,
  ): Promise<ApiResponse<RecoveryStatusDto>> {
    const result = await this.recovery.removePhone(current.id, dto.currentPassword);
    return apiOk('Recovery phone removed', result);
  }

  /**
   * Consulta qué canales adicionales de recuperación (pregunta secreta, SMS, llamada) tiene listos una cuenta.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.FORGOT_PASSWORD)
  @RateLimitByIp({ action: 'auth_recovery_options', maxRequests: 15, windowMs: 15 * 60_000 })
  @Post('recovery/options')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Query available password recovery channels for an email address' })
  @ApiOkResponseOf(RecoveryPublicOptionsDto)
  @ApiBadRequestResponse({ description: 'Validation error', type: ApiErrorDto })
  async getRecoveryOptions(
    @Body() dto: RecoveryOptionsQueryDto,
  ): Promise<ApiResponse<RecoveryPublicOptionsDto>> {
    const result = await this.recovery.getRecoveryOptions(dto.email);
    return apiOk('Recovery options resolved', result);
  }

  /**
   * Verifica la respuesta a la pregunta secreta y devuelve un token temporal de restablecimiento.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.FORGOT_PASSWORD)
  @RateLimitByIp({
    action: 'auth_recovery_question_verify',
    maxRequests: 10,
    windowMs: 15 * 60_000,
  })
  @Post('recovery/security-question/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify security question answer and issue a short-lived password reset token',
  })
  @ApiOkResponseOf(RecoveryResetTokenDto)
  @ApiBadRequestResponse({ description: 'Validation error', type: ApiErrorDto })
  @ApiUnauthorizedResponse({ description: 'Invalid security question answer', type: ApiErrorDto })
  async verifyRecoverySecurityQuestion(
    @Body() dto: VerifySecurityQuestionDto,
  ): Promise<ApiResponse<RecoveryResetTokenDto>> {
    const result = await this.recovery.verifySecurityQuestion(dto.email, dto.answer);
    return apiOk('Security answer verified', result);
  }

  /**
   * Solicita un código OTP por SMS o llamada telefónica para restablecer la contraseña.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.FORGOT_PASSWORD)
  @RateLimitByIp({ action: 'auth_recovery_phone_request', maxRequests: 10, windowMs: 15 * 60_000 })
  @Post('recovery/phone/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send SMS or voice OTP to reset a forgotten password' })
  @ApiOkResponseOf(RecoveryPhoneCodeSentDto)
  @ApiBadRequestResponse({ description: 'Validation error', type: ApiErrorDto })
  @ApiBadGatewayResponse({
    description: 'Upstream phone delivery provider error',
    type: ApiErrorDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'Phone recovery channels are not enabled',
    type: ApiErrorDto,
  })
  async requestPhoneRecoveryCode(
    @Body() dto: RequestPhoneRecoveryDto,
  ): Promise<ApiResponse<RecoveryPhoneCodeSentDto>> {
    const result = await this.recovery.requestPhoneRecoveryCode(dto.email, dto.channel);
    return apiOk('If eligible, a recovery verification code has been dispatched', result);
  }

  /**
   * Verifica un código OTP recibido por SMS o llamada y emite un token de un solo uso para restablecer clave.
   */
  @Public()
  @RequireCaptcha(CAPTCHA_ACTIONS.FORGOT_PASSWORD)
  @RateLimitByIp({ action: 'auth_recovery_phone_verify', maxRequests: 15, windowMs: 15 * 60_000 })
  @Post('recovery/phone/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify SMS or voice OTP and issue a short-lived password reset token',
  })
  @ApiOkResponseOf(RecoveryResetTokenDto)
  @ApiBadRequestResponse({ description: 'Validation error', type: ApiErrorDto })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired OTP code', type: ApiErrorDto })
  async verifyPhoneRecoveryCode(
    @Body() dto: VerifyPhoneRecoveryDto,
  ): Promise<ApiResponse<RecoveryResetTokenDto>> {
    const result = await this.recovery.verifyPhoneRecoveryCode(dto.email, dto.channel, dto.code);
    return apiOk('Recovery code verified', result);
  }

  /**
   * Devuelve el perfil público del usuario autenticado, sin exponer datos sensibles.
   */
  @ApiBearerAuth('access-token')
  @AllowAdminSession()
  @Get('me')
  @ApiOperation({ summary: 'Devolver el perfil público del usuario autenticado actual' })
  @ApiOkResponseOf(AuthUserViewDto)
  @ApiForbiddenResponse({
    description: 'Se requiere una suscripción activa (SUBSCRIPTION_REQUIRED)',
    type: ApiErrorDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Autenticación faltante o inválida',
    type: ApiErrorDto,
  })
  async me(@CurrentUser() current: AuthUser): Promise<ApiResponse<AuthUserViewDto>> {
    const user = await this.auth.me(current.id);
    if (!user) {
      throw new AppHttpException(ErrorCode.RESOURCE_NOT_FOUND, { resource: 'User' });
    }
    return apiOk('Current user', user);
  }
}
