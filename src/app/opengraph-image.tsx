import { ImageResponse } from "next/og";
import { database } from "../db/client.ts";
import { getHome } from "../db/queries.ts";
import { LABEL, LABEL_INK, OG_SIZE, OgBarcode, ogFonts } from "../site/og.tsx";

export const revalidate = 3600;
export const alt = "Paid games that are free to keep right now";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const home = await getHome(await database());
  const count = home.live.length;
  const cents = home.live.reduce((sum, g) => sum + (g.priceCents ?? 0), 0);
  const headline = count === 0 ? "Free games, best first." : `${count} ${count === 1 ? "game is" : "games are"} free right now.`;
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: "#F2F3F0",
          color: "#15171A",
          fontFamily: "Archivo",
          padding: 72,
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: 560 }}>
          <div style={{ display: "flex", fontSize: 40, color: "#5B6068" }}>Freebie Finder</div>
          <div style={{ display: "flex", fontSize: 128, lineHeight: 0.9, marginTop: 24 }}>{headline}</div>
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: 420,
            background: LABEL,
            color: LABEL_INK,
            borderRadius: 8,
            padding: 32,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 32 }}>
            <span>Normally</span>
            {cents > 0 ? <span style={{ textDecoration: "line-through" }}>${Math.round(cents / 100)}</span> : null}
          </div>
          <div style={{ display: "flex", alignItems: "flex-start", fontSize: 200, lineHeight: 0.85, marginTop: 16 }}>
            <span style={{ fontSize: 72, marginTop: 10 }}>$</span>0.00
          </div>
          <div style={{ display: "flex", marginTop: 28 }}>
            <OgBarcode slug="freebie-finder" share={0.3} width={356} height={64} />
          </div>
        </div>
      </div>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
