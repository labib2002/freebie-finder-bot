import { config } from "../config.ts";
import type { OutgoingMessage } from "../db/schema.ts";
import { sendDiscord } from "./discord.ts";
import { sendPush } from "./push.ts";
import { type Telegram, TelegramError } from "./telegram.ts";
import type { Send, SendOutcome } from "./types.ts";

const CAPTION_LIMIT = 1024;

const PHOTO_PROBLEM =
  /photo|image|file identifier|http url|url content|web page content|caption is too long|IMAGE_|PHOTO_|WEBPAGE_/i;

function failure(error: unknown, subscriber: boolean): SendOutcome {
  if (!(error instanceof TelegramError)) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const text = error.message;
  if (error.code === 429) return { ok: false, error: text, retryAfterMs: error.retryAfterMs ?? 30_000 };
  if (error.code === 0 || error.code >= 500) return { ok: false, error: text };
  if (subscriber && (error.code === 403 || /chat not found|user is deactivated/i.test(error.description))) {
    return { ok: false, error: text, permanent: true, gone: true };
  }
  return { ok: false, error: text, permanent: true };
}

async function telegramSend(
  telegram: Telegram,
  chatId: string,
  message: OutgoingMessage,
  subscriber: boolean,
): Promise<SendOutcome> {
  const markup = message.button ? { inline_keyboard: [[{ text: message.button.text, url: message.button.url }]] } : undefined;
  const common = { chat_id: chatId, parse_mode: "HTML", reply_markup: markup };

  if (message.editMessageId) {
    const target = { ...common, message_id: Number(message.editMessageId) };
    try {
      if (message.editHasPhoto) await telegram.call("editMessageCaption", { ...target, caption: message.html });
      else await telegram.call("editMessageText", { ...target, text: message.html, link_preview_options: { is_disabled: true } });
      return { ok: true, messageId: message.editMessageId };
    } catch (error) {
      if (error instanceof TelegramError && /message is not modified/i.test(error.description)) {
        return { ok: true, messageId: message.editMessageId };
      }
      if (error instanceof TelegramError && /message to edit not found|message can't be edited/i.test(error.description)) {
        return { ok: false, error: error.message, permanent: true };
      }
      return failure(error, subscriber);
    }
  }

  const quiet = { disable_notification: message.silent };
  if (message.photo && message.html.length <= CAPTION_LIMIT) {
    try {
      const sent = await telegram.call<{ message_id: number }>("sendPhoto", {
        ...common,
        ...quiet,
        photo: message.photo,
        caption: message.html,
      });
      return { ok: true, messageId: String(sent.message_id), withPhoto: true };
    } catch (error) {
      if (!(error instanceof TelegramError && error.code === 400 && PHOTO_PROBLEM.test(error.description))) {
        return failure(error, subscriber);
      }
    }
  }
  try {
    const sent = await telegram.call<{ message_id: number }>("sendMessage", {
      ...common,
      ...quiet,
      text: message.html,
      link_preview_options: { is_disabled: true },
    });
    return { ok: true, messageId: String(sent.message_id), withPhoto: false };
  } catch (error) {
    return failure(error, subscriber);
  }
}

export function createSend({ telegram, fetchImpl = fetch }: { telegram: Telegram | null; fetchImpl?: typeof fetch }): Send {
  const viaTelegram = (chatId: string | null, what: string, message: OutgoingMessage, subscriber: boolean) => {
    if (!telegram) return { ok: false, error: "Telegram is not configured", permanent: true } as const;
    if (!chatId) return { ok: false, error: `${what} is not known`, permanent: true } as const;
    return telegramSend(telegram, chatId, message, subscriber);
  };

  return async ({ outlet, message, subscriber, ownerChatId }) => {
    try {
      if (outlet === "channel") return await viaTelegram(config.telegram.channel, "The Telegram channel", message, false);
      if (outlet === "owner") return await viaTelegram(ownerChatId, "The owner's chat", message, false);
      if (outlet === "discord") {
        if (!config.discordWebhook) return { ok: false, error: "Discord webhook is not configured", permanent: true };
        return await sendDiscord(config.discordWebhook, message, fetchImpl);
      }
      if (outlet.startsWith("sub:")) {
        if (!subscriber || `sub:${subscriber.id}` !== outlet) {
          return { ok: false, error: `Subscriber for ${outlet} is missing`, permanent: true };
        }
        if (subscriber.kind === "push") return await sendPush(subscriber, message);
        return await viaTelegram(subscriber.address, "The subscriber's chat", message, true);
      }
      return { ok: false, error: `Unknown outlet ${outlet}`, permanent: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
}
