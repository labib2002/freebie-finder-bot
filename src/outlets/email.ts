import { createHmac, timingSafeEqual } from "node:crypto";
import { createTransport } from "nodemailer";
import { config } from "../config.ts";
import type { AlertLevel, OutgoingMessage, Subscriber } from "../db/schema.ts";
import type { SendOutcome } from "./types.ts";

export interface Mail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}

export interface Mailer {
  sendMail(mail: Mail): Promise<{ messageId?: string | null }>;
}

const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, " ").trim();

function senderAddress(from: string): string {
  const inside = /<([^>]*)>/.exec(from);
  return (inside ? inside[1] : from).trim().toLowerCase();
}

/** resend.dev is a test sender: its mail reaches nobody but the owner of the account. */
export function mailReady(): boolean {
  const { smtp, from } = config.mail;
  if (!smtp || !from || !config.secret) return false;
  const domain = senderAddress(from).split("@").pop() ?? "";
  return domain !== "resend.dev" && !domain.endsWith(".resend.dev");
}

let shared: Mailer | null = null;

function defaultMailer(): Mailer {
  shared ??= createTransport({
    url: config.mail.smtp!,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    tls: { rejectUnauthorized: true },
  });
  return shared;
}

function keyFor(id: string): string {
  return createHmac("sha256", config.secret ?? "").update(`mail-off:${id}`).digest("base64url");
}

/** The page with a button, for people. */
export function offLink(subscriberId: number): string {
  return `${config.appUrl}/mail/off?s=${subscriberId}&k=${keyFor(String(subscriberId))}`;
}

/** For mail programs that unsubscribe with one click. */
function oneClickLink(subscriberId: number): string {
  return `${config.appUrl}/api/mail/off?s=${subscriberId}&k=${keyFor(String(subscriberId))}`;
}

export function checkOff(id: string | number, key: string): boolean {
  if (!config.secret || !/^\d{1,12}$/.test(String(id))) return false;
  const expected = Buffer.from(keyFor(String(id)));
  const given = Buffer.from(String(key));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const unescape = (text: string) =>
  text.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");

function webUrl(url: string, https = false): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || (!https && parsed.protocol === "http:")) return parsed.href;
  } catch {}
  return null;
}

const INK = "#15171a";
const MUTED = "#5b6068";
const LABEL = "#ffd60a";
const LABEL_INK = "#14120b";
const LINK_STYLE = `color:${INK};text-decoration:underline;`;

