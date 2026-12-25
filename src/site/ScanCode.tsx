import type { Code } from "./qr.ts";

/** Dark on white in every colour scheme, because many cameras cannot read the reverse. */
export function ScanCode({ code, label, className = "" }: { code: Code; label: string; className?: string }) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${code.size} ${code.size}`}
      shapeRendering="crispEdges"
      className={`rounded-sm bg-white ${className}`}
    >
      <path d={code.path} fill="#14120b" />
    </svg>
  );
}
