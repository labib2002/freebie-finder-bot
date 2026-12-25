import type { z } from "zod";
import type { FetchContext } from "../types.ts";

export const USER_AGENT = "Mozilla/5.0 (compatible; GiveawayReader/1.0)";
const TIMEOUT_MS = 12_000;
const RETRY_PAUSE_MS = 1_000;

export class HttpError extends Error {
  status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

export const unexpectedAnswer = (host: string, detail: string) =>
  new Error(`${host} sent an unexpected answer (${detail})`);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const retryable = (status: number) => status === 429 || status >= 500;

function failureMessage(host: string, error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") return `${host} did not answer within ${TIMEOUT_MS / 1000} seconds`;
  return `${host} could not be reached`;
}

/** One request with the shared user agent and timeout, retried once on network errors, 429 and 5xx. */
export async function send(ctx: FetchContext, url: string, init: RequestInit = {}): Promise<Response> {
  const host = hostOf(url);
  const headers = new Headers(init.headers);
  if (!headers.has("user-agent")) headers.set("user-agent", USER_AGENT);
  for (let attempt = 1; ; attempt++) {
    const last = attempt === 2;
    let response: Response;
    try {
      response = await ctx.fetch(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      if (last) throw new HttpError(failureMessage(host, error), null);
      await pause(RETRY_PAUSE_MS);
      continue;
    }
    if (last || !retryable(response.status)) return response;
    await response.body?.cancel().catch(() => undefined);
    await pause(RETRY_PAUSE_MS);
  }
}

export async function getText(ctx: FetchContext, url: string, init?: RequestInit): Promise<string> {
  const host = hostOf(url);
  const response = await send(ctx, url, init);
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const challenged = response.headers.get("cf-mitigated") === "challenge" ? " (bot challenge)" : "";
    throw new HttpError(`${host} answered ${response.status}${challenged}`, response.status);
  }
  try {
    return await response.text();
  } catch (error) {
    throw new HttpError(
      failureMessage(host, error).replace("could not be reached", "broke off its answer"),
      response.status,
    );
  }
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const where = issue.path.map(String).join(".") || "answer";
  const what = issue.code === "invalid_type" ? `expected ${issue.expected}` : issue.message;
  return `${where}: ${what}`;
}

export async function getJson<Schema extends z.ZodType>(
  ctx: FetchContext,
  url: string,
  schema: Schema,
  init?: RequestInit,
): Promise<z.output<Schema>> {
  const headers = new Headers(init?.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  const text = await getText(ctx, url, { ...init, headers });
  return readJson(hostOf(url), text, schema);
}

export function readJson<Schema extends z.ZodType>(host: string, text: string, schema: Schema): z.output<Schema> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw unexpectedAnswer(host, "not JSON");
  }
  const result = schema.safeParse(data);
  if (!result.success) throw unexpectedAnswer(host, describeIssue(result.error.issues[0]));
  return result.data;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  hellip: "\u2026",
  trade: "\u2122",
  reg: "\u00ae",
  copy: "\u00a9",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

export const stripTags = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

/** "$4.99" or "4.99" to 499. Zero and unreadable prices are unknown. */
export function dollarsToCents(text: string | null | undefined): number | null {
  const match = text?.replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return null;
  const cents = Math.round(Number(match[1]) * 100);
  return cents > 0 ? cents : null;
}
