import {
  buildSmsMessageBody,
  buildVoiceTwiml,
  escapeXml,
  generateSixDigitOtp,
  hashRecoveryOtp,
  maskPhoneE164,
  normalizeSecurityAnswer,
  resolveVerifyLocale,
  resolveVoiceLocale,
  timingSafeOtpMatch,
} from './recovery.constants';

describe('recovery.constants', () => {
  it('normaliza respuestas secretas ignorando acentos, mayúsculas y espacios repetidos', () => {
    expect(normalizeSecurityAnswer('  Mi   Perro   Ángel  ')).toBe('mi perro angel');
    expect(normalizeSecurityAnswer('CIUDAD DE MÉXICO')).toBe('ciudad de mexico');
  });

  it('enmascara teléfonos E.164 preservando prefijo y últimos dígitos', () => {
    expect(maskPhoneE164('+525512345678')).toBe('+52••••••5678');
    expect(maskPhoneE164('+12345')).toBe('+1••••5');
  });

  it('genera códigos OTP de 6 dígitos y verifica su hash SHA-256 en tiempo constante', () => {
    const code = generateSixDigitOtp();
    expect(code).toMatch(/^\d{6}$/);
    const hash = hashRecoveryOtp(code);
    expect(hash).toHaveLength(64);
    expect(timingSafeOtpMatch(hash, code)).toBe(true);
    expect(timingSafeOtpMatch(hash, ` ${code} `)).toBe(true);
    expect(timingSafeOtpMatch(hash, '000000')).toBe(code === '000000');
    expect(timingSafeOtpMatch('invalid-hex', code)).toBe(false);
  });

  it('construye mensajes SMS y TwiML XML seguro localizado para los 4 idiomas', () => {
    expect(buildSmsMessageBody('654321', 'es')).toContain('654321');
    expect(buildSmsMessageBody('654321', 'en')).toContain('654321');
    expect(buildSmsMessageBody('654321', 'fr')).toContain('654321');
    expect(buildSmsMessageBody('654321', 'it')).toContain('654321');

    expect(resolveVerifyLocale('es-MX')).toBe('es');
    expect(resolveVerifyLocale('es')).toBe('es');
    expect(resolveVerifyLocale('en-US')).toBe('en');
    expect(resolveVerifyLocale('en')).toBe('en');
    expect(resolveVerifyLocale('fr-FR')).toBe('fr');
    expect(resolveVerifyLocale('fr')).toBe('fr');
    expect(resolveVerifyLocale('it-IT')).toBe('it');
    expect(resolveVerifyLocale('it')).toBe('it');
    expect(resolveVerifyLocale('de')).toBe('es');

    expect(resolveVoiceLocale('es-MX')).toBe('es-MX');
    expect(resolveVoiceLocale('en')).toBe('en-US');
    expect(resolveVoiceLocale('fr')).toBe('fr-FR');
    expect(resolveVoiceLocale('it')).toBe('it-IT');

    const twiml = buildVoiceTwiml('123456', 'es');
    expect(twiml).toContain('<Say language="es-MX">');
    expect(twiml).toContain('1, 2, 3, 4, 5, 6');
    expect(escapeXml('<tag & "quote">')).toBe('&lt;tag &amp; &quot;quote&quot;&gt;');
  });
});
