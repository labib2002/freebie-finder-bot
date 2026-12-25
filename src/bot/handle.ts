import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { getHome, lastPassAt } from "../db/queries.ts";
import { type AlertLevel, type Subscriber, sourceHealth, subscribers } from "../db/schema.ts";
import { DEFAULT_STORES, STORES, type Store } from "../engine/types.ts";
import { SOURCE_LABEL, STORE_LABEL, duration } from "../format.ts";
import { freeNow } from "../outlets/messages.ts";
import type { Telegram } from "../outlets/telegram.ts";

export interface BotDeps {
  db: Db;
  telegram: Telegram;
  now: Date;
}

const chat = z.object({ id: z.number(), type: z.string() });

const updateSchema = z.object({
  message: z.object({ message_id: z.number(), chat, text: z.string().optional() }).optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: z.object({ id: z.number() }),
      data: z.string().optional(),
      message: z.object({ message_id: z.number(), chat }).optional(),
    })
    .optional(),
  my_chat_member: z.object({ chat, new_chat_member: z.object({ status: z.string() }) }).optional(),
});

const LEVELS: { level: AlertLevel; text: string }[] = [
  { level: "big", text: "Big games only" },
  { level: "good", text: "Big and good" },
  { level: "all", text: "Everything" },
];

const NAMED_STORES = ["epic", "steam", "gog", "prime", "itch"] as const satisfies readonly Store[];
const OTHER_STORES: Store[] = STORES.filter((s) => !(NAMED_STORES as readonly Store[]).includes(s));
const STORE_GROUPS: { key: string; text: string; stores: Store[] }[] = [
  ...NAMED_STORES.map((s) => ({ key: s, text: STORE_LABEL[s], stores: [s] })),
  { key: "other", text: "Other stores", stores: OTHER_STORES },
];

export const COMMANDS_LINE = "You can send /start, /now, /settings, /status or /stop.";
export const STOPPED_TEXT = "Paused. Send /start to turn alerts back on.";
export const LAST_STORE_TEXT = "Keep at least one store on.";

const CHECK = "\u2713 ";

export function panelMarkup(sub: Subscriber) {
  const chosen = new Set<Store>(sub.stores ?? STORES);
  const storeButtons = STORE_GROUPS.map((group) => ({
    text: `${group.text}: ${group.stores.every((s) => chosen.has(s)) ? "on" : "off"}`,
    callback_data: `store:${group.key}`,
  }));
  const rows: { text: string; callback_data: string }[][] = [
    LEVELS.map(({ level, text }) => ({ text: `${sub.level === level ? CHECK : ""}${text}`, callback_data: `level:${level}` })),
  ];
  for (let i = 0; i < storeButtons.length; i += 2) rows.push(storeButtons.slice(i, i + 2));
  rows.push([
    { text: "What is free now", callback_data: "now" },
    sub.pausedAt ? { text: "Resume alerts", callback_data: "resume" } : { text: "Pause alerts", callback_data: "pause" },
  ]);
  return { inline_keyboard: rows };
}

function countLine(n: number): string {
  if (n === 0) return "Nothing is free right now. What do you want to hear about?";
  return `${n} game${n === 1 ? " is" : "s are"} free right now. What do you want to hear about?`;
}

