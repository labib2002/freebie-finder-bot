import { STORES } from "../engine/types.ts";

const SHAPE = new RegExp(`^[a-z0-9-]{1,60}-(?:${STORES.join("|")})(?:-\\d{1,6})?$`);

export function isSlug(text: string): boolean {
  return text.length <= 80 && SHAPE.test(text);
}
