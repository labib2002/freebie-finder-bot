import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.APP_URL = "https://freebies.example";
  process.env.SMTP_URL = "smtp://127.0.0.1:1";
  process.env.MAIL_FROM = "Freebie Finder <alerts@freebies.example>";
  process.env.AUTH_SECRET = "test-secret-for-mail";
});

import { type AddressInfo, type Socket, createServer } from "node:net";
import { eq } from "drizzle-orm";
import { createTransport } from "nodemailer";
import * as offRoute from "../src/app/api/mail/off/route.ts";
import { POST as confirm } from "../src/app/api/me/email/confirm/route.ts";
import { POST as ask } from "../src/app/api/me/email/route.ts";
import { config } from "../src/config.ts";
import { type OutgoingMessage, type Subscriber, logins, signIns, subscribers } from "../src/db/schema.ts";
import { DEFAULT_STORES } from "../src/engine/types.ts";
import { HOUR } from "../src/engine/clock.ts";
import { checkOff, mailReady, offLink, sendEmail } from "../src/outlets/email.ts";
import { startSignIn } from "../src/people/sign-in.ts";
import { testDb } from "./helpers.ts";

const settings = config as unknown as { mail: { smtp: string | null; from: string | null }; secret: string | null };
const PASSWORD = "very-secret-pw";
const SITE = "https://freebies.example";

interface Received {
  from: string;
  to: string[];
  auth: string | null;
  raw: string;
}

/** Just enough SMTP for nodemailer: EHLO, AUTH PLAIN, MAIL, RCPT, DATA, QUIT. */
function smtpServer() {
  const received: Received[] = [];
  const plan = { auth: "235 2.7.0 Accepted", rcpt: "250 2.1.5 OK" };
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    let buffer = "";
    let data: string | null = null;
    let current = { from: "", to: [] as string[], auth: null as string | null };
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 test.local ESMTP");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (data !== null) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          const raw = (data + buffer.slice(0, end))
            .split("\r\n")
            .map((line) => (line.startsWith("..") ? line.slice(1) : line))
            .join("\r\n");
          buffer = buffer.slice(end + 5);
          data = null;
          received.push({ ...current, raw });
          say("250 2.0.0 Queued");
          continue;
        }
        const at = buffer.indexOf("\r\n");
        if (at < 0) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const verb = line.split(" ")[0].toUpperCase();
        if (verb === "EHLO" || verb === "HELO") say("250-test.local\r\n250-AUTH PLAIN\r\n250 8BITMIME");
        else if (verb === "AUTH") {
          current.auth = Buffer.from(line.split(" ")[2] ?? "", "base64").toString("utf8");
          say(plan.auth);
        } else if (verb === "MAIL") {
          current = { from: /<([^>]*)>/.exec(line)?.[1] ?? "", to: [], auth: current.auth };
          say("250 2.1.0 OK");
        } else if (verb === "RCPT") {
          if (plan.rcpt.startsWith("250")) current.to.push(/<([^>]*)>/.exec(line)?.[1] ?? "");
          say(plan.rcpt);
        } else if (verb === "DATA") {
          data = "";
          say("354 Go ahead");
        } else if (verb === "QUIT") {
          say("221 Bye");
          socket.end();
        } else say("250 OK");
      }
    });
  });
  return {
    received,
    plan,
    listen: () => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port))),
    close: () => {
      sockets.forEach((socket) => socket.destroy());
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function qpBytes(text: string): Buffer {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const hex = text.slice(i + 1, i + 3);
    if (text[i] === "=" && /^[0-9A-F]{2}$/i.test(hex)) {
      out.push(parseInt(hex, 16));
      i += 2;
    } else out.push(text.charCodeAt(i));
  }
  return Buffer.from(out);
}

function decodeHeader(value: string): string {
  return value
    .replace(/\?=\s+(?==\?)/g, "?=")
    .replace(/(?:=\?utf-8\?[bq]\?[^?]*\?=)+/gi, (run) =>
      Buffer.concat(
        [...run.matchAll(/=\?utf-8\?([bq])\?([^?]*)\?=/gi)].map(([, kind, text]) =>
          kind.toLowerCase() === "b" ? Buffer.from(text, "base64") : qpBytes(text.replace(/_/g, " ")),
        ),
      ).toString("utf8"),
    );
}

