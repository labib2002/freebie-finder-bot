import { price } from "../src/format.ts";
import { sources } from "../src/engine/sources/index.ts";
import type { Finding, SourceResult, Upcoming } from "../src/engine/types.ts";

const when = (date: Date | null, exact = true) =>
  date ? `${date.toISOString().replace(":00.000Z", "Z")}${exact ? "" : " (day only)"}` : "no end date";

function findingLine(finding: Finding): string {
  const rating = finding.rating ? `${finding.rating.percent}% of ${finding.rating.count}` : "no rating";
  const cost = finding.priceCents === null ? "price unknown" : price(finding.priceCents);
  const via = finding.via ? ` via ${finding.via}` : "";
  return `  ${finding.title} | ${finding.store}/${finding.device}${via} | ${cost} | ends ${when(finding.endsAt, finding.endsExact)} | ${rating}`;
}

const upcomingLine = (item: Upcoming) =>
  `  later: ${item.title}${item.mystery ? " (mystery)" : ""} | ${item.store}/${item.device} | starts ${when(item.startsAt)}`;

async function run(collect: () => Promise<SourceResult>) {
  const started = performance.now();
  try {
    return { result: await collect(), error: null, ms: performance.now() - started };
  } catch (error) {
    return { result: null, error: error instanceof Error ? error.message : String(error), ms: performance.now() - started };
  }
}

const ctx = { fetch: globalThis.fetch, now: new Date() };
const outcomes = await Promise.all(sources.map((source) => run(() => source.collect(ctx))));

let failed = false;
sources.forEach((source, index) => {
  const { result, error, ms } = outcomes[index];
  const seconds = `${(ms / 1000).toFixed(1)}s`;
  if (!result) {
    failed = true;
    console.log(`${source.label}: FAILED in ${seconds}\n  ${error}\n`);
    return;
  }
  console.log(`${source.label}: ok in ${seconds}, ${result.findings.length} free now, ${result.upcoming.length} upcoming`);
  for (const finding of result.findings) console.log(findingLine(finding));
  for (const item of result.upcoming) console.log(upcomingLine(item));
  console.log("");
});

process.exitCode = failed ? 1 : 0;
