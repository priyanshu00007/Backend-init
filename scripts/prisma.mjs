#!/usr/bin/env node
/**
 * Prisma runner that always loads the repository-root .env, so database
 * commands behave the same from any workspace package.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const envPath = resolve(root, ".env");

if (existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  console.warn(`[prisma] No .env found at ${envPath} — relying on process environment.`);
}

const args = process.argv.slice(2);
// pnpm runs the CLI from packages/database, so this relative path has no
// spaces and survives Windows' shell argument splitting. Prisma does not read
// PRISMA_SCHEMA_PATH, so every db:* script must pass --schema explicitly.
const schema = "../../prisma/schema.prisma";
const needsSchema =
  !args.includes("--schema") && !args.some((arg) => ["-v", "--version", "--help"].includes(arg));
const child = spawn(
  "pnpm",
  [
    "--filter",
    "@backendos/database",
    "exec",
    "prisma",
    ...args,
    ...(needsSchema ? [`--schema=${schema}`] : []),
  ],
  {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);

child.on("exit", (code) => process.exit(code ?? 1));
