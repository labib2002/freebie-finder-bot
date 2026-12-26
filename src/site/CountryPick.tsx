"use client";

import { countryName } from "../format.ts";
import { chooseCountry, countryOptions, useClosed, useCountry } from "./country.ts";
import type { Item } from "./item.ts";

/** Reads like a word in a sentence. The list of countries lies on top of it, unseen, so the word is only as wide as it needs to be. */
export function CountryPick() {
  const country = useCountry();
  return (
    <span className="relative inline-block rounded-[2px] font-semibold text-ink underline decoration-ink/40 decoration-2 underline-offset-4 focus-within:outline-3 focus-within:outline-offset-3 focus-within:outline-ink hover:decoration-ink">
      {country ? countryName(country) : "choose a country"}
      <svg viewBox="0 0 10 6" aria-hidden="true" className="ml-1 inline-block w-2.5 align-middle" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M1 1l4 4 4-4" />
      </svg>
      <select
        aria-label="Country of your Epic account"
        value={country ?? ""}
        onChange={(event) => chooseCountry(event.target.value)}
        className="absolute inset-x-0 -inset-y-3 cursor-pointer opacity-0"
      >
        {country ? null : <option value="">Choose a country</option>}
        {countryOptions().map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Above the claim buttons. The buttons stay, because an account can be from another country than its owner. */
export function CountryNote({ item, className = "" }: { item: Item; className?: string }) {
  if (!useClosed(item)) return null;
  return (
    <p className={`border-l-4 border-ink pl-3 text-[15px] font-medium leading-snug ${className}`}>
      Epic does not offer this game in <CountryPick />
    </p>
  );
}
