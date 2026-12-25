import { describe, expect, it } from "vitest";
import { deadline } from "../src/site/time.ts";

const now = Date.parse("2026-12-25T20:00:00Z");
const on = (text: string, exact = true, client = false) => deadline(Date.parse(text), exact, now, client);

describe("deadlines on the site", () => {
  it("counts down, and says when the last day begins", () => {
    expect(on("2026-12-26T16:00:00Z")).toEqual({ left: "20 hours left", when: "Ends Sat 26 Dec", urgent: true, ended: false });
    expect(on("2026-12-28T14:00:00Z")).toMatchObject({ left: "2 days left", urgent: false });
    expect(on("2026-12-25T19:00:00Z")).toMatchObject({ left: "Ended", ended: true });
    expect(deadline(null, false, now, false).left).toBe("No end date given");
  });

  it("does not invent an hour for a deadline known only by its day", () => {
    expect(on("2026-12-31T23:59:00Z", false)).toMatchObject({ left: "6 days left", when: "Ends Thu 31 Dec" });
    expect(on("2026-12-26T23:59:00Z", false).left).toBe("Ends tomorrow");
    expect(on("2026-12-31T23:59:00Z", false, true).when).not.toMatch(/:/);
  });

  it("writes the year only when a day alone would be misread", () => {
    expect(on("2027-01-03T18:00:00Z").when).toBe("Ends Sun 3 Jan");
    expect(on("2027-01-03T18:00:00Z", true, true).when).not.toContain("2027");
    expect(on("2027-12-31T13:08:00Z").when).toContain("31 Dec 2027");
    expect(on("2027-12-31T13:08:00Z", true, true).when).toContain("2027");
  });
});
