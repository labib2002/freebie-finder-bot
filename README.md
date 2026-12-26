# Freebie Finder

Paid games that are free to keep right now, best first, with the time each one has left.

**Site:** https://freebie-finder.vercel.app

It checks the shops all day and tells people in the way they choose:

- **The site** lists every open giveaway, sorted by how much it is worth, and shows what is coming next. It remembers which games you have, on one device without an account or on all of them with one.
- **The Telegram channel** gets a message for a big or good game, and one roundup in the evening for everything else. When a giveaway ends or its deadline moves, the message is corrected.
- **The Telegram bot** sends personal alerts. Each person picks their stores and how much they want to hear. It stays quiet about games they already have.
- **Browser notifications, an RSS feed, a calendar and a JSON address** carry the same list.

## Where the games come from

| Source | What it covers | How it is read |
|---|---|---|
| Epic Games | The free games of the week, with exact deadlines and the number each has in Epic's checkout, and the next ones | The shop's own promotions feed and product data |
| LootScraper | Epic's phone games, minutes after they start, with exact deadlines and a direct page for each phone | The [public feeds](https://github.com/eikowagenknecht/lootscraper) by eikowagenknecht, credited on every page |
| egdata | The number that Epic's checkout needs, for any page at Epic, the countries where Epic does not sell a game, and giveaways by developers there. Only with an API key | Its [public API](https://docs.egdata.app/), credited on every page |
| Steam | Games with a full discount | Shop search, then the game's page for the deadline |
| GOG | The giveaway on the front page | The shop's page sections |
| Amazon Prime | The monthly list for members | Amazon's monthly article |
| GamerPower | itch.io, IndieGala, phones, consoles and small shops | Their public API, credited on every page |
| itch.io | The exact end and normal price of the itch.io games GamerPower finds, and whether each is still free | The public record next to each game's page |

Steam also supplies the player rating, the tags players give a game, the description, the developer and the release date, and the normal price where the shop does not say.

Earlier giveaways answer the question "do I already have this one?". Epic's since 2018 come from the [list that jullebarge keeps](https://github.com/jullebarge/Playnite_EgsFreeGamesChecker). Those on Steam, GOG and Amazon Prime since 2022, and Epic's phone games since 2025, come from [LootScraper's archive](https://github.com/eikowagenknecht/lootscraper). A game is looked up once, in all of them, because it may have been free in another shop. Everything after that is in our own records.

When LootScraper misses a phone game, its direct pages come from the [list that josephmate keeps](https://github.com/josephmate/EpicFreeGamesList), by the next morning. Messages that went out before get the faster links as soon as they are known.

Left out on purpose: Reddit closed its public feeds in November 2026, SteamDB and IndieGala do not allow automated reading, and IsThereAnyDeal hands out no new API keys until 2027.

## How a check works

A check runs every 15 minutes by day and every hour by night.

1. **Collect.** All sources are read at the same time. A reader that cannot understand an answer fails loudly. It never returns an empty list instead.
2. **Merge.** Findings that share a shop page, a Steam number or a title in the same shop become one giveaway. The shop's own data wins over an aggregator's.
3. **Record.** One row is one giveaway, not one game. A game that is given away again next year is announced again.
4. **Judge.** Price, rating and shop decide the size. *Big* games make a sound, *good* games get a silent message, *small* games wait for the roundup.
5. **Send.** Every message is stored first and sent second, so a crash neither loses one nor repeats one.

A giveaway closes at its deadline, when its own shop says it is over, or when the sources that listed it are answering and have not mentioned it for a day. A source that is down proves nothing, so nothing is closed because of it.

## Claiming on Epic in one go

Epic's checkout takes games by number, and several at once: `store.epicgames.com/purchase?offers=1-<namespace>-<offer>&offers=1-...`. So a claim button opens the finished order instead of a shop page. Below the button of an Epic game, a switch adds the other free Epic games to the same order. The order button in Telegram leads through `/epic?g=<ids>`, which builds the order at the moment of the tap. Epic publishes the numbers of its weekly games for computers. For phone games and giveaways by developers, egdata is asked by the name of the page. A number counts only when title and device agree and nothing says that the game costs money. Until a number is known, the button opens Epic's own page, one per phone, where any browser can claim the game.

Epic refuses a whole order for a single game that the buyer already owns or that is not sold in the buyer's country. That is why games you ticked are left out, and why an iPhone edition is never ticked for you. The countries come from egdata, which knows Epic's price in every region: a region without a price does not have the game. The site takes the country of the visitor's connection and lets them correct it, because an account can be from another country than its owner. It says so when a game is not available there, but never hides the button.

## Who has what

- **I have it** on any game marks it as yours. After a claim link, the site asks whether it worked.
- Without an account, the list stays in the browser. Signing in with Telegram or Steam keeps it on every device and joins it with the bot. There are no passwords.
- Telegram sign-in shows a number on the site, and the bot asks for it. A link that somebody else sends you cannot sign them in as you.
- Email sign-in and email alerts are built in. They appear once `SMTP_URL` and `MAIL_FROM` are set.
- One button deletes the account and everything in it.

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
| `src/outlets` | Message texts, and sending to Telegram, Discord, email and browsers |
| `src/bot` | The personal Telegram bot |
| `src/people` | Accounts, sign-in, sessions and the games people have |
| `src/db` | Tables, migrations and queries |
| `src/app`, `src/site` | Pages, feeds and the parts they are made of |
| `tests` | Real shop answers saved as files, and two whole weeks played through with made-up shops |

## Credits

Listings from small shops come from [GamerPower](https://www.gamerpower.com), and phone games on Epic from [LootScraper](https://github.com/eikowagenknecht/lootscraper). Epic's order numbers come from [egdata](https://egdata.app). Ratings, tags and descriptions come from the Steam store. Past giveaways come from [jullebarge](https://github.com/jullebarge/Playnite_EgsFreeGamesChecker), under the MIT licence, and from LootScraper. The pages of phone games come from [josephmate](https://github.com/josephmate/EpicFreeGamesList). The shop logos come from [Simple Icons](https://github.com/simple-icons/simple-icons) or are redrawn from the shops' own icons, and belong to the shops. The typeface is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
