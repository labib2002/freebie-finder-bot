import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.VAPID_PUBLIC_KEY = "test-public-key";
  process.env.VAPID_PRIVATE_KEY = "test-private-key";
});

import { createECDH, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { WebPushError } from "web-push";
import { DELETE, POST } from "../src/app/api/push/route.ts";
import { config } from "../src/config.ts";
import { readState } from "../src/db/queries.ts";
import { type OutgoingMessage, type Subscriber, subscribers } from "../src/db/schema.ts";
import { PUSH_TTL_SECONDS, isPushEndpoint, sendPush, usableKeys } from "../src/outlets/push.ts";
import { DEFAULT_STORES } from "../src/engine/types.ts";
import { testDb } from "./helpers.ts";

const endpoint = "https://fcm.googleapis.com/fcm/send/abc123";

function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
}

const keys = browserKeys();
const otherKeys = browserKeys();

describe("usable push keys", () => {
  it("accepts real keys in base64url, padded and standard base64", () => {
    expect(usableKeys(keys)).toBe(true);
    const standard = {
      p256dh: Buffer.from(keys.p256dh, "base64url").toString("base64"),
      auth: Buffer.from(keys.auth, "base64url").toString("base64"),
    };
    expect(standard.auth.endsWith("=")).toBe(true);
    expect(usableKeys(standard)).toBe(true);
  });

  it.each([
    ["made up", { p256dh: "x", auth: "x" }],
    ["short auth", { p256dh: keys.p256dh, auth: randomBytes(8).toString("base64url") }],
    ["long auth", { p256dh: keys.p256dh, auth: randomBytes(32).toString("base64url") }],
    ["compressed point", { p256dh: Buffer.concat([Buffer.from([0x02]), randomBytes(32)]).toString("base64url"), auth: keys.auth }],
    ["wrong first byte", { p256dh: Buffer.concat([Buffer.from([0x05]), Buffer.from(keys.p256dh, "base64url").subarray(1)]).toString("base64url"), auth: keys.auth }],
    ["point off the curve", { p256dh: Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 1)]).toString("base64url"), auth: keys.auth }],
    ["not base64", { p256dh: `${keys.p256dh.slice(0, -1)}!`, auth: keys.auth }],
  ])("refuses %s", (_, value) => {
    expect(usableKeys(value)).toBe(false);
  });
});

describe("push address allowlist", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QF1",
    "https://eu.push.services.mozilla.com/abc",
    "https://api.push.apple.com/3/device/abc",
    "https://wns2-db5p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (url) => {
    expect(isPushEndpoint(url)).toBe(true);
  });

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://localhost/push",
    "https://127.0.0.1/push",
    "https://fcm.googleapis.com.evil.example/abc",
    "https://evilfcm.googleapis.com/abc",
    "https://fakepush.apple.com/abc",
    "https://notify.windows.com.evil.example/abc",
    "https://evilnotify.windows.com/abc",
    "https://.push.apple.com/abc",
    "https://fcm.googleapis.com:8443/abc",
    "https://user:pass@fcm.googleapis.com/abc",
    "ftp://fcm.googleapis.com/abc",
    "not a url",
    "",
  ])("refuses %s", (url) => {
    expect(isPushEndpoint(url)).toBe(false);
  });
});

const message: OutgoingMessage = {
  html: "<b>DEATHLOOP</b>",
  photo: null,
  button: null,
  silent: false,
  plain: { title: "DEATHLOOP is free", body: "Epic Games.", url: "https://store.epicgames.com/p/deathloop" },
};

const subscriber: Subscriber = {
  id: 3,
  kind: "push",
  address: endpoint,
  personId: null,
  pushKeys: keys,
  level: "big",
  stores: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  pausedAt: null,
  goneAt: null,
};

