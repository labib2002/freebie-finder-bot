import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as giveawaysJson } from "../src/app/api/giveaways/route.ts";
import { GET as where } from "../src/app/api/where/route.ts";
import { GET as calendar } from "../src/app/calendar.ics/route.ts";
import { GET as orderLink } from "../src/app/epic/route.ts";
import { GET as feed } from "../src/app/feed.xml/route.ts";
import { config } from "../src/config.ts";
import { writeState } from "../src/db/queries.ts";
import { type NewGiveaway, giveaways, passes } from "../src/db/schema.ts";
import type { EpicOffer } from "../src/engine/types.ts";
import { isSlug } from "../src/site/slug.ts";
import { quietReport, testDb } from "./helpers.ts";

const HOUR = 3600_000;
const soon = (hours: number) => new Date(Date.now() + hours * HOUR);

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
    endsAt: soon(30),
    endsExact: true,
    priceCents: 1999,
    tier: "big",
    firstSeenAt: soon(-5),
    lastSeenAt: soon(-1),
    ...overrides,
  };
}

const PC: EpicOffer = { namespace: "7dee3ddeac7d427eb35def472be64d9c", id: "b1f88c2f7d114879838a3e79d1d6f163", platform: "windows" };
const ANDROID: EpicOffer = { namespace: "a".repeat(32), id: "b".repeat(32), platform: "android" };
const IPHONE: EpicOffer = { namespace: "a".repeat(32), id: "c".repeat(32), platform: "ios" };
const order = (o: EpicOffer) => `https://store.epicgames.com/purchase?offers=1-${o.namespace}-${o.id}`;

const CACHE = "public, s-maxage=300, stale-while-revalidate=3600";
const TRICKY = `Tom & "Jerry's" <Escape>, Part 1; the "long" edition with a title well past seventy five bytes ünïcödé`;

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
  await test.db.insert(giveaways).values([
    game("tricky", { title: TRICKY, url: "https://store.epicgames.com/p/tricky?a=1&b=2" }),
    game("no-end", { endsAt: null }),
    game("day-only", { endsExact: false }),
    game("prime-one", { store: "prime", via: "GOG" }),
    game("gone", { endedAt: soon(-2) }),
  ]);
  await test.db.insert(passes).values({ trigger: "cron", startedAt: soon(-0.2), finishedAt: soon(-0.1), ok: true, report: quietReport });
  await writeState(
    test.db,
    "upcoming",
    [
      {
        source: "epic",
        title: "",
        mystery: true,
        store: "epic",
        device: "pc",
        startsAt: soon(40).toISOString(),
        endsAt: null,
        imageUrl: null,
        url: "https://store.epicgames.com/free-games",
      },
    ],
    new Date(),
  );
});

