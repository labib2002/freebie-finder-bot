import type { ReactNode } from "react";
import { artwork } from "../images.ts";

export function Artwork({
  url,
  title,
  sizes,
  eager = false,
  className = "",
  children,
}: {
  url: string | null;
  title: string;
  sizes: string;
  eager?: boolean;
  className?: string;
  /** Laid over the picture, such as a stamp. */
  children?: ReactNode;
}) {
  if (!url) {
    return (
      <div className={`relative grid aspect-video place-items-center overflow-hidden bg-line/60 p-6 ${className}`}>
        <span className="condensed line-clamp-3 text-center text-3xl leading-none text-muted [overflow-wrap:anywhere]">
          {title}
        </span>
        {children}
      </div>
    );
  }
  const widths = [480, 854, 1280] as const;
  const sources = widths.map((w) => artwork(url, w));
  const srcSet = new Set(sources).size > 1 ? sources.map((src, i) => `${src} ${widths[i]}w`).join(", ") : undefined;
  return (
    <div className={`relative aspect-video overflow-hidden bg-line/60 ${className}`}>
      <img
        src={sources[1]}
        srcSet={srcSet}
        sizes={srcSet ? sizes : undefined}
        width={854}
        height={480}
        alt=""
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : undefined}
        decoding="async"
        className="absolute inset-0 size-full object-cover"
      />
      {children}
    </div>
  );
}
