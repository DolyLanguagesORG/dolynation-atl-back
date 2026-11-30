import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

/** Catálogo cerrado de claves de pregunta secreta soportadas en perfil y i18n. */
export const SECURITY_QUESTION_KEYS = [
  'first_pet',
  'childhood_city',
  'first_school',
  'favorite_teacher',
  'favorite_book',
  'birth_hospital',
] as const;

export type SecurityQuestionKey = (typeof SECURITY_QUESTION_KEYS)[number];

/** Minutos de vigencia de los OTP enviados por SMS o llamada telefónica. */
export const RECOVERY_OTP_TTL_MINUTES = 10;

/** Intentos fallidos máximos permitidos antes de invalidar un OTP activo. */
export const RECOVERY_OTP_MAX_ATTEMPTS = 5;

/** Minutos de vigencia del token de restablecimiento emitido tras verificar pregunta u OTP. */
export const RECOVERY_RESET_TOKEN_TTL_MINUTES = 15;

/** Expresión regular estricta para teléfonos en formato internacional E.164 (ej. +525512345678). */
export const E164_PHONE_REGEX = /^\+[1-9]\d{7,14}$/;

/** Normaliza una respuesta secreta eliminando acentos diacríticos y espacios redundantes en minúsculas. */
export function normalizeSecurityAnswer(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Enmascara un número E.164 conservando prefijo y últimos dígitos para mostrar sin exponer el número completo. */
export function maskPhoneE164(phoneE164: string): string {
  const trimmed = phoneE164.trim();
  if (trimmed.length <= 6) {
    return `${trimmed.slice(0, 2)}••••${trimmed.slice(-1)}`;
  }
  const visiblePrefix = trimmed.slice(0, 3);
  const visibleSuffix = trimmed.slice(-4);
  const maskedCount = Math.max(2, trimmed.length - visiblePrefix.length - visibleSuffix.length);
  return `${visiblePrefix}${'•'.repeat(maskedCount)}${visibleSuffix}`;
}

/** Genera un código numérico aleatorio de 6 dígitos mediante CSPRNG (`crypto.randomInt`). */
export function generateSixDigitOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Calcula el hash SHA-256 hexadecimal del código OTP normalizado. */
export function hashRecoveryOtp(code: string): string {
  return createHash('sha256').update(code.trim(), 'utf8').digest('hex');
}

/** Compara de forma constante un hash SHA-256 almacenado frente a un código OTP recibido. */
export function timingSafeOtpMatch(storedHex: string, candidateCode: string): boolean {
  const candidateHex = hashRecoveryOtp(candidateCode);
  const storedBuf = Buffer.from(storedHex, 'hex');
  const candidateBuf = Buffer.from(candidateHex, 'hex');
  if (storedBuf.length === 0 || storedBuf.length !== candidateBuf.length) {
    return false;
  }
  return timingSafeEqual(storedBuf, candidateBuf);
}

/** Escapa caracteres especiales para incrustar texto seguro dentro de XML TwiML. */
export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Resuelve el código de idioma corto esperado por Twilio Verify v2 (`Locale`). */
export function resolveVerifyLocale(locale: string): string {
  switch (locale.trim().toLowerCase().slice(0, 2)) {
    case 'en':
      return 'en';
    case 'fr':
      return 'fr';
    case 'it':
      return 'it';
    default:
      return 'es';
  }
}

/** Resuelve el código de idioma BCP-47 esperado por `<Say>` en TwiML. */
export function resolveVoiceLocale(locale: string): string {
  switch (locale.trim().toLowerCase().slice(0, 2)) {
    case 'en':
      return 'en-US';
    case 'fr':
      return 'fr-FR';
    case 'it':
      return 'it-IT';
    default:
      return 'es-MX';
  }
}

/** Construye TwiML seguro dictando el código OTP dígito por dígito dos veces. */
export function buildVoiceTwiml(code: string, locale: string): string {
  const voiceLocale = resolveVoiceLocale(locale);
  const digits = escapeXml(code.replace(/\D/g, '').split('').join(', '));
  switch (voiceLocale) {
    case 'en-US':
      return `<Response><Say language="en-US">Hello from DolyNation. Your verification code is: ${digits}.<Pause length="1"/> I repeat, your verification code is: ${digits}.</Say></Response>`;
    case 'fr-FR':
      return `<Response><Say language="fr-FR">Bonjour de DolyNation. Votre code de verification est : ${digits}.<Pause length="1"/> Je repete : ${digits}.</Say></Response>`;
    case 'it-IT':
      return `<Response><Say language="it-IT">Ciao da DolyNation. Il tuo codice di verifica e: ${digits}.<Pause length="1"/> Ripeto: ${digits}.</Say></Response>`;
    default:
      return `<Response><Say language="es-MX">Hola de DolyNation. Tu codigo de verificacion es: ${digits}.<Pause length="1"/> Repito, tu codigo es: ${digits}.</Say></Response>`;
  }
}

/** Construye el mensaje SMS localizado con el código temporal de 6 dígitos. */
export function buildSmsMessageBody(code: string, locale: string): string {
  const safeCode = code.trim();
  switch (locale.trim().toLowerCase().slice(0, 2)) {
    case 'en':
      return `DolyNation: your verification code is ${safeCode}. Valid for ${RECOVERY_OTP_TTL_MINUTES} minutes.`;
    case 'fr':
      return `DolyNation : votre code de verification est ${safeCode}. Valide ${RECOVERY_OTP_TTL_MINUTES} minutes.`;
    case 'it':
      return `DolyNation: il tuo codice di verifica e ${safeCode}. Valido per ${RECOVERY_OTP_TTL_MINUTES} minuti.`;
    default:
      return `DolyNation: tu codigo de verificacion es ${safeCode}. Valido por ${RECOVERY_OTP_TTL_MINUTES} minutos.`;
  }
}
