import { ensureBot } from "../bot/setup.ts";
import { config } from "../config.ts";
import { database } from "../db/client.ts";
import { createSend } from "../outlets/send.ts";
import { createTelegram } from "../outlets/telegram.ts";
import { type PassDeps, type PassResult, runPass } from "./pass.ts";
import { askOrder, countryReader } from "./sources/egdata.ts";
import { sources } from "./sources/index.ts";
import { askEpicPast } from "./sources/epic-past.ts";
import { askPhoneList } from "./sources/epic-phones.ts";
import { askItch } from "./sources/itch.ts";
import { resolveLink } from "./sources/links.ts";
import { askShopPast } from "./sources/shop-past.ts";
import { steamFacts, steamTagNames } from "./sources/steam-facts.ts";

/** The engine connected to the real shops, the real database and, in production only, the real channel. */
export async function livePass(trigger: string, overrides: Partial<PassDeps> = {}): Promise<PassResult> {
  const db = await database();
  const now = () => new Date();
  const telegram = config.telegram.token ? createTelegram(config.telegram.token) : null;
  const tagNames = steamTagNames({ fetch, now: now() });
  return runPass(trigger, {
    db,
    sources,
    fetch,
    now,
    send: createSend({ telegram, fetchImpl: fetch }),
    mayPost: config.mayPost,
    lookup: (title, known) => steamFacts({ fetch, now: now() }, title, known, tagNames),
    resolveLink,
    askItch,
    askPast: (ctx, id) => (id === "epic" ? askEpicPast(ctx) : askShopPast(ctx, id)),
    askPhones: askPhoneList,
    ...(config.egdataKey ? { askOrder, askCountries: countryReader() } : {}),
    setup: telegram ? () => ensureBot(db, telegram, now()) : undefined,
    ...overrides,
  });
}
