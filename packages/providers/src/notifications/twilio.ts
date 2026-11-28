/**
 * Twilio SMS notification driver.
 *
 * Talks to the Twilio REST API with the global `fetch` — no extra dependency
 * is required. Credentials are sent as HTTP basic authentication and never
 * appear in logs or error messages.
 */

import { ServiceUnavailableError } from "@backendos/shared";
import type { MessageDriver, MessagePayload, MessageResult } from "../contracts";

const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01";

export interface TwilioOptions {
  accountSid?: string;
  authToken?: string;
  /** Sender number in E.164 format. */
  from?: string;
}

/** Removes anything that looks like a credential from an error message. */
function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "SMS delivery failed";
  return raw
    .replace(/\b(password|passwd|secret|token|api[-_]?key|auth)\b\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .slice(0, 300);
}

export class TwilioDriver implements MessageDriver {
  readonly channel = "SMS" as const;
  readonly provider = "twilio";

  private readonly accountSid: string;
  private readonly authToken: string;
  private readonly from: string;

  constructor(options: TwilioOptions) {
    if (!options.accountSid) {
      throw new ServiceUnavailableError("TWILIO_ACCOUNT_SID is not configured");
    }
    if (!options.authToken) {
      throw new ServiceUnavailableError("TWILIO_AUTH_TOKEN is not configured");
    }
    if (!options.from) {
      throw new ServiceUnavailableError("TWILIO_FROM_NUMBER is not configured");
    }
    this.accountSid = options.accountSid;
    this.authToken = options.authToken;
    this.from = options.from;
  }

  async send(payload: MessagePayload): Promise<MessageResult> {
    const body = new URLSearchParams({
      To: payload.to,
      From: this.from,
      Body: payload.text ?? payload.subject ?? "",
    });

    const authorization = Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64");

    try {
      const response = await fetch(
        `${TWILIO_API_BASE}/Accounts/${encodeURIComponent(this.accountSid)}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${authorization}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
        },
      );

      if (!response.ok) {
        return {
          provider: this.provider,
          channel: this.channel,
          status: "failed",
          error: `Twilio rejected the message (HTTP ${response.status})`,
        };
      }

      const payloadJson = (await response.json()) as { sid?: string };
      return {
        provider: this.provider,
        channel: this.channel,
        status: "sent",
        ...(payloadJson.sid ? { providerMessageId: payloadJson.sid } : {}),
      };
    } catch (error) {
      return {
        provider: this.provider,
        channel: this.channel,
        status: "failed",
        error: safeErrorMessage(error),
      };
    }
  }
}
