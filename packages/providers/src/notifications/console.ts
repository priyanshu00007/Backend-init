/**
 * Console notification driver.
 *
 * Prints the rendered message instead of delivering it. Used for local
 * development, tests and staging environments without real credentials.
 */

import { randomUUID } from "node:crypto";
import type {
  MessageDriver,
  MessagePayload,
  MessageResult,
  NotificationChannelName,
} from "../contracts";

export class ConsoleDriver implements MessageDriver {
  readonly channel: NotificationChannelName;
  readonly provider: string;

  constructor(channel: NotificationChannelName, provider?: string) {
    this.channel = channel;
    this.provider = provider ?? `console-${channel.toLowerCase()}`;
  }

  async send(payload: MessagePayload): Promise<MessageResult> {
    const subject = payload.subject ?? "";
    const body = payload.text ?? payload.html ?? "";

    console.info(
      `[${this.channel}] provider=${this.provider} to=${payload.to} subject=${subject}`,
    );
    if (body.length > 0) console.info(body);

    return {
      provider: this.provider,
      channel: this.channel,
      status: "sent",
      providerMessageId: `console-${randomUUID()}`,
    };
  }
}
