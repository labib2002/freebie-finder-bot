import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { type NewGiveaway, claims, giveaways, logins, people, sessions, signIns, subscribers } from "../src/db/schema.ts";
import { addGames, dropGames, ownedBy, whoHas } from "../src/people/games.ts";
import { forget, personFor } from "../src/people/people.ts";
import { approveSignIn, collectSignIn, openSignIn, refuseSignIn, signInById, startSignIn } from "../src/people/sign-in.ts";
import { openSession } from "../src/people/session.ts";
import { confirmSteam, steamLoginUrl, steamName } from "../src/people/steam.ts";
import { USER_AGENT } from "../src/engine/sources/http.ts";
import { at, testDb } from "./helpers.ts";

const now = at("2026-12-25T20:00:00Z");
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

let test: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  test = await testDb();
});
afterAll(() => test.close());
beforeEach(() => test.reset());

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
    tier: "big",
    firstSeenAt: at("2026-12-20T00:00:00Z"),
    lastSeenAt: now,
    ...overrides,
  };
}

const store = async (...list: NewGiveaway[]) => test.db.insert(giveaways).values(list).returning();
const tg = (subject: string, label: string | null = null) => ({ kind: "telegram" as const, subject, label });
const steam = (subject: string, label: string | null = null) => ({ kind: "steam" as const, subject, label });

describe("personFor", () => {
  it("creates a person once and refreshes the name from a new label", async () => {
    const first = await personFor(test.db, tg("1", "Ann"), now);
    expect(first.name).toBe("Ann");
    expect((await personFor(test.db, tg("1", null), now)).id).toBe(first.id);
    const renamed = await personFor(test.db, tg("1", "Annie"), now);
    expect(renamed).toMatchObject({ id: first.id, name: "Annie" });
    expect(await test.db.select().from(logins)).toMatchObject([{ label: "Annie" }]);
  });

  it("attaches a new login to the person who is signed in", async () => {
    const ann = await personFor(test.db, tg("1", "Ann"), now);
    const same = await personFor(test.db, steam("76561198000000001", "ann_s"), now, ann.id);
    expect(same.id).toBe(ann.id);
    expect(await test.db.select().from(people)).toHaveLength(1);
    expect(await test.db.select().from(logins)).toHaveLength(2);
  });

  it("does not fail or make two people when the same new login arrives twice at once", async () => {
    const [a, b] = await Promise.all([personFor(test.db, tg("9", "Z"), now), personFor(test.db, tg("9", "Z"), now)]);
    expect(a.id).toBe(b.id);
    expect(await test.db.select().from(people)).toHaveLength(1);
  });

  it("turns two people into one with all their games, sessions and alerts", async () => {
    const [deathloop, hades, celeste] = await store(game("deathloop-epic"), game("hades-epic"), game("celeste-epic"));
    const ann = await personFor(test.db, tg("1", "Ann"), now);
    const other = await personFor(test.db, steam("76561198000000001", "ann_s"), now);
    await addGames(test.db, ann.id, [
      { giveaway: deathloop, at: at("2026-12-10T00:00:00Z") },
      { giveaway: hades, at: at("2026-12-01T00:00:00Z") },
    ]);
    await addGames(test.db, other.id, [
      { giveaway: deathloop, at: at("2026-11-01T00:00:00Z") },
      { giveaway: celeste, at: at("2026-12-05T00:00:00Z") },
    ]);
    await openSession(test.db, other.id, now);
    await test.db.insert(subscribers).values({ kind: "push", address: "https://push.example/1", personId: other.id });

    const merged = await personFor(test.db, steam("76561198000000001", null), now, ann.id);
    expect(merged.id).toBe(ann.id);
    expect(await test.db.select().from(people)).toHaveLength(1);
    const owned = await ownedBy(test.db, ann.id);
    expect(owned.map((o) => [o.slug, new Date(o.at).toISOString()])).toEqual([
      ["celeste-epic", "2026-12-05T00:00:00.000Z"],
      ["hades-epic", "2026-12-01T00:00:00.000Z"],
      ["deathloop-epic", "2026-11-01T00:00:00.000Z"],
    ]);
    expect(await test.db.select().from(sessions)).toMatchObject([{ personId: ann.id }]);
    expect(await test.db.select().from(subscribers)).toMatchObject([{ personId: ann.id }]);
    expect((await test.db.select().from(logins)).every((l) => l.personId === ann.id)).toBe(true);
  });
});

describe("games", () => {
  it("knows a game given away again and drops it by its key", async () => {
    const [old] = await store(game("deathloop-epic", { titleKey: "deathloop", endedAt: at("2026-06-01T00:00:00Z") }));
    const [again] = await store(game("deathloop-epic-2", { titleKey: "deathloop" }));
    const ann = await personFor(test.db, tg("1"), now);
    await addGames(test.db, ann.id, [{ giveaway: old, at: at("2026-05-01T00:00:00Z") }]);
    const has = await whoHas(test.db, [ann.id], [again]);
    expect(has(ann.id, again)).toBe(true);
    expect(has(null, again)).toBe(false);
    expect(has(ann.id + 1, again)).toBe(false);
    await dropGames(test.db, ann.id, ["epic:pc:deathloop"]);
    expect(await ownedBy(test.db, ann.id)).toEqual([]);
  });
});

