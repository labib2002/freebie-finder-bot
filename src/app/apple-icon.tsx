import { ImageResponse } from "next/og";
import { LABEL, LABEL_INK, ogFonts } from "../site/og.tsx";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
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
          fontSize: 170,
          alignItems: "center",
          justifyContent: "center",
          paddingTop: 14,
        }}
      >
        0
      </div>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
