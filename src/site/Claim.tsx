"use client";

import { claimText } from "../format.ts";
import { useDeadline } from "./Clock.tsx";
import type { Item } from "./item.ts";

const base =
  "inline-flex min-h-11 items-center justify-center gap-1 rounded-sm px-4 text-[15px] font-semibold whitespace-nowrap";

export function Claim({
  item,
  className = "",
  quiet = false,
}: {
  item: Pick<Item, "title" | "store" | "device" | "via" | "url" | "endsAt" | "endsExact">;
  className?: string;
  quiet?: boolean;
}) {
  const { ended } = useDeadline(item.endsAt, item.endsExact);
  if (ended) {
    return (
      <span className={`${base} border border-line text-muted ${className}`} aria-disabled="true">
        Ended<span className="sr-only">: {item.title} can no longer be claimed</span>
      </span>
    );
  }
  return (
    <a
      href={item.url}
      rel="noopener"
      className={`${base} ${
        quiet ? "border border-ink/25 text-ink hover:border-ink" : "bg-ink text-page hover:bg-ink/85"
      } ${className}`}
    >
      {claimText(item)}
      <span className="sr-only">: {item.title}</span>
    </a>
  );
}

export function TimeLeft({
  item,
  when = true,
  className = "",
}: {
  item: Pick<Item, "endsAt" | "endsExact">;
  when?: boolean;
  className?: string;
}) {
  const deadline = useDeadline(item.endsAt, item.endsExact);
  return (
    <span className={`${deadline.urgent ? "text-urgent font-semibold" : ""} ${className}`}>
      {deadline.left}
      {when && deadline.when && !deadline.ended ? <span className="font-normal text-muted">. {deadline.when}</span> : null}
    </span>
  );
}
