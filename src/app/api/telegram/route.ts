import { createHash, timingSafeEqual } from "node:crypto";
import { handleUpdate } from "../../../bot/handle.ts";
import { webhookSecret } from "../../../bot/setup.ts";
import { config } from "../../../config.ts";
import { database } from "../../../db/client.ts";
import { createTelegram } from "../../../outlets/telegram.ts";

const digest = (text: string) => createHash("sha256").update(text).digest();

export async function POST(request: Request) {
  const token = config.telegram.token;
  if (!token) return new Response("Telegram is not configured", { status: 503 });
  const given = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!timingSafeEqual(digest(given), digest(webhookSecret(token)))) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    const update: unknown = await request.json();
    await handleUpdate(update, { db: await database(), telegram: createTelegram(token), now: new Date() });
  } catch (error) {
    console.error("Telegram update failed:", error instanceof Error ? error.message : error);
  }
  return new Response("ok");
}
