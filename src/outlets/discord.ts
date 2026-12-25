import type { OutgoingMessage } from "../db/schema.ts";
import type { SendOutcome } from "./types.ts";

const DESCRIPTION_LIMIT = 4096;

const unescape = (text: string) =>
  text.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");

const escapeMarkdown = (text: string) => text.replace(/[\\*_~`|[\]]/g, "\\$&");

const markdownUrl = (url: string) => url.replace(/[()<> ]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const MARK: Record<string, string> = { b: "**", i: "*", s: "~~" };

/** Converts the b, i, s and a tags of a Telegram message to Discord markdown. */
export function toMarkdown(html: string): string {
  let out = "";
  let href: string | null = null;
  let label = "";
  let last = 0;
  const emit = (text: string) => {
    if (href !== null) label += text;
    else out += text;
  };
  for (const match of html.matchAll(/<(\/?)([bis])>|<a href="([^"]*)">|<\/a>/g)) {
    emit(escapeMarkdown(unescape(html.slice(last, match.index))));
    last = match.index + match[0].length;
    if (match[2]) emit(MARK[match[2]]);
    else if (match[3] !== undefined) {
      href = unescape(match[3]);
      label = "";
    } else if (href !== null) {
      out += `[${label}](${markdownUrl(href)})`;
      href = null;
    }
  }
  emit(escapeMarkdown(unescape(html.slice(last))));
  if (href !== null) out += label;
  return out;
}

function description(message: OutgoingMessage): string {
  const lines = toMarkdown(message.html).split("\n");
  const links = [...(message.button ? [message.button] : []), ...(message.more ?? [])];
  const buttons = links.length ? ["", links.map(({ text, url }) => `[${escapeMarkdown(text)}](${markdownUrl(url)})`).join(" | ")] : [];
  let text = [...lines, ...buttons].join("\n");
  while (text.length > DESCRIPTION_LIMIT && lines.length > 1) {
    lines.pop();
    text = [...lines, ...buttons].join("\n");
  }
  return text.slice(0, DESCRIPTION_LIMIT);
}

export async function sendDiscord(
  webhookUrl: string,
  message: OutgoingMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<SendOutcome> {
  const url = new URL(webhookUrl);
  const editing = Boolean(message.editMessageId);
  if (editing) url.pathname = `${url.pathname.replace(/\/+$/, "")}/messages/${encodeURIComponent(message.editMessageId!)}`;
  else url.searchParams.set("wait", "true");

  const embed: Record<string, unknown> = { description: description(message), color: 0x2f9e5b };
  if (message.photo) embed.image = { url: message.photo };

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: editing ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return { ok: false, error: `Discord could not be reached (${error instanceof Error ? error.name : "error"})` };
  }

  if (response.ok) {
    const data = (await response.json().catch(() => null)) as { id?: string | number } | null;
    return { ok: true, messageId: data?.id != null ? String(data.id) : (message.editMessageId ?? null) };
  }
  if (response.status === 429) {
    const data = (await response.json().catch(() => null)) as { retry_after?: number } | null;
    const seconds = data?.retry_after ?? Number(response.headers.get("retry-after") ?? 5);
    return { ok: false, error: "Discord asked us to slow down", retryAfterMs: Math.ceil(seconds * 1000) };
  }
  if (response.status >= 500) return { ok: false, error: `Discord answered ${response.status}` };
  return { ok: false, error: `Discord answered ${response.status}`, permanent: true };
}
