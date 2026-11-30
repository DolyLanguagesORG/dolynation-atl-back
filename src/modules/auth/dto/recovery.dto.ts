import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { E164_PHONE_REGEX, SECURITY_QUESTION_KEYS } from '../recovery/recovery.constants';

const RECOVERY_PHONE_CHANNELS = ['sms', 'voice'] as const;

/**
 * Request body for verifying the current password before modifying recovery settings.
 */
export class RecoveryCurrentPasswordDto {
  @ApiPropertyOptional({
    minLength: 1,
    maxLength: 128,
    description: 'Current account password required when changing or removing recovery methods',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}

/**
 * Request body to configure or update the account security question and answer.
 */
export class SetSecurityQuestionDto {
  @ApiProperty({
    enum: SECURITY_QUESTION_KEYS,
    example: 'first_pet',
    description: 'Catalog key identifying the security question',
  })
  @IsString()
  @IsIn(SECURITY_QUESTION_KEYS)
  questionKey!: (typeof SECURITY_QUESTION_KEYS)[number];

  @ApiProperty({
    minLength: 2,
    maxLength: 120,
    example: 'Pelusa',
    description: 'Security answer (normalized and hashed with Argon2id on the server)',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  answer!: string;

  @ApiPropertyOptional({
    minLength: 1,
    maxLength: 128,
    description: 'Current account password to authorize the update',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}

/**
 * Request body to start phone verification for SMS and voice password recovery.
 */
export class StartPhoneEnrollmentDto {
  @ApiProperty({
    example: '+525512345678',
    description: 'Phone number in international E.164 format (e.g. +525512345678)',
  })
  @IsString()
  @Matches(E164_PHONE_REGEX, {
    message: 'phoneE164 must be a valid international phone number in E.164 format',
  })
  phoneE164!: string;

  @ApiProperty({
    enum: RECOVERY_PHONE_CHANNELS,
    example: 'sms',
    description: 'Delivery channel to send the initial verification code (`sms` or `voice`)',
  })
  @IsString()
  @IsIn(RECOVERY_PHONE_CHANNELS)
  channel!: (typeof RECOVERY_PHONE_CHANNELS)[number];

  @ApiPropertyOptional({
    minLength: 1,
    maxLength: 128,
    description: 'Current account password to authorize registering or changing the recovery phone',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}

/**
 * Request body to confirm phone ownership using the 6-digit OTP code.
 */
export class ConfirmPhoneEnrollmentDto {
  @ApiProperty({
    example: '123456',
    minLength: 4,
    maxLength: 10,
    description: 'Verification OTP code received via SMS or voice call',
  })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4,10}$/, { message: 'code must be a numeric OTP between 4 and 10 digits' })
  code!: string;
}

/**
 * Public request body to query enabled password recovery options for an email address.
 */
export class RecoveryOptionsQueryDto {
  @ApiProperty({
    example: 'user@example.com',
    format: 'email',
    description: 'Registered account email address',
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

/**
 * Public request body to validate the account security question answer.
 */
export class VerifySecurityQuestionDto {
  @ApiProperty({
    example: 'user@example.com',
    format: 'email',
    description: 'Registered account email address',
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    minLength: 1,
    maxLength: 120,
    example: 'Pelusa',
    description: 'Answer to the configured security question',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  answer!: string;
}

/**
 * Public request body to dispatch an SMS or voice call OTP code for password recovery.
 */
export class RequestPhoneRecoveryDto {
  @ApiProperty({
    example: 'user@example.com',
    format: 'email',
    description: 'Registered account email address',
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    enum: RECOVERY_PHONE_CHANNELS,
    example: 'sms',
    description: 'Phone recovery delivery channel (`sms` or `voice`)',
  })
  @IsString()
  @IsIn(RECOVERY_PHONE_CHANNELS)
  channel!: (typeof RECOVERY_PHONE_CHANNELS)[number];
}

/**
 * Public request body to verify an SMS or voice OTP and obtain a short-lived password reset token.
 */
export class VerifyPhoneRecoveryDto {
  @ApiProperty({
    example: 'user@example.com',
    format: 'email',
    description: 'Registered account email address',
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    enum: RECOVERY_PHONE_CHANNELS,
    example: 'sms',
    description: 'Phone recovery delivery channel (`sms` or `voice`)',
  })
  @IsString()
  @IsIn(RECOVERY_PHONE_CHANNELS)
  channel!: (typeof RECOVERY_PHONE_CHANNELS)[number];

  @ApiProperty({
    example: '123456',
    minLength: 4,
    maxLength: 10,
    description: 'One-time OTP code delivered via SMS or voice call',
  })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4,10}$/, { message: 'code must be a numeric OTP between 4 and 10 digits' })
  code!: string;
}
