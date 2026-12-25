/** Applied in order, once each. Never edit a released step: add a new one. */
export const migrations: { id: string; sql: string }[] = [
  {
    id: "0001_init",
    sql: `
create table giveaways (
  id serial primary key,
  slug text not null unique,
  store text not null,
  device text not null,
  title text not null,
  title_key text not null,
  platforms text[] not null,
  url text not null,
  official boolean not null,
  sources jsonb not null,
  via text,
  price_cents integer,
  price_official boolean not null default false,
  image_url text,
  blurb text,
  starts_at timestamptz,
  ends_at timestamptz,
  ends_exact boolean not null default false,
  steam_app_id integer,
  rating_percent integer,
  rating_count integer,
  rated_at timestamptz,
  tier text not null default 'small',
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  ended_at timestamptz,
  free_before_at timestamptz,
  announced_at timestamptz
);
create unique index giveaways_one_live on giveaways (store, device, title_key) where ended_at is null;
create index giveaways_title on giveaways (store, device, title_key);
create index giveaways_ended on giveaways (ended_at);

create table giveaway_keys (
  giveaway_id integer not null references giveaways (id) on delete cascade,
  key text not null,
  primary key (giveaway_id, key)
);
create index giveaway_keys_key on giveaway_keys (key);

create table subscribers (
  id serial primary key,
  kind text not null,
  address text not null unique,
  push_keys jsonb,
  level text not null default 'good',
  stores jsonb,
  created_at timestamptz not null default now(),
  paused_at timestamptz,
  gone_at timestamptz
);

create table deliveries (
  id bigserial primary key,
  outlet text not null,
  kind text not null,
  dedupe_key text not null,
  giveaway_id integer references giveaways (id) on delete cascade,
  message jsonb not null,
  status text not null default 'pending',
  message_id text,
  attempts integer not null default 0,
  next_try_at timestamptz not null,
  claimed_at timestamptz,
  error text,
  created_at timestamptz not null,
  sent_at timestamptz
);
create unique index deliveries_once on deliveries (outlet, dedupe_key);
create index deliveries_due on deliveries (status, next_try_at);
create index deliveries_giveaway on deliveries (giveaway_id);

create table passes (
  id serial primary key,
  trigger text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  ok boolean,
  error text,
  report jsonb
);
create index passes_started on passes (started_at);

create table source_health (
  source text primary key,
  ok boolean not null,
  count integer not null default 0,
  last_ok_at timestamptz,
  last_found_at timestamptz,
  failing_since timestamptz,
  last_error text,
  alerted_at timestamptz
);

create table state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null
);`,
  },
];
