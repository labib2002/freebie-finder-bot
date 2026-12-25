/** Ask the store's own image server for a 16:9 copy of about this width. Unknown hosts are returned unchanged. */
export function artwork(url: string, width: 480 | 854 | 1280): string {
  let image: URL;
  try {
    image = new URL(url);
  } catch {
    return url;
  }
  if (image.hostname.endsWith("epicgames.com")) {
    image.search = new URLSearchParams({
      resize: "1",
      w: String(width),
      h: String(Math.round((width * 9) / 16)),
      quality: "medium",
    }).toString();
    return image.toString();
  }
  if (image.hostname === "images.gog-statics.com") {
    const hash = image.pathname.match(/^\/([0-9a-f]{64})/)?.[1];
    if (!hash) return url;
    const variant = width === 480 ? "product_tile_extended_432x243" : width === 854 ? "ggvgm_2x" : "1600";
    return `https://images.gog-statics.com/${hash}_${variant}.jpg`;
  }
  return url;
}
