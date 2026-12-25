import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { getHome, lastPassAt } from "../db/queries.ts";
import { type AlertLevel, type Giveaway, type Subscriber, giveaways, logins, sourceHealth, subscribers } from "../db/schema.ts";
import { gameKey } from "../engine/identity.ts";
import { DEFAULT_STORES, STORES, type Store } from "../engine/types.ts";
import { SOURCE_LABEL, STORE_LABEL, duration, placeText, price } from "../format.ts";
import { epicNow, freeNow } from "../outlets/messages.ts";
import { haveButton } from "../outlets/send.ts";
import type { Telegram } from "../outlets/telegram.ts";
import { addGames, dropGames, ownedBy, whoHas } from "../people/games.ts";
import { linkChats, personFor } from "../people/people.ts";
import { answerWho, askWho } from "./sign-in.ts";

export interface BotDeps {
  db: Db;
  telegram: Telegram;
  now: Date;
}

const chat = z.object({ id: z.number(), type: z.string() });
const buttons = z.array(z.array(z.looseObject({ callback_data: z.string().optional() })));
type Buttons = z.infer<typeof buttons>;

const updateSchema = z.object({
  message: z.object({ message_id: z.number(), chat, text: z.string().optional() }).optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: z.object({ id: z.number(), first_name: z.string().optional(), username: z.string().optional() }),
      data: z.string().optional(),
      message: z.object({ message_id: z.number(), chat, reply_markup: z.object({ inline_keyboard: buttons }).optional() }).optional(),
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

export const COMMANDS_LINE = "You can send /start, /now, /epic, /mine, /settings, /status or /stop.";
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

/** Who this chat belongs to, once they have signed in or marked a game. */
async function personOf(db: Db, chatId: string): Promise<number | null> {
  const [login] = await db
    .select({ personId: logins.personId })
    .from(logins)
    .where(and(eq(logins.kind, "telegram"), eq(logins.subject, chatId)));
  return login?.personId ?? null;
}

async function startSubscriber(db: Db, address: string, now: Date): Promise<Subscriber> {
  const personId = await personOf(db, address);
  const [row] = await db
    .insert(subscribers)
    .values({ kind: "telegram", address, personId, level: "good", stores: DEFAULT_STORES, createdAt: now })
    .onConflictDoUpdate({ target: subscribers.address, set: { personId, pausedAt: null, goneAt: null } })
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

/** What this person can still get, and how many of the games they have. */
async function without(db: Db, chatId: string, games: Giveaway[]): Promise<{ open: Giveaway[]; owned: number }> {
  const personId = await personOf(db, chatId);
  const has = await whoHas(db, personId === null ? [] : [personId], games);
  const open = games.filter((g) => !has(personId, g));
  return { open, owned: games.length - open.length };
}

async function sendNow({ db, telegram, now }: BotDeps, chatId: string): Promise<void> {
  const { open, owned } = await without(db, chatId, await liveGames(db, now));
  await say(telegram, chatId, freeNow(open, now, owned));
}

async function sendEpic({ db, telegram, now }: BotDeps, chatId: string): Promise<void> {
  const { open, owned } = await without(db, chatId, (await liveGames(db, now)).filter((g) => g.store === "epic"));
  const { html, button } = epicNow(open, now, owned);
  const rows = button ? [[button], [{ text: "I already have some of these", callback_data: "mine" }]] : [];
  await say(telegram, chatId, html, rows.length ? { reply_markup: { inline_keyboard: rows } } : {});
}

const CHECKLIST = 20;

/** The free games as a list to tick off. */
async function checklist(db: Db, sub: Subscriber, now: Date) {
  const personId = await personOf(db, sub.address);
  const mine = personId === null ? [] : await ownedBy(db, personId);
  const have = new Set(mine.map((owned) => owned.game));
  const worth = mine.reduce((sum, owned) => sum + (owned.priceCents ?? 0), 0);
  const { live, prime } = await getHome(db, now);
  const free = [...live, ...prime].filter((g) => !sub.stores || sub.stores.includes(g.store)).slice(0, CHECKLIST);

  const count = `You have ${mine.length} game${mine.length === 1 ? "" : "s"} on your list${worth ? `, normally ${price(worth)} together` : ""}.`;
  const lines = [mine.length ? count : "Your list is empty."];
  if (free.length) lines.push("Tap the games you have. I leave them out of your alerts and of /epic.");
  lines.push("", `<a href="${config.appUrl}/mine">Your games on the site</a>`);

  const rows = free.map((g) => [
    { text: `${have.has(gameKey(g)) ? CHECK : ""}${g.title} (${placeText(g)})`, callback_data: `tick:${g.id}` },
  ]);
  if (free.some((g) => g.offers?.length)) rows.push([{ text: "Claim the rest on Epic Games", callback_data: "epic" }]);
  return { text: lines.join("\n"), reply_markup: { inline_keyboard: rows } };
}

async function sendChecklist({ db, telegram, now }: BotDeps, sub: Subscriber): Promise<void> {
  const { text, reply_markup } = await checklist(db, sub, now);
  await say(telegram, sub.address, text, { reply_markup });
}

async function onCommand(deps: BotDeps, chatId: string, text: string): Promise<void> {
  const { db, telegram, now } = deps;
  const [, command, payload = ""] = text.trim().match(/^\/([a-z_]+)(?:@\w+)?(?:\s+(\S+)|\s*$)/i) ?? [];
  switch (command?.toLowerCase()) {
    case "start": {
      const question = await askWho(db, payload, now);
      if (question) return say(telegram, chatId, question.text, { reply_markup: question.reply_markup });
      const sub = await startSubscriber(db, chatId, now);
      const games = await liveGames(db, now);
      const greeting = [
        "Hi. I tell you when a paid game becomes free to keep.",
        "Tap \u201cI have it\u201d under a game and I will not mention it again. /epic claims the free Epic games in one order.",
        "",
        countLine(games.length),
      ].join("\n");
      return say(telegram, chatId, greeting, { reply_markup: panelMarkup(sub) });
    }
    case "settings": {
      const sub = await present(db, chatId, now);
      const games = await liveGames(db, now);
      return say(telegram, chatId, countLine(games.length), { reply_markup: panelMarkup(sub) });
    }
    case "now":
      return sendNow(deps, chatId);
    case "epic":
      return sendEpic(deps, chatId);
    case "mine":
      return sendChecklist(deps, await present(db, chatId, now));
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

interface Tap {
  id: string;
  data: string;
  chatId: string;
  messageId: number | null;
  buttons: Buttons | null;
  who: { id: string; name: string };
}

/** Whether the person has the game after this tap. Null when the game is no longer known. */
async function mark(db: Db, tap: Tap, giveawayId: number, have: boolean | "other", now: Date): Promise<boolean | null> {
  const [g] = await db.select().from(giveaways).where(eq(giveaways.id, giveawayId));
  if (!g) return null;
  const known = await personOf(db, tap.chatId);
  const had = (await whoHas(db, known === null ? [] : [known], [g]))(known, g);
  const wanted = have === "other" ? !had : have;
  if (wanted) {
    const person = await personFor(db, { kind: "telegram", subject: tap.chatId, label: tap.who.name }, now);
    await linkChats(db, person.id);
    await addGames(db, person.id, [{ giveaway: g, at: now }]);
  } else if (known !== null) await dropGames(db, known, [gameKey(g)]);
  return wanted;
}

async function onButton(deps: BotDeps, tap: Tap): Promise<void> {
  const { db, telegram, now } = deps;
  const { data } = tap;
  const answer = (text?: string) => talk(telegram, "answerCallbackQuery", { callback_query_id: tap.id, ...(text ? { text } : {}) });
  const edit = (method: string, body: Record<string, unknown>) =>
    tap.messageId === null ? undefined : talk(telegram, method, { chat_id: tap.chatId, message_id: tap.messageId, ...body });

  const signedIn = await answerWho(db, data, tap.who, now);
  if (signedIn) {
    await edit("editMessageText", { text: signedIn });
    return answer();
  }

  const sub = await present(db, tap.chatId, now);
  if (data === "now" || data === "epic" || data === "mine") {
    await answer();
    if (data === "now") return sendNow(deps, tap.chatId);
    return data === "epic" ? sendEpic(deps, tap.chatId) : sendChecklist(deps, sub);
  }

  const [, act, game] = data.match(/^(have|drop|tick):(\d{1,9})$/) ?? [];
  if (act) {
    const have = await mark(db, tap, Number(game), act === "tick" ? "other" : act === "have", now);
    if (have === null) return answer("This giveaway is too old for me.");
    if (act === "tick") {
      const { text, reply_markup } = await checklist(db, sub, now);
      await edit("editMessageText", { text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup });
    } else if (tap.buttons) {
      const rows = tap.buttons.map((row) => row.map((button) => (button.callback_data === data ? haveButton(Number(game), have) : button)));
      await edit("editMessageReplyMarkup", { reply_markup: { inline_keyboard: rows } });
    }
    return answer(have ? "Saved. You will not hear about it again." : "Taken off your list.");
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
  await edit("editMessageReplyMarkup", { reply_markup: panelMarkup(await updateSubscriber(db, sub.id, set)) });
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
    const { from, message: under } = query;
    return onButton(deps, {
      id: query.id,
      data: query.data ?? "",
      chatId: String(under?.chat.id ?? from.id),
      messageId: under?.message_id ?? null,
      buttons: under?.reply_markup?.inline_keyboard ?? null,
      who: { id: String(from.id), name: from.username ? `@${from.username}` : (from.first_name ?? "Telegram") },
    });
  }
  if (message && message.chat.type === "private" && message.text !== undefined) {
    return onCommand(deps, String(message.chat.id), message.text);
  }
}
