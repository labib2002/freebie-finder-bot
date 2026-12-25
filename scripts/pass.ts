import { config } from "../src/config.ts";
import { connection, migrate } from "../src/db/client.ts";
import { deliveries } from "../src/db/schema.ts";
import { livePass } from "../src/engine/live.ts";

const open = await connection();
await migrate(open);
const started = new Date();
const result = await livePass("by hand");
if (!result.ran) {
  console.log("Another check is running.");
} else {
  const { sources, opened, ended, notes, sent, queued } = result.report;
  console.log(`Schema ${config.databaseSchema}, posting ${config.mayPost ? "ON" : "off"}, ${result.ok && sources.every((source) => source.ok) ? "clean" : "with problems"}`);
  for (const source of sources) console.log(`  ${source.ok ? "ok  " : "FAIL"} ${source.id.padEnd(12)} ${String(source.count).padStart(3)} in ${source.ms} ms ${source.error ?? ""}`);
  console.log(`New: ${opened.length} (${opened.slice(0, 40).join(", ")})`);
  console.log(`Ended: ${ended.length} (${ended.join(", ")})`);
  console.log(`Messages: ${queued} written, ${sent} sent. ${notes.join("; ")}`);
  if (process.argv.includes("--messages")) {
    const written = await open.db.select().from(deliveries);
    for (const d of written.filter((d) => d.createdAt >= started)) console.log(`\n[${d.outlet}, ${d.kind}, ${d.status}] photo: ${d.message.photo ?? "none"}\n${d.message.html}\n(${d.message.button?.text ?? "no button"}: ${d.message.button?.url ?? ""})`);
  }
}
await open.close();
process.exit(0);
