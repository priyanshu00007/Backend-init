import pino, { type Logger, type LoggerOptions } from "pino";

export interface LoggerConfig {
  level?: string;
  serviceName: string;
  serviceVersion?: string;
  pretty?: boolean;
  extraRedactPaths?: string[];
}

/** Headers and body fields that must never reach the log stream. */
const DEFAULT_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-api-key']",
  "req.headers['stripe-signature']",
  "req.headers['razorpay-signature']",
  "res.headers['set-cookie']",
  "password",
  "currentPassword",
  "newPassword",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "refreshTokenHash",
  "secret",
  "apiKey",
  "card",
  "cardNumber",
  "cvv",
  "mfaSecret",
  "*.password",
  "*.token",
  "*.secret",
];

export function createLogger(config: LoggerConfig): Logger {
  const options: LoggerOptions = {
    level: config.level ?? "info",
    base: {
      service: config.serviceName,
      ...(config.serviceVersion ? { version: config.serviceVersion } : {}),
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: [...DEFAULT_REDACT_PATHS, ...(config.extraRedactPaths ?? [])],
      censor: "[REDACTED]",
    },
    serializers: {
      err: pino.stdSerializers.err,
      error: pino.stdSerializers.err,
    },
  };

  if (config.pretty) {
    return pino({
      ...options,
      transport: {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "SYS:HH:MM:ss.l",
          ignore: "pid,hostname,service,version",
        },
      },
    });
  }

  return pino(options);
}

export type { Logger };