describe("the order button in messages", () => {
  const from = (country: string | null, cookie?: string) =>
    ({ ...(country ? { "x-vercel-ip-country": country } : {}), ...(cookie ? { cookie } : {}) }) as Record<string, string>;
  const open = async (query: string, headers: Record<string, string> = {}) => {
    const response = await orderLink(new Request(`https://site.test/epic${query}`, { headers }));
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    return response.headers.get("location");
  };
  const checkout = (...offers: EpicOffer[]) =>
    `https://store.epicgames.com/purchase?${offers.map((o) => `offers=1-${o.namespace}-${o.id}`).join("&")}`;
  const site = `${config.appUrl}/?store=epic#epic`;
  const SAUDI: EpicOffer = { ...PC, id: "d".repeat(32), notIn: ["RU", "SA"] };
  let q: string;

  beforeEach(async () => {
    const rows = await test.db
      .insert(giveaways)
      .values([
        game("deathloop", { offers: [PC] }),
        game("courier", { offers: [SAUDI] }),
        game("calico", { device: "mobile", offers: [IPHONE, ANDROID] }),
        game("over", { offers: [{ ...PC, id: "over" }], endsAt: soon(-1) }),
        game("closed", { offers: [{ ...PC, id: "closed" }], endedAt: soon(-1) }),
        game("elsewhere", { store: "gog", offers: [{ ...PC, id: "gog" }] }),
      ])
      .returning({ id: giveaways.id });
    q = `?g=${rows.map((row) => row.id).join(".")}`;
  });

  it("puts what is still free into one order", async () => {
    expect(await open(q)).toBe(checkout(PC, SAUDI, ANDROID));
    expect(await open(q, from("EG"))).toBe(checkout(PC, SAUDI, ANDROID));
  });

  it("leaves out what Epic does not sell in the reader's country, or in the one they chose", async () => {
    expect(await open(q, from("SA"))).toBe(checkout(PC, ANDROID));
    expect(await open(q, from("SA", "a=1; country=EG; b=2"))).toBe(checkout(PC, SAUDI, ANDROID));
    expect(await open(q, from("EG", "country=RU"))).toBe(checkout(PC, ANDROID));
  });

  it("leads to the site when nothing is left to order", async () => {
    for (const query of ["", "?g=", "?g=999999", "?g=abc.1e3.-4", `?g=${"9".repeat(30)}`]) expect(await open(query)).toBe(site);
    const [courier] = await test.db.select().from(giveaways).where(eq(giveaways.slug, "courier"));
    expect(await open(`?g=${courier.id}`, from("SA"))).toBe(site);
    expect(await open(`?g=${courier.id}.${courier.id}`, from("EG"))).toBe(checkout(SAUDI));
  });

  it("tells the site which country it sees, and believes only two letters", async () => {
    const seen = async (headers: Record<string, string>) => (await where(new Request("https://site.test/api/where", { headers })).json()).country;
    expect(await seen(from("SA"))).toBe("SA");
    expect(await seen(from("SA", "country=EG"))).toBe("EG");
    expect(await seen(from(null, "mycountry=EG; country=<b>"))).toBeNull();
    expect(await seen(from("sa1"))).toBeNull();
  });
});

