const env = (name: string) => process.env[name]?.trim() || null;

const stage = env("VERCEL_ENV") ?? "local";

export const config = {
  stage,
  appUrl: (env("APP_URL") ?? "http://localhost:3000").replace(/\/+$/, ""),
  databaseUrl: env("DATABASE_URL"),
  /** Test deployments share the live database server, so each stage gets its own schema. */
  databaseSchema: env("DB_SCHEMA") ?? (stage === "production" ? "freebies" : `freebies_${stage}`),
  /** Only production may talk to real people. Everything else records what it would have sent. */
  mayPost: stage === "production" || env("ALLOW_POSTING") === "yes",
  timezone: "Africa/Cairo",
  timezoneLabel: "Cairo",
  roundupHour: 20,
  quietHours: { from: 0, to: 8 },
  telegram: {
    token: env("TELEGRAM_BOT_TOKEN"),
    channel: env("TELEGRAM_CHANNEL_ID"),
  },
  discordWebhook: env("DISCORD_WEBHOOK_URL"),
  push: {
    publicKey: env("VAPID_PUBLIC_KEY"),
    privateKey: env("VAPID_PRIVATE_KEY"),
  },
  /** Both are needed before the site offers anything by email. */
  mail: {
    smtp: env("SMTP_URL"),
    from: env("MAIL_FROM"),
  },
  /** Signs unsubscribe links and hides callers' addresses. */
  secret: env("AUTH_SECRET"),
  egdataKey: env("EGDATA_API_KEY"),
} as const;

export type Config = typeof config;