/** Keeps only the b, i, s and a tags of a Telegram message and turns line breaks into br. */
export function safeHtml(html: string): string {
  let out = "";
  let last = 0;
  const open: string[] = [];
  const text = (part: string) => escape(unescape(part)).replace(/\r?\n/g, "<br>\n");
  for (const match of html.matchAll(/<(\/?)([bis])>|<a href="([^"]*)">|<\/a>/g)) {
    out += text(html.slice(last, match.index));
    last = match.index + match[0].length;
    const tag = match[2] ?? "a";
    if (match[1] || match[0] === "</a>") {
      const at = open.lastIndexOf(tag);
      if (at < 0) continue;
      while (open.length > at) out += `</${open.pop()}>`;
    } else if (match[3] !== undefined) {
      const href = webUrl(unescape(match[3]));
      if (!href) continue;
      open.push("a");
      out += `<a href="${escape(href)}" style="${LINK_STYLE}">`;
    } else {
      open.push(tag);
      out += `<${tag}>`;
    }
  }
  out += text(html.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

function document(title: string, preview: string, rows: string[]): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escape(title)}</title>
<style>
  body { margin: 0; padding: 0; }
  a.button { color: ${LABEL_INK} !important; }
  @media (prefers-color-scheme: dark) {
    .page { background-color: #0f1113 !important; }
    .card { background-color: #181b1e !important; }
    .ink, .ink a { color: #f1f2ee !important; }
    .muted, .muted a { color: #9aa1a9 !important; }
  }
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:#f2f3f0;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escape(preview)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f2f3f0;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="card" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background-color:#ffffff;border-radius:4px;">
${rows.join("\n")}
</table>
</td></tr>
</table>
</body>
</html>`;
}

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

const row = (inner: string, padding = "0 24px 16px") => `<tr><td style="padding:${padding};">${inner}</td></tr>`;

const paragraph = (html: string, size = 16) =>
  `<div class="ink" style="${FONT}font-size:${size}px;line-height:1.5;color:${INK};">${html}</div>`;

function button(text: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="${LABEL}" style="background-color:${LABEL};border-radius:4px;">
<a class="button" href="${escape(url)}" style="display:inline-block;padding:12px 22px;${FONT}font-size:16px;font-weight:bold;line-height:1.2;color:${LABEL_INK};text-decoration:none;border-radius:4px;">${escape(text)}</a>
</td></tr></table>`;
}

function footer(lines: string[]): string {
  return row(
    `<div class="muted" style="${FONT}font-size:13px;line-height:1.5;color:${MUTED};border-top:1px solid #d9dcd6;padding-top:16px;">${lines.join("<br>\n")}</div>`,
    "8px 24px 24px",
  );
}

const footerLink = (text: string, url: string) => `<a href="${escape(url)}" style="color:${MUTED};text-decoration:underline;">${escape(text)}</a>`;

const SIGN_OFF = "You asked Freebie Finder for these emails.";

export function alertMail(subscriber: Subscriber, message: OutgoingMessage): Mail {
  const off = offLink(subscriber.id);
  const title = oneLine(message.plain.title);
  const link = (item: { text: string; url: string }) => {
    const url = webUrl(item.url);
    return url ? [{ text: oneLine(item.text), url }] : [];
  };
  const main = message.button ? (link(message.button)[0] ?? null) : null;
  const more = (message.more ?? []).flatMap(link);
  const links = [...(main ? [main] : []), ...more];

  const text = [
    title,
    "",
    message.plain.body,
    "",
    ...links.map((link) => `${link.text}: ${link.url}`),
    "",
    "--",
    SIGN_OFF,
    `Stop these emails: ${off}`,
    config.appUrl,
  ].join("\n");

  const photo = message.photo ? webUrl(message.photo, true) : null;
  const rows = [
    photo
      ? `<tr><td style="padding:0 0 20px;"><img src="${escape(photo)}" alt="" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:4px 4px 0 0;"></td></tr>`
      : row("", "24px 0 0"),
    row(paragraph(safeHtml(message.html))),
    main ? row(button(main.text, main.url), "8px 24px 20px") : "",
    more.length
      ? row(paragraph(more.map((link) => `<a href="${escape(link.url)}" style="${LINK_STYLE}">${escape(link.text)}</a>`).join(" &nbsp;&middot;&nbsp; "), 15))
      : "",
    footer([escape(SIGN_OFF), `${footerLink("Stop these emails", off)} &nbsp;&middot;&nbsp; ${footerLink("Freebie Finder", config.appUrl)}`]),
  ].filter(Boolean);

  const headers: Record<string, string> = {};
  const oneClick = oneClickLink(subscriber.id);
  if (oneClick.startsWith("https://")) {
    headers["List-Unsubscribe"] = `<${oneLine(oneClick)}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  return {
    from: oneLine(config.mail.from ?? ""),
    to: oneLine(subscriber.address),
    subject: title,
    text,
    html: document(title, message.plain.body, rows),
    headers,
  };
}

const ADDRESS_SHAPE = /^[^\s@<>]+@[^\s@<>]+$/;

function failure(error: unknown): SendOutcome {
  const { code, responseCode, response } = (error ?? {}) as { code?: unknown; responseCode?: unknown; response?: unknown };
  const status = typeof responseCode === "number" ? responseCode : null;
  const enhanced = typeof response === "string" ? /\b([245]\.\d{1,3}\.\d{1,3})\b/.exec(response)?.[1] ?? null : null;
  const answered = status ? `The mail server answered ${status}${enhanced ? ` ${enhanced}` : ""}` : null;
  if (code === "EAUTH" || status === 535 || status === 534 || status === 530) {
    return { ok: false, error: `The mail server refused our login${status ? ` (${status})` : ""}. Check SMTP_URL.` };
  }
  if (status && status >= 500) {
    const gone = [550, 551, 553].includes(status) || Boolean(enhanced?.startsWith("5.1."));
    return gone ? { ok: false, error: answered!, permanent: true, gone: true } : { ok: false, error: answered!, permanent: true };
  }
  if (status && status >= 400) return { ok: false, error: answered! };
  const kind = typeof code === "string" && /^E[A-Z]+$/.test(code) ? code : "error";
  return { ok: false, error: `The mail server could not be reached (${kind})` };
}

async function deliver(mail: Mail, mailer?: Mailer): Promise<SendOutcome> {
  if (!mailReady()) return { ok: false, error: "Email is not set up", permanent: true };
  try {
    const info = await (mailer ?? defaultMailer()).sendMail(mail);
    return { ok: true, messageId: info.messageId ?? null };
  } catch (error) {
    return failure(error);
  }
}

export async function sendEmail(subscriber: Subscriber, message: OutgoingMessage, mailer?: Mailer): Promise<SendOutcome> {
  if (subscriber.kind !== "email" || !ADDRESS_SHAPE.test(subscriber.address)) {
    return { ok: false, error: "Not a usable email address", permanent: true, gone: true };
  }
  return deliver(alertMail(subscriber, message), mailer);
}

const LEVEL_TEXT: Record<AlertLevel, string> = {
  big: "big games",
  good: "big and good games",
  all: "every free game",
};

export const SIGN_IN_SUBJECT = "Your link for Freebie Finder";

export function signInMail(address: string, link: string, alerts: AlertLevel | null): Mail {
  const what = alerts
    ? `This link signs you in to Freebie Finder and turns on email alerts for ${LEVEL_TEXT[alerts]}.`
    : "This link signs you in to Freebie Finder.";
  const lasts = "It works for one hour.";
  const ignore = "If you did not ask for this, ignore it. Nothing happens without the click.";
  const rows = [
    row("", "24px 0 0"),
    row(paragraph(`${escape(what)} ${escape(lasts)}`)),
    row(button(alerts ? "Sign in and turn on alerts" : "Sign in", link), "8px 24px 20px"),
    row(paragraph(`Or open this address: <a href="${escape(link)}" style="${LINK_STYLE}word-break:break-all;">${escape(link)}</a>`, 14)),
    footer([escape(ignore), footerLink("Freebie Finder", config.appUrl)]),
  ];
  return {
    from: oneLine(config.mail.from ?? ""),
    to: oneLine(address),
    subject: SIGN_IN_SUBJECT,
    text: [what, lasts, "", link, "", ignore].join("\n"),
    html: document(SIGN_IN_SUBJECT, what, rows),
  };
}

export async function sendSignInMail(
  address: string,
  link: string,
  alerts: AlertLevel | null,
  mailer?: Mailer,
): Promise<SendOutcome> {
  if (!ADDRESS_SHAPE.test(address)) return { ok: false, error: "Not a usable email address", permanent: true };
  return deliver(signInMail(address, link, alerts), mailer);
}
