import { connection, migrate } from "../src/db/client.ts";
import { writeState } from "../src/db/queries.ts";
import { type NewGiveaway, giveaways, passes, sourceHealth, state } from "../src/db/schema.ts";
import { titleKey } from "../src/engine/identity.ts";
import type { Device, EpicOffer, EpicPage, Platform, SourceId, Span, Store, Tier, Upcoming } from "../src/engine/types.ts";
import type { BotIdentity } from "../src/outlets/types.ts";

if (process.env.DATABASE_URL) throw new Error("dev-seed only fills the local database. Unset DATABASE_URL.");

const now = new Date();
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);
const hours = (n: number) => minutes(n * 60);
const days = (n: number) => hours(n * 24);
/** End of a UTC day, for sources that only know the date. */
const endOfDay = (inDays: number) => {
  const d = days(inDays);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59));
};
const offer = (namespace: string, id: string, platform: EpicOffer["platform"] = "windows"): EpicOffer => ({ namespace, id, platform });
const gp = (file: string) => `https://www.gamerpower.com/offers/1b/${file}.jpg`;

interface Seed {
  title: string;
  store: Store;
  tier: Tier;
  price: number | null;
  image: string | null;
  url: string;
  ends: Date | null;
  exact?: boolean;
  started?: Date;
  device?: Device;
  platforms?: Platform[];
  sources?: SourceId[];
  official?: boolean;
  blurb?: string;
  rating?: [number, number];
  steamAppId?: number;
  via?: string;
  endedAt?: Date;
  offers?: EpicOffer[];
  pages?: EpicPage[];
  genres?: string[];
  developer?: string;
  released?: string;
  earlier?: Span[];
}

