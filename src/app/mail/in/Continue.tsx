"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { afterSignIn } from "../../../site/mine.ts";

type State = { step: "reading" | "ready" | "working" } | { step: "done"; alerts: boolean } | { step: "failed"; text: string };

const UNREACHABLE = "The site could not be reached. Check your connection and try again.";
const NO_TOKEN = "This link is not complete. Open the link from the email again.";

export function Continue() {
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<State>({ step: "reading" });

  useEffect(() => {
    const found = new URLSearchParams(window.location.search).get("t");
    window.history.replaceState(null, "", window.location.pathname);
    setToken(found);
    setState(found ? { step: "ready" } : { step: "failed", text: NO_TOKEN });
  }, []);

  async function go() {
    if (!token) return;
    setState({ step: "working" });
    let response: Response;
    try {
      response = await fetch("/api/me/email/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
    } catch {
      setState({ step: "failed", text: UNREACHABLE });
      return;
    }
    const body = (await response.json().catch(() => null)) as { alerts?: string | null; error?: string } | null;
    if (!response.ok) {
      if (response.status === 410) setToken(null);
      setState({ step: "failed", text: body?.error ?? "Something went wrong. Ask for a new link." });
      return;
    }
    setToken(null);
    await afterSignIn().catch(() => {});
    setState({ step: "done", alerts: Boolean(body?.alerts) });
  }

  if (state.step === "done") {
    return (
      <div className="grid gap-4">
        <h1 className="text-3xl font-bold sm:text-4xl">You are signed in.</h1>
        {state.alerts ? <p className="text-lg text-muted">Alerts are on.</p> : null}
        <p className="flex flex-wrap gap-x-6 gap-y-2 text-[17px] font-semibold">
          <Link href="/mine" className="underline decoration-label decoration-2 underline-offset-4 hover:decoration-ink">
            Your games
          </Link>
          <Link href="/" className="underline decoration-label decoration-2 underline-offset-4 hover:decoration-ink">
            Free games now
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="grid justify-items-start gap-4">
      <h1 className="text-3xl font-bold sm:text-4xl">One more tap.</h1>
      {state.step === "failed" ? (
        <p role="alert" className="text-lg text-urgent">
          {state.text}
        </p>
      ) : null}
      {state.step !== "failed" || token ? (
        <button
          type="button"
          onClick={go}
          disabled={state.step !== "ready" && state.step !== "failed"}
          className="on-label min-h-11 rounded-sm bg-label px-5 font-semibold text-label-ink disabled:cursor-wait disabled:opacity-60"
        >
          Continue
        </button>
      ) : null}
    </div>
  );
}
