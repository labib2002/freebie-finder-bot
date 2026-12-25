import { MINUTE } from "../engine/clock.ts";
import { USER_AGENT } from "../engine/sources/http.ts";

export const STEAM_LOGIN = "https://steamcommunity.com/openid/login";
const OPENID = "http://specs.openid.net/auth/2.0";
const SELECT = `${OPENID}/identifier_select`;
const CLAIMED = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const MUST_SIGN = ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"];
const TIMEOUT = 10_000;

export const steamReturn = (origin: string, state: string) => `${origin}/api/me/steam/back?state=${encodeURIComponent(state)}`;

export function steamLoginUrl(origin: string, state: string): string {
  const url = new URL(STEAM_LOGIN);
  url.search = new URLSearchParams({
    "openid.ns": OPENID,
    "openid.mode": "checkid_setup",
    "openid.return_to": steamReturn(origin, state),
    "openid.realm": origin,
    "openid.identity": SELECT,
    "openid.claimed_id": SELECT,
  }).toString();
  return url.toString();
}

function nonceTime(nonce: string): number | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(nonce);
  const time = match ? Date.parse(match[1]) : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/** The Steam id in a returned answer, once Steam itself has confirmed it. */
export async function confirmSteam(
  params: URLSearchParams,
  expectedReturn: string,
  now: Date,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const get = (name: string) => params.get(`openid.${name}`);
  if (get("ns") !== OPENID || get("mode") !== "id_res") return null;
  if (get("op_endpoint") !== STEAM_LOGIN || get("return_to") !== expectedReturn) return null;
  const claimed = get("claimed_id") ?? "";
  const id = CLAIMED.exec(claimed)?.[1];
  if (!id || get("identity") !== claimed) return null;
  const signed = (get("signed") ?? "").split(",");
  if (!MUST_SIGN.every((name) => signed.includes(name)) || !get("sig") || !get("assoc_handle")) return null;
  const issued = nonceTime(get("response_nonce") ?? "");
  if (issued === null || now.getTime() - issued > 10 * MINUTE || issued - now.getTime() > 5 * MINUTE) return null;

  const body = new URLSearchParams();
  for (const [name, value] of params) if (name.startsWith("openid.")) body.append(name, value);
  body.set("openid.mode", "check_authentication");
  try {
    const response = await fetchImpl(STEAM_LOGIN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
      body: body.toString(),
      signal: AbortSignal.timeout(TIMEOUT),
      redirect: "error",
    });
    if (!response.ok) return null;
    const lines = (await response.text()).split("\n").map((line) => line.trim());
    return lines.includes("is_valid:true") ? id : null;
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const point = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

/** The public name on a Steam profile, or null when it cannot be read. */
export async function steamName(id: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (!/^\d{17}$/.test(id)) return null;
  try {
    const response = await fetchImpl(`https://steamcommunity.com/profiles/${id}/?xml=1`, {
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) return null;
    const match = /<steamID>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))\s*<\/steamID>/.exec(await response.text());
    if (!match) return null;
    const name = (match[1] ?? decode(match[2] ?? "")).trim();
    return name ? name.slice(0, 100) : null;
  } catch {
    return null;
  }
}
