import { createHash, createHmac } from "node:crypto";
import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { readState, writeState } from "../db/queries.ts";
import type { Telegram } from "../outlets/telegram.ts";
import type { BotIdentity } from "../outlets/types.ts";

export function webhookSecret(token: string): string {
  return createHmac("sha256", token).update("webhook").digest("hex");
}

export const BOT_COMMANDS = [
  { command: "start", description: "Turn alerts on and choose what you hear about" },
  { command: "now", description: "See what is free right now" },
  { command: "epic", description: "Claim the free Epic games in one order" },
  { command: "mine", description: "Tick off the games you already have" },
  { command: "settings", description: "Change what you hear about" },
  { command: "status", description: "See when the stores were last checked" },
  { command: "stop", description: "Pause alerts" },
];

const DESCRIPTION =
  "I tell you when a paid game becomes free to keep on Epic Games, Steam, GOG, itch.io and more. Send /start to choose what you hear about.";
const SHORT_DESCRIPTION = "Alerts when a paid game becomes free to keep.";
const ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];
const RECHECK_MS = 24 * 3600_000;

interface SetupMark {
  fingerprint: string;
  at: string;
}

interface ChatMember {
  status: string;
  user: { id: number };
}

/** Learns who the bot is and points its webhook here. Only where posting is allowed, so a test deployment never takes over the live bot. */
export async function ensureBot(db: Db, telegram: Telegram, now: Date): Promise<BotIdentity | null> {
  if (!config.mayPost) return null;
  const token = config.telegram.token ?? "";
  const webhookUrl = `${config.appUrl}/api/telegram`;
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([webhookSecret(token), webhookUrl, config.telegram.channel, BOT_COMMANDS, DESCRIPTION, SHORT_DESCRIPTION, ALLOWED_UPDATES]),
    )
    .digest("hex");

  const mark = await readState<SetupMark>(db, "bot-setup");
  const known = await readState<BotIdentity>(db, "bot");
  if (known && mark?.fingerprint === fingerprint && now.getTime() - new Date(mark.at).getTime() < RECHECK_MS) {
    return known;
  }

  const me = await telegram.call<{ username?: string }>("getMe");
  let identity: BotIdentity = { username: me.username ?? "", channelTitle: "", channelName: null, ownerChatId: null };
  if (config.telegram.channel) {
    const channel = await telegram.call<{ title?: string; username?: string }>("getChat", { chat_id: config.telegram.channel });
    const admins = await telegram.call<ChatMember[]>("getChatAdministrators", { chat_id: config.telegram.channel });
    const creator = admins.find((member) => member.status === "creator");
    identity = {
      ...identity,
      channelTitle: channel.title ?? "",
      channelName: channel.username ?? null,
      ownerChatId: creator ? String(creator.user.id) : null,
    };
  }
  await writeState(db, "bot", identity, now);

  await telegram.call("setWebhook", {
    url: webhookUrl,
    secret_token: webhookSecret(token),
    allowed_updates: ALLOWED_UPDATES,
  });
  await telegram.call("setMyCommands", { commands: BOT_COMMANDS });
  await telegram.call("setMyDescription", { description: DESCRIPTION });
  await telegram.call("setMyShortDescription", { short_description: SHORT_DESCRIPTION });

  await writeState(db, "bot-setup", { fingerprint, at: now.toISOString() } satisfies SetupMark, now);
  return identity;
}