describe("sign-in", () => {
  it("hands out tokens Telegram accepts and stores only their hashes", async () => {
    const started = await startSignIn(test.db, { kind: "telegram", joins: null }, now);
    expect(started.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(started.browser).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(started.number).toBeGreaterThanOrEqual(10);
    expect(started.number).toBeLessThanOrEqual(99);
    expect(started.expiresAt).toEqual(later(10));
    const stored = JSON.stringify(await test.db.select().from(signIns));
    expect(stored).not.toContain(started.token);
    expect(stored).not.toContain(started.browser);
  });

  it("is approved once, collected once, and links the Telegram chat", async () => {
    await test.db.insert(subscribers).values({ kind: "telegram", address: "555" });
    const started = await startSignIn(test.db, { kind: "telegram", joins: null }, now);
    const signIn = await openSignIn(test.db, started.token, later(1));
    expect(signIn).not.toBeNull();
    const person = await approveSignIn(test.db, signIn!, tg("555", "Ann"), later(1));
    await expect(approveSignIn(test.db, signIn!, tg("777", "Bob"), later(1))).rejects.toThrow();
    expect(await test.db.select().from(people)).toHaveLength(1);
    expect(await openSignIn(test.db, started.token, later(1))).toBeNull();
    expect(await test.db.select().from(subscribers)).toMatchObject([{ personId: person.id }]);

    expect(await collectSignIn(test.db, "someone-elses-secret", later(2))).toEqual({ state: "expired" });
    expect(await collectSignIn(test.db, started.browser, later(2))).toEqual({ state: "done", personId: person.id });
    expect(await collectSignIn(test.db, started.browser, later(2))).toEqual({ state: "expired" });
  });

  it("cannot be approved after ten minutes", async () => {
    const started = await startSignIn(test.db, { kind: "telegram", joins: null }, now);
    const signIn = await signInById(test.db, (await openSignIn(test.db, started.token, now))!.id, now);
    expect(await openSignIn(test.db, started.token, later(10))).toBeNull();
    expect(await signInById(test.db, signIn!.id, later(11))).toBeNull();
    await expect(approveSignIn(test.db, signIn!, tg("1"), later(11))).rejects.toThrow();
    expect(await collectSignIn(test.db, started.browser, later(11))).toEqual({ state: "expired" });
    expect(await test.db.select().from(people)).toEqual([]);
  });

  it("tells the browser about a refusal and joins the person who asked", async () => {
    const refused = await startSignIn(test.db, { kind: "telegram", joins: null }, now);
    await refuseSignIn(test.db, (await openSignIn(test.db, refused.token, now))!.id);
    expect(await collectSignIn(test.db, refused.browser, now)).toEqual({ state: "refused" });

    const ann = await personFor(test.db, steam("76561198000000001", "ann_s"), now);
    const joining = await startSignIn(test.db, { kind: "telegram", joins: ann.id }, now);
    const person = await approveSignIn(test.db, (await openSignIn(test.db, joining.token, now))!, tg("5"), now);
    expect(person.id).toBe(ann.id);
    expect(await collectSignIn(test.db, joining.browser, now)).toEqual({ state: "done", personId: ann.id });
  });
});

describe("forget", () => {
  it("removes the person, their games and email alerts, and keeps other alerts", async () => {
    const [deathloop] = await store(game("deathloop-epic"));
    const ann = await personFor(test.db, tg("555", "Ann"), now);
    await addGames(test.db, ann.id, [{ giveaway: deathloop, at: now }]);
    await openSession(test.db, ann.id, now);
    await startSignIn(test.db, { kind: "telegram", joins: ann.id }, now);
    await test.db.insert(subscribers).values([
      { kind: "telegram", address: "555", personId: ann.id },
      { kind: "email", address: "ann@example.com", personId: ann.id },
      { kind: "push", address: "https://push.example/1", personId: ann.id },
    ]);
    await forget(test.db, ann.id);
    for (const table of [people, logins, sessions, claims, signIns]) expect(await test.db.select().from(table)).toEqual([]);
    const left = await test.db.select().from(subscribers);
    expect(left.map((s) => [s.kind, s.personId]).sort()).toEqual([["push", null], ["telegram", null]]);
    expect(await test.db.select().from(subscribers).where(eq(subscribers.kind, "email"))).toEqual([]);
  });
});

const ORIGIN = "https://freebies.example";
const RETURN = `${ORIGIN}/api/me/steam/back?state=abc`;
const ID = "76561198000000042";

/** Stands in for Steam: confirms only answers it signed itself, and each one once. */
function fakeSteam() {
  const issued = new Map<string, string>();
  const used = new Set<string>();
  const calls: { url: string; init?: RequestInit }[] = [];
  const fields = ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"];
  const fingerprint = (params: URLSearchParams) => fields.map((f) => params.get(`openid.${f}`)).join("|");
  let serial = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes("?xml=1")) return new Response("<profile><steamID><![CDATA[Gabe & Co]]></steamID></profile>");
    const params = new URLSearchParams(String(init?.body));
    const sig = params.get("openid.sig") ?? "";
    const valid = params.get("openid.mode") === "check_authentication" && issued.get(sig) === fingerprint(params) && !used.has(sig);
    used.add(sig);
    return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${valid}\n`);
  }) as typeof fetch;
  const answer = (returnTo: string, when: Date, id = ID) => {
    const claimed = `https://steamcommunity.com/openid/id/${id}`;
    const params = new URLSearchParams({
      "openid.ns": "http://specs.openid.net/auth/2.0",
      "openid.mode": "id_res",
      "openid.op_endpoint": "https://steamcommunity.com/openid/login",
      "openid.claimed_id": claimed,
      "openid.identity": claimed,
      "openid.return_to": returnTo,
      "openid.response_nonce": `${when.toISOString().slice(0, 19)}Z${++serial}abc`,
      "openid.assoc_handle": "1234567890",
      "openid.signed": "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
      "openid.sig": `sig${serial}`,
    });
    issued.set(`sig${serial}`, fingerprint(params));
    return params;
  };
  return { fetchImpl, answer, calls };
}

