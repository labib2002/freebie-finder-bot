import { timingSafeEqual } from "node:crypto";
import { database } from "../../../../../db/client.ts";
import { linkChats, personFor } from "../../../../../people/people.ts";
import { closeSession, cookie, goTo, openSession, originOf, readCookie, sessionCookie, visitor } from "../../../../../people/session.ts";
import { confirmSteam, steamName, steamReturn } from "../../../../../people/steam.ts";
import { allow } from "../../../../limits.ts";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(request: Request) {
  const origin = originOf(request);
  const forgotten = cookie(request, "steam-state", "", { path: "/api/me/steam", maxAge: 0, sameSite: "Lax" });
  const failed = () => goTo(`${origin}/mine?problem=steam`, [forgotten]);
  const db = await database();
  const now = new Date();
  if (!(await allow(db, "steam-sign-in", request, 30, now))) return failed();
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const expected = readCookie(request, "steam-state") ?? "";
  if (!state || !same(state, expected)) return failed();
  const id = await confirmSteam(params, steamReturn(origin, state), now);
  if (!id) return failed();
  const label = await steamName(id);
  const current = await visitor(db, request, now);
  const person = await personFor(db, { kind: "steam", subject: id, label }, now, current?.id ?? null);
  await linkChats(db, person.id);
  const session = await openSession(db, person.id, now);
  if (current) await closeSession(db, request);
  return goTo(`${origin}/mine?in=steam`, [forgotten, sessionCookie(request, session)]);
}
