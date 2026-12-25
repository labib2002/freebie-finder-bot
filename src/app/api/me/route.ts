import { database } from "../../../db/client.ts";
import { forget, meOf } from "../../../people/people.ts";
import { endedCookie, fromThisSite, privately, sessionCookie, sessionOf, stayIn, visitor } from "../../../people/session.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const db = await database();
  const now = new Date();
  const found = await sessionOf(db, request, now);
  const me = await meOf(db, found?.person ?? null);
  const longer = found && (await stayIn(db, found, now));
  return privately(me, 200, longer ? [sessionCookie(request, longer)] : []);
}

export async function DELETE(request: Request) {
  if (!fromThisSite(request)) return privately({ error: "Not allowed" }, 403);
  const db = await database();
  const person = await visitor(db, request, new Date());
  if (person) await forget(db, person.id);
  return privately({ ok: true }, 200, [endedCookie(request)]);
}
