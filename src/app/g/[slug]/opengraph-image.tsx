import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { database } from "../../../db/client.ts";
import { getGiveaway } from "../../../db/queries.ts";
import { placeText, price } from "../../../format.ts";
import { artwork } from "../../../images.ts";
import { LABEL, LABEL_INK, OG_SIZE, OgBarcode, imageData, ogFonts } from "../../../site/og.tsx";
import { isSlug } from "../../../site/slug.ts";
import { passedShare } from "../../../site/time.ts";

export const revalidate = 3600;

export async function generateStaticParams() {
  return [];
}
export const alt = "A game that is free to keep";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isSlug(slug)) notFound();
  const page = await getGiveaway(await database(), slug);
  if (!page) notFound();
  const g = page.giveaway;
  const picture = g.imageUrl ? await imageData(artwork(g.imageUrl, 854)) : null;
  const share = passedShare(
    { startsAt: g.startsAt?.getTime() ?? null, firstSeenAt: g.firstSeenAt.getTime(), endsAt: g.endsAt?.getTime() ?? null },
    Date.now(),
  );
  const title = g.title;
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: "#0F1113",
          fontFamily: "Archivo",
          padding: 48,
          alignItems: "center",
          gap: 40,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: 640 }}>
          {picture ? (
            <img src={picture} width={640} height={360} style={{ objectFit: "cover", borderRadius: "8px 8px 0 0" }} />
          ) : (
            <div
              style={{
                display: "flex",
                width: 640,
                height: 360,
                background: "#2A2E33",
                color: "#9AA1A9",
                fontSize: 64,
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                padding: 40,
                borderRadius: "8px 8px 0 0",
              }}
            >
              {title}
            </div>
          )}
          <div style={{ display: "flex", height: 10, background: "#3B4047" }} />
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            background: LABEL,
            color: LABEL_INK,
            borderRadius: 8,
            padding: 28,
          }}
        >
          <div style={{ display: "flex", fontSize: title.length > 40 ? 34 : 46, lineHeight: 1 }}>
            {title.length > 70 ? `${title.slice(0, 68)}...` : title}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 28, marginTop: 14 }}>
            <span>{placeText(g)}</span>
            {g.priceCents ? <span style={{ textDecoration: "line-through" }}>{price(g.priceCents)}</span> : null}
          </div>
          <div style={{ display: "flex", alignItems: "flex-start", fontSize: 150, lineHeight: 0.85, marginTop: 18 }}>
            <span style={{ fontSize: 54, marginTop: 8 }}>$</span>0.00
          </div>
          <div style={{ display: "flex", marginTop: 24 }}>
            <OgBarcode slug={g.slug} share={share} width={364} height={56} />
          </div>
        </div>
      </div>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
