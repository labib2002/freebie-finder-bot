import { and, eq, gt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Person, people, sessions } from "../db/schema.ts";
import { DAY } from "../engine/clock.ts";
import { hashOf, newToken } from "./sign-in.ts";

export const SESSION_DAYS = 180;

export function originOf(request: Request): string {
  const first = (name: string) => request.headers.get(name)?.split(",")[0].trim() || null;
  const url = new URL(request.url);
  const proto = first("x-forwarded-proto") ?? url.protocol.replace(/:$/, "");
  const host = first("x-forwarded-host") ?? first("host") ?? url.host;
  return `${proto}://${host}`.toLowerCase();
}

export function fromThisSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (site === null && origin === null) return false;
  if (site !== null && site !== "same-origin") return false;
  return origin === null || origin.toLowerCase() === originOf(request);
}

const secure = (request: Request) => originOf(request).startsWith("https:");
const cookieName = (request: Request) => (secure(request) ? "__Host-session" : "session");

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || null;
  }
  return null;
}

/** A Set-Cookie value. Everything here is HttpOnly, and Secure on https. */
export function cookie(request: Request, name: string, value: string, options: { path: string; maxAge: number; sameSite: "Lax" | "Strict" }): string {
  const parts = [`${name}=${value}`, `Path=${options.path}`, `Max-Age=${Math.max(0, Math.floor(options.maxAge))}`, "HttpOnly", `SameSite=${options.sameSite}`];
  if (secure(request)) parts.push("Secure");
  return parts.join("; ");
}

export function sessionCookie(request: Request, session: { token: string; expiresAt: Date }): string {
  const maxAge = (session.expiresAt.getTime() - Date.now()) / 1000;
  return cookie(request, cookieName(request), session.token, { path: "/", maxAge, sameSite: "Lax" });
}

export function endedCookie(request: Request): string {
  return cookie(request, cookieName(request), "", { path: "/", maxAge: 0, sameSite: "Lax" });
}

export async function openSession(db: Db, personId: number, now: Date): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY);
  await db.insert(sessions).values({ id: hashOf(token), personId, createdAt: now, expiresAt });
  return { token, expiresAt };
}

export async function closeSession(db: Db, request: Request): Promise<void> {
  const token = readCookie(request, cookieName(request));
  if (token) await db.delete(sessions).where(eq(sessions.id, hashOf(token)));
}

/** The person behind a request and until when they stay signed in. */
export async function sessionOf(db: Db, request: Request, now: Date): Promise<{ person: Person; token: string; expiresAt: Date } | null> {
  const token = readCookie(request, cookieName(request));
  if (!token) return null;
  const [row] = await db
    .select({ person: people, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(people, eq(people.id, sessions.personId))
    .where(and(eq(sessions.id, hashOf(token)), gt(sessions.expiresAt, now)));
  if (!row) return null;
  if (now.getTime() - row.person.seenAt.getTime() >= DAY) {
    await db.update(people).set({ seenAt: now }).where(eq(people.id, row.person.id));
    row.person.seenAt = now;
  }
  return { ...row, token };
}

const EXTEND_AFTER = 30 * DAY;

/** Whoever keeps coming back stays signed in. The token stays the same, so other open tabs notice nothing. */
export async function stayIn(db: Db, session: { token: string; expiresAt: Date }, now: Date): Promise<{ token: string; expiresAt: Date } | null> {
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY);
  if (expiresAt.getTime() - session.expiresAt.getTime() < EXTEND_AFTER) return null;
  await db.update(sessions).set({ expiresAt }).where(eq(sessions.id, hashOf(session.token)));
  return { token: session.token, expiresAt };
}

/** The person behind a request, from its cookie. */
export async function visitor(db: Db, request: Request, now: Date): Promise<Person | null> {
  return (await sessionOf(db, request, now))?.person ?? null;
}

/** Answers under /api/me are never kept by a cache. */
export function privately(body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ "cache-control": "private, no-store" });
  cookies.forEach((value) => headers.append("set-cookie", value));
  return Response.json(body, { status, headers });
}

export function goTo(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ "cache-control": "private, no-store", location });
  cookies.forEach((value) => headers.append("set-cookie", value));
  return new Response(null, { status: 302, headers });
}
