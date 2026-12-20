import { Container } from '@cloudflare/containers';
import type { DurableObjectNamespace, ScheduledController } from '@cloudflare/workers-types';

// Cloudflare entry point: the Worker only forwards requests into the NestJS container, so src/ is unchanged.

/** Worker secrets and vars handed to the Nest process at container start (see src/common/config/env.ts). */
const CONTAINER_ENV_KEYS = [
  'NODE_ENV',
  'DATABASE_URL',
  'DB_HOST',
  'DB_PORT',
  'DB_USERNAME',
  'DB_PASSWORD',
  'DB_DATABASE',
  'DB_SSL',
  'API_BASE_URL',
  'FRONTEND_URL',
  'INSTALL_LANDING_URL',
  'PLAY_STORE_URL',
  'CORS_ORIGINS',
  'CRON_DISABLED',
  'THROTTLE_LIMIT',
  'THROTTLE_TTL',
  'OUTBOUND_PROXY_URL',
  'NETWORK_BLOCK_ENABLED',
  'LOCAL_OFFER_COUNTRY',
  'ENCRYPTION_KEY',
  'JWT_AUTH_TOKEN',
  'JWT_REFRESH_TOKEN',
  'JWT_EXPIRES_IN',
  'JWT_REFRESH_EXPIRES_IN',
  'LINK_TOKEN_TTL_MINUTES',
  'OTP_LENGTH',
  'OTP_MAX_ATTEMPTS',
  'OTP_TTL_MINUTES',
  'VERIFY_RESEND_COOLDOWN_MINUTES',
  'GOOGLE_CLIENT_ID',
  'RESEND_API_KEY',
  'MAIL_FROM_ADDRESS',
  'MAIL_FROM_NAME',
  'MAIL_REPLY_TO',
  'REDIS_ENABLED',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_USERNAME',
  'REDIS_PASSWORD',
  'REDIS_DB',
  'REDIS_TLS',
  'REDIS_KEY_PREFIX',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_ENDPOINT',
  'R2_PUBLIC_URL',
  'R2_MAX_FILE_BYTES',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_REGION',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'GA4_MEASUREMENT_ID',
  'GA4_API_SECRET',
  'APPSFLYER_DEV_KEY',
  'APPSFLYER_ANDROID_APP_ID',
  'APPSFLYER_IOS_APP_ID',
  'GIFT_CARD_PROVIDER_NAME',
  'PHAZE_API_KEY',
  'PHAZE_BASE_URL',
  'PHAZE_COUNTRY',
  'PHAZE_REQUEST_SECRET',
  'PHAZE_WEBHOOK_HEADER',
  'PHAZE_WEBHOOK_SECRET',
  'RELOADLY_CLIENT_ID',
  'RELOADLY_CLIENT_SECRET',
  'RELOADLY_AUDIENCE',
  'RELOADLY_AUTH_URL',
  'RELOADLY_GIFTCARDS_URL',
  'REWARDTYM_API_BASE_URL',
  'REWARDTYM_API_KEY',
  'REWARDTYM_PARTNER_ID',
  'REWARDTYM_WEBHOOK_SECRET',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'TELEGRAM_WITHDRAWALS_CHAT_ID',
  'TELEGRAM_CHANNEL_ID',
  'TELEGRAM_CHANNEL_URL',
  'TELEGRAM_LOGIN_CLIENT_ID',
  'TELEGRAM_LOGIN_CLIENT_SECRET',
] as const;

// One fixed instance so in-process crons run once; 'enam' keeps it next to the DB (Supabase us-east-1).
const INSTANCE = 'coinzu-backend-enam';

// Untyped on purpose: typing it against the Container class makes tsc recurse (TS2589).
interface Env {
  [key: string]: unknown;
  BACKEND: DurableObjectNamespace;
}

export class CoinzuBackend extends Container<Record<string, unknown>> {
  /** Matches PORT in the Dockerfile. */
  defaultPort = 4000;
  // Crons only tick while the process is awake; the scheduled ping keeps it up.
  sleepAfter = '2h';
  envVars: Record<string, string> = {};

  constructor(ctx: ConstructorParameters<typeof Container>[0], env: Record<string, unknown>) {
    super(ctx, env);
    for (const key of CONTAINER_ENV_KEYS) {
      const value = env[key];
      if (typeof value === 'string' && value !== '') this.envVars[key] = value;
    }
    this.envVars.PORT = String(this.defaultPort);
  }

  // A deploy swaps the image but keeps the env a running container started with, so restart it when the config changes.
  override async fetch(request: Request): Promise<Response> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(this.envVars)));
      const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
      if ((await this.ctx.storage.get<string>('config_hash')) === hash) return;
      if (this.ctx.container?.running) await this.destroy();
      await this.ctx.storage.put('config_hash', hash);
    });
    return super.fetch(request);
  }

  override onError(error: unknown): never {
    console.error('[container] error', error);
    throw error;
  }
}

// Real visitor IP for fraud and geo checks; overwritten, never appended, so a client can't forge it.
function withClientAddress(request: Request): Request {
  const ip = request.headers.get('CF-Connecting-IPv6') ?? request.headers.get('CF-Connecting-IP');
  if (!ip) return request;
  const headers = new Headers(request.headers);
  headers.set('X-Forwarded-For', ip);
  headers.set('X-Real-IP', ip);
  headers.set('CF-Connecting-IP', ip);
  return new Request(request, { headers });
}

/** Logs the 5xx detail Nest put in x-error-detail (container stdout never reaches Workers Logs) and strips it. */
function withErrorLogged(request: Request, res: Response): Response {
  const detail = res.headers.get('x-error-detail');
  if (!detail) return res;
  let text = detail;
  try {
    text = decodeURIComponent(detail);
  } catch {
    // keep the raw value
  }
  console.error(`[nest] ${res.status} ${request.method} ${new URL(request.url).pathname} · ${text}`);
  const headers = new Headers(res.headers);
  headers.delete('x-error-detail');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

type ContainerStub = { fetch(request: Request): Promise<Response> };

const backend = (env: Env): ContainerStub =>
  env.BACKEND.get(env.BACKEND.idFromName(INSTANCE), { locationHint: 'enam' }) as unknown as ContainerStub;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return withErrorLogged(request, await backend(env).fetch(withClientAddress(request)));
  },

  /** Every minute: keeps the container awake so its cron jobs keep firing and users never hit a cold start. */
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const res = await backend(env)
      .fetch(new Request('https://container.internal/api/health'))
      .catch((error) => {
        console.error('[keep-warm] failed', error);
        return null;
      });
    if (res && !res.ok) console.error(`[keep-warm] health returned ${res.status}`);
  },
};
