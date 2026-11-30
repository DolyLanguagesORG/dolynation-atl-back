import { validateEnv } from './env.validation';

/**
 * El schema Zod es la primera linea de defensa: si falta una variable que la
 * app necesita, el arranque aborta con el nombre exacto de lo que falta, en
 * vez de fallar mas tarde en cada peticion.
 */
describe('validateEnv', () => {
  const base = {
    NODE_ENV: 'test',
    DB_HOST: 'localhost',
    JWT_SECRET: 'test-secret-test-secret-test-secret-test-secret',
  };

  describe('GOOGLE_API_KEY', () => {
    it('acepta el provider por defecto (minimax) sin GOOGLE_API_KEY', () => {
      const env = validateEnv(base);

      expect(env.AI_DEFAULT_PROVIDER).toBe('minimax');
      expect(env.GOOGLE_API_KEY).toBeUndefined();
    });

    it('acepta GOOGLE_API_KEY vacia como "no configurada" con provider minimax', () => {
      const env = validateEnv({ ...base, GOOGLE_API_KEY: '' });

      expect(env.GOOGLE_API_KEY).toBeUndefined();
    });

    it('rechaza el provider google sin GOOGLE_API_KEY', () => {
      expect(() => validateEnv({ ...base, AI_DEFAULT_PROVIDER: 'google' })).toThrow(
        /GOOGLE_API_KEY/,
      );
    });

    it('rechaza el provider google con GOOGLE_API_KEY vacia', () => {
      expect(() =>
        validateEnv({ ...base, AI_DEFAULT_PROVIDER: 'google', GOOGLE_API_KEY: '' }),
      ).toThrow(/GOOGLE_API_KEY/);
    });

    it('acepta el provider google con GOOGLE_API_KEY', () => {
      const env = validateEnv({
        ...base,
        AI_DEFAULT_PROVIDER: 'google',
        GOOGLE_API_KEY: 'test-key',
      });

      expect(env.GOOGLE_API_KEY).toBe('test-key');
    });
  });

  describe('EMAIL_VERIFICATION_REQUIRED', () => {
    it('lo interpreta como booleano y por defecto viene desactivado', () => {
      expect(validateEnv(base).EMAIL_VERIFICATION_REQUIRED).toBe(false);
      expect(
        validateEnv({ ...base, EMAIL_VERIFICATION_REQUIRED: 'true' }).EMAIL_VERIFICATION_REQUIRED,
      ).toBe(true);
      expect(
        validateEnv({ ...base, EMAIL_VERIFICATION_REQUIRED: '1' }).EMAIL_VERIFICATION_REQUIRED,
      ).toBe(true);
    });
  });

  describe('ACCESS_REQUESTS_ENABLED y ADMIN_NOTIFICATION_EMAIL', () => {
    it('interpreta ACCESS_REQUESTS_ENABLED como booleano y acepta ADMIN_NOTIFICATION_EMAIL opcional', () => {
      const defaults = validateEnv(base);
      expect(defaults.ACCESS_REQUESTS_ENABLED).toBe(false);
      expect(defaults.ADMIN_NOTIFICATION_EMAIL).toBeUndefined();

      const enabled = validateEnv({
        ...base,
        ACCESS_REQUESTS_ENABLED: 'true',
        ADMIN_NOTIFICATION_EMAIL: '',
      });
      expect(enabled.ACCESS_REQUESTS_ENABLED).toBe(true);
      expect(enabled.ADMIN_NOTIFICATION_EMAIL).toBeUndefined();

      const withAdminEmail = validateEnv({
        ...base,
        ACCESS_REQUESTS_ENABLED: '1',
        ADMIN_NOTIFICATION_EMAIL: 'admin@dolynation.test',
      });
      expect(withAdminEmail.ACCESS_REQUESTS_ENABLED).toBe(true);
      expect(withAdminEmail.ADMIN_NOTIFICATION_EMAIL).toBe('admin@dolynation.test');
    });

    it('rechaza ADMIN_NOTIFICATION_EMAIL con formato invalido', () => {
      expect(() => validateEnv({ ...base, ADMIN_NOTIFICATION_EMAIL: 'no-es-correo' })).toThrow();
    });
  });

  describe('JWT_ACCESS_TTL', () => {
    it('usa 5m por defecto (el valor de todos los ambientes)', () => {
      expect(validateEnv(base).JWT_ACCESS_TTL).toBe('5m');
    });

    it('una variable de GitHub inexistente (cadena vacia) cae al default', () => {
      // Una variable de environment que no existe se resuelve a "" en GitHub.
      // Sin el preprocess, el TTL quedaria vacio y los tokens no expirarian.
      expect(validateEnv({ ...base, JWT_ACCESS_TTL: '' }).JWT_ACCESS_TTL).toBe('5m');
      expect(validateEnv({ ...base, JWT_REFRESH_TTL: '' }).JWT_REFRESH_TTL).toBe('30d');
    });
  });

  describe('AI_DEFAULT_PROVIDER', () => {
    it('cae al default si llega vacio', () => {
      expect(validateEnv({ ...base, AI_DEFAULT_PROVIDER: '' }).AI_DEFAULT_PROVIDER).toBe('minimax');
    });

    it('rechaza un provider que no existe', () => {
      expect(() => validateEnv({ ...base, AI_DEFAULT_PROVIDER: 'openai' })).toThrow();
    });
  });

  describe('variables que llegan vacias de GitHub', () => {
    // Una variable o secret de GitHub que no existe se resuelve a "" en el
    // `.env` del servidor. Sin `emptyToUndefined` eso rompe el enum del
    // arranque o manda un valor invalido al API.
    it('MINIMAX_* caen al default en vez de quedar vacias', () => {
      const env = validateEnv({
        ...base,
        MINIMAX_MODEL: '',
        MINIMAX_ENDPOINT: '',
        MINIMAX_REASONING_EFFORT: '',
        MINIMAX_API_KEY: '',
        GROQ_MODEL: '',
      });

      expect(env.MINIMAX_MODEL).toBe('MiniMax-M2.7');
      expect(env.MINIMAX_ENDPOINT).toBe('https://api.minimax.io/v1/chat/completions');
      expect(env.MINIMAX_REASONING_EFFORT).toBe('low');
      expect(env.MINIMAX_API_KEY).toBeUndefined();
      expect(env.GROQ_MODEL).toBe('qwen/qwen3-32b');
    });

    it('el .env completo del deploy de desarrollo es valido', () => {
      // Lo que el workflow `deploy-dev.yml` escribe en el servidor.
      const env = validateEnv({
        NODE_ENV: 'development',
        PORT: '3333',
        HOST: '0.0.0.0',
        API_PREFIX: 'api/v1',
        APP_NAME: 'dolynglish-backend',
        LOG_LEVEL: 'debug',
        DB_HOST: 'doly-dev-db',
        DB_PORT: '5432',
        DB_USER: 'dolynglish_user',
        DB_PASSWORD: 'x',
        DB_DATABASE: 'dolynglish_test',
        DB_LOGGING: 'false',
        JWT_SECRET: 'test-secret-test-secret-test-secret-test-secret',
        JWT_ACCESS_TTL: '5m',
        JWT_REFRESH_TTL: '30d',
        AI_DEFAULT_PROVIDER: 'minimax',
        MINIMAX_API_KEY: 'k',
        MINIMAX_MODEL: '',
        MINIMAX_REASONING_EFFORT: 'low',
        GROQ_API_KEY: '',
        GOOGLE_API_KEY: 'k',
        GOOGLE_MODEL: 'gemini-3.5-flash-lite',
        OPENAI_API_KEY: 'k',
        OPENAI_MODERATION_ENDPOINT: 'https://api.openai.com/v1/moderations',
        OPENAI_MODERATION_MODEL: 'omni-moderation-latest',
        CATEGORY_MODERATION_ENABLED: 'true',
        CATEGORY_MODERATION_AI_ENABLED: 'true',
        CATEGORY_MODERATION_AI_PROVIDER: 'auto',
        CATEGORY_DAILY_LIMIT: '20',
        CATEGORY_MODERATION_SCORE_THRESHOLD: '0.45',
        CATEGORY_MODERATION_TIMEOUT_MS: '15000',
        CATEGORY_MODERATION_CACHE_TTL_MS: '86400000',
        SMTP_HOST: 'smtp-relay.brevo.com',
        SMTP_PORT: '587',
        SMTP_USER: 'u',
        SMTP_PASSWORD: 'p',
        SMTP_FROM: 'f',
        SMTP_FROM_NAME: 'D',
        SMTP_SECURE: 'false',
        FRONTEND_BASE_URL: 'https://devplay.dolynation.app',
        EMAIL_VERIFICATION_REQUIRED: 'false',
      });

      expect(env.FRONTEND_BASE_URL).toBe('https://devplay.dolynation.app');
      expect(env.EMAIL_VERIFICATION_REQUIRED).toBe(false);
      expect(env.CATEGORY_MODERATION_AI_PROVIDER).toBe('auto');
      expect(env.GOOGLE_API_KEY).toBe('k');
      expect(env.OPENAI_API_KEY).toBe('k');
    });
  });

  describe('BILLING_PROVIDER y configuracion Stripe', () => {
    it('usa valores por defecto seguros con BILLING_PROVIDER=manual', () => {
      const env = validateEnv(base);

      expect(env.BILLING_PROVIDER).toBe('manual');
      expect(env.BILLING_ENV_TAG).toBe('local');
      expect(env.STRIPE_CURRENCY).toBe('mxn');
      expect(env.STRIPE_CHECKOUT_UI_MODE).toBe('custom');
    });

    it('cae a defaults cuando las variables de billing llegan vacias desde GitHub Actions', () => {
      const env = validateEnv({
        ...base,
        BILLING_PROVIDER: '',
        BILLING_ENV_TAG: '',
        STRIPE_CURRENCY: '',
        STRIPE_CHECKOUT_UI_MODE: '',
        STRIPE_SECRET_KEY: '',
        STRIPE_PUBLISHABLE_KEY: '',
        STRIPE_WEBHOOK_SECRET: '',
        STRIPE_PRICE_DOLLY: '',
        STRIPE_PRICE_DOLLY_PLUS: '',
        STRIPE_PRICE_DOLLY_PRO: '',
        STRIPE_PRICE_LANGUAGE_UNLOCK: '',
      });

      expect(env.BILLING_PROVIDER).toBe('manual');
      expect(env.BILLING_ENV_TAG).toBe('local');
      expect(env.STRIPE_CURRENCY).toBe('mxn');
      expect(env.STRIPE_CHECKOUT_UI_MODE).toBe('custom');
      expect(env.STRIPE_SECRET_KEY).toBeUndefined();
    });

    it('exige las 6 variables obligatorias de Stripe cuando BILLING_PROVIDER=stripe', () => {
      const validStripe = {
        ...base,
        BILLING_PROVIDER: 'stripe',
        BILLING_ENV_TAG: 'staging',
        STRIPE_SECRET_KEY: 'sk_test_mocksecretkey',
        STRIPE_PUBLISHABLE_KEY: 'pk_test_mockpublishablekey',
        STRIPE_WEBHOOK_SECRET: 'whsec_mockwebhooksecret',
        STRIPE_PRICE_DOLLY_PLUS: 'price_mock_plus',
        STRIPE_PRICE_DOLLY_PRO: 'price_mock_pro',
        STRIPE_PRICE_LANGUAGE_UNLOCK: 'price_mock_unlock',
      };

      expect(validateEnv(validStripe).BILLING_PROVIDER).toBe('stripe');

      const requiredKeys = [
        'STRIPE_SECRET_KEY',
        'STRIPE_PUBLISHABLE_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_PRICE_DOLLY_PLUS',
        'STRIPE_PRICE_DOLLY_PRO',
        'STRIPE_PRICE_LANGUAGE_UNLOCK',
      ] as const;

      for (const missingKey of requiredKeys) {
        const partial = { ...validStripe, [missingKey]: '' };
        expect(() => validateEnv(partial)).toThrow(new RegExp(missingKey));
      }
    });
  });

  describe('GOOGLE_OAUTH_*', () => {
    it('acepta variables OAuth ausentes o vacias manteniendo OAuth deshabilitado', () => {
      const defaults = validateEnv(base);
      expect(defaults.GOOGLE_OAUTH_CLIENT_ID).toBeUndefined();
      expect(defaults.GOOGLE_OAUTH_CLIENT_SECRET).toBeUndefined();
      expect(defaults.GOOGLE_OAUTH_REDIRECT_URI).toBeUndefined();

      const blanks = validateEnv({
        ...base,
        GOOGLE_OAUTH_CLIENT_ID: '',
        GOOGLE_OAUTH_CLIENT_SECRET: '',
        GOOGLE_OAUTH_REDIRECT_URI: '',
      });
      expect(blanks.GOOGLE_OAUTH_CLIENT_ID).toBeUndefined();
      expect(blanks.GOOGLE_OAUTH_CLIENT_SECRET).toBeUndefined();
      expect(blanks.GOOGLE_OAUTH_REDIRECT_URI).toBeUndefined();
    });

    it('rechaza configuracion OAuth incompleta (solo clientId o solo clientSecret)', () => {
      expect(() => validateEnv({ ...base, GOOGLE_OAUTH_CLIENT_ID: 'client-id-test' })).toThrow(
        /GOOGLE_OAUTH_CLIENT_SECRET/,
      );

      expect(() =>
        validateEnv({ ...base, GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-test' }),
      ).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    });

    it('valida formato URL de GOOGLE_OAUTH_REDIRECT_URI cuando se provee', () => {
      expect(() =>
        validateEnv({
          ...base,
          GOOGLE_OAUTH_CLIENT_ID: 'client-id-test',
          GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-test',
          GOOGLE_OAUTH_REDIRECT_URI: 'no-es-url',
        }),
      ).toThrow();

      const valid = validateEnv({
        ...base,
        GOOGLE_OAUTH_CLIENT_ID: 'client-id-test',
        GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-test',
        GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3000/api/auth/oauth/google/callback',
      });
      expect(valid.GOOGLE_OAUTH_CLIENT_ID).toBe('client-id-test');
      expect(valid.GOOGLE_OAUTH_CLIENT_SECRET).toBe('client-secret-test');
      expect(valid.GOOGLE_OAUTH_REDIRECT_URI).toBe(
        'http://localhost:3000/api/auth/oauth/google/callback',
      );
    });
  });

  describe('CAPTCHA_* y CORS_ALLOWED_ORIGINS', () => {
    it('usa valores por defecto seguros con CAPTCHA_PROVIDER=disabled', () => {
      const env = validateEnv(base);

      expect(env.CAPTCHA_PROVIDER).toBe('disabled');
      expect(env.CAPTCHA_APPEARANCE).toBe('interaction-only');
      expect(env.CAPTCHA_VERIFY_URL).toBe(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      );
      expect(env.CAPTCHA_TIMEOUT_MS).toBe(5000);
      expect(env.CAPTCHA_FAIL_OPEN).toBe(false);
      expect(env.CORS_ALLOWED_ORIGINS).toBeUndefined();
    });

    it('cae a defaults cuando las variables de CAPTCHA llegan vacias desde GitHub Actions', () => {
      const env = validateEnv({
        ...base,
        CAPTCHA_PROVIDER: '',
        CAPTCHA_SITE_KEY: '',
        CAPTCHA_SECRET_KEY: '',
        CAPTCHA_APPEARANCE: '',
        CAPTCHA_ALLOWED_HOSTNAMES: '',
        CAPTCHA_VERIFY_URL: '',
        CAPTCHA_TIMEOUT_MS: '',
        CAPTCHA_FAIL_OPEN: '',
        CORS_ALLOWED_ORIGINS: '',
      });

      expect(env.CAPTCHA_PROVIDER).toBe('disabled');
      expect(env.CAPTCHA_APPEARANCE).toBe('interaction-only');
      expect(env.CAPTCHA_TIMEOUT_MS).toBe(5000);
      expect(env.CAPTCHA_FAIL_OPEN).toBe(false);
      expect(env.CAPTCHA_SITE_KEY).toBeUndefined();
      expect(env.CAPTCHA_SECRET_KEY).toBeUndefined();
    });

    it('rechaza CAPTCHA_PROVIDER=turnstile sin CAPTCHA_SITE_KEY ni CAPTCHA_SECRET_KEY', () => {
      expect(() => validateEnv({ ...base, CAPTCHA_PROVIDER: 'turnstile' })).toThrow(
        /CAPTCHA_SITE_KEY/,
      );
      expect(() =>
        validateEnv({
          ...base,
          CAPTCHA_PROVIDER: 'turnstile',
          CAPTCHA_SITE_KEY: '1x00000000000000000000AA',
        }),
      ).toThrow(/CAPTCHA_SECRET_KEY/);
    });

    it('acepta CAPTCHA_PROVIDER=turnstile cuando se proveen ambas claves y flags opcionales', () => {
      const env = validateEnv({
        ...base,
        CAPTCHA_PROVIDER: 'turnstile',
        CAPTCHA_SITE_KEY: '1x00000000000000000000AA',
        CAPTCHA_SECRET_KEY: '1x0000000000000000000000000000000AA',
        CAPTCHA_APPEARANCE: 'execute',
        CAPTCHA_ALLOWED_HOSTNAMES: 'localhost,devplay.dolynation.app',
        CAPTCHA_FAIL_OPEN: 'true',
        CORS_ALLOWED_ORIGINS: 'http://localhost:3000,https://devplay.dolynation.app',
      });

      expect(env.CAPTCHA_PROVIDER).toBe('turnstile');
      expect(env.CAPTCHA_APPEARANCE).toBe('execute');
      expect(env.CAPTCHA_FAIL_OPEN).toBe(true);
      expect(env.CORS_ALLOWED_ORIGINS).toBe('http://localhost:3000,https://devplay.dolynation.app');
    });
  });

  describe('MICROSOFT_OAUTH_*', () => {
    it('acepta variables ausentes o vacias y aplica tenant "common" por defecto', () => {
      const defaults = validateEnv(base);
      expect(defaults.MICROSOFT_OAUTH_CLIENT_ID).toBeUndefined();
      expect(defaults.MICROSOFT_OAUTH_CLIENT_SECRET).toBeUndefined();
      expect(defaults.MICROSOFT_OAUTH_TENANT).toBe('common');
      expect(defaults.MICROSOFT_OAUTH_REDIRECT_URI).toBeUndefined();

      const blanks = validateEnv({
        ...base,
        MICROSOFT_OAUTH_CLIENT_ID: '',
        MICROSOFT_OAUTH_CLIENT_SECRET: '',
        MICROSOFT_OAUTH_TENANT: '',
        MICROSOFT_OAUTH_REDIRECT_URI: '',
      });
      expect(blanks.MICROSOFT_OAUTH_CLIENT_ID).toBeUndefined();
      expect(blanks.MICROSOFT_OAUTH_CLIENT_SECRET).toBeUndefined();
      expect(blanks.MICROSOFT_OAUTH_TENANT).toBe('common');
      expect(blanks.MICROSOFT_OAUTH_REDIRECT_URI).toBeUndefined();
    });

    it('rechaza configuracion Microsoft OAuth incompleta (solo clientId o solo clientSecret)', () => {
      expect(() =>
        validateEnv({ ...base, MICROSOFT_OAUTH_CLIENT_ID: 'ms-client-id-test' }),
      ).toThrow(/MICROSOFT_OAUTH_CLIENT_SECRET/);

      expect(() =>
        validateEnv({ ...base, MICROSOFT_OAUTH_CLIENT_SECRET: 'ms-client-secret-test' }),
      ).toThrow(/MICROSOFT_OAUTH_CLIENT_ID/);
    });

    it('valida MICROSOFT_OAUTH_TENANT para common, organizations, consumers o UUID', () => {
      for (const tenant of [
        'common',
        'Organizations',
        'consumers',
        '12345678-1234-1234-1234-1234567890AB',
      ]) {
        const parsed = validateEnv({ ...base, MICROSOFT_OAUTH_TENANT: tenant });
        expect(parsed.MICROSOFT_OAUTH_TENANT).toBe(tenant.toLowerCase());
      }

      for (const badTenant of ['invalid-tenant', '../evil', 'common/extra']) {
        expect(() => validateEnv({ ...base, MICROSOFT_OAUTH_TENANT: badTenant })).toThrow(
          /MICROSOFT_OAUTH_TENANT/,
        );
      }
    });

    it('valida formato URL de MICROSOFT_OAUTH_REDIRECT_URI cuando se provee', () => {
      expect(() =>
        validateEnv({
          ...base,
          MICROSOFT_OAUTH_CLIENT_ID: 'ms-client-id-test',
          MICROSOFT_OAUTH_CLIENT_SECRET: 'ms-client-secret-test',
          MICROSOFT_OAUTH_REDIRECT_URI: 'no-es-url',
        }),
      ).toThrow();

      const valid = validateEnv({
        ...base,
        MICROSOFT_OAUTH_CLIENT_ID: 'ms-client-id-test',
        MICROSOFT_OAUTH_CLIENT_SECRET: 'ms-client-secret-test',
        MICROSOFT_OAUTH_TENANT: 'organizations',
        MICROSOFT_OAUTH_REDIRECT_URI: 'http://localhost:3000/api/auth/oauth/microsoft/callback',
      });
      expect(valid.MICROSOFT_OAUTH_CLIENT_ID).toBe('ms-client-id-test');
      expect(valid.MICROSOFT_OAUTH_CLIENT_SECRET).toBe('ms-client-secret-test');
      expect(valid.MICROSOFT_OAUTH_TENANT).toBe('organizations');
      expect(valid.MICROSOFT_OAUTH_REDIRECT_URI).toBe(
        'http://localhost:3000/api/auth/oauth/microsoft/callback',
      );
    });
  });

  describe('caché de lecturas (RNF-04)', () => {
    it('viene desactivada por defecto (no altera los flujos existentes)', () => {
      const env = validateEnv(base);

      expect(env.READING_CACHE_ENABLED).toBe(false);
      expect(env.READING_CACHE_TTL_SECONDS).toBe(3600);
    });

    it('lee el interruptor como booleano', () => {
      expect(validateEnv({ ...base, READING_CACHE_ENABLED: 'true' }).READING_CACHE_ENABLED).toBe(
        true,
      );
      expect(validateEnv({ ...base, READING_CACHE_ENABLED: '1' }).READING_CACHE_ENABLED).toBe(true);
      expect(validateEnv({ ...base, READING_CACHE_ENABLED: 'false' }).READING_CACHE_ENABLED).toBe(
        false,
      );
      expect(validateEnv({ ...base, READING_CACHE_ENABLED: '0' }).READING_CACHE_ENABLED).toBe(
        false,
      );
    });

    it('trata una variable vacia como "no configurada"', () => {
      const env = validateEnv({
        ...base,
        READING_CACHE_ENABLED: '',
        READING_CACHE_TTL_SECONDS: '',
      });

      expect(env.READING_CACHE_ENABLED).toBe(false);
      expect(env.READING_CACHE_TTL_SECONDS).toBe(3600);
    });

    it('acepta TTL 0 (sin caducidad) y lo rechaza si es negativo o no entero', () => {
      expect(
        validateEnv({ ...base, READING_CACHE_TTL_SECONDS: '0' }).READING_CACHE_TTL_SECONDS,
      ).toBe(0);
      expect(
        validateEnv({ ...base, READING_CACHE_TTL_SECONDS: '120' }).READING_CACHE_TTL_SECONDS,
      ).toBe(120);

      expect(() => validateEnv({ ...base, READING_CACHE_TTL_SECONDS: '-1' })).toThrow();
      expect(() => validateEnv({ ...base, READING_CACHE_TTL_SECONDS: '1.5' })).toThrow();
    });
  });

  describe('RECOVERY_PHONE_PROVIDER y configuracion Twilio', () => {
    it('usa mock por defecto y acepta disabled sin credenciales de Twilio', () => {
      expect(validateEnv(base).RECOVERY_PHONE_PROVIDER).toBe('mock');
      expect(validateEnv({ ...base, RECOVERY_PHONE_PROVIDER: '' }).RECOVERY_PHONE_PROVIDER).toBe(
        'mock',
      );
      expect(
        validateEnv({ ...base, RECOVERY_PHONE_PROVIDER: 'disabled' }).RECOVERY_PHONE_PROVIDER,
      ).toBe('disabled');
    });

    it('rechaza RECOVERY_PHONE_PROVIDER=twilio sin SID, auth token o Verify/From number', () => {
      expect(() => validateEnv({ ...base, RECOVERY_PHONE_PROVIDER: 'twilio' })).toThrow(
        /TWILIO_ACCOUNT_SID/,
      );
      expect(() =>
        validateEnv({
          ...base,
          RECOVERY_PHONE_PROVIDER: 'twilio',
          TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
        }),
      ).toThrow(/TWILIO_AUTH_TOKEN/);
      expect(() =>
        validateEnv({
          ...base,
          RECOVERY_PHONE_PROVIDER: 'twilio',
          TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
          TWILIO_AUTH_TOKEN: 'twilio-test-auth-token',
        }),
      ).toThrow(/TWILIO_VERIFY_SERVICE_SID/);
    });

    it('acepta RECOVERY_PHONE_PROVIDER=twilio con Verify Service SID o TWILIO_FROM_NUMBER', () => {
      const verifyEnv = validateEnv({
        ...base,
        RECOVERY_PHONE_PROVIDER: 'twilio',
        TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
        TWILIO_AUTH_TOKEN: 'twilio-test-auth-token',
        TWILIO_VERIFY_SERVICE_SID: 'VA00000000000000000000000000000000',
      });
      expect(verifyEnv.TWILIO_VERIFY_SERVICE_SID).toBe('VA00000000000000000000000000000000');

      const fromEnv = validateEnv({
        ...base,
        RECOVERY_PHONE_PROVIDER: 'twilio',
        TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
        TWILIO_AUTH_TOKEN: 'twilio-test-auth-token',
        TWILIO_FROM_NUMBER: '+15550001234',
      });
      expect(fromEnv.TWILIO_FROM_NUMBER).toBe('+15550001234');
    });
  });
});
