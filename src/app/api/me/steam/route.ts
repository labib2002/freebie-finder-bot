import { randomBytes } from "node:crypto";
import { cookie, goTo, originOf } from "../../../../people/session.ts";
import { steamLoginUrl } from "../../../../people/steam.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const state = randomBytes(18).toString("base64url");
  const remembered = cookie(request, "steam-state", state, { path: "/api/me/steam", maxAge: 600, sameSite: "Lax" });
  return goTo(steamLoginUrl(originOf(request), state), [remembered]);
}
