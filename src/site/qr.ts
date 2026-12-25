import { encode } from "uqr";

/** A code to scan, as the path of an SVG that is `size` units wide and high. */
export interface Code {
  size: number;
  path: string;
}

export function codeFor(text: string): Code {
  const { data, size } = encode(text, { ecc: "M", border: 3 });
  const path = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return { size, path };
}