const seeds: Seed[] = [
  {
    title: "DEATHLOOP",
    store: "epic",
    tier: "big",
    price: 5999,
    image: "https://cdn1.epicgames.com/salesEvent/salesEvent/EGS_DEATHLOOP_ArkaneStudios_S1_2560x1440-bf6d342edbd2411ccf24e326852fca93",
    url: "https://store.epicgames.com/p/deathloop",
    ends: hours(20),
    exact: true,
    started: days(-6),
    sources: ["epic", "gamerpower"],
    official: true,
    blurb:
      "Two rival assassins are trapped in a time loop on the island of Blackreef, doomed to repeat the same day for eternity. Break the loop by eliminating eight key targets before the day resets.",
    rating: [76, 12278],
    steamAppId: 1252330,
    offers: [offer("7dee3ddeac7d427eb35def472be64d9c", "b1f88c2f7d114879838a3e79d1d6f163")],
    genres: ["Action"],
    developer: "Arkane Studios",
    released: "Sep 13, 2021",
    earlier: [{ from: "2025-06-05", to: "2025-06-12" }],
  },
  {
    title: "GigaBash",
    store: "stove",
    tier: "big",
    price: 2499,
    image: gp("69567c4ee0fa3"),
    url: "https://store.onstove.com/en/games/gigabash",
    ends: endOfDay(4),
    exact: false,
    sources: ["gamerpower"],
    blurb: "A kaiju brawler where giant monsters wreck whole cities while fighting each other.",
    rating: [89, 3402],
    genres: ["Action", "Indie"],
    developer: "Passion Republic Games",
    released: "Aug 4, 2022",
  },
  {
    title: "Memoria",
    store: "gog",
    tier: "big",
    price: 1999,
    image: "https://images.gog-statics.com/8cd8ee0340dc6ef06126ad97dadeb91206fde33fadc1371f26fe917c1e76d3e3.png",
    url: "https://www.gog.com/en/game/memoria",
    ends: hours(64),
    exact: true,
    started: days(-2),
    platforms: ["windows", "mac"],
    sources: ["gog", "gamerpower"],
    official: true,
    blurb: "A point and click adventure about a bird catcher and a princess, told across two timelines.",
    rating: [88, 2176],
    genres: ["Adventure"],
    developer: "Daedalic Entertainment",
    released: "Aug 29, 2013",
  },
  {
    title: "Courier of the Dead",
    store: "epic",
    tier: "good",
    price: 699,
    image: "https://cdn1.epicgames.com/spt-assets/d7fd6e5b2a3d47afb250e5ae7028105e/courier-of-the-dead-19k5w.png",
    url: "https://store.epicgames.com/p/courier-of-the-dead",
    ends: minutes(40),
    exact: true,
    started: days(-7),
    sources: ["epic", "gamerpower"],
    official: true,
    offers: [offer("0".repeat(31) + "1", "a".repeat(32))],
    genres: ["Action", "Indie"],
  },
  {
    title: "Calico",
    store: "epic",
    device: "mobile",
    tier: "good",
    price: 1199,
    image: gp("6b2d4400c38b7"),
    url: "https://store.epicgames.com/p/calico",
    ends: endOfDay(6),
    exact: false,
    platforms: ["android", "ios"],
    sources: ["egdata", "gamerpower"],
    official: true,
    offers: [offer("0".repeat(31) + "2", "b".repeat(32), "android"), offer("0".repeat(31) + "2", "c".repeat(32), "ios")],
    rating: [91, 3300],
    genres: ["Casual", "Simulation", "Indie"],
    developer: "Peachy Keen Games",
    released: "Mar 9, 2021",
    blurb: "A day in the life sim where you rebuild a cat cafe in a small town.",
  },
  {
    title: "Pocket Harbour",
    store: "epic",
    device: "mobile",
    tier: "good",
    price: 799,
    image: null,
    url: "https://store.epicgames.com/en-US/mobile",
    ends: endOfDay(4),
    exact: false,
    platforms: ["android", "ios"],
    sources: ["gamerpower"],
    pages: [
      { platform: "android", slug: "pocket-harbour-android-0a1b2c" },
      { platform: "ios", slug: "pocket-harbour-ios-3d4e5f" },
    ],
  },
  {
    title: "Paper Lighthouse",
    store: "epic",
    device: "mobile",
    tier: "good",
    price: 499,
    image: null,
    url: "https://store.epicgames.com/en-US/mobile",
    ends: endOfDay(6),
    exact: false,
    platforms: ["android"],
    sources: ["gamerpower"],
  },
  {
    title: "The Seven Enchantments",
    store: "epic",
    tier: "small",
    price: 999,
    image: null,
    url: "https://store.epicgames.com/p/the-seven-enchantments-c6d1b5",
    ends: endOfDay(4),
    exact: false,
    sources: ["egdata", "gamerpower"],
    offers: [offer("432a422aed9c40b687d07679771eb7ca", "bda730ac634349aca51c1e4f74a26d28")],
    rating: [50, 16],
    genres: ["Adventure", "Indie"],
    developer: "Revolt Entertainment",
    released: "Dec 6, 2025",
  },
  {
    title: "Last Room",
    store: "indiegala",
    tier: "good",
    price: 2999,
    image: gp("68f91bd81c328"),
    url: "https://freebies.indiegala.com/last-room",
    ends: null,
    sources: ["gamerpower"],
  },
  {
    title: "Dwarven Realms",
    store: "steam",
    tier: "good",
    price: 999,
    image: gp("6a59119a8eb8d"),
    url: "https://store.steampowered.com/app/1610890/Dwarven_Realms/",
    ends: days(9),
    exact: true,
    started: days(-1),
    sources: ["steam", "gamerpower"],
    official: true,
    rating: [71, 1840],
  },
  {
    title: "The Unbelievably Long Chronicles of a Lighthouse Keeper Who Never Sleeps: Definitive Collector's Edition",
    store: "gog",
    tier: "good",
    price: 1499,
    image: null,
    url: "https://www.gog.com/en/game/lighthouse_keeper",
    ends: hours(30),
    exact: true,
    sources: ["gamerpower"],
  },
  {
    title: "Madness Inside",
    store: "itch",
    tier: "good",
    price: 699,
    image: gp("67c76007697b3"),
    url: "https://madnessinside.itch.io/madness-inside",
    ends: endOfDay(6),
    exact: false,
    sources: ["gamerpower"],
  },
  { title: "Hotdog Killer", store: "itch", tier: "small", price: 350, image: gp("6b2e83d619786"), url: "https://hotdog.itch.io/hotdog-killer", ends: endOfDay(7), exact: false },
  { title: "Labyrinthine Dreams", store: "itch", tier: "small", price: 500, image: gp("6b2e85f969f1b"), url: "https://dreams.itch.io/labyrinthine-dreams", ends: endOfDay(11), exact: false },
  { title: "Saga of the Moon Priestess", store: "itch", tier: "small", price: 599, image: gp("694d5a27e244c"), url: "https://moon.itch.io/saga-of-the-moon-priestess", ends: endOfDay(0), exact: false },
  { title: "What Happened to Squad 7", store: "itch", tier: "small", price: 199, image: gp("6b2e829d24553"), url: "https://squad7.itch.io/squad-7", ends: endOfDay(11), exact: false },
  { title: "Exit Limbo: Opening", store: "indiegala", tier: "small", price: 699, image: gp("6079878af2b57"), url: "https://freebies.indiegala.com/exit-limbo-opening", ends: null },
  { title: "NIGHTBELL", store: "itch", tier: "small", price: 399, image: gp("6a456f543d3c9"), url: "https://nightbell.itch.io/nightbell", ends: endOfDay(6), exact: false },
  { title: "Poubelle City", store: "itch", tier: "small", price: 399, image: gp("6a9990ba771d1"), url: "https://poubelle.itch.io/poubelle-city", ends: hours(5), exact: true },
  { title: "Easy as Pi", store: "itch", tier: "small", price: 314, image: gp("6b2e80da49f74"), url: "https://pi.itch.io/easy-as-pi", ends: endOfDay(11), exact: false },
  { title: "Assassin at Crimson Keep", store: "itch", tier: "small", price: 499, image: gp("62e41a3c35b09"), url: "https://crimson.itch.io/assassin-at-crimson-keep", ends: endOfDay(11), exact: false },
  { title: "東方幻想郷 夜明けの物語", store: "itch", tier: "small", price: 299, image: null, url: "https://touhou.itch.io/yoake", ends: days(3), exact: true },
  { title: "Scallywags Playtest", store: "steam", tier: "small", price: null, image: gp("6ac3f2b80d4cd"), url: "https://store.steampowered.com/app/3201230/Scallywags/", ends: null, sources: ["gamerpower"] },
  { title: "Sharknado VR", store: "other", tier: "small", price: 199, image: gp("689aece93310e"), url: "https://www.meta.com/experiences/sharknado-vr", ends: null, platforms: ["vr"] },
  {
    title: "Fallout 3: Game of the Year Edition",
    store: "prime",
    tier: "good",
    price: 1999,
    image: gp("6488c99a3ceee"),
    url: "https://luna.amazon.com/claims/fallout-3",
    ends: days(12),
    exact: true,
    sources: ["prime"],
    official: true,
    via: "GOG",
  },
  {
    title: "Tormented Souls",
    store: "prime",
    tier: "good",
    price: 1999,
    image: null,
    url: "https://luna.amazon.com/claims/tormented-souls",
    ends: hours(14),
    exact: true,
    sources: ["prime"],
    official: true,
    via: "Epic Games Store",
  },
  {
    title: "Wondering Heart",
    store: "epic",
    tier: "good",
    price: 499,
    image: "https://cdn1.epicgames.com/spt-assets/4b4d027289464943a73640029c3a2423/wondering-heart-1q1ft.jpg",
    url: "https://store.epicgames.com/p/wondering-heart",
    ends: hours(-26),
    exact: true,
    started: days(-8),
    sources: ["epic"],
    official: true,
    endedAt: hours(-25),
  },
  {
    title: "Pinlody Midnight Gold",
    store: "epic",
    tier: "big",
    price: 2499,
    image: "https://cdn1.epicgames.com/spt-assets/9659ffacb4dd49aa8b8a3c53be68a6fc/pinlody-sy7sw.jpg",
    url: "https://store.epicgames.com/p/pinlody",
    ends: hours(-50),
    exact: true,
    started: days(-9),
    sources: ["epic"],
    official: true,
    endedAt: hours(-49),
  },
  {
    title: "DEATHLOOP",
    store: "epic",
    tier: "big",
    price: 5999,
    image: "https://cdn1.epicgames.com/salesEvent/salesEvent/EGS_DEATHLOOP_ArkaneStudios_S1_2560x1440-bf6d342edbd2411ccf24e326852fca93",
    url: "https://store.epicgames.com/p/deathloop",
    ends: days(-410),
    exact: true,
    started: days(-417),
    sources: ["epic"],
    official: true,
    endedAt: days(-410),
  },
];

