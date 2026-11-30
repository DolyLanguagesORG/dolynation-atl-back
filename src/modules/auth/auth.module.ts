import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { UsersModule } from '../users/users.module';
import { ReadingsModule } from '../readings/readings.module';
import { MailModule } from '../mail/mail.module';
import { AuthEmailTokenService } from './auth-email-token.service';
import { AuthMfaService } from './mfa/auth-mfa.service';
import { AuthRecoveryService } from './recovery/auth-recovery.service';
import { MockPhoneRecoveryProvider } from './recovery/mock-phone-recovery.provider';
import { PHONE_RECOVERY_PROVIDER } from './recovery/phone-recovery-provider.interface';
import { TwilioPhoneRecoveryProvider } from './recovery/twilio-phone-recovery.provider';
import { AppConfigService } from '../../config/env.config';
import { AuthOAuthService } from './oauth/auth-oauth.service';
import { GoogleOAuthProvider } from './oauth/google-oauth.provider';
import { MicrosoftOAuthProvider } from './oauth/microsoft-oauth.provider';
import { OidcJwksVerifier } from './oauth/oidc-jwks.verifier';
import type { EnvSchema } from '../../config/env.validation';

/**
 * Módulo de autenticación y gestión de sesiones JWT.
 * Configura Passport y JwtModule con el secreto y tiempo de expiración desde las variables de entorno.
 */
@Module({
  imports: [
    UsersModule,
    ReadingsModule,
    MailModule,
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvSchema, true>) => {
        const secret = config.get('JWT_SECRET', { infer: true });
        if (!secret) throw new Error('JWT_SECRET is not configured');
        return {
          secret,
          signOptions: { expiresIn: config.get('JWT_ACCESS_TTL', { infer: true }) },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthMfaService,
    {
      provide: PHONE_RECOVERY_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const recovery = config.recovery;
        if (recovery.phoneProvider === 'twilio') {
          return new TwilioPhoneRecoveryProvider({
            accountSid: recovery.twilioAccountSid,
            authToken: recovery.twilioAuthToken,
            verifyServiceSid: recovery.twilioVerifyServiceSid,
            fromNumber: recovery.twilioFromNumber,
            timeoutMs: recovery.twilioTimeoutMs,
          });
        }
        return new MockPhoneRecoveryProvider(recovery.phoneProvider);
      },
    },
    AuthRecoveryService,
    AuthEmailTokenService,
    JwtStrategy,
    OidcJwksVerifier,
    GoogleOAuthProvider,
    MicrosoftOAuthProvider,
    AuthOAuthService,
  ],
  exports: [AuthService, AuthMfaService, AuthRecoveryService, AuthOAuthService],
})
export class AuthModule {}
