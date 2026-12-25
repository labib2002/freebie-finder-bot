import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { WIDTH, pattern } from "./bars.ts";

export const OG_SIZE = { width: 1200, height: 630 };
export const LABEL = "#FFD60A";
export const LABEL_INK = "#14120B";

let font: Promise<Buffer> | null = null;

export async function ogFonts() {
  font ??= readFile(join(process.cwd(), "src/site/fonts/Archivo-ExtraCondensed-ExtraBold.ttf"));
  return [{ name: "Archivo", data: await font, weight: 800 as const, style: "normal" as const }];
}

/** Fetched here so a broken image link gives a plain card instead of a failed render. */
export async function imageData(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !/^image\/(jpeg|png|gif)/.test(type)) return null;
    return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
  } catch {
    return null;
  }
}

export function OgBarcode({ slug, share, width, height }: { slug: string; share: number; width: number; height: number }) {
  const { bars } = pattern(slug);
  const unit = width / WIDTH;
  return (
    <div style={{ display: "flex", position: "relative", width, height }}>
      {bars.map((bar) => (
        <div
          key={bar.x}
          style={{
            position: "absolute",
            left: bar.x * unit,
            top: 0,
            width: bar.w * unit,
            height: bar.guard ? height : height * 0.88,
            background: LABEL_INK,
            opacity: !bar.guard && (bar.x + bar.w / 2) / WIDTH < share ? 0.16 : 1,
          }}
        />
      ))}
    </div>
  );
}
