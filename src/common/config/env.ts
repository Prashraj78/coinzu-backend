import { Logger } from '@nestjs/common';
import type { TypeOrmModuleOptions } from '@nestjs/typeorm';

// The whole backend runs on UTC. Set before anything reads a clock.
process.env.TZ = 'UTC';

const logger = new Logger('Env');

function str(name: string, fallback = ''): string {
  const value = process.env[name];
  return value != null && value.trim() !== '' ? value.trim() : fallback;
}

function num(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name: string, fallback = false): boolean {
  const value = str(name);
  if (!value) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function list(name: string, fallback: string[]): string[] {
  const value = str(name);
  if (!value) return fallback;
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

const NODE_ENV = str('NODE_ENV', 'development');
const IS_PRODUCTION = NODE_ENV === 'production';

/** Logged at boot so misconfiguration is obvious. */
const EXPECTED_VARS = [
  'NODE_ENV',
  'PORT',
  'DATABASE_URL',
  'DB_HOST',
  'DB_PORT',
  'DB_USERNAME',
  'DB_PASSWORD',
  'DB_DATABASE',
  'DB_SSL',
  'JWT_AUTH_TOKEN',
  'JWT_REFRESH_TOKEN',
  'ENCRYPTION_KEY',
  'ADMIN_ROLES',
  'REDIS_ENABLED',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_USERNAME',
  'REDIS_PASSWORD',
  'REDIS_DB',
  'REDIS_TLS',
  'GOOGLE_CLIENT_ID',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_ENDPOINT',
  'R2_PUBLIC_URL',
  'AWS_REGION',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'MAIL_FROM_ADDRESS',
  'RELOADLY_CLIENT_ID',
  'RELOADLY_CLIENT_SECRET',
  'REWARDTYM_API_BASE_URL',
  'REWARDTYM_API_KEY',
  'REWARDTYM_WEBHOOK_SECRET',
  'FRONTEND_URL',
  'PLAY_STORE_URL',
  'CORS_ORIGINS',
];

export function logEnvAvailability(): void {
  const set = EXPECTED_VARS.filter((name) => str(name) !== '');
  const missing = EXPECTED_VARS.filter((name) => str(name) === '');
  logger.log(`Available (set): ${set.length} — ${set.join(', ')}`);
  if (missing.length) logger.warn(`Missing or empty: ${missing.join(', ')}`);
}

const DATABASE_URL = str('DATABASE_URL');

/** DATABASE_URL wins when set; DB_* vars remain for local runs. */
const connection = DATABASE_URL
  ? { url: DATABASE_URL, ssl: { rejectUnauthorized: false } }
  : {
      host: str('DB_HOST', 'localhost'),
      port: num('DB_PORT', 5432),
      username: str('DB_USERNAME', 'postgres'),
      password: str('DB_PASSWORD', 'postgres'),
      database: str('DB_DATABASE', 'coinzu'),
      ssl: bool('DB_SSL') ? { rejectUnauthorized: false } : false,
    };

const typeOrmConf: TypeOrmModuleOptions = {
  type: 'postgres',
  ...connection,
  entities: [__dirname + '/../../database/entities/*.entity{.ts,.js}'],
  migrations: [__dirname + '/../../database/migrations/*{.ts,.js}'],
  // Migrations are the schema source of truth.
  synchronize: false,
  migrationsRun: false,
  logging: !IS_PRODUCTION,
  // Every session talks UTC so timestamps never shift. Neon's pooler drops idle connections, so the pool
  // closes its own idle clients first and keeps sockets alive (a reused dead socket fails with ECONNRESET).
  extra: { options: '-c timezone=UTC', idleTimeoutMillis: 30_000, keepAlive: true },
};

export const Env = {
  nodeEnv: NODE_ENV,
  isProduction: IS_PRODUCTION,
  // A local server pointed at the shared database must not also run production's scheduled jobs.
  cronDisabled: bool('CRON_DISABLED', false),
  port: num('PORT', 4000),
  timezone: 'UTC',
  db: { typeOrmConf },
  jwt: {
    JWT_AUTH_TOKEN: str('JWT_AUTH_TOKEN'),
    JWT_REFRESH_TOKEN: str('JWT_REFRESH_TOKEN'),
    EXPIRES_IN: str('JWT_EXPIRES_IN', '150000m'),
    REFRESH_EXPIRES_IN: str('JWT_REFRESH_EXPIRES_IN', '7d'),
  },
  encryptionKey: str('ENCRYPTION_KEY'),
  /** Rewardtym roles allowed to call the Coinzu admin APIs. */
  admin: {
    roles: list('ADMIN_ROLES', ['super_admin', 'coinzu_admin']),
  },
  redis: {
    enabled: bool('REDIS_ENABLED', false),
    host: str('REDIS_HOST', 'localhost'),
    port: num('REDIS_PORT', 6379),
    username: str('REDIS_USERNAME'),
    password: str('REDIS_PASSWORD'),
    db: num('REDIS_DB', 0),
    tls: bool('REDIS_TLS', false),
    keyPrefix: str('REDIS_KEY_PREFIX', 'coinzu:'),
  },
  google: {
    clientId: str('GOOGLE_CLIENT_ID'),
  },
  r2: {
    accountId: str('R2_ACCOUNT_ID'),
    accessKeyId: str('R2_ACCESS_KEY_ID'),
    secretAccessKey: str('R2_SECRET_ACCESS_KEY'),
    bucketName: str('R2_BUCKET_NAME'),
    endpoint: str('R2_ENDPOINT'),
    publicUrl: str('R2_PUBLIC_URL'),
    maxFileBytes: num('R2_MAX_FILE_BYTES', 5 * 1024 * 1024),
  },
  aws: {
    region: str('AWS_REGION', 'us-east-1'),
    accessKeyId: str('AWS_ACCESS_KEY_ID'),
    secretAccessKey: str('AWS_SECRET_ACCESS_KEY'),
  },
  /**
   * Firebase Cloud Messaging. Absent credentials are not an error: the push
   * module runs in dry-run and records what it *would* have sent, so the
   * feature is testable before the Firebase project exists.
   */
  firebase: {
    projectId: str('FIREBASE_PROJECT_ID'),
    clientEmail: str('FIREBASE_CLIENT_EMAIL'),
    // Stored with literal \n in .env; turned back into real newlines here.
    privateKey: str('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n'),
    get enabled(): boolean {
      return Boolean(this.projectId && this.clientEmail && this.privateKey);
    },
  },
  // From name must agree with the sending domain ("Coinzu" alone did not) and
  // reply-to must be a role address, not a personal mailbox.
  // Sent through Resend (RESEND_API_KEY) from the shared RewardTym sender domain, rewardtym.online.
  mail: {
    resendApiKey: str('RESEND_API_KEY', ''),
    fromAddress: str('MAIL_FROM_ADDRESS', 'no-reply@rewardtym.online'),
    fromName: str('MAIL_FROM_NAME', 'Coinzu by Rewardtym'),
    replyToAddress: str('MAIL_REPLY_TO', 'rahul@rewardtym.online'),
  },
  // Fixed-IP forward proxy (EC2 + Elastic IP) for partners that allowlist a single IP, e.g. Phaze. Empty = direct.
  outboundProxyUrl: str('OUTBOUND_PROXY_URL', ''),
  // VPN block: the app and web show a blocking sheet while the request IP is a VPN / proxy / datacenter (GeoLookupExternal).
  networkBlockEnabled: bool('NETWORK_BLOCK_ENABLED', true),
  // Server-side GA4 events (Measurement Protocol) into the Coinzu Web stream; empty = off.
  ga4: {
    measurementId: str('GA4_MEASUREMENT_ID', ''),
    apiSecret: str('GA4_API_SECRET', ''),
  },
  // AppsFlyer S2S in-app events. Empty dev key = MMP sends are logged as skipped.
  appsflyer: {
    devKey: str('APPSFLYER_DEV_KEY', ''),
    androidAppId: str('APPSFLYER_ANDROID_APP_ID', 'com.coinzu.app'),
    iosAppId: str('APPSFLYER_IOS_APP_ID', ''),
  },
  giftCard: {
    // The active vendor is chosen at runtime from app_settings; these envs hold
    // each vendor's credentials. A new vendor = a new block here + a provider class.
    providerName: str('GIFT_CARD_PROVIDER_NAME', 'default'),
    reloadly: {
      clientId: str('RELOADLY_CLIENT_ID'),
      clientSecret: str('RELOADLY_CLIENT_SECRET'),
      // Sandbox by default; flip these two for production.
      authUrl: str('RELOADLY_AUTH_URL', 'https://auth.reloadly.com/oauth/token'),
      baseUrl: str('RELOADLY_GIFTCARDS_URL', 'https://giftcards-sandbox.reloadly.com'),
      audience: str('RELOADLY_AUDIENCE', 'https://giftcards-sandbox.reloadly.com'),
    },
    phaze: {
      apiKey: str('PHAZE_API_KEY'),
      requestSecret: str('PHAZE_REQUEST_SECRET'),
      // Sandbox by default; production is https://api.phaze.io.
      baseUrl: str('PHAZE_BASE_URL', 'https://api.sandbox.phaze.io'),
      // Phaze's own name for the market, e.g. "USA" (see GET /brands/countries).
      country: str('PHAZE_COUNTRY', 'USA'),
      // Value Phaze sends in `webhookHeader` when calling our webhook.
      webhookSecret: str('PHAZE_WEBHOOK_SECRET'),
      webhookHeader: str('PHAZE_WEBHOOK_HEADER', 'x-phaze-webhook-key'),
    },
  },
  // Ops alerts (gift-card orders etc). Reuses RewardTym's bot token + chat id.
  telegram: {
    botToken: str('TELEGRAM_BOT_TOKEN', ''),
    chatId: str('TELEGRAM_CHAT_ID', ''),
    // Group that gets "withdrawal requested" alerts; empty = the main ops chat above.
    withdrawalsChatId: str('TELEGRAM_WITHDRAWALS_CHAT_ID', ''),
    // Client ID of the Coinzu login bot (@BotFather mini app > bot > Login Widget). Not a secret; empty = Telegram sign-in is off.
    loginClientId: str('TELEGRAM_LOGIN_CLIENT_ID', ''),
    // Same bot's Login Widget Client Secret; only the same-tab (phone) code flow needs it.
    loginClientSecret: str('TELEGRAM_LOGIN_CLIENT_SECRET', ''),
    // Channel web users must join (the bot must be its admin); empty = no Telegram gate.
    channelId: str('TELEGRAM_CHANNEL_ID', ''),
    channelUrl: str('TELEGRAM_CHANNEL_URL', 'https://t.me/coinzuonline'),
  },
  // RewardTym v3 /v3/coinzu APIs. Coinzu calls these as a partner.
  rewardtym: {
    baseUrl: str('REWARDTYM_API_BASE_URL', 'https://api.rewardtym.online'),
    apiKey: str('REWARDTYM_API_KEY'),
    partnerId: str('REWARDTYM_PARTNER_ID', 'lt_partner_650bbf449de5f902'),
    webhookSecret: str('REWARDTYM_WEBHOOK_SECRET'),
    // Local testing only: pins the web offer country (e.g. US). Ignored in production.
    localCountry: IS_PRODUCTION ? '' : str('LOCAL_OFFER_COUNTRY', '').toUpperCase(),
  },
  otp: {
    length: num('OTP_LENGTH', 6),
    ttlMinutes: num('OTP_TTL_MINUTES', 10),
    maxAttempts: num('OTP_MAX_ATTEMPTS', 5),
  },
  linkToken: {
    ttlMinutes: num('LINK_TOKEN_TTL_MINUTES', 30),
    resendCooldownMinutes: num('VERIFY_RESEND_COOLDOWN_MINUTES', 30),
  },
  urls: {
    frontend: str('FRONTEND_URL', 'http://localhost:3000'),
    api: str('API_BASE_URL', 'http://localhost:4000'),
    // The shared referral link points straight at the Play Store listing; the
    // code rides along in the Play `referrer` param for install attribution.
    playStore: str(
      'PLAY_STORE_URL',
      'https://play.google.com/store/apps/details?id=com.coinzu.app',
    ),
    // Public landing that forwards a partner click to the store with the click id in the Play referrer.
    install: str('INSTALL_LANDING_URL', 'https://coinzu.online/get'),
  },
  corsOrigins: str('CORS_ORIGINS'),
  throttle: {
    ttlSeconds: num('THROTTLE_TTL', 60),
    limit: num('THROTTLE_LIMIT', 120),
  },
} as const;
