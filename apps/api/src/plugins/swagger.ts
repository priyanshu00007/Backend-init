import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";

export async function registerSwagger(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "BackendOS API",
        description:
          "Universal backend starter kit — authentication, RBAC, multi-tenancy, payments, webhooks, files, notifications and observability.",
        version: app.config.app.serviceVersion,
      },
      servers: [
        { url: `${app.config.app.publicUrl}/api/v1`, description: "v1" },
        { url: `${app.config.app.publicUrl}/api/v2`, description: "v2" },
      ],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
          apiKeyAuth: { type: "apiKey", in: "header", name: "X-Api-Key" },
        },
      },
      tags: [
        { name: "Auth", description: "Registration, login, tokens, MFA" },
        { name: "Users", description: "User administration" },
        { name: "Organizations", description: "Multi-tenancy and members" },
        { name: "RBAC", description: "Roles and permissions" },
        { name: "Sessions", description: "Session and device management" },
        { name: "API Keys", description: "Machine-to-machine credentials" },
        { name: "Payments", description: "Provider-agnostic payments" },
        { name: "Subscriptions", description: "Recurring billing" },
        { name: "Webhooks", description: "Outgoing webhooks and provider callbacks" },
        { name: "Files", description: "Object storage" },
        { name: "Notifications", description: "Email, SMS, push, in-app" },
        { name: "Jobs", description: "Background job introspection" },
        { name: "Audit", description: "Audit trail" },
        { name: "Analytics", description: "Product analytics events" },
        { name: "Health", description: "Liveness, readiness and metrics" },
        { name: "Admin", description: "Platform administration" },
      ],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: { docExpansion: "list", deepLinking: true },
    staticCSP: false,
  });
}
