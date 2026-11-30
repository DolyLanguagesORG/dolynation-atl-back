import { Logger } from '@nestjs/common';
import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type {
  PhoneDeliveryChannel,
  PhoneRecoveryMode,
  PhoneRecoveryProvider,
  SendPhoneCodeInput,
  SendPhoneCodeResult,
} from './phone-recovery-provider.interface';

export interface MockSentPhoneCode {
  phoneE164: string;
  channel: PhoneDeliveryChannel;
  code: string;
  locale: string;
  sentAt: Date;
}

/**
 * Proveedor simulado (`mock`) o deshabilitado (`disabled`) para desarrollo local y pruebas E2E
 * sin consumo de cuota ni dependencias de Twilio.
 */
export class MockPhoneRecoveryProvider implements PhoneRecoveryProvider {
  private readonly logger = new Logger(MockPhoneRecoveryProvider.name);
  readonly usesExternalVerification = false;
  readonly sent: MockSentPhoneCode[] = [];

  constructor(private readonly configuredMode: 'mock' | 'disabled') {}

  get mode(): PhoneRecoveryMode {
    return this.configuredMode;
  }

  get isConfigured(): boolean {
    return this.configuredMode === 'mock';
  }

  sendCode(input: SendPhoneCodeInput): Promise<SendPhoneCodeResult> {
    if (this.configuredMode === 'disabled') {
      throw new AppHttpException(ErrorCode.AUTH_RECOVERY_CHANNEL_UNAVAILABLE);
    }

    const sentAt = new Date();
    this.sent.push({
      phoneE164: input.phoneE164,
      channel: input.channel,
      code: input.code,
      locale: input.locale,
      sentAt,
    });
    if (this.sent.length > 50) {
      this.sent.shift();
    }

    this.logger.log(
      `Mock phone ${input.channel} code dispatched to ****${input.phoneE164.slice(-4)}`,
    );

    return Promise.resolve({
      providerRef: `mock-${input.channel}-${sentAt.getTime()}`,
    });
  }
}
