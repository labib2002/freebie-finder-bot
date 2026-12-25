import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { askItch, itchGame, itchRecord } from "../src/engine/sources/itch.ts";
import type { FetchContext } from "../src/engine/types.ts";
import { at } from "./helpers.ts";

const samples = JSON.parse(readFileSync(new URL("./fixtures/itch.json", import.meta.url), "utf8")) as Record<string, unknown>;
const read = (name: string) => itchRecord(itchGame.parse(samples[name]));

describe("itch.io's own record of a game", () => {
  it("gives the exact end and the normal price of a full discount", () => {
    expect(read("itch-sale")).toEqual({ free: true, priceCents: 100, endsAt: at("2026-12-31T17:00:00Z") });
    expect(read("itch-long-sale")).toEqual({ free: true, priceCents: 699, endsAt: at("2027-12-31T13:08:00Z") });
  });

  it("does not call a game without a sale a giveaway", () => {
    expect(read("itch-free-game").free).toBe(false);
    expect(itchRecord({ price: "$2.50", original_price: "$5.00", sale: { rate: 50, end_date: "2027-01-05 18:00:00" } })).toEqual({
      free: false,
      priceCents: 500,
      endsAt: null,
    });
  });

  it("leaves a price in another currency to others", () => {
    expect(read("itch-euro")).toEqual({ free: true, priceCents: null, endsAt: at("2026-12-26T00:00:00Z") });
  });
});

describe("asking itch.io", () => {
  const answering = (status: number, body: string) => {
    const asked: string[] = [];
    const ctx: FetchContext = {
      now: at("2026-12-25T10:00:00Z"),
      fetch: (async (input: string | URL | Request) => {
        asked.push(String(input));
        return new Response(body, { status });
      }) as typeof fetch,
    };
    return { ctx, asked };
  };

  it("reads the record next to the game page", async () => {
    const { ctx, asked } = answering(200, JSON.stringify(samples["itch-sale"]));
    expect(await askItch(ctx, "https://garagemonke.itch.io/rulebound/?ref=x")).toMatchObject({ free: true });
    expect(asked).toEqual(["https://garagemonke.itch.io/rulebound/data.json"]);
  });

  it("treats a removed page as over, and a refusal as no answer", async () => {
    expect((await askItch(answering(404, "").ctx, "https://dev.itch.io/gone")).free).toBe(false);
    await expect(askItch(answering(403, "").ctx, "https://dev.itch.io/game")).rejects.toThrow("answered 403");
  });
});