async function talk(telegram: Telegram, method: string, body: Record<string, unknown>): Promise<void> {
  try {
    await telegram.call(method, body);
  } catch (error) {
    console.warn(`Telegram ${method} failed while answering: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const say = (telegram: Telegram, chatId: string, text: string, extra: Record<string, unknown> = {}) =>
  talk(telegram, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...extra,
  });

async function findSubscriber(db: Db, address: string): Promise<Subscriber | null> {
  const [row] = await db.select().from(subscribers).where(eq(subscribers.address, address));
  return row ?? null;
}

async function startSubscriber(db: Db, address: string, now: Date): Promise<Subscriber> {
  const [row] = await db
    .insert(subscribers)
    .values({ kind: "telegram", address, level: "good", stores: DEFAULT_STORES, createdAt: now })
    .onConflictDoUpdate({ target: subscribers.address, set: { pausedAt: null, goneAt: null } })
    .returning();
  return row;
}

/** Someone who writes or taps is clearly here, even after having blocked the bot before. */
async function present(db: Db, address: string, now: Date): Promise<Subscriber> {
  const known = await findSubscriber(db, address);
  if (!known) return startSubscriber(db, address, now);
  return known.goneAt ? updateSubscriber(db, known.id, { goneAt: null }) : known;
}

async function updateSubscriber(db: Db, id: number, set: Partial<Subscriber>): Promise<Subscriber> {
  const [row] = await db.update(subscribers).set(set).where(eq(subscribers.id, id)).returning();
  return row;
}

/** Prime games are left out, as in the headline of the site. */
const liveGames = async (db: Db, now: Date) => (await getHome(db, now)).live;

async function statusText(db: Db, now: Date): Promise<string> {
  const last = await lastPassAt(db);
  const health = await db.select().from(sourceHealth);
  const parts: string[] = [];
  if (!last) parts.push("No check has finished yet.");
  else {
    const ms = now.getTime() - last.getTime();
    parts.push(`Last checked ${ms < 60_000 ? "just now" : `${duration(ms)} ago`}.`);
  }
  if (health.length) {
    const ok = health.filter((h) => h.ok).length;
    parts.push(`${ok} of ${health.length} sources are answering.`);
    const down = health.filter((h) => !h.ok).map((h) => SOURCE_LABEL[h.source] ?? h.source);
    if (down.length) parts.push(`Not answering: ${down.join(", ")}.`);
  }
  return parts.join(" ");
}

async function sendNow(deps: BotDeps, chatId: string): Promise<void> {
  await say(deps.telegram, chatId, freeNow(await liveGames(deps.db, deps.now), deps.now));
}

async function onCommand(deps: BotDeps, chatId: string, text: string): Promise<void> {
  const { db, telegram, now } = deps;
  const command = text.trim().match(/^\/([a-z_]+)(?:@\w+)?(?:\s|$)/i)?.[1]?.toLowerCase();
  switch (command) {
    case "start": {
      const sub = await startSubscriber(db, chatId, now);
      const games = await liveGames(db, now);
      const greeting = `Hi. I tell you when a paid game becomes free to keep.\n${countLine(games.length)}`;
      return say(telegram, chatId, greeting, { reply_markup: panelMarkup(sub) });
    }
    case "settings": {
      const sub = await present(db, chatId, now);
      const games = await liveGames(db, now);
      return say(telegram, chatId, countLine(games.length), { reply_markup: panelMarkup(sub) });
    }
    case "now":
      return sendNow(deps, chatId);
    case "stop": {
      const sub = await findSubscriber(db, chatId);
      if (sub) await updateSubscriber(db, sub.id, { pausedAt: now });
      return say(telegram, chatId, STOPPED_TEXT);
    }
    case "status":
      return say(telegram, chatId, await statusText(db, now));
    default:
      return say(telegram, chatId, COMMANDS_LINE);
  }
}

async function onButton(
  deps: BotDeps,
  query: { id: string; data?: string; chatId: string; messageId: number | null },
): Promise<void> {
  const { db, telegram, now } = deps;
  const answer = (text?: string) => talk(telegram, "answerCallbackQuery", { callback_query_id: query.id, ...(text ? { text } : {}) });
  const data = query.data ?? "";
  const sub = await present(db, query.chatId, now);

  if (data === "now") {
    await answer();
    return sendNow(deps, query.chatId);
  }

  let set: Partial<Subscriber> | null = null;
  const [kind, value] = data.split(":");
  if (kind === "level" && LEVELS.some((l) => l.level === value)) set = { level: value as AlertLevel };
  else if (kind === "store") {
    const group = STORE_GROUPS.find((g) => g.key === value);
    if (group) {
      const chosen = new Set<Store>(sub.stores ?? STORES);
      const on = group.stores.every((s) => chosen.has(s));
      for (const s of group.stores) {
        if (on) chosen.delete(s);
        else chosen.add(s);
      }
      if (chosen.size === 0) return answer(LAST_STORE_TEXT);
      set = { stores: chosen.size === STORES.length ? null : STORES.filter((s) => chosen.has(s)) };
    }
  } else if (data === "pause") set = { pausedAt: now };
  else if (data === "resume") set = { pausedAt: null };

  if (!set) return answer();
  const updated = await updateSubscriber(db, sub.id, set);
  if (query.messageId !== null) {
    await talk(telegram, "editMessageReplyMarkup", {
      chat_id: query.chatId,
      message_id: query.messageId,
      reply_markup: panelMarkup(updated),
    });
  }
  await answer(data === "pause" ? "Alerts paused." : data === "resume" ? "Alerts are back on." : "Saved.");
}

/** Handles one update for the personal bot. Unknown updates are ignored. */
export async function handleUpdate(update: unknown, deps: BotDeps): Promise<void> {
  const parsed = updateSchema.safeParse(update);
  if (!parsed.success) return;
  const { message, callback_query: query, my_chat_member: member } = parsed.data;

  if (member) {
    const { status } = member.new_chat_member;
    if (status === "kicked" || status === "member") {
      const goneAt = status === "kicked" ? deps.now : null;
      await deps.db.update(subscribers).set({ goneAt }).where(eq(subscribers.address, String(member.chat.id)));
    }
    return;
  }
  if (query) {
    const chatId = String(query.message?.chat.id ?? query.from.id);
    return onButton(deps, { id: query.id, data: query.data, chatId, messageId: query.message?.message_id ?? null });
  }
  if (message && message.chat.type === "private" && message.text !== undefined) {
    return onCommand(deps, String(message.chat.id), message.text);
  }
}
