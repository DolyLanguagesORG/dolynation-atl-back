import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { TwilioPhoneRecoveryProvider } from './twilio-phone-recovery.provider';

describe('TwilioPhoneRecoveryProvider', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('usa Twilio Verify v2 para SMS y llamada de voz y valida código en VerificationCheck', async () => {
    const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
    global.fetch = fetchMock;

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'VE00000000000000000000000000000001' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'VE00000000000000000000000000000002' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'approved' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const provider = new TwilioPhoneRecoveryProvider({
      accountSid: 'AC00000000000000000000000000000000',
      authToken: 'test-twilio-token',
      verifyServiceSid: 'VA00000000000000000000000000000000',
    });

    expect(provider.isConfigured).toBe(true);
    expect(provider.usesExternalVerification).toBe(true);

    const smsResult = await provider.sendCode({
      phoneE164: '+525512345678',
      channel: 'sms',
      code: '123456',
      locale: 'es',
    });
    expect(smsResult.providerRef).toBe('VE00000000000000000000000000000001');
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://verify.twilio.com/v2/Services/VA00000000000000000000000000000000/Verifications',
      expect.objectContaining({
        method: 'POST',
        body: 'To=%2B525512345678&Channel=sms&Locale=es',
      }),
    );

    const voiceResult = await provider.sendCode({
      phoneE164: '+525512345678',
      channel: 'voice',
      code: '123456',
      locale: 'en',
    });
    expect(voiceResult.providerRef).toBe('VE00000000000000000000000000000002');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://verify.twilio.com/v2/Services/VA00000000000000000000000000000000/Verifications',
      expect.objectContaining({
        method: 'POST',
        body: 'To=%2B525512345678&Channel=call&Locale=en',
      }),
    );

    expect(await provider.verifyExternalCode({ phoneE164: '+525512345678', code: '123456' })).toBe(
      true,
    );
    expect(await provider.verifyExternalCode({ phoneE164: '+525512345678', code: '000000' })).toBe(
      false,
    );
  });

  it('usa Messages.json y Calls.json con TwiML cuando solo se configura TWILIO_FROM_NUMBER', async () => {
    const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
    global.fetch = fetchMock;
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'SM00000000000000000000000000000001' }), { status: 201 }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'CA00000000000000000000000000000001' }), { status: 201 }),
    );

    const provider = new TwilioPhoneRecoveryProvider({
      accountSid: 'AC00000000000000000000000000000000',
      authToken: 'test-twilio-token',
      fromNumber: '+15550001234',
    });

    expect(provider.isConfigured).toBe(true);
    expect(provider.usesExternalVerification).toBe(false);

    const sms = await provider.sendCode({
      phoneE164: '+525512345678',
      channel: 'sms',
      code: '987654',
      locale: 'es',
    });
    expect(sms.providerRef).toBe('SM00000000000000000000000000000001');
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000000/Messages.json',
    );

    const call = await provider.sendCode({
      phoneE164: '+525512345678',
      channel: 'voice',
      code: '987654',
      locale: 'fr',
    });
    expect(call.providerRef).toBe('CA00000000000000000000000000000001');
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000000/Calls.json',
    );
    const rawBody = fetchMock.mock.calls[1]?.[1]?.body;
    const bodyStr = typeof rawBody === 'string' ? rawBody : '';
    expect(decodeURIComponent(bodyStr)).toContain('language="fr-FR"');
  });

  it('mapea fallos HTTP o de red a AUTH_RECOVERY_PROVIDER_ERROR sin filtrar credenciales', async () => {
    const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
    global.fetch = fetchMock;
    fetchMock.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));

    const provider = new TwilioPhoneRecoveryProvider({
      accountSid: 'AC00000000000000000000000000000000',
      authToken: 'test-twilio-token',
      verifyServiceSid: 'VA00000000000000000000000000000000',
    });

    const httpErr = await provider
      .sendCode({
        phoneE164: '+525512345678',
        channel: 'sms',
        code: '123456',
        locale: 'es',
      })
      .then(
        () => null,
        (err: unknown) => err as AppHttpException,
      );
    expect(httpErr).toBeInstanceOf(AppHttpException);
    expect(httpErr?.getResponse()).toMatchObject({
      code: ErrorCode.AUTH_RECOVERY_PROVIDER_ERROR,
    });

    fetchMock.mockRejectedValueOnce(new Error('network timeout'));
    await expect(
      provider.sendCode({
        phoneE164: '+525512345678',
        channel: 'sms',
        code: '123456',
        locale: 'es',
      }),
    ).rejects.toBeInstanceOf(AppHttpException);
  });

  it('reintenta automáticamente sin Locale si Twilio Verify devuelve 400/404 por idioma no soportado', async () => {
    const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
    global.fetch = fetchMock;

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 60331, message: 'Locale not supported for TTS' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sid: 'VE00000000000000000000000000000003' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const provider = new TwilioPhoneRecoveryProvider({
      accountSid: 'AC00000000000000000000000000000000',
      authToken: 'test-twilio-token',
      verifyServiceSid: 'VA00000000000000000000000000000000',
    });

    const result = await provider.sendCode({
      phoneE164: '+525512345678',
      channel: 'voice',
      code: '123456',
      locale: 'fr',
    });

    expect(result.providerRef).toBe('VE00000000000000000000000000000003');
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://verify.twilio.com/v2/Services/VA00000000000000000000000000000000/Verifications',
      expect.objectContaining({
        method: 'POST',
        body: 'To=%2B525512345678&Channel=call&Locale=fr',
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://verify.twilio.com/v2/Services/VA00000000000000000000000000000000/Verifications',
      expect.objectContaining({
        method: 'POST',
        body: 'To=%2B525512345678&Channel=call',
      }),
    );
  });
});
