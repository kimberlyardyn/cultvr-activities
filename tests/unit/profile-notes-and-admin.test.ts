import { describe, expect, it } from "vitest";

import { timeAgo } from "@/lib/admin/progress";
import { MAX_NOTES_PER_SECTION, sanitizeProfileNotes } from "@/lib/agent/profile-notes";

describe("sanitizeProfileNotes", () => {
  it("keeps known sections, trims text and drops repeats", () => {
    const notes = sanitizeProfileNotes({
      basics: ["  9th   grade ", "9th grade", 42],
      activities: ["Band, clarinet"],
      unknown: ["ignored"],
    });
    expect(notes.basics).toEqual(["9th grade"]);
    expect(notes.activities).toEqual(["Band, clarinet"]);
    expect(Object.keys(notes)).not.toContain("unknown");
  });
  it("caps each section", () => {
    const notes = sanitizeProfileNotes({ ideas: Array.from({ length: 20 }, (_, i) => `idea ${i}`) });
    expect(notes.ideas).toHaveLength(MAX_NOTES_PER_SECTION);
  });
  it("returns empty notes for junk input", () => {
    expect(sanitizeProfileNotes("nope").basics).toEqual([]);
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  it.each([
    [null, "Never"],
    ["2026-12-15T11:59:30Z", "Just now"],
    ["2026-12-15T11:30:00Z", "30 min ago"],
    ["2026-12-15T07:00:00Z", "5 hr ago"],
    ["2026-12-14T12:00:00Z", "1 day ago"],
    ["2026-10-15T12:00:00Z", "2 months ago"],
  ])("%s → %s", (iso, label) => expect(timeAgo(iso, now)).toBe(label));
});
