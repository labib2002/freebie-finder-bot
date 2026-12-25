import { ECDH } from "node:crypto";
import { sendNotification } from "web-push";
import { config } from "../config.ts";
import type { OutgoingMessage, Subscriber } from "../db/schema.ts";
import type { SendOutcome } from "./types.ts";

const PUSH_HOSTS = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
const PUSH_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

/** Only the browser vendors' push services, so nobody can make the server call an address of their choosing. */
export function isPushEndpoint(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password) return false;
  const host = parsed.hostname;
  return PUSH_HOSTS.has(host) || PUSH_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

function decode(text: string): Buffer | null {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return null;
  return Buffer.from(text.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"), "base64url");
}

/** web-push throws on keys it cannot use, before any network call, so such a browser can never be reached. */
export function usableKeys(keys: { p256dh: string; auth: string }): boolean {
  const auth = decode(keys.auth);
  const p256dh = decode(keys.p256dh);
  if (!auth || auth.length !== 16 || !p256dh || p256dh.length !== 65 || p256dh[0] !== 0x04) return false;
  try {
    ECDH.convertKey(p256dh, "prime256v1");
    return true;
  } catch {
    return false;
  }
}

export const PUSH_TTL_SECONDS = 6 * 3600;

type Notify = typeof sendNotification;

export async function sendPush(
  subscriber: Subscriber,
  message: OutgoingMessage,
  notify: Notify = sendNotification,
): Promise<SendOutcome> {
  const { publicKey, privateKey } = config.push;
  if (!publicKey || !privateKey) return { ok: false, error: "Push keys are not configured", permanent: true };
  if (!subscriber.pushKeys || !isPushEndpoint(subscriber.address) || !usableKeys(subscriber.pushKeys)) {
    return { ok: false, error: "Not a usable push subscription", permanent: true, gone: true };
  }
  try {
    await notify(
      { endpoint: subscriber.address, keys: subscriber.pushKeys },
      JSON.stringify({ title: message.plain.title, body: message.plain.body, url: message.plain.url }),
      {
        TTL: PUSH_TTL_SECONDS,
        timeout: 15_000,
        vapidDetails: { subject: config.appUrl.replace(/^http:/, "https:"), publicKey, privateKey },
      },
    );
    return { ok: true, messageId: null };
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode;
    if (typeof status !== "number") {
      return { ok: false, error: `Push service could not be reached (${error instanceof Error ? error.message : "error"})` };
    }
    if (status === 404 || status === 410) return { ok: false, error: `Push service answered ${status}`, permanent: true, gone: true };
    if (status === 429) {
      const header = (error as { headers?: Record<string, string> }).headers?.["retry-after"];
      const seconds = Number(header);
      return { ok: false, error: "Push service asked us to slow down", retryAfterMs: (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000 };
    }
    if (status >= 500) return { ok: false, error: `Push service answered ${status}` };
    return { ok: false, error: `Push service answered ${status}`, permanent: true };
  }
}
