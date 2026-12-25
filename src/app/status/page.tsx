import type { Metadata } from "next";
import { database } from "../../db/client.ts";
import { getStatus } from "../../db/queries.ts";
import { SOURCE_LABEL } from "../../format.ts";
import { Footer, Page, TopBar } from "../../site/Chrome.tsx";
import { Ago, ClockProvider, Lasting } from "../../site/Clock.tsx";
import { StatusHeadline } from "../../site/StatusHeadline.tsx";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Status",
  description: "Whether every source is answering, and how the recent checks went.",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default async function StatusPage() {
  const status = await getStatus(await database());
  const renderedAt = Date.now();
  const sources = [...status.sources].sort((a, b) => Number(a.ok) - Number(b.ok));
  const failing = sources.filter((s) => !s.ok).length;
  const last = status.lastPassAt?.getTime() ?? null;

  return (
    <ClockProvider renderedAt={renderedAt}>
      <TopBar />
      <Page>
        <div className="pt-10 pb-10 sm:pt-14">
          <p className="text-sm text-muted">Status</p>
          <StatusHeadline lastPassAt={last} failing={failing} total={sources.length} />
          <p className="mt-2 max-w-prose text-lg text-muted">
            In the day before this page was last updated, every source answered in {status.passesToday.clean} of{" "}
            {plural(status.passesToday.total, "check", "checks")}. {plural(status.liveCount, "giveaway was", "giveaways were")} open
            then, out of {status.knownCount.toLocaleString("en-US")} seen so far.
          </p>
        </div>

        <section aria-labelledby="sources" className="mb-14">
          <h2 id="sources" className="mb-3 border-b border-line pb-2 text-xl font-bold sm:text-2xl">
            Sources
          </h2>
          <ul className="grid gap-x-8 md:grid-cols-2">
            {sources.map((s) => (
              <li key={s.source} className="border-b border-line py-4">
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="font-semibold">{SOURCE_LABEL[s.source] ?? s.source}</h3>
                  <p className={`shrink-0 text-sm font-semibold ${s.ok ? "" : "text-urgent"}`}>
                    {s.ok ? "Answering" : "Not answering"}
                  </p>
                </div>
                <p className="mt-1 text-[15px] text-muted">
                  {s.lastOkAt ? (
                    <>
                      Last good answer <Ago at={s.lastOkAt.getTime()} />
                    </>
                  ) : (
                    "No good answer yet"
                  )}
                  {s.ok ? `, with ${plural(s.count, "giveaway", "giveaways")}.` : "."}
                  {!s.ok && s.failingSince ? (
                    <>
                      {" "}
                      Failing for <Lasting since={s.failingSince.getTime()} />.
                    </>
                  ) : null}
                </p>
                {!s.ok && s.lastError ? (
                  <p className="mt-2 rounded-sm bg-surface px-3 py-2 font-mono text-[13px] [overflow-wrap:anywhere]">{s.lastError}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="checks">
          <h2 id="checks" className="mb-3 border-b border-line pb-2 text-xl font-bold sm:text-2xl">
            Recent checks
          </h2>
          <ol className="text-[15px]">
            {status.recentPasses.map((p) => {
              const report = p.report;
              const answered = report ? report.sources.filter((s) => s.ok).length : null;
              const seconds = p.finishedAt ? Math.max(1, Math.round((p.finishedAt.getTime() - p.startedAt.getTime()) / 1000)) : null;
              const result = p.finishedAt === null ? "Did not finish" : p.ok ? "Finished" : report?.checked ? "Partly failed" : "Failed";
              const changes = report
                ? [
                    report.opened.length ? `${report.opened.length} new` : "",
                    report.ended.length ? `${report.ended.length} ended` : "",
                    report.sent ? `${report.sent} sent` : "",
                  ].filter(Boolean)
                : [];
              return (
                <li
                  key={p.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-3 sm:grid-cols-[10rem_7rem_minmax(0,1fr)_auto]"
                >
                  <span className="font-semibold first-letter:uppercase">
                    <Ago at={p.startedAt.getTime()} />
                  </span>
                  <span className={`text-right sm:text-left ${p.ok === false ? "font-semibold text-urgent" : ""}`}>{result}</span>
                  <span className="text-muted">
                    {p.error ??
                      [answered !== null && report ? `${answered} of ${report.sources.length} sources answered` : "", ...changes]
                        .filter(Boolean)
                        .join(", ")}
                  </span>
                  <span className="text-right text-muted">
                    {seconds !== null ? `${seconds} s` : ""}
                    <span className="sr-only">, started by {p.trigger}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      </Page>
      <Footer />
    </ClockProvider>
  );
}
