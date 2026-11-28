/**
 * Role and permission helpers.
 *
 * The implementation lives in `@backendos/database` so the API, the worker
 * and the database seed script share one implementation.
 */
export { ensureSystemRoles, getRolePermissions, getSystemRole } from "@backendos/database";
export { SYSTEM_ROLES } from "@backendos/shared";
