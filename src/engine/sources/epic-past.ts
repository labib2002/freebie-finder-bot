import { z } from "zod";
import { titleKey } from "../identity.ts";
import type { FetchContext, Span } from "../types.ts";
import { getJson } from "./http.ts";

/** Every giveaway of the Epic Games Store since 2018, kept up to date by its author under the MIT licence. */
const RECORD = "https://raw.githubusercontent.com/jullebarge/Playnite_EgsFreeGamesChecker/HEAD/data/freeGames.json";
const FEWEST = 300;

export const epicPastAnswer = z.object({
  games: z.array(z.object({ title: z.string(), startDate: z.iso.datetime(), endDate: z.iso.datetime() })).min(FEWEST),
});

/** Past giveaways by titleKey, newest first. */
export type Past = Map<string, Span[]>;

export function parseEpicPast({ games }: z.infer<typeof epicPastAnswer>): Past {
  const past: Past = new Map();
  for (const game of games) {
    if (/^mystery game/i.test(game.title)) continue;
    const key = titleKey(game.title);
    const span = { from: game.startDate.slice(0, 10), to: game.endDate.slice(0, 10) };
    const known = past.get(key) ?? [];
    if (!known.some(({ from }) => from === span.from)) past.set(key, [...known, span]);
  }
  for (const spans of past.values()) spans.sort((a, b) => b.from.localeCompare(a.from));
  return past;
}

export const askEpicPast = async (ctx: FetchContext): Promise<Past> => parseEpicPast(await getJson(ctx, RECORD, epicPastAnswer));
