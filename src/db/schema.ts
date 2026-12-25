import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { config } from "../config.ts";
import type { Device, Platform, SourceId, Store, Tier } from "../engine/types.ts";

const app = pgSchema(config.databaseSchema);
const at = (name: string) => timestamp(name, { mode: "date", withTimezone: true });

/** One row per giveaway event. The same game given away again later is a new row. */
export const giveaways = app.table(
  "giveaways",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    store: text("store").$type<Store>().notNull(),
    device: text("device").$type<Device>().notNull(),
    title: text("title").notNull(),
    titleKey: text("title_key").notNull(),
    platforms: text("platforms").array().$type<Platform[]>().notNull(),
    url: text("url").notNull(),
    official: boolean("official").notNull(),
    sources: jsonb("sources").$type<SourceId[]>().notNull(),
    via: text("via"),
    priceCents: integer("price_cents"),
    priceOfficial: boolean("price_official").notNull().default(false),
    imageUrl: text("image_url"),
    blurb: text("blurb"),
    startsAt: at("starts_at"),
    endsAt: at("ends_at"),
    endsExact: boolean("ends_exact").notNull().default(false),
    steamAppId: integer("steam_app_id"),
    ratingPercent: integer("rating_percent"),
    ratingCount: integer("rating_count"),
    /** When Steam was asked about this game, whether or not it knew it. */
    ratedAt: at("rated_at"),
    tier: text("tier").$type<Tier>().notNull().default("small"),
    firstSeenAt: at("first_seen_at").notNull(),
    lastSeenAt: at("last_seen_at").notNull(),
    endedAt: at("ended_at"),
    /** End of the previous giveaway of this game at this store. */
    freeBeforeAt: at("free_before_at"),
    /** Set once the channel has been told, alone or inside a roundup. */
    announcedAt: at("announced_at"),
  },
  (t) => [
    uniqueIndex("giveaways_one_live").on(t.store, t.device, t.titleKey).where(sql`ended_at is null`),
    index("giveaways_title").on(t.store, t.device, t.titleKey),
    index("giveaways_ended").on(t.endedAt),
  ],
);

export const giveawayKeys = app.table(
  "giveaway_keys",
  {
    giveawayId: integer("giveaway_id")
      .notNull()
      .references(() => giveaways.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
  },
  (t) => [primaryKey({ columns: [t.giveawayId, t.key] }), index("giveaway_keys_key").on(t.key)],
);

export type SubscriberKind = "telegram" | "push";
export type AlertLevel = "big" | "good" | "all";

export const subscribers = app.table("subscribers", {
  id: serial("id").primaryKey(),
  kind: text("kind").$type<SubscriberKind>().notNull(),
  /** Telegram chat id, or the browser's push endpoint. */
  address: text("address").notNull().unique(),
  pushKeys: jsonb("push_keys").$type<{ p256dh: string; auth: string }>(),
  level: text("level").$type<AlertLevel>().notNull().default("good"),
  /** Null means every store. */
  stores: jsonb("stores").$type<Store[]>(),
  createdAt: at("created_at").notNull().defaultNow(),
  pausedAt: at("paused_at"),
  /** The person blocked the bot or the browser dropped the subscription. */
  goneAt: at("gone_at"),
});

/** "update" edits an earlier "new" message whose deadline changed. */
export type DeliveryKind = "new" | "update" | "ended" | "roundup" | "notice";
export type DeliveryStatus = "pending" | "sending" | "sent" | "failed" | "dry";

/** Outbox: every message is written here first, then sent, so a crash never loses or repeats one. */
export const deliveries = app.table(
  "deliveries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** "channel", "discord", or "sub:<subscriber id>". */
    outlet: text("outlet").notNull(),
    kind: text("kind").$type<DeliveryKind>().notNull(),
    /** Same outlet and same dedupe key means the same message. */
    dedupeKey: text("dedupe_key").notNull(),
    giveawayId: integer("giveaway_id").references(() => giveaways.id, { onDelete: "cascade" }),
    message: jsonb("message").$type<OutgoingMessage>().notNull(),
    status: text("status").$type<DeliveryStatus>().notNull().default("pending"),
    messageId: text("message_id"),
    attempts: integer("attempts").notNull().default(0),
    nextTryAt: at("next_try_at").notNull(),
    claimedAt: at("claimed_at"),
    error: text("error"),
    createdAt: at("created_at").notNull(),
    sentAt: at("sent_at"),
  },
  (t) => [
    uniqueIndex("deliveries_once").on(t.outlet, t.dedupeKey),
    index("deliveries_due").on(t.status, t.nextTryAt),
    index("deliveries_giveaway").on(t.giveawayId),
  ],
);

/** Channel-neutral message. Each outlet renders it in its own format. */
export interface OutgoingMessage {
  /** Telegram HTML: only b, i, s and a tags. */
  html: string;
  photo: string | null;
  button: { text: string; url: string } | null;
  /** Deliver without a sound. */
  silent: boolean;
  /** Short plain form for browser notifications. */
  plain: { title: string; body: string; url: string };
  /** Set on "ended" and "update": the earlier message to edit. */
  editMessageId?: string | null;
  editHasPhoto?: boolean;
}

export interface SourceReport {
  id: SourceId;
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
}

export interface PassReport {
  /** The list was brought up to date, whatever happened to the rest of the check. */
  checked: boolean;
  sources: SourceReport[];
  opened: string[];
  ended: string[];
  queued: number;
  sent: number;
  failed: number;
  notes: string[];
}

export const passes = app.table(
  "passes",
  {
    id: serial("id").primaryKey(),
    trigger: text("trigger").notNull(),
    startedAt: at("started_at").notNull(),
    finishedAt: at("finished_at"),
    ok: boolean("ok"),
    error: text("error"),
    report: jsonb("report").$type<PassReport>(),
  },
  (t) => [index("passes_started").on(t.startedAt)],
);

export const sourceHealth = app.table("source_health", {
  source: text("source").$type<SourceId>().primaryKey(),
  ok: boolean("ok").notNull(),
  count: integer("count").notNull().default(0),
  lastOkAt: at("last_ok_at"),
  /** Last time it reported at least one giveaway. A source that answers but never finds anything is broken too. */
  lastFoundAt: at("last_found_at"),
  failingSince: at("failing_since"),
  lastError: text("last_error"),
  /** Set once the owner has been told about the current outage. */
  alertedAt: at("alerted_at"),
});

export const state = app.table("state", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: at("updated_at").notNull(),
});

export type Giveaway = typeof giveaways.$inferSelect;
export type NewGiveaway = typeof giveaways.$inferInsert;
export type Subscriber = typeof subscribers.$inferSelect;
export type Delivery = typeof deliveries.$inferSelect;
export type Pass = typeof passes.$inferSelect;
export type SourceHealth = typeof sourceHealth.$inferSelect;
