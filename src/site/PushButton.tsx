"use client";

import { useEffect, useState } from "react";

type State = "checking" | "unsupported" | "ios" | "blocked" | "off" | "on" | "working";

function applicationKey(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const used = subscription.options.applicationServerKey;
  if (!used) return false;
  const a = new Uint8Array(used);
  const b = applicationKey(publicKey);
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

const PATIENCE = 20_000;

/** A browser that cannot reach its push service may never answer at all. */
function subscribe(registration: ServiceWorkerRegistration, publicKey: string): Promise<PushSubscription> {
  return Promise.race([
    registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(publicKey) }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer from the push service")), PATIENCE)),
  ]);
}

/** A subscription made with an old public key can never receive anything. */
async function withCurrentKey(registration: ServiceWorkerRegistration, publicKey: string): Promise<PushSubscription> {
  const existing = await registration.pushManager.getSubscription();
  if (existing && sameKey(existing, publicKey)) return existing;
  if (existing) await existing.unsubscribe();
  const fresh = await subscribe(registration, publicKey);
  forget();
  if (existing && existing.endpoint !== fresh.endpoint) {
    fetch("/api/push", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint: existing.endpoint }),
    }).catch(() => {});
  }
  return fresh;
}

function tellServer(subscription: PushSubscription): Promise<Response> {
  const { endpoint, keys } = subscription.toJSON();
  return fetch("/api/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth }, level: "big" }),
  });
}

const TOLD = "push-told";
const DAY = 86_400_000;

function remember(endpoint: string) {
  try {
    localStorage.setItem(TOLD, JSON.stringify({ endpoint, at: Date.now() }));
  } catch {}
}

function forget() {
  try {
    localStorage.removeItem(TOLD);
  } catch {}
}

function toldRecently(endpoint: string): boolean {
  try {
    const told = JSON.parse(localStorage.getItem(TOLD) ?? "null") as { endpoint?: unknown; at?: unknown } | null;
    return told?.endpoint === endpoint && typeof told.at === "number" && Date.now() - told.at < DAY;
  } catch {
    return false;
  }
}

async function refresh(subscription: PushSubscription) {
  if (toldRecently(subscription.endpoint)) return;
  try {
    if ((await tellServer(subscription)).ok) remember(subscription.endpoint);
  } catch {}
}

async function stillOn(publicKey: string): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration || !(await registration.pushManager.getSubscription())) return null;
  return withCurrentKey(registration, publicKey);
}

export function PushButton({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>("checking");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      let next: State;
      if (!supported()) next = isIos() && !isStandalone() ? "ios" : "unsupported";
      else if (Notification.permission === "denied") next = "blocked";
      else {
        const subscription = await stillOn(publicKey).catch(() => null);
        next = subscription ? "on" : "off";
        if (subscription) void refresh(subscription);
      }
      if (live) setState(next);
    })();
    return () => {
      live = false;
    };
  }, [publicKey]);

  async function turnOn() {
    setProblem(null);
    setState("working");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const subscription = await withCurrentKey(registration, publicKey);
      const response = await tellServer(subscription);
      if (!response.ok) {
        await subscription.unsubscribe().catch(() => {});
        throw new Error(`push ${response.status}`);
      }
      remember(subscription.endpoint);
      setState("on");
    } catch {
      setProblem("Notifications could not be turned on. Try again in a minute.");
      setState(Notification.permission === "denied" ? "blocked" : "off");
    }
  }

  async function turnOff() {
    setProblem(null);
    setState("working");
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        const { endpoint } = subscription;
        await subscription.unsubscribe();
        await fetch("/api/push", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint }),
        }).catch(() => {});
      }
      setState("off");
    } catch {
      setProblem("Notifications could not be turned off. Try again in a minute.");
      setState("on");
    }
  }

  const note: Partial<Record<State, string>> = {
    ios: "On iPhone, add this page to your home screen first (Share, then Add to Home Screen) and open it from there.",
    unsupported: "This browser cannot show notifications from websites.",
    blocked: "Notifications are blocked for this site. Allow them in your browser's site settings, then reload the page.",
    on: "Notifications are on in this browser.",
  };

  const button =
    "min-h-11 rounded-sm px-4 font-semibold disabled:cursor-wait disabled:opacity-60";

  return (
    <div className="grid justify-items-start">
      {state === "on" ? (
        <button type="button" onClick={turnOff} className={`${button} border border-ink/25 hover:border-ink`}>
          Turn off notifications
        </button>
      ) : state === "off" || state === "working" || state === "checking" ? (
        <button
          type="button"
          onClick={turnOn}
          disabled={state !== "off"}
          className={`${button} bg-ink text-page hover:bg-ink/85`}
        >
          {state === "working" ? "One moment" : "Turn on notifications"}
        </button>
      ) : null}
      <p aria-live="polite" className="text-sm text-muted not-empty:mt-2">
        {problem ?? note[state] ?? ""}
      </p>
    </div>
  );
}
