import {
  buildOtpAuthUri,
  decodeBase32,
  decryptMfaSecret,
  encodeBase32,
  encryptMfaSecret,
  generateBackupCodes,
  generateTotpCode,
  generateTotpSecret,
  hashBackupCode,
  normalizeBackupCode,
  verifyTotpCode,
} from './totp.util';

describe('totp.util', () => {
  // RFC 6238 Appendix B SHA-1 test secret ("12345678901234567890")
  const rfcSecretRaw = Buffer.from('12345678901234567890', 'ascii');
  const rfcSecretBase32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  it('encodes and decodes Base32 consistently', () => {
    expect(encodeBase32(rfcSecretRaw)).toBe(rfcSecretBase32);
    expect(decodeBase32(rfcSecretBase32)).toEqual(rfcSecretRaw);
    expect(decodeBase32('gezd-gnbv gy3t-qojq gezd-gnbv gy3t-qojq=')).toEqual(rfcSecretRaw);
    expect(() => decodeBase32('')).toThrow();
    expect(() => decodeBase32('INVALID1!')).toThrow();
  });

  it('generates valid random Base32 TOTP secrets and otpauth URIs', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    const uri = buildOtpAuthUri({
      issuer: 'DolyNation',
      accountName: 'ana+test@example.com',
      secret,
    });
    expect(uri).toContain('otpauth://totp/DolyNation:ana%2Btest%40example.com?');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=DolyNation');
    expect(uri).toContain('digits=6');
  });

  it('matches RFC 6238 SHA-1 6-digit test vectors and enforces time window', () => {
    // RFC 6238 t=59s -> 94287082 (8 digits) -> last 6 digits: 287082
    expect(generateTotpCode(rfcSecretBase32, 59_000)).toBe('287082');
    // RFC 6238 t=1111111109s -> 07081804 (8 digits) -> last 6 digits: 081804
    expect(generateTotpCode(rfcSecretBase32, 1_111_111_109_000)).toBe('081804');

    const baseTime = 1_700_000_010_000;
    const prevCode = generateTotpCode(rfcSecretBase32, baseTime - 30_000);
    const currentCode = generateTotpCode(rfcSecretBase32, baseTime);
    const nextCode = generateTotpCode(rfcSecretBase32, baseTime + 30_000);
    const staleCode = generateTotpCode(rfcSecretBase32, baseTime - 90_000);

    expect(verifyTotpCode(rfcSecretBase32, ` ${currentCode} `, { timestampMs: baseTime })).toBe(
      true,
    );
    expect(verifyTotpCode(rfcSecretBase32, prevCode, { timestampMs: baseTime })).toBe(true);
    expect(verifyTotpCode(rfcSecretBase32, nextCode, { timestampMs: baseTime })).toBe(true);
    expect(verifyTotpCode(rfcSecretBase32, staleCode, { timestampMs: baseTime })).toBe(false);
    expect(verifyTotpCode(rfcSecretBase32, '12345', { timestampMs: baseTime })).toBe(false);
    expect(verifyTotpCode(rfcSecretBase32, 'abcdef', { timestampMs: baseTime })).toBe(false);
  });

  it('encrypts and decrypts secrets with AES-256-GCM and rejects tampering', () => {
    const key = 'super-secret-jwt-or-mfa-key-at-least-32-chars';
    const encryptedA = encryptMfaSecret(rfcSecretBase32, key);
    const encryptedB = encryptMfaSecret(rfcSecretBase32, key);

    expect(encryptedA).not.toBe(encryptedB);
    expect(encryptedA.startsWith('v1:')).toBe(true);
    expect(decryptMfaSecret(encryptedA, key)).toBe(rfcSecretBase32);
    expect(decryptMfaSecret(encryptedB, key)).toBe(rfcSecretBase32);

    const tampered = `${encryptedA.slice(0, -2)}00`;
    expect(() => decryptMfaSecret(tampered, key)).toThrow();
    expect(() => decryptMfaSecret(encryptedA, 'different-key-material-32-chars!!')).toThrow();
    expect(() => decryptMfaSecret('bad-format', key)).toThrow();
  });

  it('generates unique formatted backup codes and hashes normalized forms identically', () => {
    const codes = generateBackupCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) {
      expect(code).toMatch(
        /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/,
      );
    }

    expect(normalizeBackupCode(' abcd-efgh ')).toBe('ABCDEFGH');
    expect(hashBackupCode('abcd-efgh')).toBe(hashBackupCode('ABCD EFGH'));
  });
});
