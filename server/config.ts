const PLACEHOLDER_PASSWORDS = new Set([
  'change-me-to-a-strong-password',
  'changeme',
  'change-me',
  'password',
  'password123',
  'admin',
  'admin123',
  '12345678',
  '123456789',
  'secret',
  'your-password',
  'your-admin-password',
]);

const PLACEHOLDER_SECRETS = new Set([
  'replace-with-a-long-random-hex-secret',
  'change-me',
  'changeme',
  'secret',
  'session-secret',
  'your-session-secret',
]);

function parseBoolEnv(name: string, defaultValue: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const val = raw.trim().toLowerCase();
  if (val === 'true' || val === '1' || val === 'yes') return true;
  if (val === 'false' || val === '0' || val === 'no') return false;
  return defaultValue;
}

export function getPort(): number {
  const parsed = Number(process.env.PORT || 3000);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : 3000;
}

export function getBindHost(): string {
  const raw = process.env.HOST?.trim();
  return raw && raw.length > 0 ? raw : '127.0.0.1';
}

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? '';
}

export function getSessionSecret(): string {
  return (process.env.SESSION_SECRET ?? '').trim();
}

/**
 * Defaults to TRUE (fail closed): reader writes require authentication unless explicitly opted out.
 */
export function isProtectUserWritesEnabled(): boolean {
  return parseBoolEnv('PROTECT_USER_WRITES', true);
}

/**
 * Defaults to FALSE (fail closed): private notes and borrower info are hidden from unauthenticated requests.
 */
export function isPublicPrivateFieldsEnabled(): boolean {
  return parseBoolEnv('PUBLIC_PRIVATE_FIELDS', false);
}

/**
 * Parses TRUST_PROXY safely for Express `app.set('trust proxy', ...)`.
 * Defaults to `false` so spoofed X-Forwarded-For headers cannot bypass rate limiting.
 */
export function parseTrustProxy(
  rawValue: string | undefined = process.env.TRUST_PROXY
): boolean | number | string {
  if (!rawValue || rawValue.trim() === '') return false;
  const trimmed = rawValue.trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') {
    return false;
  }
  if (lower === 'true' || lower === 'yes' || lower === 'on') {
    return true;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  // Named proxy keyword or CIDR/IP list (e.g., 'loopback', '127.0.0.1', '10.0.0.0/8')
  return trimmed;
}

function isLowEntropyRepeated(value: string): boolean {
  return new Set(value).size < 4;
}

export interface SecretValidationResult {
  ok: boolean;
  errors: string[];
}

export function validateStartupSecrets(
  env: Record<string, string | undefined> = process.env
): SecretValidationResult {
  const errors: string[] = [];

  const adminPassword = (env.ADMIN_PASSWORD ?? '').trim();
  const sessionSecret = (env.SESSION_SECRET ?? '').trim();

  if (!adminPassword) {
    errors.push('ADMIN_PASSWORD is required.');
  } else if (adminPassword.length < 8) {
    errors.push('ADMIN_PASSWORD must be at least 8 characters long.');
  } else if (
    PLACEHOLDER_PASSWORDS.has(adminPassword.toLowerCase()) ||
    adminPassword.toLowerCase().includes('change-me') ||
    isLowEntropyRepeated(adminPassword)
  ) {
    errors.push(
      'ADMIN_PASSWORD is a placeholder or trivial value. Set a strong unique password in .env.'
    );
  }

  if (!sessionSecret) {
    errors.push('SESSION_SECRET is required.');
  } else if (sessionSecret.length < 32) {
    errors.push(
      'SESSION_SECRET must be at least 32 characters long (generate with: openssl rand -hex 32).'
    );
  } else if (
    PLACEHOLDER_SECRETS.has(sessionSecret.toLowerCase()) ||
    sessionSecret.toLowerCase().includes('replace-with') ||
    sessionSecret.toLowerCase().includes('change-me') ||
    isLowEntropyRepeated(sessionSecret)
  ) {
    errors.push(
      'SESSION_SECRET is a placeholder or weak value. Generate a random secret with: openssl rand -hex 32.'
    );
  }

  return { ok: errors.length === 0, errors };
}
