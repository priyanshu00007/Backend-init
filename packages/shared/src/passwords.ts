import { Algorithm, hash, verify } from "@node-rs/argon2";

export interface PasswordHashingOptions {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

/** Argon2id — the OWASP-recommended password hashing algorithm. */
export async function hashPassword(
  password: string,
  options: PasswordHashingOptions,
): Promise<string> {
  return hash(password, {
    algorithm: Algorithm.Argon2id,
    memoryCost: options.memoryCost,
    timeCost: options.timeCost,
    parallelism: options.parallelism,
  });
}

/** Verifies a password against a stored Argon2id hash. Never throws. */
export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await verify(hashValue, password);
  } catch {
    return false;
  }
}
