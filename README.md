# Freebie Finder

Paid games that are free to keep right now, best first, with the time each one has left.

**Site:** https://freebie-finder.vercel.app

It checks the shops all day and tells people in the way they choose:

- **The site** lists every open giveaway, sorted by how much it is worth, and shows what is coming next.
- **The Telegram channel** gets a message for a big or good game, and one roundup in the evening for everything else. When a giveaway ends or its deadline moves, the message is corrected.
- **The Telegram bot** sends personal alerts. Each person picks their stores and how much they want to hear.
- **Browser notifications, an RSS feed, a calendar and a JSON address** carry the same list.

## Where the games come from

| Source | What it covers | How it is read |
|---|---|---|
| Epic Games | The free games of the week, with exact deadlines, and the next ones | The shop's own promotions feed |
| Steam | Games with a full discount | Shop search, then the game's page for the deadline |
| GOG | The giveaway on the front page | The shop's page sections |
| Amazon Prime | The monthly list for members | Amazon's monthly article |
| GamerPower | itch.io, IndieGala, phones, consoles and small shops | Their public API, credited on every page |
| itch.io | The exact end and normal price of the itch.io games GamerPower finds, and whether each is still free | The public record next to each game's page |

Steam also supplies the normal price and the player rating.

Left out on purpose: Reddit closed its public feeds in November 2026, SteamDB and IndieGala do not allow automated reading, and IsThereAnyDeal hands out no new API keys until 2027.

## How a check works

A check runs every 15 minutes by day and every hour by night.

1. **Collect.** All sources are read at the same time. A reader that cannot understand an answer fails loudly. It never returns an empty list instead.
2. **Merge.** Findings that share a shop page, a Steam number or a title in the same shop become one giveaway. The shop's own data wins over an aggregator's.
3. **Record.** One row is one giveaway, not one game. A game that is given away again next year is announced again.
4. **Judge.** Price, rating and shop decide the size. *Big* games make a sound, *good* games get a silent message, *small* games wait for the roundup.
5. **Send.** Every message is stored first and sent second, so a crash neither loses one nor repeats one.

A giveaway closes at its deadline, when its own shop says it is over, or when the sources that listed it are answering and have not mentioned it for a day. A source that is down proves nothing, so nothing is closed because of it.

## How it notices its own problems

A bot like this usually dies quietly: one source stops answering, or the timer stops, and nobody notices. So silence is made visible here:

- A source that fails for six hours, or that answers but lists nothing for days, is reported to the owner on Telegram. So are three failed checks in a row.
- The site shows when the last check finished. An old page asks the server to start a new one.
- [`/status`](https://freebie-finder.vercel.app/status) shows every source and the latest checks.
- A GitHub workflow asks the site twice a day whether checks are still running. If they are not, the workflow fails and GitHub sends an email.

## Run it

Node 24 is the only requirement. Without a `DATABASE_URL`, a small built-in Postgres in `.data` is used.

```bash
npm install
npm run migrate
npm run pass -- --messages   # one real check. Prints the messages and sends nothing
npm run dev
npm test
```

`node scripts/check-sources.ts` reads every shop once and prints what it found.

## Put it online

1. Create a Vercel project and add the variables from [`.env.example`](.env.example).
2. Run `vercel deploy --prod`. The build creates the tables, and [`vercel.json`](vercel.json) sets the timetable.
3. Make the bot an admin of the channel. It connects itself to Telegram during the first check.
4. Send `/start` to the bot from the account that owns the channel, so that it can report problems.

Only the production deployment sends messages. Every other one writes them to its own tables and stops there.

## Where things are

| Folder | What is in it |
|---|---|
| `src/engine` | The check: readers in `sources`, then merging, records, verdicts, announcements and the outbox |
| `src/outlets` | Message texts, and sending to Telegram, Discord and browsers |
| `src/bot` | The personal Telegram bot |
| `src/db` | Tables, migrations and queries |
| `src/app`, `src/site` | Pages, feeds and the parts they are made of |
| `tests` | Real shop answers saved as files, and two whole weeks played through with made-up shops |

## Credits

Listings from small shops come from [GamerPower](https://www.gamerpower.com). Prices and ratings come from the Steam store. The typeface is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
