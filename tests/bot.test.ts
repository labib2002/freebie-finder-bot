import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TELEGRAM_BOT_TOKEN = "123456:bot-token";
});

import { eq } from "drizzle-orm";
import { POST } from "../src/app/api/telegram/route.ts";
import { COMMANDS_LINE, LAST_STORE_TEXT, STOPPED_TEXT, handleUpdate } from "../src/bot/handle.ts";
import { ensureBot, webhookSecret } from "../src/bot/setup.ts";
import { config } from "../src/config.ts";
import { type NewGiveaway, giveaways, people, passes, signIns, sourceHealth, subscribers } from "../src/db/schema.ts";
import { DEFAULT_STORES, STORES } from "../src/engine/types.ts";
import { createTelegram } from "../src/outlets/telegram.ts";
import { ownedBy } from "../src/people/games.ts";
import { personFor } from "../src/people/people.ts";
import { collectSignIn, startSignIn } from "../src/people/sign-in.ts";
import { at, quietReport, testDb } from "./helpers.ts";

const now = at("2026-12-25T20:00:00Z");
const CHAT = 555;

interface Call {
  method: string;
  body: Record<string, unknown>;
}

function fakeTelegram() {
  const calls: Call[] = [];
  let failing = false;
  let id = 100;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = String(input).split("/").pop()!;
    calls.push({ method, body: JSON.parse(String(init?.body ?? "{}")) });
    if (failing) return new Response(JSON.stringify({ ok: false, error_code: 500, description: "Internal Server Error" }), { status: 500 });
    return new Response(JSON.stringify({ ok: true, result: { message_id: ++id } }));
  }) as typeof fetch;
  return {
    calls,
    telegram: createTelegram("123456:bot-token", fetchImpl),
    fail: () => void (failing = true),
    last: (method: string) => calls.filter((c) => c.method === method).at(-1),
    clear: () => void (calls.length = 0),
  };
}

type Button = { text: string; callback_data: string; url?: string };
const rows = (call: Call | undefined) => (call?.body.reply_markup as { inline_keyboard: Button[][] }).inline_keyboard;
const keyboard = (call: Call | undefined) =>
  ((call?.body.reply_markup as { inline_keyboard: Button[][] }).inline_keyboard ?? []).map((row) => row.map((b) => b.text));

const text = (value: string) => ({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: CHAT, type: "private" }, text: value } });
const press = (data: string, under?: Button[][], from: object = {}) => ({
  update_id: 2,
  callback_query: {
    id: `cb-${data}`,
    from: { id: CHAT, is_bot: false, first_name: "A", ...from },
    data,
    message: {
      message_id: 900,
      date: 0,
      chat: { id: CHAT, type: "private" },
      ...(under ? { reply_markup: { inline_keyboard: under } } : {}),
    },
  },
});

function game(slug: string, overrides: Partial<NewGiveaway> = {}): NewGiveaway {
  return {
    slug,
    store: "epic",
    device: "pc",
    title: slug,
    titleKey: slug,
    platforms: ["windows"],
    url: `https://store.epicgames.com/p/${slug}`,
    official: true,
    sources: ["epic"],
    endsAt: at("2026-12-26T16:00:00Z"),
    endsExact: true,
    priceCents: 1999,
    tier: "big",
    firstSeenAt: at("2026-12-20T00:00:00Z"),
    lastSeenAt: now,
    ...overrides,
  };
}

let test: Awaited<ReturnType<typeof testDb>>;
let tg: ReturnType<typeof fakeTelegram>;
const handle = (update: unknown) => handleUpdate(update, { db: test.db, telegram: tg.telegram, now });
const subscriber = async () => (await test.db.select().from(subscribers).where(eq(subscribers.address, String(CHAT))))[0];

beforeAll(async () => {
  test = await testDb();
});
afterAll(() => test.close());
beforeEach(async () => {
  await test.reset();
  tg = fakeTelegram();
  await test.db.insert(giveaways).values([
    game("deathloop", { title: "DEATHLOOP", priceCents: 5999 }),
    game("calico", { title: 'Calico & "Friends"', store: "itch", tier: "small", url: "https://a.itch.io/calico" }),
    game("old", { endedAt: at("2026-12-20T00:00:00Z") }),
  ]);
});

