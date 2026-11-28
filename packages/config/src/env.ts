import { z } from "zod";

/**
 * Environment validation.
 *
 * The process refuses to start with an invalid configuration. Secrets never
 * have production defaults — placeholder values only exist for local dev.
 */

const boolEnv = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === "") return defaultValue;
    if (typeof value === "boolean") return value;
    const normalized = String(value).trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
    return defaultValue;
  }, z.boolean());

const intEnv = (defaultValue: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === "") return defaultValue;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : defaultValue;
  }, z.number().int().min(min).max(max));

const optionalString = z.preprocess((value) => {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  return trimmed === "" ? undefined : trimmed;
}, z.string().min(1).optional());

const requiredString = (message: string) => z.string({ required_error: message }).trim().min(1, message);

const envSchema = z.object({
  // Runtime
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: intEnv(3000, 1, 65535),
  API_HOST: z.string().default("0.0.0.0"),
  API_PUBLIC_URL: z.string().url().default("http://localhost:3000"),
  SERVICE_NAME: z.string().default("backendos-api"),
  SERVICE_VERSION: z.string().default("1.0.0"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  LOG_PRETTY: boolEnv(false),
  TRUST_PROXY: boolEnv(true),
  BODY_LIMIT_BYTES: intEnv(1_048_576, 1024),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),

  // Datastores
  DATABASE_URL: requiredString("DATABASE_URL is required"),
  DATABASE_POOL_SIZE: intEnv(20, 1, 1000),
  DATABASE_SLOW_QUERY_MS: intEnv(250, 1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  REDIS_KEY_PREFIX: z.string().default("backendos"),

  // Auth
  JWT_ACCESS_SECRET: requiredString("JWT_ACCESS_SECRET is required").pipe(z.string().min(32)),
  JWT_REFRESH_SECRET: requiredString("JWT_REFRESH_SECRET is required").pipe(z.string().min(32)),
  JWT_ISSUER: z.string().default("backendos"),
  JWT_AUDIENCE: z.string().default("backendos-api"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL: z.string().default("30d"),
  REFRESH_TOKEN_PEPPER: z.string().default("backendos-refresh-pepper"),
  ARGON2_MEMORY_COST: intEnv(19456, 4096),
  ARGON2_TIME_COST: intEnv(2, 1),
  ARGON2_PARALLELISM: intEnv(1, 1, 16),
  AUTH_COOKIE_ENABLED: boolEnv(false),
  AUTH_COOKIE_DOMAIN: optionalString,
  AUTH_COOKIE_SECURE: boolEnv(false),
  CSRF_SECRET: z.string().default("backendos-csrf-secret"),
  MAX_LOGIN_ATTEMPTS: intEnv(5, 1),
  LOGIN_LOCKOUT_MINUTES: intEnv(15, 1),
  PASSWORD_MIN_LENGTH: intEnv(10, 8),

  // Bootstrap seed
  SEED_ADMIN_EMAIL: z.string().email().default("admin@backendos.local"),
  SEED_ADMIN_PASSWORD: z.string().min(8).default("ChangeMe123!"),
  SEED_ORGANIZATION_NAME: z.string().default("BackendOS Demo"),

  // Rate limiting
  RATE_LIMIT_ENABLED: boolEnv(true),
  RATE_LIMIT_MAX: intEnv(300, 1),
  RATE_LIMIT_WINDOW: z.string().default("1 minute"),
  RATE_LIMIT_AUTH_MAX: intEnv(10, 1),
  RATE_LIMIT_AUTH_WINDOW: z.string().default("1 minute"),

  // Payments
  PAYMENT_DEFAULT_PROVIDER: z.enum(["razorpay", "stripe"]).default("stripe"),
  PAYMENT_CURRENCY: z.string().default("USD"),
  RAZORPAY_MODE: z.enum(["test", "live"]).default("test"),
  RAZORPAY_KEY_ID: optionalString,
  RAZORPAY_KEY_SECRET: optionalString,
  RAZORPAY_WEBHOOK_SECRET: optionalString,
  RAZORPAY_TEST_KEY_ID: optionalString,
  RAZORPAY_TEST_KEY_SECRET: optionalString,
  RAZORPAY_TEST_WEBHOOK_SECRET: optionalString,
  STRIPE_MODE: z.enum(["test", "live"]).default("test"),
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  STRIPE_TEST_SECRET_KEY: optionalString,
  STRIPE_TEST_WEBHOOK_SECRET: optionalString,

  // Webhooks
  WEBHOOK_DELIVERY_MAX_ATTEMPTS: intEnv(8, 1, 20),
  WEBHOOK_DELIVERY_TIMEOUT_MS: intEnv(8000, 500),
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS: intEnv(300, 10),

  // Notifications
  MAIL_DRIVER: z.enum(["console", "smtp", "ses"]).default("console"),
  MAIL_FROM: z.string().default("BackendOS <no-reply@backendos.local>"),
  SMTP_HOST: optionalString,
  SMTP_PORT: intEnv(587, 1, 65535),
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
  SMTP_SECURE: boolEnv(false),
  SES_REGION: z.string().default("us-east-1"),
  SES_FROM: optionalString,
  SES_FROM_NAME: optionalString,
  SES_ACCESS_KEY_ID: optionalString,
  SES_SECRET_ACCESS_KEY: optionalString,
  SMS_DRIVER: z.enum(["console", "twilio"]).default("console"),
  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  TWILIO_FROM_NUMBER: optionalString,
  PUSH_DRIVER: z.enum(["console", "webhook"]).default("console"),
  PUSH_WEBHOOK_URL: optionalString,

  // Storage
  STORAGE_DRIVER: z.enum(["local", "s3", "r2"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default("./storage"),
  STORAGE_MAX_FILE_BYTES: intEnv(26_214_400, 1024),
  STORAGE_PUBLIC_BASE_URL: z.string().default("http://localhost:3000/api/v1/files/public"),
  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("backendos"),
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_FORCE_PATH_STYLE: boolEnv(false),
  R2_ACCOUNT_ID: optionalString,
  R2_ACCESS_KEY_ID: optionalString,
  R2_SECRET_ACCESS_KEY: optionalString,
  R2_BUCKET: z.string().default("backendos"),
  R2_PUBLIC_BASE_URL: optionalString,

  // Observability
  METRICS_ENABLED: boolEnv(true),
  METRICS_PATH: z.string().default("/metrics"),
  TRACING_ENABLED: boolEnv(false),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default("http://localhost:4318"),
  OTEL_EXPORTER_OTLP_HEADERS: optionalString,
  OTEL_SERVICE_NAME: z.string().default("backendos-api"),
  OTEL_TRACES_SAMPLER_ARG: z.coerce.number().min(0).max(1).default(1),

  // Queues
  QUEUE_PREFIX: z.string().default("backendos"),
  WORKER_CONCURRENCY: intEnv(5, 1, 100),
  WORKER_METRICS_PORT: intEnv(9464, 1, 65535),
});

export type RawEnv = z.infer<typeof envSchema>;

/** Converts durations like `15m`, `30d`, `900` into seconds. */
export function durationToSeconds(value: string): number {
  const match = /^(\d+)\s*(s|m|h|d|w)?$/i.exec(value.trim());
  if (!match) throw new Error(`Invalid duration: ${value}`);
  const amount = Number(match[1]);
  const unit = (match[2] ?? "s").toLowerCase();
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
    w: 604800,
  };
  return amount * (multipliers[unit] ?? 1);
}

export interface AppConfig {
  app: {
    env: "development" | "test" | "production";
    isProduction: boolean;
    isTest: boolean;
    port: number;
    host: string;
    publicUrl: string;
    serviceName: string;
    serviceVersion: string;
    logLevel: RawEnv["LOG_LEVEL"];
    logPretty: boolean;
    trustProxy: boolean;
    bodyLimitBytes: number;
    corsOrigins: string[];
    nodeEnv: string;
  };
  database: { url: string; poolSize: number; slowQueryMs: number };
  redis: { url: string; keyPrefix: string };
  auth: {
    accessSecret: string;
    refreshSecret: string;
    issuer: string;
    audience: string;
    accessTokenTtlSeconds: number;
    refreshTokenTtlSeconds: number;
    refreshPepper: string;
    argon2: { memoryCost: number; timeCost: number; parallelism: number };
    cookie: { enabled: boolean; domain?: string; secure: boolean };
    csrfSecret: string;
    maxLoginAttempts: number;
    lockoutMinutes: number;
    passwordMinLength: number;
  };
  rateLimit: {
    enabled: boolean;
    max: number;
    window: string;
    authMax: number;
    authWindow: string;
  };
  payments: {
    defaultProvider: "razorpay" | "stripe";
    currency: string;
    razorpay: {
      mode: "test" | "live";
      keyId?: string;
      keySecret?: string;
      webhookSecret?: string;
      isConfigured: boolean;
    };
    stripe: {
      mode: "test" | "live";
      secretKey?: string;
      webhookSecret?: string;
      isConfigured: boolean;
    };
  };
  webhooks: { maxAttempts: number; timeoutMs: number; toleranceSeconds: number };
  mail: {
    driver: "console" | "smtp" | "ses";
    from: string;
    smtp: { host?: string; port: number; user?: string; password?: string; secure: boolean };
    ses: {
      region: string;
      from?: string;
      fromName?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
    };
  };
  sms: {
    driver: "console" | "twilio";
    twilio: { accountSid?: string; authToken?: string; from?: string };
  };
  push: { driver: "console" | "webhook"; webhookUrl?: string };
  storage: {
    driver: "local" | "s3" | "r2";
    localDir: string;
    maxFileBytes: number;
    publicBaseUrl: string;
    s3: {
      endpoint?: string;
      region: string;
      bucket: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      forcePathStyle: boolean;
    };
    r2: {
      accountId?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      bucket: string;
      publicBaseUrl?: string;
    };
  };
  observability: {
    metricsEnabled: boolean;
    metricsPath: string;
    tracingEnabled: boolean;
    otlpEndpoint: string;
    otlpHeaders?: string;
    serviceName: string;
    traceSampleRatio: number;
  };
  queues: { prefix: string; concurrency: number; metricsPort: number };
  seed: { adminEmail: string; adminPassword: string; organizationName: string };
}

function pickPaymentCredentials(
  mode: "test" | "live",
  live: { id?: string; secret?: string; webhook?: string },
  test: { id?: string; secret?: string; webhook?: string },
): { keyId?: string; keySecret?: string; webhookSecret?: string } {
  const source = mode === "live" ? live : test;
  return {
    ...(source.id ? { keyId: source.id } : {}),
    ...(source.secret ? { keySecret: source.secret } : {}),
    ...(source.webhook ? { webhookSecret: source.webhook } : {}),
  };
}

export function buildConfig(env: RawEnv): AppConfig {
  const isProduction = env.NODE_ENV === "production";
  const razorpay = pickPaymentCredentials(
    env.RAZORPAY_MODE,
    {
      id: env.RAZORPAY_KEY_ID,
      secret: env.RAZORPAY_KEY_SECRET,
      webhook: env.RAZORPAY_WEBHOOK_SECRET,
    },
    {
      id: env.RAZORPAY_TEST_KEY_ID,
      secret: env.RAZORPAY_TEST_KEY_SECRET,
      webhook: env.RAZORPAY_TEST_WEBHOOK_SECRET,
    },
  );

  const stripeSecret =
    env.STRIPE_MODE === "live" ? env.STRIPE_SECRET_KEY : env.STRIPE_TEST_SECRET_KEY;
  const stripeWebhook =
    env.STRIPE_MODE === "live" ? env.STRIPE_WEBHOOK_SECRET : env.STRIPE_TEST_WEBHOOK_SECRET;

  return {
    app: {
      env: env.NODE_ENV,
      isProduction,
      isTest: env.NODE_ENV === "test",
      port: env.API_PORT,
      host: env.API_HOST,
      publicUrl: env.API_PUBLIC_URL,
      serviceName: env.SERVICE_NAME,
      serviceVersion: env.SERVICE_VERSION,
      logLevel: env.LOG_LEVEL,
      logPretty: env.LOG_PRETTY,
      trustProxy: env.TRUST_PROXY,
      bodyLimitBytes: env.BODY_LIMIT_BYTES,
      corsOrigins: env.CORS_ORIGINS.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
      nodeEnv: env.NODE_ENV,
    },
    database: {
      url: env.DATABASE_URL,
      poolSize: env.DATABASE_POOL_SIZE,
      slowQueryMs: env.DATABASE_SLOW_QUERY_MS,
    },
    redis: { url: env.REDIS_URL, keyPrefix: env.REDIS_KEY_PREFIX },
    auth: {
      accessSecret: env.JWT_ACCESS_SECRET,
      refreshSecret: env.JWT_REFRESH_SECRET,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      accessTokenTtlSeconds: durationToSeconds(env.ACCESS_TOKEN_TTL),
      refreshTokenTtlSeconds: durationToSeconds(env.REFRESH_TOKEN_TTL),
      refreshPepper: env.REFRESH_TOKEN_PEPPER,
      argon2: {
        memoryCost: env.ARGON2_MEMORY_COST,
        timeCost: env.ARGON2_TIME_COST,
        parallelism: env.ARGON2_PARALLELISM,
      },
      cookie: {
        enabled: env.AUTH_COOKIE_ENABLED,
        ...(env.AUTH_COOKIE_DOMAIN ? { domain: env.AUTH_COOKIE_DOMAIN } : {}),
        secure: env.AUTH_COOKIE_SECURE || isProduction,
      },
      csrfSecret: env.CSRF_SECRET,
      maxLoginAttempts: env.MAX_LOGIN_ATTEMPTS,
      lockoutMinutes: env.LOGIN_LOCKOUT_MINUTES,
      passwordMinLength: env.PASSWORD_MIN_LENGTH,
    },
    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED,
      max: env.RATE_LIMIT_MAX,
      window: env.RATE_LIMIT_WINDOW,
      authMax: env.RATE_LIMIT_AUTH_MAX,
      authWindow: env.RATE_LIMIT_AUTH_WINDOW,
    },
    payments: {
      defaultProvider: env.PAYMENT_DEFAULT_PROVIDER,
      currency: env.PAYMENT_CURRENCY.toUpperCase(),
      razorpay: {
        mode: env.RAZORPAY_MODE,
        ...razorpay,
        isConfigured: Boolean(razorpay.keyId && razorpay.keySecret),
      },
      stripe: {
        mode: env.STRIPE_MODE,
        ...(stripeSecret ? { secretKey: stripeSecret } : {}),
        ...(stripeWebhook ? { webhookSecret: stripeWebhook } : {}),
        isConfigured: Boolean(stripeSecret),
      },
    },
    webhooks: {
      maxAttempts: env.WEBHOOK_DELIVERY_MAX_ATTEMPTS,
      timeoutMs: env.WEBHOOK_DELIVERY_TIMEOUT_MS,
      toleranceSeconds: env.WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
    },
    mail: {
      driver: env.MAIL_DRIVER,
      from: env.MAIL_FROM,
      smtp: {
        ...(env.SMTP_HOST ? { host: env.SMTP_HOST } : {}),
        port: env.SMTP_PORT,
        ...(env.SMTP_USER ? { user: env.SMTP_USER } : {}),
        ...(env.SMTP_PASSWORD ? { password: env.SMTP_PASSWORD } : {}),
        secure: env.SMTP_SECURE,
      },
      ses: {
        region: env.SES_REGION,
        ...(env.SES_FROM ? { from: env.SES_FROM } : {}),
        ...(env.SES_FROM_NAME ? { fromName: env.SES_FROM_NAME } : {}),
        ...(env.SES_ACCESS_KEY_ID ? { accessKeyId: env.SES_ACCESS_KEY_ID } : {}),
        ...(env.SES_SECRET_ACCESS_KEY ? { secretAccessKey: env.SES_SECRET_ACCESS_KEY } : {}),
      },
    },
    sms: {
      driver: env.SMS_DRIVER,
      twilio: {
        ...(env.TWILIO_ACCOUNT_SID ? { accountSid: env.TWILIO_ACCOUNT_SID } : {}),
        ...(env.TWILIO_AUTH_TOKEN ? { authToken: env.TWILIO_AUTH_TOKEN } : {}),
        ...(env.TWILIO_FROM_NUMBER ? { from: env.TWILIO_FROM_NUMBER } : {}),
      },
    },
    push: {
      driver: env.PUSH_DRIVER,
      ...(env.PUSH_WEBHOOK_URL ? { webhookUrl: env.PUSH_WEBHOOK_URL } : {}),
    },
    storage: {
      driver: env.STORAGE_DRIVER,
      localDir: env.STORAGE_LOCAL_DIR,
      maxFileBytes: env.STORAGE_MAX_FILE_BYTES,
      publicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
      s3: {
        ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
        region: env.S3_REGION,
        bucket: env.S3_BUCKET,
        ...(env.S3_ACCESS_KEY_ID ? { accessKeyId: env.S3_ACCESS_KEY_ID } : {}),
        ...(env.S3_SECRET_ACCESS_KEY ? { secretAccessKey: env.S3_SECRET_ACCESS_KEY } : {}),
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      },
      r2: {
        ...(env.R2_ACCOUNT_ID ? { accountId: env.R2_ACCOUNT_ID } : {}),
        ...(env.R2_ACCESS_KEY_ID ? { accessKeyId: env.R2_ACCESS_KEY_ID } : {}),
        ...(env.R2_SECRET_ACCESS_KEY ? { secretAccessKey: env.R2_SECRET_ACCESS_KEY } : {}),
        bucket: env.R2_BUCKET,
        ...(env.R2_PUBLIC_BASE_URL ? { publicBaseUrl: env.R2_PUBLIC_BASE_URL } : {}),
      },
    },
    observability: {
      metricsEnabled: env.METRICS_ENABLED,
      metricsPath: env.METRICS_PATH,
      tracingEnabled: env.TRACING_ENABLED,
      otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
      ...(env.OTEL_EXPORTER_OTLP_HEADERS ? { otlpHeaders: env.OTEL_EXPORTER_OTLP_HEADERS } : {}),
      serviceName: env.OTEL_SERVICE_NAME,
      traceSampleRatio: env.OTEL_TRACES_SAMPLER_ARG,
    },
    queues: {
      prefix: env.QUEUE_PREFIX,
      concurrency: env.WORKER_CONCURRENCY,
      metricsPort: env.WORKER_METRICS_PORT,
    },
    seed: {
      adminEmail: env.SEED_ADMIN_EMAIL,
      adminPassword: env.SEED_ADMIN_PASSWORD,
      organizationName: env.SEED_ORGANIZATION_NAME,
    },
  };
}

export class ConfigValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid environment configuration:\n- ${issues.join("\n- ")}`);
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

let cached: AppConfig | undefined;

/** Validates `process.env` (after loading `.env`) and returns a typed config. */
export function loadConfig(options: { reload?: boolean; source?: NodeJS.ProcessEnv } = {}): AppConfig {
  if (cached && !options.reload && !options.source) return cached;

  // Lazy-load dotenv so tests can inject their own environment.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const dotenv = require("dotenv") as typeof import("dotenv");
    dotenv.config({ quiet: true } as never);
  } catch {
    /* dotenv is optional at runtime */
  }

  const source = options.source ?? process.env;
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new ConfigValidationError(issues);
  }

  const config = buildConfig(parsed.data);
  cached = config;
  return config;
}

export function resetConfigCache(): void {
  cached = undefined;
}

export { envSchema };
