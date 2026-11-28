/**
 * Push notification driver.
 *
 * `console` prints the payload, `webhook` POSTs it as JSON to the configured
 * push gateway (APNs/FCM bridges, OneSignal, ...).
 */

import { ServiceUnavailableError } from "@backendos/shared";
import type { MessageDriver, MessagePayload, MessageResult } from "../contracts";

export interface PushOptions {
  driver: "console" | "webhook";
  webhookUrl?: string;
  /** Timeout for the webhook call, in milliseconds. */
  timeoutMs?: number;
}

export class PushDriver implements MessageDriver {
  readonly channel = "PUSH" as const;
  readonly provider: string;

  private readonly webhookUrl?: string;
  private readonly timeoutMs: number;

  constructor(options: PushOptions) {
    if (options.driver === "webhook") {
      if (!options.webhookUrl) {
        throw new ServiceUnavailableError("PUSH_WEBHOOK_URL is not configured");
      }
      this.provider = "push-webhook";
      this.webhookUrl = options.webhookUrl;
    } else {
      this.provider = "push-console";
    }
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  async send(payload: MessagePayload): Promise<MessageResult> {
    const body = {
      to: payload.to,
      title: payload.subject ?? "",
      body: payload.text ?? payload.html ?? "",
      data: payload.data ?? {},
    };

    if (!this.webhookUrl) {
      console.info(`[PUSH] provider=${this.provider} to=${payload.to} title=${body.title}`);
      if (body.body) console.info(body.body);
      return {
        provider: this.provider,
        channel: this.channel,
        status: "sent",
        providerMessageId: `push-${Date.now().toString(36)}`,
      };
    }

    try {
      const response = await fetch(this.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        return {
          provider: this.provider,
          channel: this.channel,
          status: "failed",
          error: `Push gateway rejected the message (HTTP ${response.status})`,
        };
      }

      return {
        provider: this.provider,
        channel: this.channel,
        status: "sent",
        providerMessageId: response.headers.get("x-message-id") ?? `push-${Date.now().toString(36)}`,
      };
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Push delivery failed";
      return {
        provider: this.provider,
        channel: this.channel,
        status: "failed",
        error: raw.slice(0, 300),
      };
    }
  }
}
