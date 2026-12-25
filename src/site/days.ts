const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "26 Dec", or "5 Jun 2025" when it is not this year. In the visitor's zone, so only for the browser. */
export function ownedDay(ms: number, now: number): string {
  const day = new Date(ms);
  const text = `${day.getDate()} ${MONTHS[day.getMonth()]}`;
  return day.getFullYear() === new Date(now).getFullYear() ? text : `${text} ${day.getFullYear()}`;
}

/** "2021-09-13" as "13 Sep 2021". */
export function isoDayText(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return month && day ? `${day} ${MONTHS[month - 1]} ${year}` : iso;
}

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

const STEAM = /^([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}),? (\d{4})$/;
const STEAM_DAY_FIRST = /^(\d{1,2}) ([A-Z][a-z]{2})[a-z]*\.?,? (\d{4})$/;

/** Steam writes "Sep 13, 2021". Anything else stays as it is. */
export function releasedText(text: string): string {
  const trimmed = text.trim();
  const a = STEAM.exec(trimmed);
  if (a && MONTHS.includes(a[1])) return `${a[2]} ${a[1]} ${a[3]}`;
  const b = STEAM_DAY_FIRST.exec(trimmed);
  if (b && MONTHS.includes(b[2])) return `${b[1]} ${b[2]} ${b[3]}`;
  return trimmed;
}
