/**
 * SMTP notification driver (nodemailer).
 *
 * Provider failures are converted into a `failed` result with a sanitised
 * message: credentials and connection details never reach the caller.
 */

import { createTransport, type Transporter } from "nodemailer";
import { ServiceUnavailableError } from "@backendos/shared";
import type { MessageDriver, MessagePayload, MessageResult } from "../contracts";

export interface SmtpOptions {
  host?: string;
  port: number;
  user?: string;
  password?: string;
  secure: boolean;
  /** Default sender, e.g. `BackendOS <no-reply@example.com>`. */
  from: string;
}

/** Removes anything that looks like a credential from an error message. */
function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "SMTP delivery failed";
  return raw
    .replace(/\b(password|passwd|secret|token|api[-_]?key|auth)\b\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .slice(0, 300);
}

export class SmtpDriver implements MessageDriver {
  readonly channel = "EMAIL" as const;
  readonly provider = "smtp";

  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(options: SmtpOptions) {
    if (!options.host) {
      throw new ServiceUnavailableError("SMTP_HOST is not configured");
    }
    this.from = options.from;
    this.transporter = createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure,
      ...(options.user && options.password
        ? { auth: { user: options.user, pass: options.password } }
        : {}),
    });
  }

  async send(payload: MessagePayload): Promise<MessageResult> {
    try {
      const info = (await this.transporter.sendMail({
        from: this.from,
        to: payload.to,
        subject: payload.subject ?? "",
        ...(payload.html ? { html: payload.html } : {}),
        ...(payload.text ? { text: payload.text } : {}),
      })) as { messageId?: string };

      return {
        provider: this.provider,
        channel: this.channel,
        status: "sent",
        ...(info.messageId ? { providerMessageId: info.messageId } : {}),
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
