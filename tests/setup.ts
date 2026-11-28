/**
 * Global test setup.
 *
 * Loads the repository `.env` (when present) and applies deterministic
 * defaults so the suite never depends on the developer's local machine
 * configuration. Integration tests that need PostgreSQL or Redis detect them
 * at runtime and skip themselves when the dependency is unreachable.
 */

import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..");
const envFile = resolve(root, ".env");

if (existsSync(envFile)) {
  loadEnv({ path: envFile });
}

const defaults: Record<string, string> = {
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  LOG_PRETTY: "false",
  API_PORT: "3000",
  API_HOST: "127.0.0.1",
  API_PUBLIC_URL: "http://localhost:3000",
  SERVICE_NAME: "backendos-test",
  TRUST_PROXY: "false",
  RATE_LIMIT_ENABLED: "false",
  METRICS_ENABLED: "true",
  JWT_ACCESS_SECRET: "test-access-secret-at-least-32-characters-long",
  JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-characters-long",
  JWT_ISSUER: "backendos",
  JWT_AUDIENCE: "backendos-api",
  CSRF_SECRET: "test-csrf-secret",
  REFRESH_TOKEN_PEPPER: "test-refresh-pepper",
  ARGON2_MEMORY_COST: "4096",
  ARGON2_TIME_COST: "1",
  ARGON2_PARALLELISM: "1",
  DATABASE_URL:
    process.env.DATABASE_URL ??
    "postgresql://backendos:backendos@localhost:5432/backendos_test?schema=public",
  REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
  MAIL_DRIVER: "console",
  SMS_DRIVER: "console",
  PUSH_DRIVER: "console",
  STORAGE_DRIVER: "local",
  STORAGE_LOCAL_DIR: resolve(root, ".tmp/storage"),
  PAYMENT_DEFAULT_PROVIDER: "stripe",
  STRIPE_MODE: "test",
  STRIPE_TEST_SECRET_KEY: "sk_test_placeholder",
  STRIPE_TEST_WEBHOOK_SECRET: "whsec_placeholder",
  RAZORPAY_MODE: "test",
  RAZORPAY_TEST_KEY_ID: "rzp_test_placeholder",
  RAZORPAY_TEST_KEY_SECRET: "placeholder",
  RAZORPAY_TEST_WEBHOOK_SECRET: "razorpay_webhook_placeholder",
};

for (const [key, value] of Object.entries(defaults)) {
  if (process.env[key] === undefined || process.env[key] === "") {
    process.env[key] = value;
  }
}
