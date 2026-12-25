import { database } from "../../../../db/client.ts";
import { readState } from "../../../../db/queries.ts";
import type { BotIdentity } from "../../../../outlets/types.ts";
import type { TelegramAnswer, TelegramSignIn } from "../../../../people/api.ts";
import { collectSignIn, startSignIn } from "../../../../people/sign-in.ts";
import { cookie, fromThisSite, openSession, privately, readCookie, sessionCookie, visitor } from "../../../../people/session.ts";
import { codeFor } from "../../../../site/qr.ts";
import { allow } from "../../../limits.ts";

export const dynamic = "force-dynamic";

const ASKING = "telegram-asking";
const PATH = "/api/me/telegram";

export async function POST(request: Request) {
  if (!fromThisSite(request)) return privately({ error: "Not allowed" }, 403);
  const db = await database();
  const now = new Date();
  const bot = await readState<BotIdentity>(db, "bot");
  if (!bot?.username) return privately({ error: "Telegram sign-in is not ready yet" }, 503);
  if (!(await allow(db, "telegram-sign-in", request, 20, now))) {
    return privately({ error: "Too many tries. Try again in an hour." }, 429);
  }
  const joins = (await visitor(db, request, now))?.id ?? null;
  const started = await startSignIn(db, { kind: "telegram", joins }, now);
  const link = `https://t.me/${bot.username}?start=in_${started.token}`;
  const body: TelegramSignIn = {
    link,
    code: codeFor(link),
    number: started.number,
    expiresAt: started.expiresAt.getTime(),
  };
  const lasts = (started.expiresAt.getTime() - now.getTime()) / 1000;
  return privately(body, 200, [cookie(request, ASKING, started.browser, { path: PATH, maxAge: lasts, sameSite: "Strict" })]);
}

export async function GET(request: Request) {
  const browser = readCookie(request, ASKING);
  if (!browser) return privately({ state: "expired" } satisfies TelegramAnswer);
  const db = await database();
  const now = new Date();
  const result = await collectSignIn(db, browser, now);
  if (result.state === "waiting") return privately({ state: "waiting" } satisfies TelegramAnswer);
  const ended = cookie(request, ASKING, "", { path: PATH, maxAge: 0, sameSite: "Strict" });
  if (result.state !== "done") return privately({ state: result.state } satisfies TelegramAnswer, 200, [ended]);
  const session = await openSession(db, result.personId, now);
  return privately({ state: "done" } satisfies TelegramAnswer, 200, [sessionCookie(request, session), ended]);
}
