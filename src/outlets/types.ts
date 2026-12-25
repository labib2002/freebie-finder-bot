import type { OutgoingMessage, Subscriber } from "../db/schema.ts";

/** "channel", "discord", "owner" or "sub:<subscriber id>". */
export type Outlet = string;

export interface SendRequest {
  outlet: Outlet;
  message: OutgoingMessage;
  /** Set for "sub:<id>" outlets. */
  subscriber: Subscriber | null;
  /** Telegram chat id of the channel owner, for "owner". */
  ownerChatId: string | null;
}

export type SendOutcome =
  | {
      ok: true;
      messageId: string | null;
      /** False when the picture was refused and the text went out alone. */
      withPhoto?: boolean;
    }
  | {
      ok: false;
      error: string;
      /** Trying again cannot help. */
      permanent?: boolean;
      /** The person blocked the bot or dropped the subscription. */
      gone?: boolean;
      /** The service asked us to wait this long. */
      retryAfterMs?: number;
    };

export type Send = (request: SendRequest) => Promise<SendOutcome>;

/** Learned from Telegram at setup and kept in the state table under "bot". */
export interface BotIdentity {
  username: string;
  channelTitle: string;
  /** Public @name without the @, null for private channels. */
  channelName: string | null;
  ownerChatId: string | null;
}
