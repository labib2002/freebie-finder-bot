import { z } from "zod";
import type { FetchContext } from "../types.ts";
import { getJson } from "./http.ts";
import { type Past, pastOf } from "./shop-past.ts";

/** Every giveaway of the Epic Games Store since 2018, kept up to date by its author under the MIT licence. */
const RECORD = "https://raw.githubusercontent.com/jullebarge/Playnite_EgsFreeGamesChecker/HEAD/data/freeGames.json";
const FEWEST = 300;

export const epicPastAnswer = z.object({
  games: z.array(z.object({ title: z.string(), startDate: z.iso.datetime(), endDate: z.iso.datetime() })).min(FEWEST),
});

export const parseEpicPast = ({ games }: z.infer<typeof epicPastAnswer>): Past =>
  pastOf(
    games
      .filter(({ title }) => !/^mystery game/i.test(title))
      .map(({ title, startDate, endDate }) => ({ title, from: startDate.slice(0, 10), to: endDate.slice(0, 10) })),
  );

export const askEpicPast = async (ctx: FetchContext): Promise<Past> => parseEpicPast(await getJson(ctx, RECORD, epicPastAnswer));
