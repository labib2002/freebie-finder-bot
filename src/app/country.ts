/** The country the visitor chose on the site, or else the one the request comes from. Read, never stored. */
export function countryOf(request: Request): string | null {
  const chosen = request.headers.get("cookie")?.match(/(?:^|;\s*)country=([A-Z]{2})(?:;|$)/)?.[1];
  const seen = request.headers.get("x-vercel-ip-country")?.match(/^[A-Z]{2}$/)?.[0];
  return chosen ?? seen ?? null;
}
