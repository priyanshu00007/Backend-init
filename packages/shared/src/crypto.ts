import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function randomToken(byteLength = 32): string {
  return randomBytes(byteLength).toString("base64url");
}

export function randomHex(byteLength = 16): string {
  return randomBytes(byteLength).toString("hex");
}

export function hmacSha256Hex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** Constant-time string comparison that never throws on length mismatch. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Still perform a comparison to keep timing uniform.
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function urlSafeSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function hashApiKey(key: string): string {
  return sha256Hex(key);
}

/** Generates an API key with a readable, non-secret prefix for identification. */
export function generateApiKey(prefix = "bk"): {
  key: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefixPart = randomHex(4);
  const secretPart = randomToken(32);
  const key = `${prefix}_${prefixPart}_${secretPart}`;
  return { key, keyPrefix: `${prefix}_${prefixPart}`, keyHash: hashApiKey(key) };
}

/** Builds a Stripe-style signature header: `t=<ts>,v1=<hmac>` */
export function buildWebhookSignature(
  secret: string,
  timestamp: number,
  payload: string,
): string {
  const signed = `${timestamp}.${payload}`;
  return `t=${timestamp},v1=${hmacSha256Hex(secret, signed)}`;
}
