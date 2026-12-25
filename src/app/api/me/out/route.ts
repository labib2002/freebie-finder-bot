import { database } from "../../../../db/client.ts";
import { closeSession, endedCookie, fromThisSite, privately } from "../../../../people/session.ts";

export async function POST(request: Request) {
  if (!fromThisSite(request)) return privately({ error: "Not allowed" }, 403);
  await closeSession(await database(), request);
  return privately({ ok: true }, 200, [endedCookie(request)]);
}
