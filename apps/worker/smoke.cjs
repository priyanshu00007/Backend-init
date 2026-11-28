/* Temporary smoke test — not part of the deliverable. */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");

function req(p) {
  return require(path.join(ROOT, p));
}

async function main() {
  const { createWorkerMetrics, createLogger } = req("packages/observability/dist/index.js");
  const { loadConfig } = req("packages/config/dist/index.js");
  const { startMetricsServer } = req("apps/worker/dist/http.js");
  const jobs = req("apps/worker/dist/jobs.js");
  const { handleAnalytics } = req("apps/worker/dist/handlers/analytics.js");
  const { handleMaintenance, pruneSessions } = req("apps/worker/dist/handlers/maintenance.js");
  const { handleEmail } = req("apps/worker/dist/handlers/email.js");
  const { handleFileProcessing } = req("apps/worker/dist/handlers/files.js");

  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/backendos";
  process.env.JWT_ACCESS_SECRET = "a".repeat(40);
  process.env.JWT_REFRESH_SECRET = "b".repeat(40);

  const config = loadConfig({ reload: true });
  const logger = createLogger({ serviceName: "worker-smoke", level: "silent" });
  const metrics = createWorkerMetrics("worker-smoke");

  // --- helpers -------------------------------------------------------------
  const id = jobs.deterministicUuid("email:1");
  console.log("deterministic uuid stable:", id === jobs.deterministicUuid("email:1"), id);
  console.log(
    "requeue reuses row id:",
    jobs.resolveBackgroundJobId("email", `requeue-${id}`) === id,
  );
  console.log("json value:", JSON.stringify(jobs.toJsonValue({ a: 1, b: undefined })));

  // --- stubbed prisma ------------------------------------------------------
  const calls = [];
  const record = (name, args) => calls.push([name, args]);
  const prisma = {
    analyticsEvent: {
      upsert: async (args) => {
        record("analyticsEvent.upsert", args);
        return args;
      },
    },
    backgroundJob: {
      findMany: async (args) => {
        record("backgroundJob.findMany", args);
        return [];
      },
      update: async (args) => {
        record("backgroundJob.update", args);
        return args;
      },
    },
    session: {
      deleteMany: async (args) => {
        record("session.deleteMany", args);
        return { count: 3 };
      },
    },
    idempotencyKey: {
      deleteMany: async (args) => {
        record("idempotencyKey.deleteMany", args);
        return { count: 1 };
      },
    },
    auditLog: {
      deleteMany: async (args) => {
        record("auditLog.deleteMany", args);
        return { count: 2 };
      },
    },
    fileObject: {
      findUnique: async (args) => {
        record("fileObject.findUnique", args);
        return {
          id: "file-1",
          key: "key-1",
          checksum: null,
          deletedAt: null,
          metadata: { origin: "upload" },
        };
      },
      update: async (args) => {
        record("fileObject.update", args);
        return args;
      },
    },
  };

  const sent = [];
  const ctx = {
    config,
    logger,
    metrics,
    prisma,
    queues: new Map([["email", {}]]),
    notifications: () => ({
      send: async (channel, payload) => {
        sent.push([channel, payload]);
        return { provider: "console", channel, status: "sent" };
      },
    }),
    payments: () => {
      throw new Error("not configured");
    },
    storage: () => ({
      name: "local",
      exists: async () => true,
      get: async () => ({ body: Buffer.from("hello"), contentType: "text/plain", size: 5 }),
      delete: async () => undefined,
    }),
  };

  // --- analytics -----------------------------------------------------------
  await handleAnalytics({ id: "10", name: "track-analytics", data: { eventName: "signup" } }, ctx);
  console.log("analytics upsert:", calls.find(([n]) => n === "analyticsEvent.upsert")[1].create);

  // --- maintenance ---------------------------------------------------------
  await handleMaintenance(
    { id: "11", name: "maintenance-task", data: { task: "prune-sessions" } },
    ctx,
  );
  console.log(
    "session prune:",
    calls.filter(([n]) => n === "session.deleteMany").length,
    "call(s)",
  );

  // --- email (template rendering + dispatcher) -----------------------------
  await handleEmail(
    {
      id: "12",
      name: "send-email",
      data: { to: "user@example.com", subject: "ignored", html: "ignored", template: "welcome", variables: { name: "Ada", organization: "BackendOS" } },
    },
    ctx,
  );
  console.log("email dispatched:", sent[0][0], "subject:", sent[0][1].subject);
  console.log("email body contains name:", sent[0][1].html.includes("Ada"));

  // --- file scan -----------------------------------------------------------
  await handleFileProcessing({ id: "13", name: "process-file", data: { fileId: "file-1", action: "scan" } }, ctx);
  const scanUpdate = calls.filter(([n]) => n === "fileObject.update").pop();
  console.log("file checksum:", scanUpdate[1].data.checksum);

  // --- file thumbnail (unsupported -> recorded failure) --------------------
  try {
    await handleFileProcessing(
      { id: "14", name: "process-file", data: { fileId: "file-1", action: "generate-thumbnail" } },
      ctx,
    );
    console.log("thumbnail: NO ERROR (unexpected)");
  } catch (error) {
    console.log("thumbnail error:", error.name, "-", error.message);
    const thumbUpdate = calls.filter(([n]) => n === "fileObject.update").pop();
    console.log("thumbnail recorded:", JSON.stringify(thumbUpdate[1].data.metadata.processing));
  }

  // --- http server ---------------------------------------------------------
  const server = await startMetricsServer(ctx);
  const health = await fetch(`http://127.0.0.1:${server.port}/health`);
  console.log("health:", health.status, await health.text());
  const metricsRes = await fetch(`http://127.0.0.1:${server.port}/metrics`);
  const body = await metricsRes.text();
  console.log("metrics status:", metricsRes.status, "| first line:", body.split("\n")[0]);
  await server.close();

  // --- webhooks ------------------------------------------------------------
  const { handleWebhookDelivery } = req("apps/worker/dist/handlers/webhooks.js");
  const { hmacSha256Hex } = req("packages/shared/dist/index.js");
  const received = [];
  const target = require("node:http").createServer((rq, rs) => {
    let raw = "";
    rq.on("data", (chunk) => {
      raw += chunk;
    });
    rq.on("end", () => {
      received.push({ headers: rq.headers, raw });
      const status = rq.url === "/fail" ? 500 : 200;
      rs.writeHead(status);
      rs.end("ok");
    });
  });
  await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
  const targetPort = target.address().port;

  const deliveryRows = {};
  const webhookPrisma = {
    webhookDelivery: {
      findUnique: async () => ({
        id: "delivery-1",
        endpointId: "endpoint-1",
        eventName: "invoice.paid",
        payload: { amount: 100 },
        signature: null,
        status: "PENDING",
        attempts: 0,
        responseStatus: null,
        lastError: null,
        nextAttemptAt: null,
        deliveredAt: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        endpoint: {
          id: "endpoint-1",
          url: `http://127.0.0.1:${targetPort}/ok`,
          secret: "wh-secret",
          isActive: true,
        },
      }),
      update: async (args) => {
        deliveryRows.update = args;
        return args;
      },
    },
  };
  const webhookCtx = { ...ctx, prisma: webhookPrisma };

  await handleWebhookDelivery(
    { id: "20", name: "deliver-webhook", attemptsMade: 0, opts: { attempts: 8 }, data: { deliveryId: "delivery-1" } },
    webhookCtx,
  );
  console.log("webhook status after 2xx:", deliveryRows.update.data.status);
  console.log("webhook signature header:", received[0].headers["x-backendos-signature"]);
  console.log(
    "signature matches body:",
    `sha256=${hmacSha256Hex("wh-secret", received[0].raw)}` === received[0].headers["x-backendos-signature"],
  );
  console.log("webhook event header:", received[0].headers["x-backendos-event"]);
  console.log("webhook body:", received[0].raw);

  // failing endpoint -> RETRYING, final attempt -> DEAD
  webhookPrisma.webhookDelivery.findUnique = async () => ({
    ...(await webhookPrisma.webhookDelivery.findUnique0?.()) ?? {},
  });
  const failing = {
    id: "delivery-2",
    endpointId: "endpoint-1",
    eventName: "invoice.paid",
    payload: {},
    status: "PENDING",
    attempts: 0,
    responseStatus: null,
    lastError: null,
    nextAttemptAt: null,
    deliveredAt: null,
    createdAt: new Date(),
    endpoint: { id: "endpoint-1", url: `http://127.0.0.1:${targetPort}/fail`, secret: "s", isActive: true },
  };
  webhookPrisma.webhookDelivery.findUnique = async () => failing;

  await handleWebhookDelivery(
    { id: "21", name: "deliver-webhook", attemptsMade: 0, opts: { attempts: 8 }, data: { deliveryId: "delivery-2" } },
    webhookCtx,
  ).catch((error) => console.log("webhook error propagated:", error.message));
  console.log("webhook status after 500:", deliveryRows.update.data.status, "| response:", deliveryRows.update.data.responseStatus);

  await handleWebhookDelivery(
    { id: "22", name: "deliver-webhook", attemptsMade: 7, opts: { attempts: 8 }, data: { deliveryId: "delivery-2" } },
    webhookCtx,
  ).catch(() => undefined);
  console.log("webhook status on last attempt:", deliveryRows.update.data.status);

  // --- notifications --------------------------------------------------------
  const { handleNotification } = req("apps/worker/dist/handlers/notifications.js");
  const notificationUpdates = [];
  const notificationPrisma = {
    notification: {
      findUnique: async () => ({
        id: "notification-1",
        userId: "user-1",
        organizationId: null,
        channel: "EMAIL",
        type: "generic",
        title: "Hello",
        body: "World",
        data: {},
        status: "PENDING",
        readAt: null,
        sentAt: null,
        error: null,
        user: { id: "user-1", email: "user@example.com" },
      }),
      update: async (args) => {
        notificationUpdates.push(args);
        return args;
      },
    },
  };
  const notificationCtx = { ...ctx, prisma: notificationPrisma };
  await handleNotification(
    { id: "23", name: "send-notification", data: { notificationId: "notification-1", channel: "EMAIL" } },
    notificationCtx,
  );
  console.log("notification status:", notificationUpdates.pop().data.status, "| sent to:", sent[sent.length - 1][1].to);

  // already sent -> skipped
  notificationPrisma.notification.findUnique = async () => ({
    ...(await notificationPrisma.notification.findUnique0?.()) ?? {},
  });
  notificationPrisma.notification.findUnique = async () => ({
    id: "notification-1",
    userId: "user-1",
    organizationId: null,
    channel: "EMAIL",
    type: "generic",
    title: "Hello",
    body: "World",
    data: {},
    status: "SENT",
    readAt: null,
    sentAt: new Date(),
    error: null,
    user: { id: "user-1", email: "user@example.com" },
  });
  const before = sent.length;
  await handleNotification(
    { id: "24", name: "send-notification", data: { notificationId: "notification-1", channel: "EMAIL" } },
    notificationCtx,
  );
  console.log("already sent -> no dispatch:", sent.length === before);

  target.close();
  console.log("smoke test finished");
}

main().catch((error) => {
  console.error("smoke test failed:", error);
  process.exit(1);
});
