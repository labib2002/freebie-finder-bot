import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TELEGRAM_CHANNEL_ID = "@freebies";
  process.env.DISCORD_WEBHOOK_URL = "https://discord.com/api/webhooks/1/secret-hook";
});

import type { OutgoingMessage, Subscriber } from "../src/db/schema.ts";
import { createSend } from "../src/outlets/send.ts";
import { createTelegram } from "../src/outlets/telegram.ts";
import type { SendRequest } from "../src/outlets/types.ts";

const TOKEN = "123456:very-secret-token";

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
}

type Reply = { status?: number; json: unknown } | Error;

/** A fake fetch that answers from a script, one reply per call, and remembers every request. */
function fakeFetch(...replies: Reply[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: JSON.parse(String(init?.body ?? "{}")) });
    const reply = replies.shift() ?? { json: { ok: true, result: { message_id: 1 } } };
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.json), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { calls, fetchImpl, methods: () => calls.map((c) => c.url.split("/").pop()) };
}

const ok = (messageId: number): Reply => ({ json: { ok: true, result: { message_id: messageId } } });
const refuse = (code: number, description: string, retryAfter?: number): Reply => ({
  status: code,
  json: { ok: false, error_code: code, description, ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}) },
});

function setup(...replies: Reply[]) {
  const fake = fakeFetch(...replies);
  const send = createSend({ telegram: createTelegram(TOKEN, fake.fetchImpl), fetchImpl: fake.fetchImpl });
  return { ...fake, send };
}

const message = (overrides: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
  html: "<b>DEATHLOOP</b>\nFree to keep on Epic Games.",
  photo: "https://cdn1.epicgames.com/deathloop.jpg",
  button: { text: "Claim on Epic Games", url: "https://store.epicgames.com/p/deathloop" },
  silent: true,
  plain: { title: "DEATHLOOP is free", body: "Epic Games.", url: "https://store.epicgames.com/p/deathloop" },
  ...overrides,
});

const subscriber: Subscriber = {
  id: 7,
  kind: "telegram",
  address: "555",
  personId: null,
  pushKeys: null,
  level: "good",
  stores: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  pausedAt: null,
  goneAt: null,
};

const toChannel = (m: OutgoingMessage): SendRequest => ({ outlet: "channel", message: m, subscriber: null, ownerChatId: null });
const toSubscriber = (m: OutgoingMessage): SendRequest => ({ outlet: "sub:7", message: m, subscriber, ownerChatId: null });

