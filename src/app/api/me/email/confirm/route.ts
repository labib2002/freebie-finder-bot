import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { database } from "../../../../../db/client.ts";
import { signIns, subscribers } from "../../../../../db/schema.ts";
import { DEFAULT_STORES } from "../../../../../engine/types.ts";
import { fromThisSite, openSession, privately, sessionCookie } from "../../../../../people/session.ts";
import { approveSignIn, openSignIn } from "../../../../../people/sign-in.ts";

export const dynamic = "force-dynamic";

const input = z.object({ token: z.string().min(1).max(200) });

const TOO_OLD = "This link is too old or was already used. Ask for a new one.";

export async function POST(request: Request) {
  if (!fromThisSite(request)) return privately({ error: "Not allowed" }, 403);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return privately({ error: TOO_OLD }, 410);
  const db = await database();
  const now = new Date();
  const signIn = await openSignIn(db, parsed.data.token, now);
  if (!signIn || signIn.kind !== "email" || !signIn.address) return privately({ error: TOO_OLD }, 410);

  const address = signIn.address;
  let personId: number;
  try {
    personId = (await approveSignIn(db, signIn, { kind: "email", subject: address, label: address }, now)).id;
  } catch {
    return privately({ error: TOO_OLD }, 410);
  }
  const [used] = await db
    .update(signIns)
    .set({ status: "used" })
    .where(and(eq(signIns.id, signIn.id), eq(signIns.status, "approved")))
    .returning({ id: signIns.id });
  if (!used) return privately({ error: TOO_OLD }, 410);

  const alerts = signIn.alerts;
  if (alerts) {
    await db
      .insert(subscribers)
      .values({ kind: "email", address, level: alerts, stores: DEFAULT_STORES, personId, createdAt: now })
      .onConflictDoUpdate({
        target: subscribers.address,
        set: { level: alerts, personId, pausedAt: null, goneAt: null },
        where: eq(subscribers.kind, "email"),
      });
  }
  const session = await openSession(db, personId, now);
  return privately({ ok: true, alerts }, 200, [sessionCookie(request, session)]);
}
