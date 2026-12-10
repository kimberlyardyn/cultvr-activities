/**
 * A small calendar of typical high school milestones by grade and month, so the
 * daily planner can bring things up at the right time. Dates vary by school and
 * year; the planner treats these as "typically", not exact deadlines.
 */

type Milestone = { grades: number[]; months: number[]; text: string };

// months: 1 = January … 12 = December
const MILESTONES: Milestone[] = [
  { grades: [9, 10], months: [9, 10], text: "Try 1-2 new clubs or activities they're curious about." },
  { grades: [10, 11], months: [9, 10], text: "PSAT is typically in October (for juniors it's the National Merit qualifier)." },
  { grades: [9, 10, 11], months: [12, 1, 2, 3], text: "Summer program, internship, and research applications are often due January-April." },
  { grades: [9, 10, 11], months: [2, 3, 4], text: "Course selection for next year: plan rigor (honors/AP/IB) around their strengths." },
  { grades: [9, 10, 11, 12], months: [3, 4, 5], text: "AP exams are in early-mid May; plan study time." },
  { grades: [11], months: [8, 9, 10, 11, 12, 1, 2, 3], text: "Plan SAT/ACT test dates and prep (many test in spring of junior year)." },
  { grades: [11], months: [1, 2, 3, 4, 5, 6], text: "Start a college list; visit or virtually tour a few schools." },
  { grades: [11], months: [4, 5], text: "Ask 2 teachers for recommendation letters before summer." },
  { grades: [11, 12], months: [6, 7, 8], text: "Draft the Common App personal essay over the summer (the Common App opens August 1)." },
  { grades: [12], months: [8, 9, 10], text: "Finalize the college list, essays, and recommendations." },
  { grades: [12], months: [10, 11], text: "Early Decision/Early Action deadlines are typically November 1 or 15." },
  { grades: [12], months: [10, 11, 12, 1, 2], text: "FAFSA and CSS Profile open October 1; check each college's aid deadlines." },
  { grades: [12], months: [12, 1], text: "Regular Decision deadlines are typically January 1-15." },
  { grades: [12], months: [3, 4, 5], text: "Compare offers and aid; May 1 is the usual commitment deadline." },
  { grades: [9, 10, 11], months: [5, 6, 7, 8], text: "Use the summer to deepen 1-2 activities or start a project." },
];

/** 9-12 from text like "10th grade" or "Sophomore", or null. */
export function gradeNumber(gradeLevel: string | null | undefined): number | null {
  if (!gradeLevel) return null;
  const text = gradeLevel.toLowerCase();
  const n = text.match(/\b(9|10|11|12)(st|nd|rd|th)?\b/);
  if (n) return Number(n[1]);
  if (text.includes("fresh")) return 9;
  if (text.includes("soph")) return 10;
  if (text.includes("junior")) return 11;
  if (text.includes("senior")) return 12;
  return null;
}

/** Milestones relevant this month (and next) for this grade. */
export function milestonesFor(gradeLevel: string | null | undefined, date = new Date()): string[] {
  const grade = gradeNumber(gradeLevel);
  const month = date.getMonth() + 1;
  const next = (month % 12) + 1;
  return MILESTONES.filter(
    (m) => (grade === null || m.grades.includes(grade)) && (m.months.includes(month) || m.months.includes(next)),
  ).map((m) => m.text);
}
