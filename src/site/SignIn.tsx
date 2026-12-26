"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Me, TelegramAnswer, TelegramSignIn } from "../people/api.ts";
import { ScanCode } from "./ScanCode.tsx";
import { afterSignIn, deleteAccount, signOut } from "./mine.ts";

export const solid =
  "inline-flex min-h-11 items-center justify-center rounded-sm bg-ink px-4 font-semibold text-page hover:bg-ink/85 disabled:cursor-wait disabled:opacity-60";
export const quiet =
  "inline-flex min-h-11 items-center justify-center rounded-sm border border-ink/25 px-4 font-semibold hover:border-ink disabled:cursor-wait disabled:opacity-60";

type Say = (text: string) => void;

const FAILED = "That did not work. Try again in a minute.";
const TELEGRAM_DOWN = "Telegram sign-in does not work right now. Try again in a minute.";
const ENDINGS: Record<Exclude<TelegramAnswer["state"], "waiting">, string> = {
  done: "You are signed in.",
  refused: "That was a different number, so nobody was signed in. Try again.",
  expired: "That took too long. Try again.",
};

function useTelegramAnswer(sign: TelegramSignIn | null, end: (state: keyof typeof ENDINGS) => void) {
  const latest = useRef(end);
  latest.current = end;
  useEffect(() => {
    if (!sign) return;
    let live = true;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (state: keyof typeof ENDINGS) => {
      live = false;
      latest.current(state);
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(ask, 2000);
    };
    async function ask() {
      if (!live || busy) return;
      if (Date.now() > sign!.expiresAt) return finish("expired");
      if (document.visibilityState !== "visible") return;
      busy = true;
      try {
        const response = await fetch("/api/me/telegram", { cache: "no-store" });
        if (!response.ok) throw new Error(`telegram ${response.status}`);
        const answer = (await response.json()) as TelegramAnswer;
        if (!live) return;
        if (answer.state === "waiting") later();
        else finish(answer.state);
      } catch {
        if (live) later();
      } finally {
        busy = false;
      }
    }
    const wake = () => {
      if (document.visibilityState === "visible") void ask();
    };
    later();
    document.addEventListener("visibilitychange", wake);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [sign]);
}

export function TelegramButton({ text, say }: { text: string; say: Say }) {
  const [asking, setAsking] = useState(false);
  const [sign, setSign] = useState<TelegramSignIn | null>(null);

  useTelegramAnswer(sign, async (state) => {
    setSign(null);
    if (state === "done") await afterSignIn().catch(() => {});
    say(ENDINGS[state]);
  });

  async function start() {
    say("");
    setAsking(true);
    try {
      const response = await fetch("/api/me/telegram", { method: "POST" });
      if (!response.ok) throw new Error(`telegram ${response.status}`);
      setSign((await response.json()) as TelegramSignIn);
    } catch {
      say(TELEGRAM_DOWN);
    } finally {
      setAsking(false);
    }
  }

  if (!sign) {
    return (
      <button type="button" onClick={start} disabled={asking} className={solid}>
        {asking ? "One moment" : text}
      </button>
    );
  }

  return (
    <div className="grid w-full gap-5 rounded-sm border border-line bg-page p-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-8 sm:p-5">
      <div className="on-label justify-self-start rounded-sm bg-label px-5 pt-3 pb-4 text-label-ink shadow-[0_1px_0_rgb(0_0_0/0.25)]">
        <p className="text-sm">Your number</p>
        <p className="condensed mt-1 text-[112px] leading-[0.8] tracking-[-0.02em] sm:text-[136px]">{sign.number}</p>
      </div>
      <div className="grid gap-4">
        <ol className="grid gap-3 text-lg">
          <li className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="font-semibold">1. Open the bot.</span>
            <a href={sign.link} target="_blank" rel="noopener" className={solid}>
              Open Telegram
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
          <li className="font-semibold">2. Tap {sign.number} there.</li>
        </ol>
        <div className="flex items-center gap-4 phone:hidden">
          <ScanCode code={sign.code} label="Code that opens the bot on your phone" className="size-32 shrink-0" />
          <p className="max-w-52 text-[15px] leading-snug text-muted">Telegram only on your phone? Scan this with its camera.</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-muted" role="status">
            Waiting for Telegram.
          </p>
          <button type="button" onClick={() => setSign(null)} className="min-h-11 px-1 text-sm underline decoration-line underline-offset-4 hover:decoration-ink">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export function SteamLink({ text }: { text: string }) {
  return (
    <a href="/api/me/steam" className={quiet}>
      {text}
    </a>
  );
}

export function EmailForm({ say }: { say: Say }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const alerts = String(data.get("alerts") ?? "");
    say("");
    setState("sending");
    try {
      const response = await fetch("/api/me/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: String(data.get("email") ?? "").trim(), alerts: alerts === "none" ? null : alerts }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        say(response.status === 400 && typeof body?.error === "string" ? body.error : FAILED);
        setState("idle");
        return;
      }
      setState("sent");
    } catch {
      say(FAILED);
      setState("idle");
    }
  }

  if (state === "sent") {
    return (
      <p role="status" className="border-l-4 border-label pl-3 text-lg font-semibold">
        Check your inbox. The link works for one hour.
      </p>
    );
  }

  return (
    <form onSubmit={send} className="grid max-w-md gap-4">
      <div className="grid gap-1.5">
        <label htmlFor="sign-in-email" className="font-semibold">
          Email address
        </label>
        <input
          id="sign-in-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          className="min-h-11 rounded-sm border border-ink/25 bg-surface px-3 text-base hover:border-ink"
        />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="sign-in-alerts" className="font-semibold">
          Also email me about
        </label>
        <select
          id="sign-in-alerts"
          name="alerts"
          defaultValue="big"
          className="min-h-11 rounded-sm border border-ink/25 bg-surface px-3 text-base hover:border-ink"
        >
          <option value="big">Big games</option>
          <option value="good">Big and good games</option>
          <option value="all">Everything</option>
          <option value="none">Nothing, only sign me in</option>
        </select>
      </div>
      <button type="submit" disabled={state === "sending"} className={`${solid} justify-self-start`}>
        {state === "sending" ? "One moment" : "Send me a link"}
      </button>
    </form>
  );
}

export function KeepList({ mail, say }: { mail: boolean; say: Say }) {
  return (
    <div className="grid gap-5 rounded-sm border border-line bg-surface p-5 sm:p-6">
      <div>
        <h2 className="text-2xl font-bold">Keep this list</h2>
        <p className="mt-2 max-w-prose text-[17px] text-muted">
          It lives in this browser only. Sign in to keep it on all your devices, and to leave these games out of your alerts.
        </p>
        <p className="mt-2 text-[17px] font-semibold">No password needed.</p>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted">
          We then store this list, {mail ? "your email address or " : ""}the name and number that Telegram or Steam gives us, and when you were last
          here. You can delete it all on this page.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <TelegramButton text="Sign in with Telegram" say={say} />
        <SteamLink text="Sign in through Steam" />
      </div>
      {mail ? (
        <div className="grid gap-3 border-t border-line pt-5">
          <h3 className="text-lg font-bold">Or get a link by email</h3>
          <EmailForm say={say} />
        </div>
      ) : null}
    </div>
  );
}

const WAY_NAME = { telegram: "Telegram", steam: "Steam", email: "Email" } as const;

export function Account({ person, mail, say }: { person: NonNullable<Me["person"]>; mail: boolean; say: Say }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [addingMail, setAddingMail] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const has = (kind: keyof typeof WAY_NAME) => person.ways.some((w) => w.kind === kind);

  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);

  async function run(action: () => Promise<void>) {
    say("");
    setBusy(true);
    try {
      await action();
    } catch {
      say(FAILED);
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 rounded-sm border border-line bg-surface p-5 sm:p-6">
      <h2 className="text-2xl font-bold">{person.name ? `Signed in as ${person.name}.` : "You are signed in."}</h2>

      {person.ways.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold text-muted">Ways in</h3>
          <ul className="mt-2 border-t border-line">
            {person.ways.map((w, i) => (
              <li key={`${w.kind}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-line py-3">
                <span className="font-semibold">{WAY_NAME[w.kind]}</span>
                {w.label ? <span className="text-muted [overflow-wrap:anywhere]">{w.label}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!has("telegram") || !has("steam") || (mail && !has("email")) ? (
        <div className="grid gap-3">
          <h3 className="text-sm font-semibold text-muted">Add another way in</h3>
          <div className="flex flex-wrap gap-3">
            {!has("telegram") ? <TelegramButton text="Add Telegram" say={say} /> : null}
            {!has("steam") ? <SteamLink text="Add Steam" /> : null}
            {mail && !has("email") && !addingMail ? (
              <button type="button" onClick={() => setAddingMail(true)} className={quiet}>
                Add email
              </button>
            ) : null}
          </div>
          {mail && !has("email") && addingMail ? <EmailForm say={say} /> : null}
        </div>
      ) : null}

      <div className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
        <div className="grid content-start justify-items-start gap-2">
          <button type="button" disabled={busy} onClick={() => run(signOut)} className={quiet}>
            Sign out
          </button>
          <p className="text-sm text-muted">Your list stays in your account and leaves this browser.</p>
        </div>
        <div className="grid content-start justify-items-start gap-2">
          {asking ? (
            <div role="group" aria-labelledby="delete-question" className="grid gap-3">
              <p id="delete-question" className="font-semibold">
                This deletes your list and every way in. It cannot be undone.
              </p>
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={busy} onClick={() => run(deleteAccount)} className="inline-flex min-h-11 items-center justify-center rounded-sm bg-urgent px-4 font-semibold text-page hover:bg-urgent/85 disabled:cursor-wait disabled:opacity-60">
                  Delete it all
                </button>
                <button ref={keep} type="button" disabled={busy} onClick={() => setAsking(false)} className={quiet}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => setAsking(true)} className={`${quiet} text-urgent`}>
              Delete my account
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
