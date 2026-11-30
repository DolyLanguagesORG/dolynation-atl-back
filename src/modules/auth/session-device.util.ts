const MAX_IP_LENGTH = 64;
const MAX_USER_AGENT_LENGTH = 512;
const MAX_DEVICE_LABEL_LENGTH = 120;

/** Normaliza la IP de origen para persistirla en metadatos de sesión sin caracteres de control. */
export function sanitizeIpAddress(ip?: string | null): string | null {
  if (!ip) return null;
  const cleaned = ip
    .replace(/[\r\n\t\0]/g, '')
    .trim()
    .slice(0, MAX_IP_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

/** Normaliza la cabecera User-Agent eliminando caracteres de control y acotándola a 512 caracteres. */
export function sanitizeUserAgent(userAgent?: string | null): string | null {
  if (!userAgent) return null;
  const cleaned = userAgent
    .replace(/[\r\n\t\0]+/g, ' ')
    .trim()
    .slice(0, MAX_USER_AGENT_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

function detectBrowserOrClient(ua: string): { label: string; isApiClient: boolean } | null {
  if (/Edg(?:e|A|iOS)?\//i.test(ua)) return { label: 'Edge', isApiClient: false };
  if (/OPR\/|Opera\//i.test(ua)) return { label: 'Opera', isApiClient: false };
  if (/Chrome\/|CriOS\//i.test(ua)) return { label: 'Chrome', isApiClient: false };
  if (/Firefox\/|FxiOS\//i.test(ua)) return { label: 'Firefox', isApiClient: false };
  if (/Safari\//i.test(ua)) return { label: 'Safari', isApiClient: false };
  if (/curl\//i.test(ua)) return { label: 'curl', isApiClient: true };
  if (/PostmanRuntime/i.test(ua)) return { label: 'Postman', isApiClient: true };
  if (/Insomnia/i.test(ua)) return { label: 'Insomnia', isApiClient: true };
  if (/Playwright/i.test(ua)) return { label: 'Playwright', isApiClient: true };
  if (/node-fetch|undici|\bnode\b/i.test(ua)) return { label: 'Node.js', isApiClient: true };
  return null;
}

function detectOperatingSystem(ua: string): string | null {
  if (/iPad/i.test(ua)) return 'iPad';
  if (/iPhone|iPod/i.test(ua)) return 'iPhone';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return null;
}

/**
 * Construye una etiqueta legible de navegador y sistema operativo a partir del `User-Agent`.
 */
export function parseDeviceLabel(userAgent?: string | null): string {
  const cleaned = sanitizeUserAgent(userAgent);
  if (!cleaned) {
    return 'Dispositivo desconocido';
  }

  const client = detectBrowserOrClient(cleaned);
  const os = detectOperatingSystem(cleaned);

  let label: string;
  if (client?.isApiClient) {
    label = os ? `Cliente API (${client.label} en ${os})` : `Cliente API (${client.label})`;
  } else if (client && os) {
    label = `${client.label} en ${os}`;
  } else if (client) {
    label = client.label;
  } else if (os) {
    label = `Navegador en ${os}`;
  } else {
    label = 'Dispositivo desconocido';
  }

  return label.slice(0, MAX_DEVICE_LABEL_LENGTH);
}
