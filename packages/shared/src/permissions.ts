/**
 * Permission catalogue and default system roles.
 *
 * Permissions are `resource:action` strings. Routes guard on permissions, not
 * role names, so custom roles work without code changes.
 */

export const PERMISSIONS = {
  // Organization
  ORG_READ: "organization:read",
  ORG_UPDATE: "organization:update",
  ORG_DELETE: "organization:delete",
  ORG_MEMBER_INVITE: "organization:member:invite",
  ORG_MEMBER_REMOVE: "organization:member:remove",
  ORG_MEMBER_UPDATE: "organization:member:update",

  // Users
  USER_READ: "user:read",
  USER_CREATE: "user:create",
  USER_UPDATE: "user:update",
  USER_DELETE: "user:delete",

  // RBAC
  ROLE_READ: "role:read",
  ROLE_MANAGE: "role:manage",

  // API keys
  API_KEY_READ: "api_key:read",
  API_KEY_MANAGE: "api_key:manage",

  // Sessions
  SESSION_READ: "session:read",
  SESSION_REVOKE: "session:revoke",

  // Payments & subscriptions
  PAYMENT_READ: "payment:read",
  PAYMENT_CREATE: "payment:create",
  PAYMENT_REFUND: "payment:refund",
  SUBSCRIPTION_READ: "subscription:read",
  SUBSCRIPTION_MANAGE: "subscription:manage",

  // Webhooks
  WEBHOOK_READ: "webhook:read",
  WEBHOOK_MANAGE: "webhook:manage",

  // Files
  FILE_READ: "file:read",
  FILE_UPLOAD: "file:upload",
  FILE_DELETE: "file:delete",

  // Notifications
  NOTIFICATION_READ: "notification:read",
  NOTIFICATION_SEND: "notification:send",

  // Auditing & analytics
  AUDIT_READ: "audit:read",
  ANALYTICS_READ: "analytics:read",

  // Jobs
  JOB_READ: "job:read",
  JOB_MANAGE: "job:manage",

  // Platform administration
  ADMIN_ACCESS: "admin:access",
  SYSTEM_MONITOR: "system:monitor",
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: PermissionKey[] = Object.values(PERMISSIONS);

export const PERMISSION_DESCRIPTIONS: Record<PermissionKey, { group: string; description: string }> =
  Object.fromEntries(
    ALL_PERMISSIONS.map((key) => {
      const [resource, ...rest] = key.split(":");
      return [
        key,
        {
          group: resource ?? "general",
          description: `Allows ${rest.join(":").replace(/:/g, " ")} on ${resource}`,
        },
      ];
    }),
  ) as Record<PermissionKey, { group: string; description: string }>;

export const SYSTEM_ROLES = {
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  MANAGER: "manager",
  USER: "user",
} as const;

export type SystemRoleSlug = (typeof SYSTEM_ROLES)[keyof typeof SYSTEM_ROLES];

export const SYSTEM_ROLE_DEFINITIONS: Array<{
  slug: SystemRoleSlug;
  name: string;
  description: string;
  permissions: PermissionKey[] | "*";
}> = [
  {
    slug: SYSTEM_ROLES.SUPER_ADMIN,
    name: "Super Admin",
    description: "Full platform access, including cross-tenant administration.",
    permissions: "*",
  },
  {
    slug: SYSTEM_ROLES.ADMIN,
    name: "Admin",
    description: "Manages the organization, its members, billing and integrations.",
    permissions: [
      PERMISSIONS.ORG_READ,
      PERMISSIONS.ORG_UPDATE,
      PERMISSIONS.ORG_MEMBER_INVITE,
      PERMISSIONS.ORG_MEMBER_REMOVE,
      PERMISSIONS.ORG_MEMBER_UPDATE,
      PERMISSIONS.USER_READ,
      PERMISSIONS.USER_CREATE,
      PERMISSIONS.USER_UPDATE,
      PERMISSIONS.USER_DELETE,
      PERMISSIONS.ROLE_READ,
      PERMISSIONS.ROLE_MANAGE,
      PERMISSIONS.API_KEY_READ,
      PERMISSIONS.API_KEY_MANAGE,
      PERMISSIONS.SESSION_READ,
      PERMISSIONS.SESSION_REVOKE,
      PERMISSIONS.PAYMENT_READ,
      PERMISSIONS.PAYMENT_CREATE,
      PERMISSIONS.PAYMENT_REFUND,
      PERMISSIONS.SUBSCRIPTION_READ,
      PERMISSIONS.SUBSCRIPTION_MANAGE,
      PERMISSIONS.WEBHOOK_READ,
      PERMISSIONS.WEBHOOK_MANAGE,
      PERMISSIONS.FILE_READ,
      PERMISSIONS.FILE_UPLOAD,
      PERMISSIONS.FILE_DELETE,
      PERMISSIONS.NOTIFICATION_READ,
      PERMISSIONS.NOTIFICATION_SEND,
      PERMISSIONS.AUDIT_READ,
      PERMISSIONS.ANALYTICS_READ,
      PERMISSIONS.JOB_READ,
    ],
  },
  {
    slug: SYSTEM_ROLES.MANAGER,
    name: "Manager",
    description: "Operates day-to-day business features and reads reporting.",
    permissions: [
      PERMISSIONS.ORG_READ,
      PERMISSIONS.USER_READ,
      PERMISSIONS.ROLE_READ,
      PERMISSIONS.PAYMENT_READ,
      PERMISSIONS.PAYMENT_CREATE,
      PERMISSIONS.SUBSCRIPTION_READ,
      PERMISSIONS.WEBHOOK_READ,
      PERMISSIONS.FILE_READ,
      PERMISSIONS.FILE_UPLOAD,
      PERMISSIONS.NOTIFICATION_READ,
      PERMISSIONS.NOTIFICATION_SEND,
      PERMISSIONS.ANALYTICS_READ,
      PERMISSIONS.AUDIT_READ,
    ],
  },
  {
    slug: SYSTEM_ROLES.USER,
    name: "User",
    description: "Standard organization member with personal access.",
    permissions: [
      PERMISSIONS.ORG_READ,
      PERMISSIONS.USER_READ,
      PERMISSIONS.PAYMENT_READ,
      PERMISSIONS.SUBSCRIPTION_READ,
      PERMISSIONS.FILE_READ,
      PERMISSIONS.FILE_UPLOAD,
      PERMISSIONS.NOTIFICATION_READ,
    ],
  },
];

export function permissionsForRole(slug: string): PermissionKey[] | "*" {
  const def = SYSTEM_ROLE_DEFINITIONS.find((role) => role.slug === slug);
  if (!def) return [];
  return def.permissions;
}
