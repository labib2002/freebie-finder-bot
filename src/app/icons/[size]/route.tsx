import { ImageResponse } from "next/og";
import { LABEL, LABEL_INK, ogFonts } from "../../../site/og.tsx";

/** `scale` is the share of the side the 0 fills. Maskable icons keep it inside the safe circle. */
const ICONS: Record<string, { side: number; scale: number }> = {
  "192": { side: 192, scale: 0.94 },
  "512": { side: 512, scale: 0.94 },
  "maskable-512": { side: 512, scale: 0.6 },
};

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(ICONS).map((size) => ({ size }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const icon = ICONS[(await params).size];
  if (!icon) return new Response("Not found", { status: 404 });
  const { side, scale } = icon;
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: LABEL,
          color: LABEL_INK,
          fontFamily: "Archivo",
          fontSize: Math.round(side * scale),
          alignItems: "center",
          justifyContent: "center",
          paddingTop: Math.round(side * scale * 0.08),
        }}
      >
        0
      </div>
    ),
    {
      width: side,
      height: side,
      fonts: await ogFonts(),
      headers: { "cache-control": "public, max-age=2592000, stale-while-revalidate=86400" },
    },
  );
}
