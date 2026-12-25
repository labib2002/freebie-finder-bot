import { revalidatePath } from "next/cache";
import { handleSchedule } from "@vercel/schedules";
import { config } from "../../../config.ts";
import { livePass } from "../../../engine/live.ts";

export const maxDuration = 200;

/** Only Vercel's scheduler can reach this: vercel.json makes it private. */
export const POST = handleSchedule(async ({ name }) => {
  const result = await livePass(name);
  if (!result.ran) return;
  revalidatePath("/", "layout");
  // Rebuild the front page now, while the database is awake, so no visitor waits for it.
  await fetch(config.appUrl, { cache: "no-store" }).catch(() => {});
  if (!result.ok) throw new Error(result.report.notes.join("; "));
});
