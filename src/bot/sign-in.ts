import { randomInt } from "node:crypto";
import type { Db } from "../db/client.ts";
import type { SignIn } from "../db/schema.ts";
import { approveSignIn, openSignIn, refuseSignIn, signInById } from "../people/sign-in.ts";

/** Somebody who came from the "Sign in with Telegram" button of the site. */
const FROM_SITE = /^in_([\w-]{32})$/;

export const TOO_LATE = "This sign-in is no longer open. Start again on the site.";
const ASK = "Someone wants to sign in to Freebie Finder as you. If you just did that on the site, tap the number you see there.";
const ASK_JOIN =
  "Someone wants to connect this Telegram account to theirs on Freebie Finder. If you just did that on the site, tap the number you see there.";
const WRONG = "That is not the number on the site, so nobody was signed in. If it was you, start again on the site.";
const REFUSED = "Nobody was signed in. If you did not ask for this, you can ignore it.";
const DONE = "You are signed in. Go back to the site.\n\nYour games are the same here and there. /mine shows them, and /start turns on alerts.";

type Buttons = { inline_keyboard: { text: string; callback_data: string }[][] };

/** The hash proves that this button was shown to somebody who opened the link. */
const proof = (signIn: SignIn) => signIn.token.slice(0, 20);

/** Three numbers, one of them right, in order of size so their places say nothing. */
function numbers(right: number): number[] {
  const all = new Set([right]);
  while (all.size < 3) all.add(randomInt(10, 100));
  return [...all].sort((a, b) => a - b);
}

/** Null when this is an ordinary /start. */
export async function askWho(db: Db, payload: string, now: Date): Promise<{ text: string; reply_markup?: Buttons } | null> {
  const token = payload.match(FROM_SITE)?.[1];
  if (!token) return null;
  const signIn = await openSignIn(db, token, now);
  if (!signIn) return { text: TOO_LATE };
  const button = (text: string, choice: string) => ({ text, callback_data: `in:${signIn.id}:${choice}:${proof(signIn)}` });
  return {
    text: signIn.joins ? ASK_JOIN : ASK,
    reply_markup: {
      inline_keyboard: [numbers(signIn.number).map((n) => button(String(n), String(n))), [button("It was not me", "no")]],
    },
  };
}

/** Null when this button belongs to something else. */
export async function answerWho(db: Db, data: string, who: { id: string; name: string }, now: Date): Promise<string | null> {
  const [, id, choice, hash] = data.match(/^in:(\d{1,9}):(\d\d|no):([\w-]{20})$/) ?? [];
  if (!id) return null;
  const signIn = await signInById(db, Number(id), now);
  if (!signIn || proof(signIn) !== hash) return TOO_LATE;
  if (choice === "no" || Number(choice) !== signIn.number) {
    await refuseSignIn(db, signIn.id);
    return choice === "no" ? REFUSED : WRONG;
  }
  try {
    await approveSignIn(db, signIn, { kind: "telegram", subject: who.id, label: who.name }, now);
    return DONE;
  } catch (error) {
    if (await signInById(db, signIn.id, now)) throw error;
    return TOO_LATE;
  }
}
