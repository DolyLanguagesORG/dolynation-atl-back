import { parseDeviceLabel, sanitizeIpAddress, sanitizeUserAgent } from './session-device.util';

describe('session-device.util', () => {
  describe('sanitizeIpAddress', () => {
    it('returns null for missing or blank input', () => {
      expect(sanitizeIpAddress(undefined)).toBeNull();
      expect(sanitizeIpAddress(null)).toBeNull();
      expect(sanitizeIpAddress('   \n\t  ')).toBeNull();
    });

    it('strips control characters and caps length at 64 chars', () => {
      expect(sanitizeIpAddress(' 203.0.113.10\r\n ')).toBe('203.0.113.10');
      expect(sanitizeIpAddress('a'.repeat(80))).toHaveLength(64);
    });
  });

  describe('sanitizeUserAgent', () => {
    it('collapses control chars and caps length at 512 chars', () => {
      expect(sanitizeUserAgent(null)).toBeNull();
      expect(sanitizeUserAgent('Mozilla/5.0\r\n\tChrome/130.0')).toBe('Mozilla/5.0 Chrome/130.0');
      expect(sanitizeUserAgent('x'.repeat(600))).toHaveLength(512);
    });
  });

  describe('parseDeviceLabel', () => {
    it('identifies desktop and mobile browsers accurately', () => {
      expect(
        parseDeviceLabel(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        ),
      ).toBe('Edge en Windows');

      expect(
        parseDeviceLabel(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        ),
      ).toBe('Chrome en Windows');

      expect(
        parseDeviceLabel(
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
        ),
      ).toBe('Opera en macOS');

      expect(
        parseDeviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0'),
      ).toBe('Firefox en Linux');

      expect(
        parseDeviceLabel(
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
        ),
      ).toBe('Safari en iPhone');

      expect(
        parseDeviceLabel(
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
        ),
      ).toBe('Chrome en Android');
    });

    it('identifies API clients and handles unknown user-agents', () => {
      expect(parseDeviceLabel('curl/8.7.1')).toBe('Cliente API (curl)');
      expect(parseDeviceLabel('PostmanRuntime/7.42.0')).toBe('Cliente API (Postman)');
      expect(parseDeviceLabel('CustomBrowser/1.0 (Linux)')).toBe('Navegador en Linux');
      expect(parseDeviceLabel('')).toBe('Dispositivo desconocido');
      expect(parseDeviceLabel(undefined)).toBe('Dispositivo desconocido');
    });
  });
});
