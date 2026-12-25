import { z } from "zod";
import { titleKey } from "../identity.ts";
import type { EpicPage, FetchContext } from "../types.ts";
import { getJson } from "./http.ts";

/** Everything Epic gave away so far, kept by josephmate. For phone games it names the page of each edition. */
const LIST = "https://raw.githubusercontent.com/josephmate/EpicFreeGamesList/HEAD/epic_free_games.json";
const FEWEST = 300;
const PHONES = ["android", "ios"] as const;

export const phoneListAnswer = z
  .array(
    z.object({
      gameTitle: z.string(),
      platform: z.string().nullish(),
      mappingSlug: z.string().nullish(),
      freeDate: z.string().nullish(),
    }),
  )
  .min(FEWEST);

export interface PhonePage extends EpicPage {
  titleKey: string;
  /** The ISO day it was put on the list. */
  listed: string;
}

export function parsePhoneList(list: z.infer<typeof phoneListAnswer>): PhonePage[] {
  return list
    .flatMap(({ gameTitle, platform, mappingSlug, freeDate }) => {
      const phone = PHONES.find((name) => name === platform);
      if (!phone || !mappingSlug || !/^[\w-]+$/.test(mappingSlug)) return [];
      return [{ platform: phone, slug: mappingSlug, titleKey: titleKey(gameTitle), listed: freeDate ?? "" }];
    })
    .sort((a, b) => b.listed.localeCompare(a.listed));
}

/** The pages of the game with this title, or of the one listed since that day under a longer or shorter title. */
export function pagesOf(list: PhonePage[], key: string, since: string): EpicPage[] {
  const same = list.filter((page) => page.titleKey === key);
  const alike = (page: PhonePage) => page.titleKey.startsWith(`${key}-`) || key.startsWith(`${page.titleKey}-`);
  const pages = same.length ? same : list.filter((page) => page.listed >= since && alike(page));
  return PHONES.flatMap((platform) => {
    const page = pages.find((p) => p.platform === platform);
    return page ? [{ platform, slug: page.slug }] : [];
  });
}

export const askPhoneList = async (ctx: FetchContext): Promise<PhonePage[]> => parsePhoneList(await getJson(ctx, LIST, phoneListAnswer));
