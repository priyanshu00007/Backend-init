/** Queue names shared by the API (producer) and worker (consumer). */
export const QUEUES = {
  EMAIL: "email",
  NOTIFICATIONS: "notifications",
  PAYMENTS: "payments",
  WEBHOOKS: "webhooks",
  FILES: "files",
  SCHEDULED: "scheduled",
  ANALYTICS: "analytics",
  MAINTENANCE: "maintenance",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const ALL_QUEUES: QueueName[] = Object.values(QUEUES);

export interface EmailJobData {
  to: string;
  subject: string;
  html: string;
  text?: string;
  template?: string;
  variables?: Record<string, unknown>;
}

export interface NotificationJobData {
  notificationId: string;
  channel: "EMAIL" | "SMS" | "PUSH" | "IN_APP" | "WEBHOOK";
}

export interface PaymentJobData {
  paymentId: string;
  action: "reconcile" | "capture" | "failure-handling";
}

export interface WebhookDeliveryJobData {
  deliveryId: string;
}

export interface FileProcessingJobData {
  fileId: string;
  action: "scan" | "generate-thumbnail" | "cleanup";
}

export interface AnalyticsJobData {
  eventName: string;
  organizationId?: string;
  userId?: string;
  properties?: Record<string, unknown>;
}

export interface MaintenanceJobData {
  task: "prune-sessions" | "prune-idempotency" | "prune-audit" | "requeue-stuck-jobs";
  olderThanDays?: number;
}

export interface ScheduledJobData {
  task: string;
}

export const JOB_NAMES = {
  SEND_EMAIL: "send-email",
  SEND_NOTIFICATION: "send-notification",
  PROCESS_PAYMENT: "process-payment",
  DELIVER_WEBHOOK: "deliver-webhook",
  PROCESS_FILE: "process-file",
  TRACK_ANALYTICS: "track-analytics",
  MAINTENANCE_TASK: "maintenance-task",
  SCHEDULED_TASK: "scheduled-task",
} as const;

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

/** Default retry policy per queue (attempts + exponential backoff). */
export const DEFAULT_JOB_OPTIONS: Record<
  QueueName,
  { attempts: number; backoffMs: number; concurrency: number }
> = {
  [QUEUES.EMAIL]: { attempts: 5, backoffMs: 2000, concurrency: 10 },
  [QUEUES.NOTIFICATIONS]: { attempts: 5, backoffMs: 2000, concurrency: 10 },
  [QUEUES.PAYMENTS]: { attempts: 8, backoffMs: 3000, concurrency: 5 },
  [QUEUES.WEBHOOKS]: { attempts: 8, backoffMs: 5000, concurrency: 20 },
  [QUEUES.FILES]: { attempts: 3, backoffMs: 2000, concurrency: 5 },
  [QUEUES.SCHEDULED]: { attempts: 3, backoffMs: 10000, concurrency: 2 },
  [QUEUES.ANALYTICS]: { attempts: 3, backoffMs: 1000, concurrency: 20 },
  [QUEUES.MAINTENANCE]: { attempts: 2, backoffMs: 30000, concurrency: 1 },
};
