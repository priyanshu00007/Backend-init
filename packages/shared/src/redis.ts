export interface ParsedRedisConnection {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db: number;
  tls?: Record<string, never>;
}

/**
 * Parses `redis://user:pass@host:port/db` into the connection options used by
 * ioredis and BullMQ. Keeps a single parsing implementation across processes.
 */
export function parseRedisUrl(url: string): ParsedRedisConnection {
  const parsed = new URL(url);
  const dbPath = parsed.pathname.replace(/^\//, "");
  const db = dbPath ? Number(dbPath) : 0;

  return {
    host: parsed.hostname || "127.0.0.1",
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: Number.isFinite(db) ? db : 0,
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
  };
}