const taken = new Map<string, number>();
function freeSlug(base: string): string {
  const n = (taken.get(base) ?? 0) + 1;
  taken.set(base, n);
  return n > 1 ? `${base}-${n}` : base;
}

const rows: NewGiveaway[] = seeds.map((s) => {
  const start = s.started ?? days(-1 - (s.title.length % 5));
  const key = titleKey(s.title);
  return {
    slug: freeSlug(`${key.replace(/[^a-z0-9-]/g, "") || "game"}-${s.store}`),
    store: s.store,
    device: s.device ?? "pc",
    title: s.title,
    titleKey: key,
    platforms: s.platforms ?? (s.store === "other" ? [] : ["windows"]),
    url: s.url,
    official: s.official ?? false,
    sources: s.sources ?? ["gamerpower"],
    via: s.via ?? null,
    priceCents: s.price,
    imageUrl: s.image,
    blurb: s.blurb ?? null,
    offers: s.offers ?? null,
    pages: s.pages ?? null,
    genres: s.genres ?? null,
    developer: s.developer ?? null,
    released: s.released ?? null,
    earlier: s.earlier ?? (s.store === "epic" ? [] : null),
    startsAt: start,
    endsAt: s.ends,
    endsExact: s.exact ?? false,
    steamAppId: s.steamAppId ?? null,
    ratingPercent: s.rating?.[0] ?? null,
    ratingCount: s.rating?.[1] ?? null,
    ratedAt: s.rating ? now : null,
    tier: s.tier,
    firstSeenAt: start,
    lastSeenAt: s.endedAt ?? now,
    endedAt: s.endedAt ?? null,
    announcedAt: s.tier === "small" ? null : start,
  };
});

