import { and, count, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { config } from "../../../../config.ts";
import { database } from "../../../../db/client.ts";
import { signIns } from "../../../../db/schema.ts";
import { HOUR, before } from "../../../../engine/clock.ts";
import { mailReady, sendSignInMail } from "../../../../outlets/email.ts";
import { fromThisSite, privately, visitor } from "../../../../people/session.ts";
import { startSignIn } from "../../../../people/sign-in.ts";
import { allow } from "../../../limits.ts";

export const dynamic = "force-dynamic";

const PER_ADDRESS = 3;

const address = z
  .string()
  .max(400)
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.string().min(3).max(254).regex(/^[^\r\n]*$/).pipe(z.email()));

const input = z.object({
  email: address,
  alerts: z.enum(["big", "good", "all"]).nullable().default(null),
});

export async function POST(request: Request) {
  if (!fromThisSite(request)) return privately({ error: "Not allowed" }, 403);
  if (!mailReady()) return privately({ error: "Email is not set up yet" }, 503);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return privately({ error: "That does not look like an email address." }, 400);
  const { email, alerts } = parsed.data;
  const db = await database();
  const now = new Date();
  if (!(await allow(db, "email-sign-in", request, 10, now))) {
    return privately({ error: "Too many tries. Try again in an hour." }, 429);
  }
  const [recent] = await db
    .select({ n: count() })
    .from(signIns)
    .where(and(eq(signIns.kind, "email"), eq(signIns.address, email), gt(signIns.createdAt, before(now, HOUR))));
  if (recent.n >= PER_ADDRESS) return privately({ ok: true });

  const joins = (await visitor(db, request, now))?.id ?? null;
  const started = await startSignIn(db, { kind: "email", joins, address: email, alerts, lasts: HOUR }, now);
  const sent = await sendSignInMail(email, `${config.appUrl}/mail/in?t=${encodeURIComponent(started.token)}`, alerts);
  if (!sent.ok) {
    console.error(`Sign-in email failed: ${sent.error}`);
    return privately({ error: "The email could not be sent. Try again in a minute." }, 502);
  }
  return privately({ ok: true });
}
