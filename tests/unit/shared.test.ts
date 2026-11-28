import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSIONS,
  PERMISSIONS,
  buildPaginationMeta,
  permissionsForRole,
  toSkipTake,
} from "@backendos/shared";
import { hashRequestBody } from "../../apps/api/src/lib/idempotency";

describe("pagination helpers", () => {
  it("derives skip and take from the requested page", () => {
    expect(toSkipTake({ page: 3, limit: 20 })).toEqual({ skip: 40, take: 20 });
  });

  it("reports the final page and navigation flags", () => {
    expect(buildPaginationMeta(45, 2, 20)).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });
    expect(buildPaginationMeta(0, 1, 20).totalPages).toBe(0);
  });
});

describe("permission catalogue", () => {
  it("gives super admins every permission", () => {
    expect(permissionsForRole("super_admin")).toBe("*");
  });

  it("does not grant money-moving permissions to regular users", () => {
    const permissions = permissionsForRole("user");
    expect(permissions).not.toBe("*");
    expect(permissions).not.toContain(PERMISSIONS.PAYMENT_REFUND);
    expect(permissions).toContain(PERMISSIONS.FILE_READ);
  });

  it("keeps the catalogue free of duplicates", () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });
});

describe("idempotency hashing", () => {
  it("is stable across key order and detects changed payloads", () => {
    expect(hashRequestBody({ a: 1, b: 2 })).toBe(hashRequestBody({ b: 2, a: 1 }));
    expect(hashRequestBody({ a: 1 })).not.toBe(hashRequestBody({ a: 2 }));
  });
});
