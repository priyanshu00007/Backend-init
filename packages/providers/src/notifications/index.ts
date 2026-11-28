/**
 * Notification dispatcher factory.
 *
 * Builds one driver per channel and routes every message to the driver that
 * is configured for the requested channel. Drivers are created lazily so a
 * misconfigured channel only fails when it is actually used.
 */

import { randomUUID } from "node:crypto";
import { ServiceUnavailableError, ValidationError, renderTemplate } from "@backendos/shared";
import type { EmailTemplateName } from "@backendos/shared";
import type { AppConfig } from "@backendos/config";
import type {
  MessageDriver,
  MessagePayload,
  MessageResult,
  NotificationChannelName,
  NotificationDispatcher,
} from "../contracts";
import { ConsoleDriver } from "./console";
import { PushDriver } from "./push";
import { SesDriver } from "./ses";
import { SmtpDriver } from "./smtp";
import { TwilioDriver } from "./twilio";

const EMAIL_TEMPLATES: readonly EmailTemplateName[] = [
  "verify-email",
  "reset-password",
  "welcome",
  "payment-succeeded",
  "payment-failed",
  "invoice",
];

/** Splits `Name <address@example.com>` into its parts. */
function parseFromAddress(from: string): { email?: string; name?: string } {
  const angled = /^(.*)<([^>]+)>$/.exec(from.trim());
  if (angled) {
    const name = (angled[1] ?? "").trim().replace(/^"|"$/g, "");
    const email = (angled[2] ?? "").trim();
    return { email, ...(name ? { name } : {}) };
  }
  const plain = from.trim();
  return plain.includes("@") ? { email: plain } : {};
}

function normalizeVariables(
  variables: Record<string, unknown> | undefined,
): Record<string, string | number | undefined> {
  const normalized: Record<string, string | number | undefined> = {};
  for (const [key, value] of Object.entries(variables ?? {})) {
    if (value === undefined || value === null) {
      normalized[key] = undefined;
    } else if (typeof value === "number" || typeof value === "boolean") {
      normalized[key] = String(value);
    } else {
      normalized[key] = String(value);
    }
  }
  return normalized;
}

/** Renders a named template into subject/text/html before delivery. */
function resolveTemplate(payload: MessagePayload): MessagePayload {
  if (!payload.template) return payload;
  if (!EMAIL_TEMPLATES.includes(payload.template as EmailTemplateName)) {
    throw new ValidationError(`Unknown email template: ${payload.template}`);
  }
  const rendered = renderTemplate(
    payload.template as EmailTemplateName,
    normalizeVariables(payload.variables),
  );
  return {
    ...payload,
    subject: payload.subject ?? rendered.subject,
    html: payload.html ?? rendered.html,
    text: payload.text ?? rendered.text,
  };
}

/** In-app notifications need no transport: the database row is the delivery. */
class InAppDriver implements MessageDriver {
  readonly channel = "IN_APP" as const;
  readonly provider = "in-app";

  async send(_payload: MessagePayload): Promise<MessageResult> {
    return {
      provider: this.provider,
      channel: this.channel,
      status: "sent",
      providerMessageId: `in-app-${randomUUID()}`,
    };
  }
}

/** Delivers a JSON payload to the URL carried by the message itself. */
class WebhookDriver implements MessageDriver {
  readonly channel = "WEBHOOK" as const;
  readonly provider = "webhook";

  async send(payload: MessagePayload): Promise<MessageResult> {
    if (!payload.to) {
      throw new ValidationError("A webhook URL is required");
    }

    try {
      const response = await fetch(payload.to, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: payload.subject ?? "",
          body: payload.text ?? payload.html ?? "",
          data: payload.data ?? {},
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (!response.ok) {
        return {
          provider: this.provider,
          channel: this.channel,
          status: "failed",
          error: `Webhook rejected the message (HTTP ${response.status})`,
        };
      }

      return {
        provider: this.provider,
        channel: this.channel,
        status: "sent",
        providerMessageId: response.headers.get("x-message-id") ?? `webhook-${randomUUID()}`,
      };
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Webhook delivery failed";
      return {
        provider: this.provider,
        channel: this.channel,
        status: "failed",
        error: raw.slice(0, 300),
      };
    }
  }
}

class ConfiguredDispatcher implements NotificationDispatcher {
  private readonly drivers = new Map<NotificationChannelName, MessageDriver>();