const upcoming: Upcoming[] = [
  {
    source: "epic",
    title: "Mystery Game 11 - Holiday Sale 2026",
    mystery: true,
    store: "epic",
    device: "pc",
    startsAt: hours(20),
    endsAt: hours(44),
    imageUrl: null,
    url: "https://store.epicgames.com/free-games",
  },
  {
    source: "epic",
    title: "Fortune Seller",
    mystery: false,
    store: "epic",
    device: "pc",
    startsAt: days(8),
    endsAt: days(15),
    imageUrl: "https://cdn1.epicgames.com/spt-assets/3c0718aa4b08464eb049d8c05afab31b/fortune-seller-1ciil.jpg",
    url: "https://store.epicgames.com/p/fortune-seller",
  },
  {
    source: "prime",
    title: "Proyecto Synapse",
    mystery: false,
    store: "prime",
    device: "pc",
    startsAt: days(5),
    endsAt: null,
    imageUrl: null,
    url: "https://luna.amazon.com/claims",
  },
];

const counts: Record<SourceId, number> = { epic: 2, steam: 1, gog: 0, prime: 2, itch: 17, egdata: 2, lootscraper: 1, gamerpower: 38 };

const conn = await connection();
await migrate(conn);
const db = conn.db;
await db.delete(giveaways);
await db.delete(passes);
await db.delete(sourceHealth);
await db.delete(state);

await db.insert(giveaways).values(rows);

await db.insert(sourceHealth).values(
  (Object.keys(counts) as SourceId[]).map((source) =>
    source === "gog"
      ? {
          source,
          ok: false,
          count: 0,
          lastOkAt: hours(-7),
          failingSince: hours(-6.5),
          lastError: "HTTP 503 Service Unavailable",
        }
      : { source, ok: true, count: counts[source], lastOkAt: minutes(-4), failingSince: null, lastError: null },
  ),
);

const passRows = Array.from({ length: 14 }, (_, i) => {
  const startedAt = minutes(-5 - i * 30);
  const failed = i === 5;
  return {
    trigger: i % 4 === 0 ? "site" : "schedule",
    startedAt,
    finishedAt: new Date(startedAt.getTime() + 41_000 + i * 900),
    ok: !failed,
    error: failed ? "Timed out after 60 seconds" : null,
    report: {
      checked: !failed,
      sources: (Object.keys(counts) as SourceId[]).map((id) => ({
        id,
        ok: id !== "gog" || i > 12,
        count: counts[id],
        ms: 300 + id.length * 90,
        ...(id === "gog" && i <= 12 ? { error: "HTTP 503 Service Unavailable" } : {}),
      })),
      opened: i === 3 ? ["dwarven-realms-steam"] : [],
      ended: i === 8 ? ["wondering-heart-epic"] : [],
      queued: i === 3 ? 2 : 0,
      sent: i === 3 ? 2 : 0,
      failed: 0,
      notes: [],
    },
  };
});
await db.insert(passes).values(passRows);

const bot: BotIdentity = {
  username: "FreebieFinderBot",
  channelTitle: "Freebie Finder",
  channelName: "freebiefinder",
  ownerChatId: null,
};
await writeState(db, "bot", bot, now);
await writeState(db, "upcoming", upcoming, now);

console.log(`Seeded ${rows.length} giveaways, ${upcoming.length} upcoming, ${passRows.length} checks.`);
await conn.close();
