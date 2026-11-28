/**
 * BackendOS seed script.
 *
 * Usage:
 *   pnpm db:generate && pnpm db:deploy && pnpm db:seed
 *
 * Creates (idempotently):
 * - The permission catalogue and the global system roles
 * - A SUPER_ADMIN user (SEED_ADMIN_EMAIL)
 * - A demo organization with the admin as its first member
 * - An API key for that organization
 *
 * The API key is printed once — only its hash is stored.
 */

import "dotenv/config";
import { createPrismaClient, ensureSystemRoles } from "@backendos/database";
import { generateApiKey, hashPassword, urlSafeSlug } from "@backendos/shared";

const prisma = createPrismaClient({
  databaseUrl: process.env.DATABASE_URL,
  logQueries: false,
});

async function main(): Promise<void> {
  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? "admin@backendos.local").toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe123!";
  const organizationName = process.env.SEED_ORGANIZATION_NAME ?? "BackendOS Demo";

  // 1. Permission catalogue + system roles (idempotent).
  await ensureSystemRoles(prisma);
  console.log("✓ permissions and system roles ensured");

  // 2. Super admin.
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  const admin =
    existingAdmin ??
    (await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: await hashPassword(adminPassword, {
          memoryCost: Number(process.env.ARGON2_MEMORY_COST ?? 19456),
          timeCost: Number(process.env.ARGON2_TIME_COST ?? 2),
          parallelism: Number(process.env.ARGON2_PARALLELISM ?? 1),
        }),
        firstName: "Backend",
        lastName: "OS",
        status: "ACTIVE",
        isSuperAdmin: true,
        emailVerifiedAt: new Date(),
      },
    }));

  if (existingAdmin) {
    console.log(`• super admin already exists: ${adminEmail}`);
  } else {
    console.log(`✓ super admin created: ${adminEmail}`);
  }

  // 3. Demo organization.
  const slug = urlSafeSlug(organizationName) || "backendos-demo";
  const existingOrg = await prisma.organization.findFirst({
    where: { OR: [{ slug }, { name: organizationName }] },
  });
  const organization =
    existingOrg ??
    (await prisma.organization.create({
      data: { name: organizationName, slug, status: "ACTIVE", planTier: "free" },
    }));

  // 4. Membership with the admin role.
  const adminRole = await prisma.role.findFirst({
    where: { organizationId: null, slug: "admin" },
  });
  if (!adminRole) throw new Error("Admin system role not found — ensureSystemRoles did not run");

  const existingMembership = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId: admin.id, organizationId: organization.id } },
  });
  if (!existingMembership) {
    await prisma.membership.create({
      data: {
        userId: admin.id,
        organizationId: organization.id,
        roleId: adminRole.id,
        status: "ACTIVE",
      },
    });
    console.log("✓ membership created");
  }

  // 5. API key (the secret is shown once and never stored).
  const existingKey = await prisma.apiKey.findFirst({
    where: { organizationId: organization.id, name: "Seed API Key", revokedAt: null },
  });
  if (existingKey) {
    console.log(`• seed API key already exists (prefix: ${existingKey.keyPrefix})`);
  } else {
    const { key, keyPrefix, keyHash } = generateApiKey("bk");
    await prisma.apiKey.create({
      data: {
        organizationId: organization.id,
        userId: admin.id,
        name: "Seed API Key",
        keyPrefix,
        keyHash,
        scopes: [],
      },
    });
    console.log(`✓ API key created: ${key}`);
    console.log("  Store it now — only its hash is kept in the database.");
  }

  console.log("");
  console.log("BackendOS seed complete.");
  console.log(`  organization: ${organization.name} (slug: ${organization.slug})`);
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
