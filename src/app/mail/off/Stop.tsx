"use client";

import { useEffect, useState } from "react";

type State = "reading" | "ready" | "working" | "done" | { failed: string };

const UNREACHABLE = "The site could not be reached. Check your connection and try again.";
const WRONG = "This link is not right. Use the link at the end of one of the emails.";

export function Stop() {
  const [link, setLink] = useState<{ s: string; k: string } | null>(null);
  const [state, setState] = useState<State>("reading");

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const s = query.get("s");
    const k = query.get("k");
    if (s && k) {
      setLink({ s, k });
      setState("ready");
    } else setState({ failed: WRONG });
  }, []);

  async function stop() {
    if (!link) return;
    setState("working");
    try {
      const response = await fetch("/api/mail/off", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(link),
      });
      setState(response.ok ? "done" : { failed: response.status === 400 ? WRONG : "Something went wrong. Try again in a minute." });
    } catch {
      setState({ failed: UNREACHABLE });
    }
  }

  if (state === "done") return <h1 className="text-3xl font-bold sm:text-4xl">Done. You will not get any more emails.</h1>;

  return (
    <div className="grid justify-items-start gap-4">
      <h1 className="text-3xl font-bold sm:text-4xl">Stop the emails?</h1>
      {typeof state === "object" ? (
        <p role="alert" className="text-lg text-urgent">
          {state.failed}
        </p>
      ) : null}
      {link ? (
        <button
          type="button"
          onClick={stop}
          disabled={state === "working" || state === "reading"}
          className="min-h-11 rounded-sm bg-ink px-5 font-semibold text-page hover:bg-ink/85 disabled:cursor-wait disabled:opacity-60"
        >
          Stop these emails
        </button>
      ) : null}
    </div>
  );
}