describe("rss", () => {
  it("lists live giveaways with stable guids and escaped text", async () => {
    const response = await feed();
    expect(response.headers.get("content-type")).toContain("application/rss+xml");
    expect(response.headers.get("cache-control")).toBe(CACHE);
    const body = await response.text();
    expect(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(body.match(/<item>/g)).toHaveLength(4);
    expect(body).not.toContain("freebie-finder:gone");
    expect(body).toContain('<guid isPermaLink="false">freebie-finder:tricky</guid>');
    expect(body).toContain("Tom &amp; &quot;Jerry&apos;s&quot; &lt;Escape&gt;");
    expect(body).toContain("<link>https://store.epicgames.com/p/tricky?a=1&amp;b=2</link>");
    expect(body).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    expect(await (await feed()).text()).toContain('<guid isPermaLink="false">freebie-finder:tricky</guid>');
  });

  it("leads to the fastest way to claim", async () => {
    await test.db.insert(giveaways).values([
      game("deathloop", { offers: [PC], genres: ["Action", "RPG & more"] }),
      game("calico", { device: "mobile", platforms: ["android", "ios"], offers: [ANDROID, IPHONE] }),
      game("phone-only", { device: "mobile", platforms: ["android"], url: "https://store.epicgames.com/en-US/mobile" }),
      game("horn", {
        device: "mobile",
        platforms: ["android", "ios"],
        url: "https://store.epicgames.com/en-US/mobile",
        pages: [
          { platform: "android", slug: "horn-android-5df7e3" },
          { platform: "ios", slug: "horn-ios-30b5a4" },
        ],
      }),
    ]);
    const items = (await (await feed()).text()).split("<item>");
    const of = (slug: string) => items.find((i) => i.includes(`freebie-finder:${slug}<`))!;
    expect(of("deathloop")).toContain(`<link>${order(PC)}</link>`);
    expect(of("deathloop")).toContain("&lt;a href=&quot;https://store.epicgames.com/p/deathloop&quot;&gt;Store page&lt;/a&gt;");
    expect(of("deathloop")).toContain("<category>Action</category>\n<category>RPG &amp; more</category>");
    expect(of("calico")).toContain(`<link>${order(ANDROID)}</link>`);
    expect(of("calico")).toContain(`&quot;${order(IPHONE)}&quot;`);
    expect(of("phone-only")).toContain(`<link>${config.appUrl}/g/phone-only</link>`);
    expect(of("horn")).toContain("<link>https://store.epicgames.com/en-US/p/horn-android-5df7e3</link>");
    expect(of("horn")).toContain("&quot;https://store.epicgames.com/en-US/p/horn-ios-30b5a4&quot;");
  });

  it("writes only the day when the exact time is not known", async () => {
    const body = await (await feed()).text();
    const items = body.split("<item>");
    const dayOnly = items.find((i) => i.includes("freebie-finder:day-only"))!;
    const exact = items.find((i) => i.includes("freebie-finder:tricky"))!;
    expect(dayOnly).toMatch(/Ends (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}\.</);
    expect(exact).toMatch(/Ends [A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT\./);
  });
});

describe("calendar", () => {
  it("writes valid, folded and escaped events", async () => {
    const response = await calendar();
    expect(response.headers.get("content-type")).toContain("text/calendar");
    expect(response.headers.get("cache-control")).toBe(CACHE);
    const body = await response.text();
    expect(body.endsWith("\r\n")).toBe(true);
    expect(body.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    for (const line of body.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);

    const unfolded = body.replace(/\r\n /g, "");
    expect(unfolded.match(/BEGIN:VEVENT/g)).toHaveLength(4);
    expect(unfolded).toContain(
      `SUMMARY:Last chance: Tom & "Jerry's" <Escape>\\, Part 1\\; the "long" edition with a title well past seventy five bytes ünïcödé is free on Epic Games`,
    );
    expect(unfolded).toContain("A mystery game becomes free on Epic Games");
    expect(unfolded).not.toContain("UID:no-end@");
    expect(unfolded).toMatch(/UID:day-only@[^\r]+\r\nDTSTAMP:\d{8}T\d{6}Z\r\nDTSTART;VALUE=DATE:\d{8}\r\nDTEND;VALUE=DATE:\d{8}/);

    const tricky = unfolded.split("BEGIN:VEVENT").find((e) => e.includes("UID:tricky@"))!;
    const start = tricky.match(/DTSTART:(\d{8}T\d{6}Z)/)![1];
    const end = tricky.match(/DTEND:(\d{8}T\d{6}Z)/)![1];
    const parse = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
    expect(parse(end) - parse(start)).toBe(HOUR);
  });
});

describe("json api", () => {
  it("answers any origin with live, prime, upcoming and the last check", async () => {
    const response = await giveawaysJson();
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe(CACHE);
    const data = await response.json();
    expect(data.live.map((g: { slug: string }) => g.slug).sort()).toEqual(["day-only", "no-end", "tricky"]);
    expect(data.prime).toMatchObject([{ slug: "prime-one", via: "GOG" }]);
    expect(data.upcoming).toMatchObject([{ mystery: true, title: null, store: "epic" }]);
    expect(typeof data.lastCheckedAt).toBe("string");
  });

  it("tells what is known about a game and how to claim it", async () => {
    await test.db.insert(giveaways).values(
      game("deathloop", {
        offers: [PC],
        genres: ["Action"],
        developer: "Arkane Studios",
        released: "Sep 13, 2021",
        earlier: [{ from: "2025-06-05", to: "2025-06-12" }],
      }),
    );
    const { live } = await (await giveawaysJson()).json();
    expect(live.find((g: { slug: string }) => g.slug === "deathloop")).toMatchObject({
      claim: [{ url: order(PC) }, { url: "https://store.epicgames.com/p/deathloop" }],
      genres: ["Action"],
      developer: "Arkane Studios",
      released: "Sep 13, 2021",
      freeBefore: [{ from: "2025-06-05", to: "2025-06-12" }],
    });
    expect(live.find((g: { slug: string }) => g.slug === "tricky")).toMatchObject({ genres: [], developer: null, freeBefore: [] });
  });
});

describe("giveaway slugs", () => {
  it.each(["deathloop-epic", "deathloop-epic-2", "a-b-c-steam", "9-playstation-12", `${"a".repeat(60)}-gog`])("accepts %s", (slug) => {
    expect(isSlug(slug)).toBe(true);
  });

  it.each(["", "deathloop", "deathloop-nowhere", "Deathloop-epic", "dead loop-epic", "deathloop-epic-", "-epic", `${"a".repeat(61)}-gog`, "x-epic-2-3", "../etc-epic"])(
    "refuses %s",
    (slug) => {
      expect(isSlug(slug)).toBe(false);
    },
  );
});
