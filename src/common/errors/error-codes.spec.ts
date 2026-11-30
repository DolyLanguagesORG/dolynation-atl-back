import { ErrorCode, ErrorCatalog, getErrorMeta, isErrorCode } from './error-codes';

describe('ErrorCode catalogue', () => {
  it('every code has a stable string identifier (no enum leaks to clients)', () => {
    for (const code of Object.values(ErrorCode)) {
      const str = String(code);
      expect(str).toMatch(/^[A-Z][A-Z0-9_]+$/);
      // Must not be a TypeScript numeric value
      expect(Number.isNaN(Number(str))).toBe(true);
    }
  });

  it('exposes the user-facing codes documented in the spec', () => {
    const required = [
      // Auth (4xx)
      'AUTH_INVALID_CREDENTIALS',
      'AUTH_TOKEN_EXPIRED',
      'AUTH_TOKEN_INVALID',
      'AUTH_EMAIL_ALREADY_EXISTS',
      'AUTH_PASSWORD_TOO_WEAK',
      'AUTH_EMAIL_NOT_VERIFIED',
      'AUTH_EMAIL_TOKEN_INVALID',
      // Resource
      'RESOURCE_NOT_FOUND',
      'RESOURCE_FORBIDDEN',
      'READING_PENDING_LIMIT_REACHED',
      'READING_ALREADY_EVALUATED',
      // Moderation
      'CATEGORY_MODERATION_REJECTED',
      'CATEGORY_DAILY_LIMIT_REACHED',
      // Validation
      'VALIDATION_ERROR',
      // Server
      'INTERNAL_ERROR',
      'SERVICE_UNAVAILABLE',
    ];
    for (const name of required) {
      expect(Object.values(ErrorCode)).toContain(name);
    }
  });

  it('isErrorCode is true for known codes, false for random strings', () => {
    expect(isErrorCode('AUTH_INVALID_CREDENTIALS')).toBe(true);
    expect(isErrorCode('RESOURCE_NOT_FOUND')).toBe(true);
    expect(isErrorCode('not_a_code')).toBe(false);
    expect(isErrorCode('')).toBe(false);
  });
});

describe('ErrorCatalog', () => {
  it('every code in the enum has a metadata entry', () => {
    for (const code of Object.values(ErrorCode)) {
      const meta = ErrorCatalog[code];
      expect(meta).toBeDefined();
      expect(meta.code).toBe(code);
    }
  });

  it('every metadata entry has a stable http status', () => {
    for (const code of Object.values(ErrorCode)) {
      const meta = ErrorCatalog[code];
      expect(typeof meta.status).toBe('number');
      expect(meta.status).toBeGreaterThanOrEqual(400);
      expect(meta.status).toBeLessThan(600);
    }
  });

  it('every metadata entry has a human-readable message that does not leak internals', () => {
    for (const code of Object.values(ErrorCode)) {
      const meta = ErrorCatalog[code];
      expect(typeof meta.message).toBe('string');
      expect(meta.message.length).toBeGreaterThan(0);
      // Messages must NOT leak internal details. The word "password" is
      // legitimate in messages like "Invalid email or password", so we only
      // check for things that are NEVER safe to expose: SQL strings, file
      // paths, URLs with credentials.
      expect(meta.message).not.toMatch(/postgres:\/\//i);
      expect(meta.message).not.toMatch(/mysql:\/\//i);
      expect(meta.message).not.toMatch(/mongodb:\/\//i);
      expect(meta.message).not.toMatch(/:\/\/[^/\s]+:[^/\s]+@/); // credentials in URL
      expect(meta.message).not.toMatch(/\/app\//);
      expect(meta.message).not.toMatch(/\.(ts|js):\d+:\d+/); // stack frames
      expect(meta.message).not.toMatch(/at\s+\w+\s+\(/); // stack frame marker
    }
  });

  it('auth errors map to 4xx, never 5xx', () => {
    const authCodes: ErrorCode[] = [
      ErrorCode.AUTH_INVALID_CREDENTIALS,
      ErrorCode.AUTH_TOKEN_EXPIRED,
      ErrorCode.AUTH_TOKEN_INVALID,
      ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
      ErrorCode.AUTH_PASSWORD_TOO_WEAK,
      ErrorCode.AUTH_EMAIL_NOT_VERIFIED,
      ErrorCode.AUTH_EMAIL_TOKEN_INVALID,
      ErrorCode.AUTH_PASSWORD_LOGIN_NOT_ALLOWED,
      ErrorCode.AUTH_RECOVERY_INVALID_ANSWER,
      ErrorCode.AUTH_RECOVERY_OTP_INVALID,
      ErrorCode.AUTH_RECOVERY_PHONE_NOT_CONFIGURED,
      ErrorCode.AUTH_RECOVERY_SECURITY_QUESTION_NOT_CONFIGURED,
    ];
    for (const code of authCodes) {
      expect(ErrorCatalog[code].status).toBeGreaterThanOrEqual(400);
      expect(ErrorCatalog[code].status).toBeLessThan(500);
    }
    expect(ErrorCatalog[ErrorCode.AUTH_RECOVERY_CHANNEL_UNAVAILABLE].status).toBe(503);
    expect(ErrorCatalog[ErrorCode.AUTH_RECOVERY_PROVIDER_ERROR].status).toBe(502);
  });

  it('INTERNAL_ERROR maps to 500', () => {
    expect(ErrorCatalog[ErrorCode.INTERNAL_ERROR].status).toBe(500);
  });

  it('oauth error codes map to expected HTTP statuses', () => {
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_UNSUPPORTED_PROVIDER].status).toBe(400);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_INVALID_CODE].status).toBe(400);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_STATE_INVALID].status).toBe(400);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_EMAIL_UNVERIFIED].status).toBe(403);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_ACCOUNT_LINK_REQUIRED].status).toBe(409);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_ADMIN_FORBIDDEN].status).toBe(403);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_PROVIDER_ERROR].status).toBe(502);
    expect(ErrorCatalog[ErrorCode.AUTH_OAUTH_NOT_CONFIGURED].status).toBe(503);
  });

  it('captcha and ip rate-limit error codes map to expected HTTP statuses', () => {
    expect(ErrorCatalog[ErrorCode.CAPTCHA_REQUIRED].status).toBe(400);
    expect(ErrorCatalog[ErrorCode.CAPTCHA_VERIFICATION_FAILED].status).toBe(403);
    expect(ErrorCatalog[ErrorCode.CAPTCHA_PROVIDER_UNAVAILABLE].status).toBe(503);
    expect(ErrorCatalog[ErrorCode.RATE_LIMIT_EXCEEDED].status).toBe(429);
  });
});

describe('getErrorMeta', () => {
  it('returns metadata for a known code', () => {
    const meta = getErrorMeta(ErrorCode.AUTH_INVALID_CREDENTIALS);
    expect(meta.code).toBe(ErrorCode.AUTH_INVALID_CREDENTIALS);
    expect(meta.status).toBe(401);
  });

  it('falls back to INTERNAL_ERROR for an unknown string', () => {
    const meta = getErrorMeta('UNKNOWN_CODE_xyz' as unknown as ErrorCode);
    expect(meta.code).toBe(ErrorCode.INTERNAL_ERROR);
  });
});