describe("telegram sends", () => {
  it("posts a photo with caption, button and silence", async () => {
    const { send, calls } = setup(ok(41));
    expect(await send(toChannel(message()))).toEqual({ ok: true, messageId: "41", withPhoto: true });
    expect(calls[0].url).toBe(`https://api.telegram.org/bot${TOKEN}/sendPhoto`);
    expect(calls[0].body).toMatchObject({
      chat_id: "@freebies",
      photo: "https://cdn1.epicgames.com/deathloop.jpg",
      caption: "<b>DEATHLOOP</b>\nFree to keep on Epic Games.",
      parse_mode: "HTML",
      disable_notification: true,
      reply_markup: { inline_keyboard: [[{ text: "Claim on Epic Games", url: "https://store.epicgames.com/p/deathloop" }]] },
    });
  });

  it("puts further links below, and \"I have it\" only where it is personal", async () => {
    const full = message({
      button: { text: "Claim for Android", url: "https://a.io/1" },
      more: [
        { text: "Claim for iPhone", url: "https://a.io/2" },
        { text: "Store page", url: "https://a.io/3" },
      ],
      giveawayId: 12,
    });
    const links = [[{ text: "Claim for Android", url: "https://a.io/1" }], [{ text: "Claim for iPhone", url: "https://a.io/2" }, { text: "Store page", url: "https://a.io/3" }]];
    const { send, calls } = setup(ok(41), ok(42), ok(43));
    await send(toChannel(full));
    await send(toSubscriber(full));
    await send(toSubscriber(message({ button: null })));
    expect(calls[0].body.reply_markup).toEqual({ inline_keyboard: links });
    expect(calls[1].body.reply_markup).toEqual({ inline_keyboard: [...links, [{ text: "I have it", callback_data: "have:12" }]] });
    expect(calls[2].body.reply_markup).toBeUndefined();
  });

  it("hands email to the mail server, which is not set up here", async () => {
    const { send, calls } = setup();
    const outcome = await send({ ...toSubscriber(message()), subscriber: { ...subscriber, kind: "email", address: "a@example.com" } });
    expect(outcome).toEqual({ ok: false, error: "Email is not set up", permanent: true });
    expect(calls).toEqual([]);
  });

  it("sends text without link previews when there is no photo", async () => {
    const { send, calls, methods } = setup(ok(5));
    await send(toChannel(message({ photo: null, silent: false })));
    expect(methods()).toEqual(["sendMessage"]);
    expect(calls[0].body).toMatchObject({ text: expect.any(String), link_preview_options: { is_disabled: true }, disable_notification: false });
  });

  it("falls back to text when Telegram rejects the image", async () => {
    const { send, methods } = setup(refuse(400, "Bad Request: wrong type of the web page content"), ok(9));
    expect(await send(toChannel(message()))).toEqual({ ok: true, messageId: "9", withPhoto: false });
    expect(methods()).toEqual(["sendPhoto", "sendMessage"]);
  });

  it("does not retry as text for other bad requests", async () => {
    const { send, methods } = setup(refuse(400, "Bad Request: can't parse entities"));
    const outcome = await send(toChannel(message()));
    expect(outcome).toMatchObject({ ok: false, permanent: true });
    expect(methods()).toEqual(["sendPhoto"]);
  });

  it("passes on how long Telegram wants us to wait", async () => {
    const { send } = setup(refuse(429, "Too Many Requests: retry after 5", 5));
    const outcome = await send(toChannel(message()));
    expect(outcome).toMatchObject({ ok: false, retryAfterMs: 5000 });
    expect(outcome.ok === false && outcome.permanent).toBeFalsy();
  });

  it("marks a subscriber who blocked the bot as gone", async () => {
    const { send } = setup(refuse(403, "Forbidden: bot was blocked by the user"));
    expect(await send(toSubscriber(message({ photo: null })))).toMatchObject({ ok: false, gone: true, permanent: true });
  });

  it("does not call the channel gone on 403", async () => {
    const { send } = setup(refuse(403, "Forbidden: bot is not a member of the channel chat"));
    const outcome = await send(toChannel(message({ photo: null })));
    expect(outcome).toMatchObject({ ok: false, permanent: true });
    expect(outcome.ok === false && outcome.gone).toBeFalsy();
  });

  it("lets server errors and network errors be retried, without leaking the token", async () => {
    const server = await setup(refuse(502, "Bad Gateway")).send(toChannel(message({ photo: null })));
    expect(server).toMatchObject({ ok: false });
    expect(server.ok === false && server.permanent).toBeFalsy();

    const network = await setup(new Error(`connect failed for https://api.telegram.org/bot${TOKEN}/sendMessage`)).send(
      toChannel(message({ photo: null })),
    );
    expect(network.ok).toBe(false);
    expect(network.ok === false && network.permanent).toBeFalsy();
    expect(JSON.stringify(network)).not.toContain(TOKEN);
  });

  it("edits a caption and treats an unchanged message as done", async () => {
    const { send, calls, methods } = setup(refuse(400, "Bad Request: message is not modified: specified new message content is exactly the same"));
    const outcome = await send(toChannel(message({ photo: null, editMessageId: "41", editHasPhoto: true })));
    expect(outcome).toEqual({ ok: true, messageId: "41" });
    expect(methods()).toEqual(["editMessageCaption"]);
    expect(calls[0].body).toMatchObject({ message_id: 41, caption: expect.any(String) });
  });

  it("edits text messages and gives up when the message is gone", async () => {
    const { send, methods } = setup(refuse(400, "Bad Request: message to edit not found"));
    const outcome = await send(toChannel(message({ photo: null, editMessageId: "41", editHasPhoto: false })));
    expect(outcome).toMatchObject({ ok: false, permanent: true });
    expect(methods()).toEqual(["editMessageText"]);
  });

  it("refuses outlets it cannot reach without throwing", async () => {
    const { send } = setup();
    expect(await send({ outlet: "owner", message: message(), subscriber: null, ownerChatId: null })).toMatchObject({ ok: false, permanent: true });
    expect(await send({ outlet: "sub:8", message: message(), subscriber: null, ownerChatId: null })).toMatchObject({ ok: false, permanent: true });
    const none = createSend({ telegram: null });
    expect(await none(toChannel(message()))).toMatchObject({ ok: false, permanent: true });
  });

  it("never throws, even when fetch itself is broken", async () => {
    const send = createSend({
      telegram: {
        call: () => {
          throw new Error("boom");
        },
      },
    });
    expect(await send(toChannel(message()))).toMatchObject({ ok: false, error: "boom" });
  });
});

describe("discord", () => {
  it("posts an embed and waits for the id", async () => {
    const { send, calls } = setup({ json: { id: "999" } });
    const outcome = await send({ outlet: "discord", message: message(), subscriber: null, ownerChatId: null });
    expect(outcome).toEqual({ ok: true, messageId: "999" });
    expect(calls[0].url).toBe("https://discord.com/api/webhooks/1/secret-hook?wait=true");
    expect(calls[0].method).toBe("POST");
    const embed = (calls[0].body.embeds as Record<string, unknown>[])[0];
    expect(embed.description).toContain("**DEATHLOOP**");
    expect(embed.description).toContain("[Claim on Epic Games](https://store.epicgames.com/p/deathloop)");
    expect(embed.image).toEqual({ url: "https://cdn1.epicgames.com/deathloop.jpg" });
  });

  it("edits the earlier message", async () => {
    const { send, calls } = setup({ json: { id: "999" } });
    await send({ outlet: "discord", message: message({ editMessageId: "999", photo: null }), subscriber: null, ownerChatId: null });
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toBe("https://discord.com/api/webhooks/1/secret-hook/messages/999");
  });

  it("waits when Discord says so and never shows the webhook address", async () => {
    const { send } = setup({ status: 429, json: { retry_after: 1.5 } });
    const outcome = await send({ outlet: "discord", message: message(), subscriber: null, ownerChatId: null });
    expect(outcome).toMatchObject({ ok: false, retryAfterMs: 1500 });
    expect(JSON.stringify(outcome)).not.toContain("secret-hook");
  });
});
