export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  allowSignup: boolean;
  sessionTtlDays: number;
  cookieSecure: boolean;
  authRateLimitMax: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  return {
    port: Number(env.API_PORT ?? 4000),
    host: env.API_HOST ?? '0.0.0.0',
    databaseUrl,
    allowSignup: (env.ALLOW_SIGNUP ?? 'true') === 'true',
    sessionTtlDays: Number(env.SESSION_TTL_DAYS ?? 30),
    cookieSecure: (env.COOKIE_SECURE ?? 'false') === 'true',
    authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX ?? 10),
  };
}