describe("sendPush", () => {
  it("sends title, body and url with a six hour lifetime", async () => {
    const notify = vi.fn(async () => ({ statusCode: 201, body: "", headers: {} }));
    expect(await sendPush(subscriber, message, notify)).toEqual({ ok: true, messageId: null });
    const [target, payload, options] = notify.mock.calls[0] as unknown as [unknown, string, { TTL: number }];
    expect(target).toEqual({ endpoint, keys });
    expect(JSON.parse(payload)).toEqual(message.plain);
    expect(options.TTL).toBe(6 * 3600);
    expect(PUSH_TTL_SECONDS).toBe(21600);
  });

  it.each([404, 410])("treats %i as gone", async (status) => {
    const notify = vi.fn(async () => {
      throw new WebPushError("Gone", status, {}, "", endpoint);
    });
    expect(await sendPush(subscriber, message, notify)).toMatchObject({ ok: false, gone: true });
  });

  it("retries server errors and network failures", async () => {
    const server = vi.fn(async () => {
      throw new WebPushError("Unavailable", 503, {}, "", endpoint);
    });
    const outcome = await sendPush(subscriber, message, server);
    expect(outcome.ok === false && (outcome.gone || outcome.permanent)).toBeFalsy();
    const offline = vi.fn(async () => {
      throw new Error("socket hang up");
    });
    expect((await sendPush(subscriber, message, offline)).ok).toBe(false);
  });

  it("retires a browser with unusable keys without calling the push service", async () => {
    const notify = vi.fn(async () => ({ statusCode: 201, body: "", headers: {} }));
    const outcome = await sendPush({ ...subscriber, pushKeys: { p256dh: "x", auth: "x" } }, message, notify);
    expect(outcome).toMatchObject({ ok: false, permanent: true, gone: true });
    expect(notify).not.toHaveBeenCalled();
  });

  it("keeps real network errors retryable", async () => {
    const offline = vi.fn(async () => {
      throw new Error("socket hang up");
    });
    const outcome = await sendPush(subscriber, message, offline);
    expect(outcome).toMatchObject({ ok: false });
    expect(outcome.ok === false && (outcome.gone || outcome.permanent)).toBeFalsy();
  });

  it("never calls an address outside the allowlist", async () => {
    const notify = vi.fn(async () => ({ statusCode: 201, body: "", headers: {} }));
    const outcome = await sendPush({ ...subscriber, address: "https://10.0.0.1/hook" }, message, notify);
    expect(outcome).toMatchObject({ ok: false, gone: true });
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("push route", () => {
  let test: Awaited<ReturnType<typeof testDb>>;
  const shared = globalThis as unknown as { freebieDb?: Promise<unknown> };

  beforeAll(async () => {
    test = await testDb();
    shared.freebieDb = Promise.resolve({ db: test.db, script: async () => {}, close: async () => {} });
  });
  afterAll(async () => {
    shared.freebieDb = undefined;
    await test.close();
  });
  beforeEach(() => test.reset());

  const request = (method: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/push", {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  const rows = () => test.db.select().from(subscribers).where(eq(subscribers.address, endpoint));
  const signUp = (address: string, headers: Record<string, string>) =>
    POST(request("POST", { endpoint: address, keys: browserKeys() }, headers));

  it("stores a subscription with the big level by default and updates it later", async () => {
    const first = await POST(request("POST", { endpoint, keys }));
    expect(first.status).toBe(200);
    expect(await rows()).toMatchObject([{ kind: "push", level: "big", pushKeys: keys }]);

    await test.db.update(subscribers).set({ goneAt: new Date() }).where(eq(subscribers.address, endpoint));
    await POST(request("POST", { endpoint, keys: otherKeys, level: "all" }));
    const [row] = await rows();
    expect(row).toMatchObject({ level: "all", pushKeys: otherKeys, goneAt: null });
  });

  it("refuses bad input, foreign addresses and unusable keys", async () => {
    expect((await POST(request("POST", "{broken"))).status).toBe(400);
    expect((await POST(request("POST", { endpoint, keys: { p256dh: keys.p256dh } }))).status).toBe(400);
    expect((await POST(request("POST", { endpoint, keys, level: "loud" }))).status).toBe(400);
    expect((await POST(request("POST", { endpoint: "http://localhost:5432/x", keys }))).status).toBe(400);
    expect((await POST(request("POST", { endpoint, keys: { p256dh: "x", auth: "x" } }))).status).toBe(400);
    expect((await POST(request("POST", { endpoint, keys: { p256dh: keys.p256dh, auth: "AAAA" } }))).status).toBe(400);
    expect(await test.db.select().from(subscribers)).toEqual([]);
  });

  it("lets one caller add ten new browsers an hour while others still get in", async () => {
    const a = { "x-real-ip": "203.0.113.7" };
    for (let i = 0; i < 10; i++) expect((await signUp(`${endpoint}-a${i}`, a)).status).toBe(200);
    const blocked = await signUp(`${endpoint}-a10`, a);
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "Too many new browsers right now. Try again in an hour." });
    expect((await signUp(`${endpoint}-b0`, { "x-real-ip": "198.51.100.4" })).status).toBe(200);
  });

  it("lets a stored browser refresh itself when its caller is over the limit", async () => {
    const a = { "x-real-ip": "203.0.113.7" };
    for (let i = 0; i < 10; i++) await signUp(`${endpoint}-a${i}`, a);
    expect((await signUp(`${endpoint}-a10`, a)).status).toBe(429);
    const again = await POST(request("POST", { endpoint: `${endpoint}-a3`, keys: otherKeys }, a));
    expect(again.status).toBe(200);
    const [row] = await test.db.select().from(subscribers).where(eq(subscribers.address, `${endpoint}-a3`));
    expect(row.pushKeys).toEqual(otherKeys);
  });

  it("reads the caller from x-forwarded-for and groups IPv6 by its first four groups", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await signUp(`${endpoint}-v${i}`, { "x-forwarded-for": `2001:db8:1:2::${i + 1}, 10.0.0.1` })).status).toBe(200);
    }
    expect((await signUp(`${endpoint}-v10`, { "x-forwarded-for": "2001:0db8:0001:0002:ffff::9" })).status).toBe(429);
    expect((await signUp(`${endpoint}-w0`, { "x-forwarded-for": "2001:db8:1:3::1" })).status).toBe(200);
  });

  it("never stores the caller's address and starts counting again each hour", async () => {
    await signUp(`${endpoint}-a0`, { "x-real-ip": "203.0.113.7" });
    const callers = await readState<{ hour: string; counts: Record<string, number> }>(test.db, "push-callers");
    expect(callers?.hour).toBe(new Date().toISOString().slice(0, 13));
    expect(Object.values(callers?.counts ?? {})).toEqual([1]);
    expect(JSON.stringify(callers)).not.toContain("203.0.113");
  });

  it("stops new browsers after a thousand in an hour but still lets stored ones refresh", async () => {
    await POST(request("POST", { endpoint, keys }));
    await test.db.insert(subscribers).values(
      Array.from({ length: 1000 }, (_, i) => ({
        kind: "push" as const,
        address: `${endpoint}-bulk${i}`,
        pushKeys: keys,
        level: "big" as const,
        stores: DEFAULT_STORES,
        createdAt: new Date(),
      })),
    );
    expect((await signUp(`${endpoint}-late`, { "x-real-ip": "192.0.2.1" })).status).toBe(429);
    expect((await POST(request("POST", { endpoint, keys: otherKeys }, { "x-real-ip": "192.0.2.1" }))).status).toBe(200);
  });

  it("removes a subscription", async () => {
    await POST(request("POST", { endpoint, keys }));
    expect((await DELETE(request("DELETE", { endpoint }))).status).toBe(200);
    expect(await rows()).toEqual([]);
  });

  it("answers 503 when push keys are missing", async () => {
    const pushConfig = config.push as { publicKey: string | null };
    const saved = pushConfig.publicKey;
    pushConfig.publicKey = null;
    try {
      expect((await POST(request("POST", { endpoint, keys }))).status).toBe(503);
    } finally {
      pushConfig.publicKey = saved;
    }
  });
});
