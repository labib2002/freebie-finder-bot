"use client";

import { type ReactNode, createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { duration } from "../format.ts";
import { type Deadline, ago, deadline, moment, until } from "./time.ts";

export interface Tick {
  now: number;
  /** False on the server and during hydration, when times must match what the server wrote. */
  client: boolean;
}

const RenderedAt = createContext(0);

export function ClockProvider({ renderedAt, children }: { renderedAt: number; children: ReactNode }) {
  return <RenderedAt value={renderedAt}>{children}</RenderedAt>;
}

let current: Tick | null = null;
let minute = -1;

function read(): Tick {
  const now = Date.now();
  const m = Math.floor(now / 60_000);
  if (!current || m !== minute) {
    minute = m;
    current = { now, client: true };
  }
  return current;
}

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  timer = setTimeout(() => {
    listeners.forEach((listener) => listener());
    schedule();
  }, 60_000 - (Date.now() % 60_000) + 50);
}

function wake() {
  if (document.visibilityState === "visible") listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    schedule();
    document.addEventListener("visibilitychange", wake);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    }
  };
}

export function useClock(): Tick {
  const renderedAt = useContext(RenderedAt);
  const server = useMemo<Tick>(() => ({ now: renderedAt, client: false }), [renderedAt]);
  return useSyncExternalStore(subscribe, read, () => server);
}

export function useDeadline(endsAt: number | null, endsExact: boolean): Deadline {
  const { now, client } = useClock();
  return deadline(endsAt, endsExact, now, client);
}

export function Moment({ at }: { at: number }) {
  const { now, client } = useClock();
  return <time dateTime={new Date(at).toISOString()}>{moment(at, now, client)}</time>;
}

export function Ago({ at }: { at: number }) {
  const { now } = useClock();
  return <time dateTime={new Date(at).toISOString()}>{ago(at, now)}</time>;
}

export function Until({ at }: { at: number }) {
  const { now } = useClock();
  return <>{until(at, now)}</>;
}

export function Lasting({ since }: { since: number }) {
  const { now } = useClock();
  return <>{duration(now - since)}</>;
}
