"use client";

import { useSyncExternalStore } from "react";
import type { Me, Owned } from "../people/api.ts";
import { type Game, type Mine, NOTHING, follow, giveUp, heard, nextLoad, recall, signedIn, take, toSend } from "./owned.ts";

const KEY = "freebies:mine";
const listeners = new Set<() => void>();
let current: Mine | null = null;

function read(): Mine {
  if (current) return current;
  try {
    current = recall(localStorage.getItem(KEY));
  } catch {
    current = NOTHING;
  }
  return current;
}

function write(next: Mine) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  listeners.forEach((listener) => listener());
}

function fromAnotherTab(event: StorageEvent) {
  if (event.key !== KEY && event.key !== null) return;
  current = null;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("storage", fromAnotherTab);
    void refresh();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", fromAnotherTab);
  };
}

/** Empty on the server and during hydration, so both render the same page. */
export function useMine(): Mine {
  return useSyncExternalStore(subscribe, read, () => NOTHING);
}

let talking: Promise<void> | null = null;
let again = false;

/** Tells the server what changed and takes over its list. One conversation at a time. */
function talk(): Promise<void> {
  if (talking) {
    again = true;
    return talking;
  }
  talking = (async () => {
    do {
      again = false;
      const sent = nextLoad(read());
      const change = toSend(sent);
      const response = await fetch(
        change ? "/api/me/games" : "/api/me",
        change
          ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }
          : { cache: "no-store" },
      );
      if (!response.ok) throw new Error(`me ${response.status}`);
      write(heard(read(), (await response.json()) as Me, sent));
    } while (again || toSend(read().waiting));
  })().finally(() => {
    talking = null;
  });
  return talking;
}

let refreshed = false;

async function refresh() {
  if (refreshed || !read().person) return;
  refreshed = true;
  await talk().catch(() => {});
}

function change(next: Mine) {
  write(next);
  if (next.person) talk().catch(() => {});
}

export const have = (...games: Game[]) => change(take(read(), games, Date.now()));
/** Takes back a removal, date included. */
export const haveAgain = (entry: Owned) => change(take(read(), [entry], entry.at));
export const haveNot = (game: string) => change(giveUp(read(), game));
export const opened = (...games: Game[]) => write(follow(read(), games, Date.now()));
export const notYet = () => write({ ...read(), opened: [] });
export const hideMine = (hide: boolean) => write({ ...read(), hide });

/** The session cookie is set: send up what this browser knows. Rejects when the server cannot be reached. */
export async function afterSignIn(): Promise<void> {
  write(signedIn(read()));
  try {
    localStorage.removeItem("push-told");
  } catch {}
  await talk();
}

/** The list stays in the account, not on this computer. */
export async function signOut(): Promise<void> {
  const response = await fetch("/api/me/out", { method: "POST" });
  if (!response.ok) throw new Error(`out ${response.status}`);
  write(NOTHING);
}

export async function deleteAccount(): Promise<void> {
  const response = await fetch("/api/me", { method: "DELETE" });
  if (!response.ok) throw new Error(`delete ${response.status}`);
  write(NOTHING);
}
