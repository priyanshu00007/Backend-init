/**
 * Amazon SES v2 notification driver.
 *
 * Uses the default AWS credential chain unless explicit credentials are
 * configured.
 */

import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { ServiceUnavailableError } from "@backendos/shared";
import type { MessageDriver, MessagePayload, MessageResult } from "../contracts";

export interface SesOptions {
  region: string;
  /** Sender address, e.g. `no-reply@example.com`. */
  from?: string;
  /** Optional display name for the sender. */
  fromName?: string;
  /** Optional ARN of a verified SES identity. */
  identityArn?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

/** Removes anything that looks like a credential from an error message. */
function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "SES delivery failed";
  return raw
    .replace(/\b(password|passwd|secret|token|api[-_]?key|auth)\b\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .slice(0, 300);
}

export class SesDriver implements MessageDriver {
  readonly channel = "EMAIL" as const;
  readonly provider = "ses";

  private readonly client: SESv2Client;
  private readonly from: string;
  private readonly fromName?: string;
  private readonly identityArn?: string;

  constructor(options: SesOptions) {
    if (!options.from) {
      throw new ServiceUnavailableError("SES_FROM is not configured");
    }
    this.from = options.from;
    this.fromName = options.fromName;
    this.identityArn = options.identityArn;
    this.client = new SESv2Client({
      region: options.region,
      ...(options.accessKeyId && options.secretAccessKey
        ? {
            credentials: {
              accessKeyId: options.accessKeyId,
              secretAccessKey: options.secretAccessKey,
            },
          }
        : {}),
    });
  }

  async send(payload: MessagePayload): Promise<MessageResult> {
    const source = this.fromName ? `${this.fromName} <${this.from}>` : this.from;
    const text = payload.text ?? "";
    const html = payload.html ?? "";

    try {
      const result = await this.client.send(
        new SendEmailCommand({
          FromEmailAddress: source,
          ...(this.identityArn ? { FromEmailAddressIdentityArn: this.identityArn } : {}),
          Destination: { ToAddresses: [payload.to] },
          Content: {
            Simple: {
              Subject: { Data: payload.subject ?? "", Charset: "UTF-8" },
              Body: {
                ...(text ? { Text: { Data: text, Charset: "UTF-8" } } : {}),
                ...(html ? { Html: { Data: html, Charset: "UTF-8" } } : {}),
              },
            },
          },
        }),
      );

      return {
        provider: this.provider,
        channel: this.channel,
        status: "sent",
        ...(result.MessageId ? { providerMessageId: result.MessageId } : {}),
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
