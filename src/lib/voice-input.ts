import type { StudentSessionContext } from "@/lib/types";

/**
 * How every live voice coach listens. Students mostly talk to a laptop or phone
 * mic in a room that isn't quiet (a TV, siblings, a kitchen), so:
 *
 * - far_field noise reduction filters room noise before anything else hears it
 *   (near_field is meant for headsets).
 * - Sound has to be louder than the default before it counts as speech
 *   (threshold 0.7; OpenAI's default is 0.5), so the student, close to the mic,
 *   starts a turn and quieter background noise doesn't start one or cut the
 *   coach off mid-sentence.
 * - A turn ends after 0.8 s of silence (the default is 0.5 s), so a short pause
 *   to think doesn't hand the turn to the coach.
 * - Transcription gets hints: college-planning terms, plus the student's own
 *   school, activities and colleges. In testing with a TV on in the background,
 *   hints took key words heard right from 12 of 24 to 20 of 24 (21 with the
 *   student's own words).
 */
export const VOICE_TURN_DETECTION = {
  type: "server_vad",
  threshold: 0.7,
  prefix_padding_ms: 300,
  silence_duration_ms: 800,
} as const;

const COLLEGE_TERMS =
  "A high school student talking with their college coach about classes, activities, and college plans. " +
  "Terms that may come up: AP, IB, honors, GPA, weighted, unweighted, SAT, ACT, PSAT, Common App, FAFSA, " +
  "CSS Profile, early action, early decision, extracurriculars, varsity, JV, NHS, DECA, FBLA, HOSA, FFA, " +
  "Key Club, Model UN, Science Olympiad, robotics, internship, scholarship.";

const MAX_STUDENT_WORDS_LENGTH = 400;

/** The transcription hint: common terms plus this student's own names. */
export function transcriptionPrompt(studentWords: string[] = []): string {
  const seen = new Set<string>();
  const words: string[] = [];
  let length = 0;
  for (const raw of studentWords) {
    const word = raw.replace(/\s+/g, " ").trim().slice(0, 60);
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    if (length + word.length + 2 > MAX_STUDENT_WORDS_LENGTH) break;
    seen.add(key);
    words.push(word);
    length += word.length + 2;
  }
  return words.length ? `${COLLEGE_TERMS} Names this student uses: ${words.join(", ")}.` : COLLEGE_TERMS;
}

/**
 * From silence, speech-to-text sometimes repeats its own hint back instead of
 * real speech. Those aren't the student talking.
 */
export function isHintEcho(text: string): boolean {
  return /college (counselor|coach) about classes|terms that may come up|names this student uses|if there is no clear speech/i.test(
    text,
  );
}

/** Names from the student's workspace that speech-to-text tends to mishear. */
export function studentVoiceWords(context: StudentSessionContext): string[] {
  const words: Array<string | null | undefined> = [
    context.profile?.school_name,
    context.profile?.location,
    ...context.activities.map((a) => a.name),
    ...context.awards.flatMap((a) => [a.name, a.organization]),
    ...context.collegeList.map((c) => c.name),
  ];
  return words.filter((w): w is string => typeof w === "string" && Boolean(w.trim()));
}

/** The `audio.input` settings for a realtime voice session. */
export function voiceInputSettings(studentWords: string[] = []) {
  return {
    noise_reduction: { type: "far_field" },
    transcription: { model: "gpt-4o-transcribe", prompt: transcriptionPrompt(studentWords) },
    turn_detection: VOICE_TURN_DETECTION,
  } as const;
}
