export * from "./client";
export * from "./rbac";

// Re-export the generated Prisma surface so applications never import the
// client package directly (single source of truth for the data model).
export { Prisma } from "@prisma/client";
export type { PrismaClient } from "@prisma/client";
export type {
  User,
  Organization,
  Membership,
  Role,
  Permission,
  Session,
  ApiKey,
  Payment,
  Subscription,
  WebhookEndpoint,
  WebhookEvent,
  WebhookDelivery,
  Notification,
  FileObject,
  AuditLog,
  BackgroundJob,
  AnalyticsEvent,
  IdempotencyKey,
  OutboxEvent,
} from "@prisma/client";

export {
  UserStatus,
  OrganizationStatus,
  MembershipStatus,
  PaymentProvider,
  PaymentStatus,
  SubscriptionStatus,
  WebhookEventStatus,
  WebhookDeliveryStatus,
  NotificationChannel,
  NotificationStatus,
  JobStatus,
  FileVisibility,
} from "@prisma/client";
