import { SOURCE_LABEL, epicPage } from "../../format.ts";
import { DAY, before } from "../clock.ts";
import { titleKey } from "../identity.ts";
import type { EpicPage, Finding, Source } from "../types.ts";
import { together, withoutPhone } from "./editions.ts";
import { decodeEntities, getText, unexpectedAnswer } from "./http.ts";

const HOST = "feed.eikowagenknecht.com";
const PHONES: EpicPage["platform"][] = ["android", "ios"];
/** Epic changes its phone games every week. An older entry without an end was left behind. */
const WITHOUT_END = 7 * DAY;

/** The feed writes "2026-12-31 16:00" and means UTC. */
function moment(text: string | undefined): Date | null {
  const date = text ? new Date(`${text.replace(" ", "T")}Z`) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function readEntry(entry: string, platform: EpicPage["platform"]): Finding | null {
  const read = (pattern: RegExp) => entry.match(pattern)?.[1];
  const title = read(/<title[^>]*>Epic Games \(Game, [^)]+\) - ([^<]+)<\/title>/);
  const slug = read(/<link href="https:\/\/store\.epicgames\.com\/[\w-]+\/p\/([\w-]+)"/);
  const startsAt = moment(read(/valid from:<\/b>\s*(\d{4}-\d\d-\d\d \d\d:\d\d)/));
  const endsAt = moment(read(/valid to:<\/b>\s*(\d{4}-\d\d-\d\d \d\d:\d\d)/));
  const image = read(/<img src="(https:[^"]+)"/);
  if (!title || !slug || !startsAt) return null;
  const name = withoutPhone(decodeEntities(title));
  return {
    source: "lootscraper",
    ref: titleKey(name),
    title: name,
    store: "epic",
    device: "mobile",
    platforms: [platform],
    url: epicPage({ platform, slug }),
    official: true,
    startsAt,
    endsAt,
    endsExact: endsAt !== null,
    priceCents: null,
    imageUrl: image ? decodeEntities(image) : null,
    blurb: null,
    steamAppId: null,
    rating: null,
    via: null,
    pages: [{ platform, slug }],
  };
}

export function parsePhoneFeed(xml: string, platform: EpicPage["platform"], now: Date): Finding[] {
  if (!/<feed[\s>]/.test(xml) || !xml.includes("</feed>")) throw unexpectedAnswer(HOST, "not a feed");
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const found = entries.flatMap((entry) => readEntry(entry, platform) ?? []);
  if (entries.length && !found.length) throw unexpectedAnswer(HOST, "entries not recognised");
  return found.filter(({ startsAt, endsAt }) => startsAt! <= now && (endsAt ? endsAt > now : startsAt! > before(now, WITHOUT_END)));
}

/** Epic leaves its phone games out of its open list. LootScraper publishes them as a feed for each phone, minutes after they start. */
export const lootscraper: Source = {
  id: "lootscraper",
  label: SOURCE_LABEL.lootscraper,
  official: false,
  async collect(ctx) {
    const feeds = await Promise.all(
      PHONES.map(async (platform) =>
        parsePhoneFeed(await getText(ctx, `https://${HOST}/lootscraper_epic_game_${platform}.xml`), platform, ctx.now),
      ),
    );
    return { findings: together(feeds.flat()), upcoming: [] };
  },
};