function split(raw: string) {
  const at = raw.indexOf("\r\n\r\n");
  const headers = new Map<string, string>();
  for (const line of raw.slice(0, at).replace(/\r\n[ \t]+/g, " ").split("\r\n")) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { headers, body: raw.slice(at + 4) };
}

function decodeBody(body: string, encoding = "7bit"): string {
  if (encoding.toLowerCase() === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  if (encoding.toLowerCase() === "quoted-printable") return qpBytes(body.replace(/=\r\n/g, "")).toString("utf8");
  return body;
}

function read(mail: Received) {
  const { headers, body } = split(mail.raw);
  const boundary = /boundary="?([^";]+)"?/.exec(headers.get("content-type") ?? "")?.[1];
  const parts: Record<string, string> = {};
  if (boundary) {
    for (const piece of body.split(`--${boundary}`).slice(1, -1)) {
      const part = split(piece.replace(/^\r\n/, ""));
      const type = (part.headers.get("content-type") ?? "").split(";")[0].trim();
      parts[type] = decodeBody(part.body.replace(/\r\n$/, ""), part.headers.get("content-transfer-encoding"));
    }
  } else parts[(headers.get("content-type") ?? "text/plain").split(";")[0].trim()] = decodeBody(body, headers.get("content-transfer-encoding"));
  const header = (name: string) => headers.get(name.toLowerCase()) ?? null;
  return { header, subject: decodeHeader(header("subject") ?? ""), text: parts["text/plain"] ?? "", html: parts["text/html"] ?? "" };
}

const smtp = smtpServer();
let port = 0;

beforeAll(async () => {
  port = await smtp.listen();
  settings.mail.smtp = `smtp://reader:${PASSWORD}@127.0.0.1:${port}`;
});
afterAll(() => smtp.close());
beforeEach(() => {
  smtp.received.length = 0;
  smtp.plan.auth = "235 2.7.0 Accepted";
  smtp.plan.rcpt = "250 2.1.5 OK";
});

function subscriber(overrides: Partial<Subscriber> = {}): Subscriber {
  return {
    id: 7,
    kind: "email",
    address: "reader@example.com",
    personId: null,
    pushKeys: null,
    level: "good",
    stores: DEFAULT_STORES,
    createdAt: new Date(),
    pausedAt: null,
    goneAt: null,
    ...overrides,
  };
}

const message: OutgoingMessage = {
  html: '<b>&lt;script&gt;alert(1)&lt;/script&gt; Ведьмак 3</b> is free on <i>GOG</i>\n<s>$39.99</s> <a href="javascript:alert(1)">bad</a> <a href="https://www.gog.com/game/witcher?a=1&amp;b=2">GOG page</a> <img src=x onerror=alert(1)>',
  photo: "https://images.example/witcher.jpg",
  button: { text: "Get it on GOG", url: "https://www.gog.com/game/witcher" },
  more: [{ text: "All free games", url: `${SITE}/` }],
  silent: false,
  plain: {
    title: 'Бесплатно: <script>alert("x")</script> Ведьмак 3\r\nBcc: evil@attacker.example',
    body: "Free to keep on GOG until Sunday.",
    url: "https://www.gog.com/game/witcher",
  },
};