describe("steam", () => {
  it("asks Steam to pick the account and to come back to us", () => {
    const url = new URL(steamLoginUrl(ORIGIN, "abc"));
    expect(url.origin + url.pathname).toBe("https://steamcommunity.com/openid/login");
    expect(url.searchParams.get("openid.mode")).toBe("checkid_setup");
    expect(url.searchParams.get("openid.identity")).toBe("http://specs.openid.net/auth/2.0/identifier_select");
    expect(url.searchParams.get("openid.claimed_id")).toBe("http://specs.openid.net/auth/2.0/identifier_select");
    expect(url.searchParams.get("openid.return_to")).toBe(RETURN);
    expect(url.searchParams.get("openid.realm")).toBe(ORIGIN);
  });

  it("accepts a genuine answer once, after Steam confirms it", async () => {
    const steam = fakeSteam();
    const params = steam.answer(RETURN, now);
    expect(await confirmSteam(params, RETURN, later(1), steam.fetchImpl)).toBe(ID);
    const [call] = steam.calls;
    expect(call.init?.method).toBe("POST");
    expect(new Headers(call.init?.headers).get("user-agent")).toBe(USER_AGENT);
    expect(new URLSearchParams(String(call.init?.body)).get("openid.mode")).toBe("check_authentication");
    expect(await confirmSteam(params, RETURN, later(1), steam.fetchImpl)).toBeNull();
  });

  it("refuses forged and altered answers", async () => {
    const steam = fakeSteam();
    const altered = (change: (p: URLSearchParams) => void) => {
      const params = steam.answer(RETURN, now);
      change(params);
      return params;
    };
    const confirm = (params: URLSearchParams, when = later(1)) => confirmSteam(params, RETURN, when, steam.fetchImpl);
    const otherId = "https://steamcommunity.com/openid/id/76561198000000099";
    expect(await confirm(altered((p) => p.set("openid.claimed_id", otherId)))).toBeNull();
    expect(await confirm(altered((p) => (p.set("openid.claimed_id", otherId), p.set("openid.identity", otherId))))).toBeNull();
    expect(await confirm(altered((p) => p.set("openid.op_endpoint", "https://evil.example/openid/login")))).toBeNull();
    expect(await confirm(altered((p) => p.set("openid.return_to", `${ORIGIN}/api/me/steam/back?state=other`)))).toBeNull();
    expect(await confirm(altered((p) => p.set("openid.mode", "cancel")))).toBeNull();
    expect(await confirm(altered((p) => p.set("openid.signed", "signed,op_endpoint,claimed_id,identity,return_to")))).toBeNull();
    expect(await confirm(altered((p) => p.set("openid.claimed_id", "https://steamcommunity.com/openid/id/123")))).toBeNull();
    expect(await confirm(steam.answer(RETURN, now), later(11))).toBeNull();
    const forged = steam.answer(RETURN, now);
    forged.set("openid.sig", "made-up");
    expect(await confirm(forged)).toBeNull();
    const down = (async () => new Response("", { status: 502 })) as typeof fetch;
    expect(await confirmSteam(steam.answer(RETURN, now), RETURN, later(1), down)).toBeNull();
  });

  it("reads the public name and copes without one", async () => {
    expect(await steamName(ID, fakeSteam().fetchImpl)).toBe("Gabe & Co");
    const plain = (async () => new Response("<profile><steamID>Tom &amp; Jerry</steamID></profile>")) as typeof fetch;
    expect(await steamName(ID, plain)).toBe("Tom & Jerry");
    const broken = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await steamName(ID, broken)).toBeNull();
    expect(await steamName("not-an-id", plain)).toBeNull();
  });
});
