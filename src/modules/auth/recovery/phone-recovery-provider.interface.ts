/** Canal de entrega telefónica de códigos de verificación/recuperación. */
export type PhoneDeliveryChannel = 'sms' | 'voice';

/** Modo operativo activo del proveedor telefónico. */
export type PhoneRecoveryMode = 'disabled' | 'mock' | 'twilio';

/** Datos necesarios para despachar un código temporal por SMS o llamada. */
export interface SendPhoneCodeInput {
  phoneE164: string;
  channel: PhoneDeliveryChannel;
  code: string;
  locale: string;
}

/** Resultado del despacho hacia el proveedor telefónico. */
export interface SendPhoneCodeResult {
  providerRef?: string;
}

/** Datos para validar un código OTP contra un proveedor con verificación externa (ej. Twilio Verify). */
export interface VerifyExternalCodeInput {
  phoneE164: string;
  code: string;
}

/** Token de inyección para el proveedor de recuperación por teléfono. */
export const PHONE_RECOVERY_PROVIDER = Symbol('PHONE_RECOVERY_PROVIDER');

/**
 * Contrato Strategy/Adapter para abstraer envío de OTP por SMS o llamada telefónica
 * (`twilio`, `mock` en desarrollo/CI o `disabled`).
 */
export interface PhoneRecoveryProvider {
  readonly mode: PhoneRecoveryMode;
  readonly isConfigured: boolean;
  readonly usesExternalVerification: boolean;
  sendCode(input: SendPhoneCodeInput): Promise<SendPhoneCodeResult>;
  verifyExternalCode?(input: VerifyExternalCodeInput): Promise<boolean>;
}