describe("email outlet", () => {
  it("sends both parts through real SMTP with safe headers and HTML", async () => {
    const outcome = await sendEmail(subscriber(), message);
    expect(outcome.ok).toBe(true);
    expect(smtp.received).toHaveLength(1);
    const [mail] = smtp.received;
    expect(mail.auth).toBe(`\0reader\0${PASSWORD}`);
    expect(mail.from).toBe("alerts@freebies.example");
    expect(mail.to).toEqual(["reader@example.com"]);

    const got = read(mail);
    expect(got.subject).not.toMatch(/[\r\n]/);
    expect(got.subject).toMatch(/^Бесплатно: <script>alert\("x"\)<\/script> Ведьмак 3 ?Bcc: evil@attacker\.example$/);
    expect(got.header("bcc")).toBeNull();
    expect(got.header("to")).toContain("reader@example.com");
    expect(got.header("from")).toContain("alerts@freebies.example");
    expect(got.header("content-type")).toMatch(/multipart\/alternative/);

    const unsubscribe = got.header("list-unsubscribe")!.replace(/\s+/g, "");
    const key = /^<https:\/\/freebies\.example\/api\/mail\/off\?s=7&k=([\w-]+)>$/.exec(unsubscribe)?.[1];
    expect(key).toBeTruthy();
    expect(checkOff(7, key!)).toBe(true);
    expect(unsubscribe).not.toContain("reader");
    expect(got.header("list-unsubscribe-post")).toBe("List-Unsubscribe=One-Click");

    expect(got.text).toContain("Free to keep on GOG until Sunday.");
    expect(got.text).toContain("Get it on GOG: https://www.gog.com/game/witcher");
    expect(got.text).toContain(`All free games: ${SITE}/`);
    expect(got.text).toContain("You asked Freebie Finder for these emails.");
    expect(got.text).toContain(offLink(7));

    expect(got.html).not.toMatch(/<script|<img src=x|javascript:|<[^>]*onerror/i);
    expect(got.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Ведьмак 3");
    expect(got.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(got.html).toContain("<s>$39.99</s>");
    expect(got.html).toContain('href="https://www.gog.com/game/witcher?a=1&amp;b=2"');
    expect(got.html).toContain('<img src="https://images.example/witcher.jpg" alt=""');
    expect(got.html).toContain("Get it on GOG");
    expect(got.html).toContain("#ffd60a");
    expect(got.html).toContain("560");
    expect(got.html).toContain(">Stop these emails</a>");
    expect(got.html).toContain(offLink(7).replace(/&/g, "&amp;"));
    expect(got.html).toContain("prefers-color-scheme: dark");
  });

  it("leaves out pictures that are not https", async () => {
    await sendEmail(subscriber(), { ...message, photo: "http://images.example/witcher.jpg" });
    expect(read(smtp.received[0]).html).not.toContain("images.example");
  });

  it("tries again after 4xx", async () => {
    smtp.plan.rcpt = "451 4.3.0 Try again later";
    const outcome = await sendEmail(subscriber(), message);
    expect(outcome).toMatchObject({ ok: false });
    expect(outcome.ok === false && outcome.permanent).toBeFalsy();
  });

  it("gives up on an unknown recipient without naming it", async () => {
    smtp.plan.rcpt = "550 5.1.1 <reader@example.com> No such user";
    const outcome = await sendEmail(subscriber(), message);
    expect(outcome).toMatchObject({ ok: false, permanent: true, gone: true });
    expect(outcome.ok === false && outcome.error).not.toContain("reader");
  });

  it("reports a refused login clearly, as something to try again, without the password", async () => {
    smtp.plan.auth = "535 5.7.8 Authentication failed";
    const outcome = await sendEmail(subscriber(), message);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.permanent).toBeFalsy();
    expect(outcome.error).toMatch(/login/);
    expect(outcome.error).not.toContain(PASSWORD);
    expect(outcome.error).not.toContain("reader");
  });

  it("tries again when the server cannot be reached", async () => {
    const closed = smtpServer();
    const unused = await closed.listen();
    await closed.close();
    const mailer = createTransport({ url: `smtp://127.0.0.1:${unused}`, connectionTimeout: 2000 });
    const outcome = await sendEmail(subscriber(), message, mailer);
    expect(outcome).toMatchObject({ ok: false });
    expect(outcome.ok === false && outcome.permanent).toBeFalsy();
  });

  it("checks unsubscribe keys", () => {
    const key = new URL(offLink(12)).searchParams.get("k")!;
    expect(offLink(12)).toBe(`${SITE}/mail/off?s=12&k=${key}`);
    expect(checkOff("12", key)).toBe(true);
    expect(checkOff(13, key)).toBe(false);
    expect(checkOff(12, `${key.slice(0, -1)}${key.endsWith("A") ? "B" : "A"}`)).toBe(false);
    expect(checkOff(12, "")).toBe(false);
    expect(checkOff("12abc", key)).toBe(false);
  });
});

describe("mail ready", () => {
  const change = (patch: Partial<{ smtp: string | null; from: string | null; secret: string | null }>, check: () => void) => {
    const before = { smtp: settings.mail.smtp, from: settings.mail.from, secret: settings.secret };
    if ("smtp" in patch) settings.mail.smtp = patch.smtp!;
    if ("from" in patch) settings.mail.from = patch.from!;
    if ("secret" in patch) settings.secret = patch.secret!;
    try {
      check();
    } finally {
      settings.mail.smtp = before.smtp;
      settings.mail.from = before.from;
      settings.secret = before.secret;
    }
  };

  it("is ready with every setting", () => expect(mailReady()).toBe(true));
  it.each([["smtp"], ["from"], ["secret"]] as const)("is not ready without %s", (name) => {
    change({ [name]: null }, () => expect(mailReady()).toBe(false));
  });
  it("is not ready on the resend.dev test sender", () => {
    change({ from: "Freebies <onboarding@resend.dev>" }, () => expect(mailReady()).toBe(false));
    change({ from: "alerts@RESEND.DEV" }, () => expect(mailReady()).toBe(false));
  });
  it("does not send when not ready", async () => {
    let outcome: Awaited<ReturnType<typeof sendEmail>> | null = null;
    const before = settings.mail.from;
    settings.mail.from = null;
    try {
      outcome = await sendEmail(subscriber(), message);
    } finally {
      settings.mail.from = before;
    }
    expect(outcome).toMatchObject({ ok: false, permanent: true });
    expect(smtp.received).toHaveLength(0);
  });
});

describe("email routes", () => {
  let test: Awaited<ReturnType<typeof testDb>>;
  const shared = globalThis as unknown as { freebieDb?: Promise<unknown> };

  beforeAll(async () => {
    test = await testDb();
    shared.freebieDb = Promise.resolve({ db: test.db, script: async () => {}, close: async () => {} });
  });
  afterAll(async () => {
    shared.freebieDb = undefined;
    await test.close();
  });
  beforeEach(() => test.reset());

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${SITE}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: SITE, "x-real-ip": "203.0.113.9", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  const linkIn = (mail: Received) => {
    const found = /https:\/\/freebies\.example\/mail\/in\?t=(\S+)/.exec(read(mail).text);
    return decodeURIComponent(found![1]);
  };

  it("goes from the request to signed in with alerts, once", async () => {
    await test.db.insert(subscribers).values({
      kind: "email",
      address: "reader@example.com",
      level: "big",
      stores: null,
      pausedAt: new Date(),
      goneAt: new Date(),
    });

    const asked = await ask(post("/api/me/email", { email: "  Reader@Example.COM ", alerts: "all" }));
    expect(asked.status).toBe(200);
    expect(await asked.json()).toEqual({ ok: true });
    expect(smtp.received).toHaveLength(1);
    const mail = read(smtp.received[0]);
    expect(smtp.received[0].to).toEqual(["reader@example.com"]);
    expect(mail.subject).toBe("Your link for Freebie Finder");
    expect(mail.text).toContain("It works for one hour.");
    expect(mail.text).toContain("If you did not ask for this, ignore it. Nothing happens without the click.");
    expect(mail.header("list-unsubscribe")).toBeNull();
    const token = linkIn(smtp.received[0]);

    const done = await confirm(post("/api/me/email/confirm", { token }));
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, alerts: "all" });
    const cookie = done.headers.getSetCookie().find((value) => value.startsWith("__Host-session="));
    expect(cookie).toBeTruthy();

    const [login] = await test.db.select().from(logins).where(eq(logins.kind, "email"));
    expect(login).toMatchObject({ subject: "reader@example.com", label: "reader@example.com" });
    const [row] = await test.db.select().from(subscribers);
    expect(row).toMatchObject({ kind: "email", level: "all", stores: null, personId: login.personId, pausedAt: null, goneAt: null });

    const again = await confirm(post("/api/me/email/confirm", { token }));
    expect(again.status).toBe(410);
    expect(await again.json()).toEqual({ error: "This link is too old or was already used. Ask for a new one." });

    const session = cookie!.split(";")[0];
    await ask(post("/api/me/email", { email: "second@example.com", alerts: null }, { cookie: session }));
    const second = await confirm(post("/api/me/email/confirm", { token: linkIn(smtp.received[1]) }));
    expect(await second.json()).toEqual({ ok: true, alerts: null });
    const both = await test.db.select().from(logins).where(eq(logins.kind, "email"));
    expect(new Set(both.map((l) => l.personId))).toEqual(new Set([login.personId]));
    expect(await test.db.select().from(subscribers)).toHaveLength(1);
  });

  it("creates the subscriber with the default stores", async () => {
    await ask(post("/api/me/email", { email: "new@example.com", alerts: "good" }));
    await confirm(post("/api/me/email/confirm", { token: linkIn(smtp.received[0]) }));
    const [row] = await test.db.select().from(subscribers);
    expect(row).toMatchObject({ kind: "email", address: "new@example.com", level: "good", stores: DEFAULT_STORES });
  });

  it("refuses an old or unknown token", async () => {
    const old = await startSignIn(test.db, { kind: "email", joins: null, address: "old@example.com", alerts: null, lasts: HOUR }, new Date(Date.now() - 2 * HOUR));
    expect((await confirm(post("/api/me/email/confirm", { token: old.token }))).status).toBe(410);
    expect((await confirm(post("/api/me/email/confirm", { token: "made-up" }))).status).toBe(410);
    expect((await confirm(post("/api/me/email/confirm", "{broken"))).status).toBe(410);
    expect(await test.db.select().from(logins)).toEqual([]);
  });

  it("sends at most three links an hour to one address and says nothing about it", async () => {
    for (let i = 0; i < 4; i++) {
      const response = await ask(post("/api/me/email", { email: "busy@example.com", alerts: null }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    }
    expect(smtp.received).toHaveLength(3);
    expect(await test.db.select().from(signIns)).toHaveLength(3);
  });

  it("lets one caller ask ten times an hour", async () => {
    for (let i = 0; i < 10; i++) expect((await ask(post("/api/me/email", { email: `p${i}@example.com`, alerts: null }))).status).toBe(200);
    expect((await ask(post("/api/me/email", { email: "p10@example.com", alerts: null }))).status).toBe(429);
    expect((await ask(post("/api/me/email", { email: "p10@example.com", alerts: null }, { "x-real-ip": "198.51.100.1" }))).status).toBe(200);
  });

  it("refuses cross-site requests, bad addresses and a missing setup", async () => {
    const crossSite = { "sec-fetch-site": "cross-site", origin: "https://evil.example" };
    expect((await ask(post("/api/me/email", { email: "a@example.com", alerts: null }, crossSite))).status).toBe(403);
    expect((await confirm(post("/api/me/email/confirm", { token: "x" }, crossSite))).status).toBe(403);
    for (const email of ["not an address", "a@example.com\r\nBcc: b@example.com", `${"a".repeat(250)}@example.com`, ""]) {
      expect((await ask(post("/api/me/email", { email, alerts: null }))).status).toBe(400);
    }
    expect((await ask(post("/api/me/email", { email: "a@example.com", alerts: "loud" }))).status).toBe(400);

    const before = settings.mail.from;
    settings.mail.from = "onboarding@resend.dev";
    try {
      const response = await ask(post("/api/me/email", { email: "a@example.com", alerts: null }));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "Email is not set up yet" });
    } finally {
      settings.mail.from = before;
    }
    expect(smtp.received).toHaveLength(0);
  });

  it("answers 502 when the link cannot be sent", async () => {
    smtp.plan.rcpt = "451 4.3.0 Try again later";
    const response = await ask(post("/api/me/email", { email: "a@example.com", alerts: null }));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "The email could not be sent. Try again in a minute." });
  });

  it("stops the emails with one click, twice if need be, and only with the right key", async () => {
    const [row] = await test.db.insert(subscribers).values({ kind: "email", address: "off@example.com", level: "good" }).returning();
    const [push] = await test.db
      .insert(subscribers)
      .values({ kind: "push", address: "https://fcm.googleapis.com/fcm/send/x", level: "good" })
      .returning();
    const key = new URL(offLink(row.id)).searchParams.get("k")!;
    const oneClick = (id: number, k: string) =>
      new Request(`${SITE}/api/mail/off?s=${id}&k=${encodeURIComponent(k)}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      });

    const wrong = await offRoute.POST(oneClick(row.id, `${key.startsWith("x") ? "y" : "x"}${key.slice(1)}`));
    expect(wrong.status).toBe(400);
    expect(await test.db.select().from(subscribers)).toHaveLength(2);

    expect((await offRoute.POST(oneClick(row.id, key))).status).toBe(200);
    expect(await test.db.select().from(subscribers).where(eq(subscribers.id, row.id))).toEqual([]);
    const twice = await offRoute.POST(oneClick(row.id, key));
    expect(twice.status).toBe(200);
    expect(await twice.json()).toEqual({ ok: true });

    const pushKey = new URL(offLink(push.id)).searchParams.get("k")!;
    const fromPage = await offRoute.POST(post("/api/mail/off", { s: String(push.id), k: pushKey }));
    expect(fromPage.status).toBe(200);
    expect(await test.db.select().from(subscribers)).toHaveLength(1);

    expect((await offRoute.POST(post("/api/mail/off", { s: "1", k: "nope" }))).status).toBe(400);
    expect("GET" in offRoute).toBe(false);
  });
});
