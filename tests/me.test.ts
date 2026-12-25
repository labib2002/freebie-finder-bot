import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as forgetMe, GET as me } from "../src/app/api/me/route.ts";
import { POST as changeGames } from "../src/app/api/me/games/route.ts";
import { POST as signOut } from "../src/app/api/me/out/route.ts";
import { GET as askTelegram, POST as startTelegram } from "../src/app/api/me/telegram/route.ts";
import { GET as toSteam } from "../src/app/api/me/steam/route.ts";
import { GET as fromSteam } from "../src/app/api/me/steam/back/route.ts";
import { writeState } from "../src/db/queries.ts";
import { type NewGiveaway, claims, giveaways, logins, people, sessions } from "../src/db/schema.ts";
import type { Me, TelegramSignIn } from "../src/people/api.ts";
import { approveSignIn, openSignIn } from "../src/people/sign-in.ts";
import { openSession } from "../src/people/session.ts";
import { personFor } from "../src/people/people.ts";
import { at, testDb } from "./helpers.ts";

const SITE = "http://localhost";
const ID = "76561198000000042";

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
beforeEach(async () => {
  await test.reset();
  await writeState(test.db, "bot", { username: "FreebieBot", channelTitle: "Freebies", channelName: null, ownerChatId: null }, new Date());
});
afterEach(() => vi.unstubAllGlobals());

function game(slug: string): NewGiveaway {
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
    tier: "big",
    firstSeenAt: at("2026-12-20T00:00:00Z"),
    lastSeenAt: new Date(),
  };
}