  constructor(private readonly config: AppConfig) {}

  async send(channel: NotificationChannelName, payload: MessagePayload): Promise<MessageResult> {
    const driver = this.driverFor(channel);
    const resolved = channel === "EMAIL" ? resolveTemplate(payload) : payload;
    return driver.send(resolved);
  }

  private driverFor(channel: NotificationChannelName): MessageDriver {
    const cached = this.drivers.get(channel);
    if (cached) return cached;
    const driver = this.createDriver(channel);
    this.drivers.set(channel, driver);
    return driver;
  }

  private createDriver(channel: NotificationChannelName): MessageDriver {
    switch (channel) {
      case "EMAIL":
        return this.createEmailDriver();
      case "SMS":
        return this.createSmsDriver();
      case "PUSH":
        return new PushDriver({
          driver: this.config.push.driver,
          ...(this.config.push.webhookUrl ? { webhookUrl: this.config.push.webhookUrl } : {}),
        });
      case "IN_APP":
        return new InAppDriver();
      case "WEBHOOK":
        return new WebhookDriver();
      default: {
        const unsupported: never = channel;
        throw new ServiceUnavailableError(
          `Unsupported notification channel: ${String(unsupported)}`,
        );
      }
    }
  }

  private createEmailDriver(): MessageDriver {
    const mail = this.config.mail;
    switch (mail.driver) {
      case "console":
        return new ConsoleDriver("EMAIL");
      case "smtp":
        return new SmtpDriver({
          ...(mail.smtp.host ? { host: mail.smtp.host } : {}),
          port: mail.smtp.port,
          ...(mail.smtp.user ? { user: mail.smtp.user } : {}),
          ...(mail.smtp.password ? { password: mail.smtp.password } : {}),
          secure: mail.smtp.secure,
          from: mail.from,
        });
      case "ses": {
        const fallback = parseFromAddress(mail.from);
        return new SesDriver({
          region: mail.ses.region,
          ...(mail.ses.from ? { from: mail.ses.from } : fallback.email ? { from: fallback.email } : {}),
          ...(mail.ses.fromName
            ? { fromName: mail.ses.fromName }
            : fallback.name
              ? { fromName: fallback.name }
              : {}),
          ...(mail.ses.accessKeyId ? { accessKeyId: mail.ses.accessKeyId } : {}),
          ...(mail.ses.secretAccessKey ? { secretAccessKey: mail.ses.secretAccessKey } : {}),
        });
      }
      default: {
        const unsupported: never = mail.driver;
        throw new ServiceUnavailableError(`Unsupported mail driver: ${String(unsupported)}`);
      }
    }
  }

  private createSmsDriver(): MessageDriver {
    const sms = this.config.sms;
    switch (sms.driver) {
      case "console":
        return new ConsoleDriver("SMS");
      case "twilio":
        return new TwilioDriver({
          ...(sms.twilio.accountSid ? { accountSid: sms.twilio.accountSid } : {}),
          ...(sms.twilio.authToken ? { authToken: sms.twilio.authToken } : {}),
          ...(sms.twilio.from ? { from: sms.twilio.from } : {}),
        });
      default: {
        const unsupported: never = sms.driver;
        throw new ServiceUnavailableError(`Unsupported SMS driver: ${String(unsupported)}`);
      }
    }
  }
}

export function createNotificationDispatcher(config: AppConfig): NotificationDispatcher {
  return new ConfiguredDispatcher(config);
}
