import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BACKUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MFA_KEY_DOMAIN = 'dolynation:mfa:v1:';
const ENCRYPTED_PREFIX = 'v1';

/** Codifica un búfer binario en Base32 RFC 4648 sin relleno `=`. */
export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/** Decodifica una cadena Base32 RFC 4648 ignorando espacios, guiones y relleno `=`. */
export function decodeBase32(input: string): Buffer {
  const normalized = input.toUpperCase().replace(/[\s=-]+/g, '');
  if (normalized.length === 0) {
    throw new Error('Empty Base32 secret');
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of normalized) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: ${ch}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/** Genera un secreto TOTP aleatorio de 160 bits (20 bytes) codificado en Base32. */
export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(randomBytes(byteLength));
}

/** Construye la URI `otpauth://` estándar compatible con Google Authenticator, Authy y Bitwarden. */
export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const issuerEncoded = encodeURIComponent(params.issuer);
  const label = `${issuerEncoded}:${encodeURIComponent(params.accountName)}`;
  const search = new URLSearchParams({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${search.toString()}`;
}

/** Calcula el código TOTP RFC 6238 (HMAC-SHA1, 6 dígitos, pasos de 30s) para un instante dado. */
export function generateTotpCode(
  secretBase32: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6,
): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac('sha1', key).update(counterBuf).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);

  const otp = binary % 10 ** digits;
  return String(otp).padStart(digits, '0');
}

/** Valida un código TOTP de 6 dígitos con ventana simétrica (`±window` pasos de 30s). */
export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  options: { timestampMs?: number; window?: number; stepSeconds?: number; digits?: number } = {},
): boolean {
  const digits = options.digits ?? 6;
  const stepSeconds = options.stepSeconds ?? 30;
  const windowSize = options.window ?? 1;
  const timestampMs = options.timestampMs ?? Date.now();

  const normalized = rawCode.replace(/\s+/g, '');
  if (!new RegExp(`^\\d{${digits}}$`).test(normalized)) {
    return false;
  }

  const suppliedBuf = Buffer.from(normalized, 'utf8');
  let matched = false;
  for (let offset = -windowSize; offset <= windowSize; offset += 1) {
    const candidate = generateTotpCode(
      secretBase32,
      timestampMs + offset * stepSeconds * 1000,
      stepSeconds,
      digits,
    );
    const expectedBuf = Buffer.from(candidate, 'utf8');
    if (expectedBuf.length === suppliedBuf.length && timingSafeEqual(expectedBuf, suppliedBuf)) {
      matched = true;
    }
  }
  return matched;
}

function deriveAes256Key(keyMaterial: string): Buffer {
  return createHash('sha256').update(`${MFA_KEY_DOMAIN}${keyMaterial}`).digest();
}

/** Cifra el secreto TOTP en reposo mediante AES-256-GCM autenticado. */
export function encryptMfaSecret(plainSecret: string, keyMaterial: string): string {
  const key = deriveAes256Key(keyMaterial);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainSecret, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/** Descifra el secreto TOTP almacenado con AES-256-GCM. */
export function decryptMfaSecret(encryptedPayload: string, keyMaterial: string): string {
  const parts = encryptedPayload.split(':');
  if (parts.length !== 4 || parts[0] !== ENCRYPTED_PREFIX) {
    throw new Error('Invalid encrypted MFA secret format');
  }
  const [, ivHex, tagHex, cipherHex] = parts;
  const key = deriveAes256Key(keyMaterial);
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const cipherText = Buffer.from(cipherHex, 'hex');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  return decrypted.toString('utf8');
}

/** Genera `count` códigos de respaldo de un solo uso con formato `XXXX-XXXX`. */
export function generateBackupCodes(count = 8): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    let raw = '';
    for (let i = 0; i < 8; i += 1) {
      raw += BACKUP_CODE_ALPHABET[randomInt(0, BACKUP_CODE_ALPHABET.length)];
    }
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return Array.from(codes);
}

/** Normaliza un código de respaldo eliminando espacios y guiones en mayúsculas. */
export function normalizeBackupCode(rawCode: string): string {
  return rawCode
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/** Calcula el hash SHA-256 hexadecimal del código de respaldo normalizado. */
export function hashBackupCode(rawCode: string): string {
  return createHash('sha256').update(normalizeBackupCode(rawCode)).digest('hex');
}
