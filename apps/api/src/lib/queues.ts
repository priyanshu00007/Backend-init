import { DEFAULT_JOB_OPTIONS, JOB_NAMES, QUEUES, parseRedisUrl } from "@backendos/shared";
import type {
  EmailJobData,
  JobName,
  MaintenanceJobData,
  NotificationJobData,
  PaymentJobData,
  QueueName,
  WebhookDeliveryJobData,
} from "@backendos/shared";
import { Queue, type JobsOptions } from "bullmq";

export interface QueueRegistry {
  email: Queue<EmailJobData>;
  notifications: Queue<NotificationJobData>;
  payments: Queue<PaymentJobData>;
  webhooks: Queue<WebhookDeliveryJobData>;
  files: Queue;
  scheduled: Queue;
  analytics: Queue;
  maintenance: Queue<MaintenanceJobData>;
  enqueue: (queue: QueueName, name: JobName, data: unknown, options?: JobsOptions) => Promise<string>;
  close: () => Promise<void>;
}

const safeJobId = (value?: string): string | undefined =>
  value ? value.replace(/[:]/g, "-") : undefined;

export function createQueues(redisUrl: string, prefix: string): QueueRegistry {
  const connection = parseRedisUrl(redisUrl);
  const make = <T>(name: QueueName): Queue<T> =>
    new Queue<T>(name, {
      connection,
      prefix,
      defaultJobOptions: {
        attempts: DEFAULT_JOB_OPTIONS[name].attempts,
        backoff: { type: "exponential", delay: DEFAULT_JOB_OPTIONS[name].backoffMs },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });

  const email = make<EmailJobData>(QUEUES.EMAIL);
  const notifications = make<NotificationJobData>(QUEUES.NOTIFICATIONS);
  const payments = make<PaymentJobData>(QUEUES.PAYMENTS);
  const webhooks = make<WebhookDeliveryJobData>(QUEUES.WEBHOOKS);
  const files = make(QUEUES.FILES);
  const scheduled = make(QUEUES.SCHEDULED);
  const analytics = make(QUEUES.ANALYTICS);
  const maintenance = make<MaintenanceJobData>(QUEUES.MAINTENANCE);

  const byName: Record<QueueName, Queue> = {
    [QUEUES.EMAIL]: email as unknown as Queue,
    [QUEUES.NOTIFICATIONS]: notifications as unknown as Queue,
    [QUEUES.PAYMENTS]: payments as unknown as Queue,
    [QUEUES.WEBHOOKS]: webhooks as unknown as Queue,
    [QUEUES.FILES]: files,
    [QUEUES.SCHEDULED]: scheduled,
    [QUEUES.ANALYTICS]: analytics,
    [QUEUES.MAINTENANCE]: maintenance as unknown as Queue,
  };

  return {
    email,
    notifications,
    payments,
    webhooks,
    files,
    scheduled,
    analytics,
    maintenance,
    async enqueue(queue, name, data, options = {}) {
      const job = await byName[queue].add(name, data, options);
      return String(job.id);
    },
    async close() {
      await Promise.all(Object.values(byName).map((queue) => queue.close()));
    },
  };
}

export { JOB_NAMES, QUEUES, safeJobId };
