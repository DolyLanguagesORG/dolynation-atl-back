import { Logger } from '@nestjs/common';
import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type {
  PhoneRecoveryMode,
  PhoneRecoveryProvider,
  SendPhoneCodeInput,
  SendPhoneCodeResult,
  VerifyExternalCodeInput,
} from './phone-recovery-provider.interface';
import { buildSmsMessageBody, buildVoiceTwiml, resolveVoiceLocale } from './recovery.constants';

export interface TwilioPhoneRecoveryConfig {
  accountSid?: string;
  authToken?: string;
  verifyServiceSid?: string;
  fromNumber?: string;
  timeoutMs?: number;
}

interface TwilioApiResponse {
  sid?: string;
  status?: string;
}

/**
 * Proveedor real de Twilio sin dependencias SDK adicionales (vía `fetch` nativo).
 *
 * - Si `TWILIO_VERIFY_SERVICE_SID` está configurado (recomendado para Twilio Trial): usa
 *   **Twilio Verify v2** para entregar y validar códigos tanto por `sms` como por llamada (`call`).
 * - En caso contrario, usa **Programmable Messaging** (`sms`) y **Programmable Voice** con
 *   TwiML en línea (`voice`) desde `TWILIO_FROM_NUMBER`.
 */
export class TwilioPhoneRecoveryProvider implements PhoneRecoveryProvider {
  private readonly logger = new Logger(TwilioPhoneRecoveryProvider.name);
  readonly mode: PhoneRecoveryMode = 'twilio';

  constructor(private readonly config: TwilioPhoneRecoveryConfig) {}

  get isConfigured(): boolean {
    return Boolean(
      this.config.accountSid &&
      this.config.authToken &&
      (this.config.verifyServiceSid ?? this.config.fromNumber),
    );
  }

  get usesExternalVerification(): boolean {
    return Boolean(this.config.verifyServiceSid);
  }

  async sendCode(input: SendPhoneCodeInput): Promise<SendPhoneCodeResult> {
    const accountSid = this.config.accountSid;
    const authToken = this.config.authToken;
    if (!accountSid || !authToken || (!this.config.verifyServiceSid && !this.config.fromNumber)) {
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_CHANNEL_UNAVAILABLE);
    }

    if (this.config.verifyServiceSid) {
      return this.sendViaVerify(accountSid, authToken, this.config.verifyServiceSid, input);
    }

    const fromNumber = this.config.fromNumber;
    if (!fromNumber) {
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_CHANNEL_UNAVAILABLE);
    }
    return this.sendViaProgrammableApi(accountSid, authToken, fromNumber, input);
  }

  async verifyExternalCode(input: VerifyExternalCodeInput): Promise<boolean> {
    const accountSid = this.config.accountSid;
    const authToken = this.config.authToken;
    const serviceSid = this.config.verifyServiceSid;
    if (!accountSid || !authToken || !serviceSid) {
      return false;
    }

    const url = `https://verify.twilio.com/v2/Services/${encodeURIComponent(serviceSid)}/VerificationCheck`;
    const body = new URLSearchParams({
      To: input.phoneE164,
      Code: input.code.trim(),
    });

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: this.buildBasicAuthHeader(accountSid, authToken),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 10_000),
      });
    } catch (error) {
      this.logger.warn(
        `Twilio Verify check network error: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_PROVIDER_ERROR);
    }

    if (response.status === 404 || response.status === 400) {
      return false;
    }

    if (!response.ok) {
      this.logger.warn(`Twilio Verify check failed with status ${response.status}`);
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_PROVIDER_ERROR);
    }

    const payload = (await response.json()) as TwilioApiResponse;
    return payload.status === 'approved';
  }

  private async sendViaVerify(
    accountSid: string,
    authToken: string,
    serviceSid: string,
    input: SendPhoneCodeInput,
  ): Promise<SendPhoneCodeResult> {
    const url = `https://verify.twilio.com/v2/Services/${encodeURIComponent(serviceSid)}/Verifications`;
    const body = new URLSearchParams({
      To: input.phoneE164,
      Channel: input.channel === 'voice' ? 'call' : 'sms',
      Locale: resolveVoiceLocale(input.locale),
    });

    return this.postTwilioForm(url, accountSid, authToken, body);
  }

  private async sendViaProgrammableApi(
    accountSid: string,
    authToken: string,
    fromNumber: string,
    input: SendPhoneCodeInput,
  ): Promise<SendPhoneCodeResult> {
    const base = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}`;
    if (input.channel === 'voice') {
      const body = new URLSearchParams({
        To: input.phoneE164,
        From: fromNumber,
        Twiml: buildVoiceTwiml(input.code, input.locale),
      });
      return this.postTwilioForm(`${base}/Calls.json`, accountSid, authToken, body);
    }

    const body = new URLSearchParams({
      To: input.phoneE164,
      From: fromNumber,
      Body: buildSmsMessageBody(input.code, input.locale),
    });
    return this.postTwilioForm(`${base}/Messages.json`, accountSid, authToken, body);
  }

  private async postTwilioForm(
    url: string,
    accountSid: string,
    authToken: string,
    params: URLSearchParams,
  ): Promise<SendPhoneCodeResult> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: this.buildBasicAuthHeader(accountSid, authToken),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 10_000),
      });
    } catch (error) {
      this.logger.warn(
        `Twilio API request failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_PROVIDER_ERROR);
    }

    if (!response.ok) {
      this.logger.warn(`Twilio API returned HTTP ${response.status}`);
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_PROVIDER_ERROR);
    }

    const payload = (await response.json()) as TwilioApiResponse;
    return { providerRef: payload.sid };
  }

  private buildBasicAuthHeader(accountSid: string, authToken: string): string {
    return `Basic ${Buffer.from(`${accountSid}:${authToken}`, 'utf8').toString('base64')}`;
  }
}
