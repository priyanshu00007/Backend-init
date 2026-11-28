import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { getHeader } from "../../lib/idempotency";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import {
  capturePaymentSchema,
  checkoutSessionSchema,
  createPaymentSchema,
  listPaymentsSchema,
  refundPaymentSchema,
  webhookParamsSchema,
} from "./schemas";
import {
  capture,
  createCheckoutSession,
  createOrder,
  getPayment,
  handleProviderWebhook,
  listPayments,
  refund,
} from "./service";

export async function paymentRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.PAYMENT_CREATE)],
      schema: { tags: ["Payments"], summary: "Create a payment order" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = createPaymentSchema.parse(request.body);
      const idempotencyKey = getHeader(request.headers as Record<string, unknown>, "idempotency-key");
      const order = await createOrder(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
        idempotencyKey,
      );
      return sendSuccess(reply, order, { status: 201, message: "Payment order created" });
    },
  );

  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.PAYMENT_READ)],
      schema: { tags: ["Payments"], summary: "List payments" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listPaymentsSchema.parse(request.query);
      const result = await listPayments(app, organizationId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.PAYMENT_READ)],
      schema: { tags: ["Payments"], summary: "Get a payment" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = request.params as { id: string };
      return sendSuccess(reply, await getPayment(app, organizationId, id));
    },
  );

  app.post(
    "/capture",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.PAYMENT_CREATE)],
      schema: { tags: ["Payments"], summary: "Verify and capture a payment" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = capturePaymentSchema.parse(request.body);
      const payment = await capture(app, organizationId, principal.userId, input, requestMetadata(request));
      return sendSuccess(reply, payment, { message: "Payment captured" });
    },
  );

  app.post(
    "/refund",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.PAYMENT_REFUND)],
      schema: { tags: ["Payments"], summary: "Refund a captured payment" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = refundPaymentSchema.parse(request.body);
      const refundResult = await refund(app, organizationId, principal.userId, input, requestMetadata(request));
      return sendSuccess(reply, refundResult, { message: "Payment refunded" });
    },
  );

  app.post(
    "/checkout-session",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.PAYMENT_CREATE)],
      schema: { tags: ["Payments"], summary: "Create a hosted checkout session" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const input = checkoutSessionSchema.parse(request.body);
      const session = await createCheckoutSession(app, organizationId, input);
      return sendSuccess(reply, session, { message: "Checkout session created" });
    },
  );

  // Provider callbacks carry an HMAC signature rather than a bearer token, so
  // this route is deliberately unauthenticated and verifies the raw body.
  app.post(
    "/webhook/:provider",
    { schema: { tags: ["Payments"], summary: "Provider webhook receiver" } },
    async (request, reply) => {
      const { provider } = webhookParamsSchema.parse(request.params);
      const signature =
        getHeader(request.headers as Record<string, unknown>, "stripe-signature") ??
        getHeader(request.headers as Record<string, unknown>, "x-razorpay-signature") ??
        "";
      const timestamp =
        getHeader(request.headers as Record<string, unknown>, "x-razorpay-timestamp") ?? undefined;
      const result = await handleProviderWebhook(
        app,
        provider,
        request.rawBody ?? "",
        signature,
        timestamp,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "Webhook acknowledged" });
    },
  );
}