describe("settings panel", () => {
  it("greets on /start, creates the subscriber and shows the panel", async () => {
    await handle(text("/start"));
    expect(await subscriber()).toMatchObject({ kind: "telegram", level: "good", stores: DEFAULT_STORES, pausedAt: null });
    const sent = tg.last("sendMessage")!;
    expect(sent.body.chat_id).toBe(String(CHAT));
    expect(sent.body.text).toBe(
      [
        "Hi. I tell you when a paid game becomes free to keep.",
        "Tap \u201cI have it\u201d under a game and I will not mention it again. /epic claims the free Epic games in one order.",
        "",
        "2 games are free right now. What do you want to hear about?",
      ].join("\n"),
    );
    expect(keyboard(sent)).toEqual([
      ["Big games only", "\u2713 Big and good", "Everything"],
      ["Epic Games: on", "Steam: on"],
      ["GOG: on", "Amazon Prime: off"],
      ["itch.io: on", "Other stores: on"],
      ["What is free now", "Pause alerts"],
    ]);
  });

  it("accepts /start with a payload or a bot name", async () => {
    await handle(text("/start from-site"));
    await handle(text("/start@FreebieBot"));
    expect(tg.calls.filter((c) => c.method === "sendMessage")).toHaveLength(2);
    expect(await test.db.select().from(subscribers)).toHaveLength(1);
  });

  it("saves every button, edits the same message and answers the callback", async () => {
    await handle(text("/start"));

    tg.clear();
    await handle(press("level:big"));
    expect((await subscriber()).level).toBe("big");
    expect(tg.calls.map((c) => c.method)).toEqual(["editMessageReplyMarkup", "answerCallbackQuery"]);
    expect(tg.calls[0].body).toMatchObject({ chat_id: String(CHAT), message_id: 900 });
    expect(keyboard(tg.calls[0])[0]).toEqual(["\u2713 Big games only", "Big and good", "Everything"]);
    expect(tg.calls[1].body.callback_query_id).toBe("cb-level:big");

    await handle(press("store:prime"));
    expect((await subscriber()).stores).toBeNull();

    await handle(press("store:steam"));
    expect((await subscriber()).stores).toEqual(STORES.filter((s) => s !== "steam"));
    expect(keyboard(tg.last("editMessageReplyMarkup"))[1]).toEqual(["Epic Games: on", "Steam: off"]);

    await handle(press("store:steam"));
    expect((await subscriber()).stores).toBeNull();

    await handle(press("store:other"));
    expect((await subscriber()).stores).toEqual(["epic", "steam", "gog", "prime", "itch"]);
    expect(keyboard(tg.last("editMessageReplyMarkup"))[3]).toEqual(["itch.io: on", "Other stores: off"]);

    for (const store of ["epic", "steam", "gog", "prime"]) await handle(press(`store:${store}`));
    expect((await subscriber()).stores).toEqual(["itch"]);

    tg.clear();
    await handle(press("store:itch"));
    expect((await subscriber()).stores).toEqual(["itch"]);
    expect(tg.calls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
    expect(tg.calls[0].body.text).toBe(LAST_STORE_TEXT);

    await handle(press("pause"));
    expect((await subscriber()).pausedAt).toEqual(now);
    expect(keyboard(tg.last("editMessageReplyMarkup"))[4]).toEqual(["What is free now", "Resume alerts"]);

    await handle(press("resume"));
    expect((await subscriber()).pausedAt).toBeNull();
    expect(keyboard(tg.last("editMessageReplyMarkup"))[4]).toEqual(["What is free now", "Pause alerts"]);
  });

  it("shows what is free from the button and from /now", async () => {
    await handle(press("now"));
    const sent = tg.last("sendMessage")!;
    expect(sent.body.text).toContain('<a href="https://store.epicgames.com/p/deathloop">DEATHLOOP</a> on Epic Games, normally $59.99');
    expect(sent.body.text).toContain("Calico &amp; &quot;Friends&quot;");
    expect(sent.body.text).not.toContain(">old<");
    expect(tg.last("answerCallbackQuery")).toBeDefined();

    tg.clear();
    await handle(text("/now"));
    expect(tg.last("sendMessage")!.body.text).toContain(`<a href="${config.appUrl}">All 2 free games</a>`);
  });

  it("opens the panel on /settings", async () => {
    await handle(text("/settings"));
    expect(tg.last("sendMessage")!.body.text).toBe("2 games are free right now. What do you want to hear about?");
    expect(keyboard(tg.last("sendMessage"))).toHaveLength(5);
  });
});

describe("games somebody has", () => {
  const claim = { text: "Claim on Epic Games", callback_data: "", url: "https://store.epicgames.com/x" };
  const mine = async () => {
    const [person] = await test.db.select().from(people);
    return person ? (await ownedBy(test.db, person.id)).map((o) => o.game) : [];
  };

  it("remembers a game from the button under an alert, and takes it back", async () => {
    await handle(text("/start"));
    tg.clear();
    const { callback_data: _, ...link } = claim;
    await handle(press("have:1", [[link as Button], [{ text: "I have it", callback_data: "have:1" }]]));
    expect(await mine()).toEqual(["epic:pc:deathloop"]);
    expect((await subscriber()).personId).toBe(1);
    expect(tg.last("editMessageReplyMarkup")!.body).toMatchObject({
      message_id: 900,
      reply_markup: { inline_keyboard: [[link], [{ text: "\u2713 You have it", callback_data: "drop:1" }]] },
    });
    expect(tg.last("answerCallbackQuery")!.body.text).toBe("Saved. You will not hear about it again.");

    await handle(press("drop:1", [[{ text: "\u2713 You have it", callback_data: "drop:1" }]]));
    expect(await mine()).toEqual([]);
    expect(rows(tg.last("editMessageReplyMarkup"))).toEqual([[{ text: "I have it", callback_data: "have:1" }]]);

    await handle(press("have:1"));
    expect(await mine()).toEqual(["epic:pc:deathloop"]);
    await handle(press("have:999"));
    expect(tg.last("answerCallbackQuery")!.body.text).toBe("This giveaway is too old for me.");
  });

  it("lists the free games to tick off, and leaves the ticked ones out of the answers", async () => {
    await handle(text("/mine"));
    expect(tg.last("sendMessage")!.body.text).toMatch(/^Your list is empty\.\nTap the games you have\./);
    expect(keyboard(tg.last("sendMessage"))).toEqual([["DEATHLOOP (Epic Games)"], ['Calico & "Friends" (itch.io)']]);

    await handle(press("tick:1"));
    const edited = tg.last("editMessageText")!;
    expect(edited.body.text).toMatch(/^You have 1 game on your list, normally \$59\.99 together\./);
    expect(keyboard(edited)[0]).toEqual(["\u2713 DEATHLOOP (Epic Games)"]);

    await handle(text("/now"));
    const answer = String(tg.last("sendMessage")!.body.text);
    expect(answer).not.toContain("DEATHLOOP");
    expect(answer).toContain("1 more you already have, see /mine.");
    await handle(text("/epic"));
    expect(tg.last("sendMessage")!.body.text).toBe("You already have everything that is free on Epic Games right now.");

    await handle(press("tick:1"));
    expect(keyboard(tg.last("editMessageText"))[0]).toEqual(["DEATHLOOP (Epic Games)"]);
    expect(await mine()).toEqual([]);
  });

  it("shows only the stores somebody follows in the list", async () => {
    await handle(text("/start"));
    await handle(press("store:itch"));
    await handle(text("/mine"));
    expect(keyboard(tg.last("sendMessage"))).toEqual([["DEATHLOOP (Epic Games)"]]);
  });

  it("puts the Epic games somebody still needs into one order", async () => {
    const offers = (id: string) => [{ namespace: `ns${id}`, id, platform: "windows" as const }];
    await test.db.update(giveaways).set({ offers: offers("one") }).where(eq(giveaways.slug, "deathloop"));
    await test.db.insert(giveaways).values([
      game("second", { title: "Second", offers: offers("two") }),
      game("third", { title: "Third", offers: offers("three") }),
    ]);
    await handle(text("/epic"));
    expect(rows(tg.last("sendMessage"))).toEqual([
      [{ text: "Claim all 3 at once", url: "https://store.epicgames.com/purchase?offers=1-nsone-one&offers=1-nstwo-two&offers=1-nsthree-three" }],
      [{ text: "I already have some of these", callback_data: "mine" }],
    ]);
    await handle(press("mine"));
    expect(keyboard(tg.last("sendMessage")).at(-1)).toEqual(["Claim the rest on Epic Games"]);
    await handle(press("tick:4"));
    await handle(press("epic"));
    expect(rows(tg.last("sendMessage"))[0]).toEqual([
      { text: "Claim all 2 at once", url: "https://store.epicgames.com/purchase?offers=1-nsone-one&offers=1-nsthree-three" },
    ]);
  });
});

describe("signing in on the site", () => {
  const ask = (kind: { joins: number | null } = { joins: null }) => startSignIn(test.db, { kind: "telegram", ...kind }, now);
  const choices = () => rows(tg.last("sendMessage"));

  it("signs in whoever taps the number from the site, without turning on alerts", async () => {
    const started = await ask();
    await handle(text(`/start in_${started.token}`));
    const [numbers, [no]] = choices();
    expect(numbers.map((b) => b.text)).toHaveLength(3);
    expect(numbers.map((b) => Number(b.text))).toEqual([...numbers.map((b) => Number(b.text))].sort((a, b) => a - b));
    expect(no.text).toBe("It was not me");
    for (const button of [...numbers, no]) expect(Buffer.byteLength(button.callback_data)).toBeLessThanOrEqual(64);
    expect((await collectSignIn(test.db, started.browser, now)).state).toBe("waiting");

    const right = numbers.find((b) => b.text === String(started.number))!;
    await handle(press(right.callback_data, undefined, { username: "sam" }));
    expect(tg.last("editMessageText")!.body.text).toMatch(/^You are signed in\./);
    expect(await collectSignIn(test.db, started.browser, now)).toEqual({ state: "done", personId: 1 });
    expect((await test.db.select().from(people))[0].name).toBe("@sam");
    expect(await subscriber()).toBeUndefined();

    await handle(press(right.callback_data));
    expect(tg.last("editMessageText")!.body.text).toBe("This sign-in is no longer open. Start again on the site.");

    await handle(text("/start"));
    expect((await subscriber()).personId).toBe(1);
  });

  it("refuses a wrong number and a no", async () => {
    for (const pick of ["wrong", "no"]) {
      const started = await ask();
      await handle(text(`/start in_${started.token}`));
      const [numbers, [no]] = choices();
      await handle(press(pick === "no" ? no.callback_data : numbers.find((b) => b.text !== String(started.number))!.callback_data));
      expect(tg.last("editMessageText")!.body.text).toMatch(pick === "no" ? /^Nobody was signed in\./ : /^That is not the number/);
      expect((await collectSignIn(test.db, started.browser, now)).state).toBe("refused");
    }
    expect(await test.db.select().from(people)).toEqual([]);
  });

  it("does not take an answer from somebody who never opened the link", async () => {
    const started = await ask();
    const [row] = await test.db.select().from(signIns);
    await handle(press(`in:${row.id}:${started.number}:${"x".repeat(20)}`));
    expect(tg.last("editMessageText")!.body.text).toBe("This sign-in is no longer open. Start again on the site.");
    expect((await collectSignIn(test.db, started.browser, now)).state).toBe("waiting");
  });

  it("answers an old link, and says when an account is only being connected", async () => {
    await handle(text(`/start in_${"a".repeat(32)}`));
    expect(tg.last("sendMessage")!.body.text).toBe("This sign-in is no longer open. Start again on the site.");
    const known = await personFor(test.db, { kind: "steam", subject: "76561198000000001", label: "Sam" }, now);
    const started = await ask({ joins: known.id });
    await handle(text(`/start in_${started.token}`));
    expect(tg.last("sendMessage")!.body.text).toMatch(/^Someone wants to connect this Telegram account/);
  });
});

describe("other commands", () => {
  it("pauses on /stop and comes back on /start", async () => {
    await handle(text("/start"));
    await handle(text("/stop"));
    expect((await subscriber()).pausedAt).toEqual(now);
    expect(tg.last("sendMessage")!.body.text).toBe(STOPPED_TEXT);
    await handle(text("/start"));
    expect((await subscriber()).pausedAt).toBeNull();
  });

  it("reports status", async () => {
    await test.db.insert(passes).values({ trigger: "cron", startedAt: at("2026-12-25T19:55:00Z"), finishedAt: at("2026-12-25T19:56:00Z"), ok: true, report: quietReport });
    await test.db.insert(sourceHealth).values([
      { source: "epic", ok: true },
      { source: "gog", ok: false },
    ]);
    await handle(text("/status"));
    expect(tg.last("sendMessage")!.body.text).toBe("Last checked 4 minutes ago. 1 of 2 sources are answering. Not answering: GOG.");

    await test.db.update(sourceHealth).set({ ok: true });
    await handle(text("/status"));
    expect(tg.last("sendMessage")!.body.text).toBe("Last checked 4 minutes ago. 2 of 2 sources are answering.");
  });

  it("lists the commands for anything else", async () => {
    await handle(text("hello there"));
    expect(tg.last("sendMessage")!.body.text).toBe(COMMANDS_LINE);
  });

  it("marks a subscriber gone when they block the bot", async () => {
    await handle(text("/start"));
    await handle({
      update_id: 3,
      my_chat_member: {
        chat: { id: CHAT, type: "private" },
        from: { id: CHAT },
        date: 0,
        old_chat_member: { status: "member", user: { id: 1 } },
        new_chat_member: { status: "kicked", user: { id: 1 } },
      },
    });
    expect((await subscriber()).goneAt).toEqual(now);
  });

  it("reaches people again after they unblock it, write to it or tap a button", async () => {
    const member = (status: string) => ({
      update_id: 5,
      my_chat_member: { chat: { id: CHAT, type: "private" }, new_chat_member: { status, user: { id: 1 } } },
    });
    for (const back of [member("member"), text("/settings"), press("level:all")]) {
      await handle(text("/start"));
      await handle(member("kicked"));
      expect((await subscriber()).goneAt).toEqual(now);
      await handle(back);
      expect((await subscriber()).goneAt).toBeNull();
    }
  });

  it("ignores what it does not know and survives Telegram failures", async () => {
    await handle({ update_id: 4, edited_message: { text: "/start" } });
    await handle("nonsense");
    await handle(null);
    expect(tg.calls).toEqual([]);

    tg.fail();
    await expect(handle(text("/start"))).resolves.toBeUndefined();
    await expect(handle(press("level:all"))).resolves.toBeUndefined();
    expect((await subscriber()).level).toBe("all");
  });
});

describe("webhook", () => {
  const post = (secret: string | null, body: string) =>
    POST(
      new Request("http://localhost/api/telegram", {
        method: "POST",
        headers: secret === null ? {} : { "x-telegram-bot-api-secret-token": secret },
        body,
      }),
    );

  it("derives the secret from the token", () => {
    expect(webhookSecret("123456:bot-token")).toMatch(/^[0-9a-f]{64}$/);
    expect(webhookSecret("123456:bot-token")).not.toBe(webhookSecret("123456:other"));
  });

  it("refuses requests without the right secret", async () => {
    expect((await post(null, "{}")).status).toBe(401);
    expect((await post("wrong", "{}")).status).toBe(401);
    expect((await post(webhookSecret("123456:other"), "{}")).status).toBe(401);
  });

  it("answers 200 even when the update cannot be handled", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await post(webhookSecret("123456:bot-token"), "{not json")).status).toBe(200);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
});

describe("setup", () => {
  it("does nothing where posting is not allowed", async () => {
    expect(config.mayPost).toBe(false);
    expect(await ensureBot(test.db, tg.telegram, now)).toBeNull();
    expect(tg.calls).toEqual([]);
  });
});
