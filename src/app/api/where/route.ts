import { countryOf } from "../../country.ts";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json({ country: countryOf(request) }, { headers: { "Cache-Control": "private, no-store" } });
}