/** A browser on this site: keeps its cookies and sends same-origin headers. */
function browser(headers: Record<string, string> = { "sec-fetch-site": "same-origin", origin: SITE }) {
  const jar = new Map<string, { value: string; path: string }>();
  const take = (response: Response) => {
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(";").map((part) => part.trim());
      const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
      const path = attributes.find((a) => a.startsWith("Path="))?.slice(5) ?? "/";
      if (attributes.includes("Max-Age=0")) jar.delete(name);
      else jar.set(name, { value, path });
    }
    return response;
  };
  const request = (path: string, method = "GET", body?: unknown) => {
    const cookie = [...jar].filter(([, c]) => path.startsWith(c.path)).map(([name, c]) => `${name}=${c.value}`).join("; ");
    return new Request(`${SITE}${path}`, {
      method,
      headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  };
  return { jar, take, request };
}

type Browser = ReturnType<typeof browser>;

async function telegramSignIn(b: Browser, subject = "555") {
  const started = b.take(await startTelegram(b.request("/api/me/telegram", "POST")));
  expect(started.status).toBe(200);
  const body = (await started.json()) as TelegramSignIn;
  const token = body.link.split("start=in_")[1];
  const signIn = await openSignIn(test.db, token, new Date());
  await approveSignIn(test.db, signIn!, { kind: "telegram", subject, label: "Ann" }, new Date());
  const answer = b.take(await askTelegram(b.request("/api/me/telegram")));
  expect(await answer.json()).toEqual({ state: "done" });
  return body;
}

const read = async (b: Browser) => (await b.take(await me(b.request("/api/me"))).json()) as Me;

describe("/api/me", () => {
  it("answers privately with nobody when signed out", async () => {
    const response = await me(browser().request("/api/me"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ person: null, owned: [] });
  });

  it("signs in through Telegram and keeps the browser secret on its own path", async () => {
    const b = browser();
    const started = b.take(await startTelegram(b.request("/api/me/telegram", "POST")));
    const body = (await started.json()) as TelegramSignIn;
    expect(body.link).toMatch(/^https:\/\/t\.me\/FreebieBot\?start=in_[A-Za-z0-9_-]{32}$/);
    const [asking] = started.headers.getSetCookie();
    expect(asking).toContain("Path=/api/me/telegram");
    expect(asking).toContain("HttpOnly");
    expect(asking).toContain("SameSite=Strict");
    expect(await (await askTelegram(b.request("/api/me/telegram"))).json()).toEqual({ state: "waiting" });

    const stranger = browser();
    stranger.jar.set("telegram-asking", { value: "made-up-secret", path: "/api/me/telegram" });
    const token = body.link.split("start=in_")[1];
    await approveSignIn(test.db, (await openSignIn(test.db, token, new Date()))!, { kind: "telegram", subject: "555", label: "Ann" }, new Date());
    expect(await (await askTelegram(stranger.request("/api/me/telegram"))).json()).toEqual({ state: "expired" });
    expect(stranger.jar.has("session")).toBe(false);

    const done = b.take(await askTelegram(b.request("/api/me/telegram")));
    expect(await done.json()).toEqual({ state: "done" });
    expect(done.headers.getSetCookie().find((c) => c.startsWith("session="))).toMatch(/HttpOnly; SameSite=Lax$/);
    expect(b.jar.has("telegram-asking")).toBe(false);
    expect((await read(b)).person).toEqual({ name: "Ann", ways: [{ kind: "telegram", label: "Ann" }] });
    expect(await (await askTelegram(b.request("/api/me/telegram"))).json()).toEqual({ state: "expired" });
  });

  it("answers 503 without a bot and 429 after twenty tries", async () => {
    const b = browser({ "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.7" });
    for (let i = 0; i < 20; i++) expect((await startTelegram(b.request("/api/me/telegram", "POST"))).status).toBe(200);
    expect((await startTelegram(b.request("/api/me/telegram", "POST"))).status).toBe(429);
    await test.reset();
    const response = await startTelegram(b.request("/api/me/telegram", "POST"));
    expect(response.status).toBe(503);
    expect(await response.json()).toHaveProperty("error");
  });

  it("refuses cross-site writes", async () => {
    const [stored] = await test.db.insert(giveaways).values(game("deathloop-epic")).returning();
    const b = browser();
    await telegramSignIn(b);
    const cookie = `session=${b.jar.get("session")!.value}`;
    const from = (headers: Record<string, string>) => browser({ ...headers, cookie });
    const change = { add: [{ slug: stored.slug, at: Date.now() }] };
    const tries: Record<string, string>[] = [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, {}];
    for (const headers of tries) {
      const other = from(headers);
      expect((await changeGames(other.request("/api/me/games", "POST", change))).status).toBe(403);
      expect((await forgetMe(other.request("/api/me", "DELETE"))).status).toBe(403);
      expect((await signOut(other.request("/api/me/out", "POST"))).status).toBe(403);
      expect((await startTelegram(other.request("/api/me/telegram", "POST"))).status).toBe(403);
    }
    expect(await test.db.select().from(claims)).toEqual([]);
    expect(await test.db.select().from(people)).toHaveLength(1);
  });

  it("keeps games through sign-out and sign-in, and stores nothing for strangers", async () => {
    const [deathloop, hades] = await test.db.insert(giveaways).values([game("deathloop-epic"), game("hades-epic")]).returning();
    const stranger = browser();
    const ignored = await changeGames(stranger.request("/api/me/games", "POST", { add: [{ slug: deathloop.slug, at: Date.now() }] }));
    expect(await ignored.json()).toEqual({ person: null, owned: [] });
    expect(await test.db.select().from(claims)).toEqual([]);

    const b = browser();
    await telegramSignIn(b);
    const added = await changeGames(
      b.request("/api/me/games", "POST", {
        add: [
          { slug: deathloop.slug, at: Date.UTC(2026, 0, 1) },
          { slug: hades.slug, at: Date.UTC(2000, 0, 1) },
          { slug: "nobody-knows-epic", at: Date.now() },
        ],
      }),
    );
    expect(added.headers.get("cache-control")).toBe("private, no-store");
    const owned = ((await added.json()) as Me).owned;
    expect(owned.map((o) => o.slug)).toEqual(["hades-epic", "deathloop-epic"]);
    expect(owned[1].at).toBe(Date.UTC(2026, 0, 1));

    expect(b.take(await signOut(b.request("/api/me/out", "POST"))).status).toBe(200);
    expect(await read(b)).toEqual({ person: null, owned: [] });
    await telegramSignIn(b);
    expect((await read(b)).owned.map((o) => o.slug)).toEqual(["hades-epic", "deathloop-epic"]);

    const dropped = await changeGames(b.request("/api/me/games", "POST", { drop: [owned[0].game] }));
    expect(((await dropped.json()) as Me).owned.map((o) => o.slug)).toEqual(["deathloop-epic"]);
  });

  it("refuses lists it cannot read", async () => {
    const b = browser();
    for (const body of ["{broken", { add: [{ slug: "Not A Slug", at: 1 }] }, { add: Array(501).fill({ slug: "x-epic", at: 1 }) }, { drop: "x" }]) {
      const response = await changeGames(b.request("/api/me/games", "POST", body));
      expect(response.status).toBe(400);
      expect(await response.json()).toHaveProperty("error");
    }
  });

  it("keeps whoever comes back signed in, with the same key", async () => {
    const person = await personFor(test.db, { kind: "telegram", subject: "1", label: "Ann" }, new Date());
    const old = await openSession(test.db, person.id, new Date(Date.now() - 31 * 86_400_000));
    const b = browser();
    b.jar.set("session", { value: old.token, path: "/" });
    expect((await read(b)).person?.name).toBe("Ann");
    expect(b.jar.get("session")!.value).toBe(old.token);
    const [row, ...others] = await test.db.select().from(sessions);
    expect(others).toEqual([]);
    expect(row.expiresAt.getTime() - old.expiresAt.getTime()).toBeGreaterThanOrEqual(31 * 86_400_000 - 1000);
    const again = await me(b.request("/api/me"));
    expect(again.headers.getSetCookie()).toEqual([]);
  });

  it("forgets the person and removes the cookie", async () => {
    const b = browser();
    await telegramSignIn(b);
    const response = b.take(await forgetMe(b.request("/api/me", "DELETE")));
    expect(await response.json()).toEqual({ ok: true });
    expect(b.jar.has("session")).toBe(false);
    expect(await test.db.select().from(people)).toEqual([]);
    expect(await test.db.select().from(sessions)).toEqual([]);
  });
});

/** Stands in for Steam: confirms only answers it signed itself, and each one once. */
function fakeSteam() {
  const issued = new Set<string>();
  const used = new Set<string>();
  let serial = 0;
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("?xml=1")) return new Response("<profile><steamID><![CDATA[Gabe]]></steamID></profile>");
    const params = new URLSearchParams(String(init?.body));
    const key = `${params.get("openid.sig")}|${params.get("openid.claimed_id")}|${params.get("openid.return_to")}`;
    const valid = issued.has(key) && !used.has(key);
    used.add(key);
    return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${valid}\n`);
  });
  const answer = (returnTo: string, id = ID) => {
    const claimed = `https://steamcommunity.com/openid/id/${id}`;
    const sig = `sig${++serial}`;
    issued.add(`${sig}|${claimed}|${returnTo}`);
    const back = new URL(returnTo);
    for (const [name, value] of Object.entries({
      "openid.ns": "http://specs.openid.net/auth/2.0",
      "openid.mode": "id_res",
      "openid.op_endpoint": "https://steamcommunity.com/openid/login",
      "openid.claimed_id": claimed,
      "openid.identity": claimed,
      "openid.return_to": returnTo,
      "openid.response_nonce": `${new Date().toISOString().slice(0, 19)}Z${serial}`,
      "openid.assoc_handle": "1234567890",
      "openid.signed": "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
      "openid.sig": sig,
    })) back.searchParams.set(name, value);
    return back;
  };
  return { fetchImpl, answer };
}

