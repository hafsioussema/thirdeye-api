// Single source of truth for configuration. Fails fast at boot if anything is missing/weak.
try {
  process.loadEnvFile(); // .env; never overrides variables already set
} catch {
  // no .env file: rely on real environment variables
}

function required(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`Missing required env var ${key}`);
  return v;
}

const int = (key: string, fallback: number) => Number(process.env[key] ?? fallback);

const sameSite = (process.env.COOKIE_SAMESITE ?? 'strict') as 'strict' | 'lax' | 'none';
if (!['strict', 'lax', 'none'].includes(sameSite)) throw new Error('COOKIE_SAMESITE must be strict|lax|none');

const jwtSecret = required('JWT_SECRET');
if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

export const env = {
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  port: int('PORT', 3000),
  jwtSecret,
  jwtIssuer: 'thirdeye-api',
  jwtAudience: 'thirdeye-pwa',
  accessTtlSeconds: int('ACCESS_TTL_SECONDS', 15 * 60),
  refreshIdleDays: int('REFRESH_IDLE_DAYS', 7),
  refreshAbsoluteDays: int('REFRESH_ABSOLUTE_DAYS', 30),
  corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  cookieSameSite: sameSite,
  trustProxy: int('TRUST_PROXY', 0),
  // OpenAPI docs at /api/docs: on by default outside production, opt in with ENABLE_SWAGGER=true
  swaggerEnabled: process.env.ENABLE_SWAGGER ? process.env.ENABLE_SWAGGER === 'true' : process.env.NODE_ENV !== 'production',
};
