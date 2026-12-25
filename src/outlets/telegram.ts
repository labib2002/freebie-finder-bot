export class TelegramError extends Error {
  readonly code: number;
  readonly description: string;
  readonly retryAfterMs: number | null;

  constructor(method: string, code: number, description: string, retryAfterMs: number | null) {
    super(`Telegram ${method} failed (${code}): ${description}`);
    this.name = "TelegramError";
    this.code = code;
    this.description = description;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface Telegram {
  call<T>(method: string, body?: Record<string, unknown>): Promise<T>;
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export function createTelegram(token: string, fetchImpl: typeof fetch = fetch): Telegram {
  const hide = (text: string) => (token ? text.split(token).join("<token>") : text);

  return {
    async call<T>(method: string, body: Record<string, unknown> = {}): Promise<T> {
      let response: Response;
      try {
        response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        throw new TelegramError(method, 0, hide(error instanceof Error ? error.message : String(error)), null);
      }
      let answer: Answer;
      try {
        answer = (await response.json()) as Answer;
      } catch {
        throw new TelegramError(method, response.status || 0, `unreadable answer with status ${response.status}`, null);
      }
      if (!answer || answer.ok !== true) {
        const retryAfter = answer?.parameters?.retry_after;
        throw new TelegramError(
          method,
          answer?.error_code ?? response.status,
          hide(answer?.description ?? "no description"),
          typeof retryAfter === "number" ? retryAfter * 1000 : null,
        );
      }
      return answer.result as T;
    },
  };
}
