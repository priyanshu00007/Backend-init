/**
 * Email queue handler.
 *
 * Renders the optional template and sends the message through the EMAIL
 * driver of the notification dispatcher. Re-running the same job is safe:
 * the generic processor skips jobs whose `background_jobs` row already
 * completed.
 */

import { renderTemplate, type EmailJobData, type EmailTemplateName } from "@backendos/shared";
import { UnrecoverableError, type Job } from "bullmq";
import type { WorkerContext } from "../context";

const EMAIL_TEMPLATES: readonly EmailTemplateName[] = [
  "verify-email",
  "reset-password",
  "welcome",
  "payment-succeeded",
  "payment-failed",
  "invoice",
];

export async function handleEmail(job: Job<EmailJobData>, ctx: WorkerContext): Promise<void> {
  const data = job.data;

  let subject = data.subject;
  let html = data.html;
  let text = data.text;

  if (data.template) {
    const template = data.template as EmailTemplateName;
    if (!EMAIL_TEMPLATES.includes(template)) {
      throw new UnrecoverableError(`Unknown email template: ${data.template}`);
    }
    const rendered = renderTemplate(template, normalizeVariables(data.variables));
    subject = rendered.subject;
    html = rendered.html;
    text = rendered.text;
  }

  if (!subject || !html) {
    throw new UnrecoverableError("Email job requires a subject and an html body");
  }

  const result = await ctx.notifications().send("EMAIL", {
    to: data.to,
    subject,
    html,
    ...(text ? { text } : {}),
  });

  if (result.status === "failed") {
    throw new Error(result.error ?? "email delivery failed");
  }

  ctx.logger.info(
    { to: data.to, subject, provider: result.provider, status: result.status },
    "email dispatched",
  );
}

function normalizeVariables(
  variables: Record<string, unknown> | undefined,
): Record<string, string | number | undefined> {
  const normalized: Record<string, string | number | undefined> = {};
  if (!variables) return normalized;

  for (const [key, value] of Object.entries(variables)) {
    if (value === undefined || value === null) {
      normalized[key] = undefined;
    } else if (typeof value === "string" || typeof value === "number") {
      normalized[key] = value;
    } else {
      normalized[key] = JSON.stringify(value);
    }
  }

  return normalized;
}
