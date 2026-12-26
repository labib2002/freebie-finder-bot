"use client";

import { useSyncExternalStore } from "react";
import { closedIn, countryName } from "../format.ts";
import type { Item } from "./item.ts";

const GUESS = "freebies:country";
const GUESS_FOR = 86_400_000;
const YEAR = 31_536_000;

const listeners = new Set<() => void>();
let current: string | null | undefined;
let asked = false;

/** A cookie, because the order button in our messages has to know it too. */
const chosen = () => document.cookie.match(/(?:^|;\s*)country=([A-Z]{2})(?:;|$)/)?.[1] ?? null;

function guess(): { code: string; at: number } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(GUESS) ?? "null") as { code?: unknown; at?: unknown } | null;
    return typeof stored?.code === "string" && typeof stored.at === "number" ? { code: stored.code, at: stored.at } : null;
  } catch {
    return null;
  }
}

const read = () => (current === undefined ? (current = chosen() ?? guess()?.code ?? null) : current);

function become(code: string) {
  current = code;
  listeners.forEach((listener) => listener());
}

async function ask() {
  const known = guess();
  if (asked || chosen() || (known && Date.now() - known.at < GUESS_FOR)) return;
  asked = true;
  const response = await fetch("/api/where", { cache: "no-store" });
  const { country } = (await response.json()) as { country: string | null };
  if (!country) return;
  try {
    localStorage.setItem(GUESS, JSON.stringify({ code: country, at: Date.now() }));
  } catch {}
  if (!chosen()) become(country);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  ask().catch(() => {});
  return () => void listeners.delete(listener);
}

/** Where the visitor's Epic account is from: where they are, unless they said otherwise. Null until that is known. */
export const useCountry = (): string | null => useSyncExternalStore(subscribe, read, () => null);

export function chooseCountry(code: string) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `country=${code}; path=/; max-age=${YEAR}; samesite=lax${secure}`;
  become(code);
}

/** The visitor's country, when Epic does not sell the game there. */
export function useClosed({ offers }: Pick<Item, "offers">): string | null {
  const country = useCountry();
  return country && closedIn(offers).includes(country) ? country : null;
}

const CODES =
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW";
let options: { code: string; name: string }[] | null = null;

export const countryOptions = () =>
  (options ??= CODES.split(" ")
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name)));