describe("steam sign-in", () => {
  async function goToSteam(b: Browser) {
    const response = b.take(await toSteam(b.request("/api/me/steam")));
    expect(response.status).toBe(302);
    const sent = new URL(response.headers.get("location")!);
    expect(sent.origin).toBe("https://steamcommunity.com");
    return sent.searchParams.get("openid.return_to")!;
  }
  const back = (b: Browser, url: URL) => fromSteam(b.request(url.pathname + url.search));

  it("signs in with a confirmed answer and refuses it a second time", async () => {
    const steam = fakeSteam();
    vi.stubGlobal("fetch", steam.fetchImpl);
    const b = browser({});
    const returnTo = await goToSteam(b);
    const [remembered] = (await toSteam(b.request("/api/me/steam"))).headers.getSetCookie();
    expect(remembered).toMatch(/^steam-state=.+; Path=\/api\/me\/steam; Max-Age=600; HttpOnly; SameSite=Lax$/);
    const answer = steam.answer(returnTo);
    const response = b.take(await back(b, answer));
    expect(response.headers.get("location")).toBe(`${SITE}/mine?in=steam`);
    expect(b.jar.has("session")).toBe(true);
    expect(await test.db.select().from(logins)).toMatchObject([{ kind: "steam", subject: ID, label: "Gabe" }]);

    const again = browser({});
    const replayed = await goToSteam(again);
    expect(replayed).not.toBe(returnTo);
    again.jar.set("steam-state", { value: new URL(returnTo).searchParams.get("state")!, path: "/api/me/steam" });
    const refused = again.take(await back(again, answer));
    expect(refused.headers.get("location")).toBe(`${SITE}/mine?problem=steam`);
    expect(again.jar.has("session")).toBe(false);
  });

  it("refuses answers for another browser, altered answers and forged ones", async () => {
    const steam = fakeSteam();
    vi.stubGlobal("fetch", steam.fetchImpl);
    const b = browser({});
    const returnTo = await goToSteam(b);

    const elsewhere = browser({});
    expect((await back(elsewhere, steam.answer(returnTo))).headers.get("location")).toBe(`${SITE}/mine?problem=steam`);

    const altered = steam.answer(returnTo);
    const other = "https://steamcommunity.com/openid/id/76561198000000099";
    altered.searchParams.set("openid.claimed_id", other);
    altered.searchParams.set("openid.identity", other);
    expect((await back(b, altered)).headers.get("location")).toBe(`${SITE}/mine?problem=steam`);

    const forged = steam.answer(returnTo);
    forged.searchParams.set("openid.op_endpoint", "https://evil.example/openid/login");
    expect((await back(b, forged)).headers.get("location")).toBe(`${SITE}/mine?problem=steam`);

    expect(await test.db.select().from(people)).toEqual([]);
    expect(await test.db.select().from(sessions)).toEqual([]);
  });

  it("adds Steam to the person who is signed in", async () => {
    const steam = fakeSteam();
    const b = browser();
    await telegramSignIn(b);
    vi.stubGlobal("fetch", steam.fetchImpl);
    const returnTo = await goToSteam(b);
    b.take(await back(b, steam.answer(returnTo)));
    expect((await read(b)).person?.ways.map((w) => w.kind)).toEqual(["telegram", "steam"]);
    expect(await test.db.select().from(people)).toHaveLength(1);
  });
});
