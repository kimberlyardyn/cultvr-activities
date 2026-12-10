import { env } from "@/lib/env";

/**
 * One coach voice everywhere: the Agent's spoken replies (text-to-speech) and
 * the live voice sessions (Guided Sessions, activity/award coaches).
 */
const REALTIME_VOICES = new Set([
  "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse", "marin", "cedar",
]);

/** The coach's voice name (OPENAI_TTS_VOICE, default coral). */
export const COACH_VOICE = env.openaiTtsVoice || "coral";

/** The same voice for live sessions, if that voice exists there (else coral). */
export const COACH_REALTIME_VOICE = REALTIME_VOICES.has(COACH_VOICE) ? COACH_VOICE : "coral";

/**
 * A fixed, specific description of how the coach sounds, sent with every
 * spoken reply. Text-to-speech models improvise delivery from loose style
 * hints, which made the voice sound like a different person from one reply to
 * the next; pinning these details keeps it consistent.
 */
export const COACH_VOICE_STYLE = [
  "Voice: the same warm, friendly college coach every time, a young adult speaking natural American English.",
  "Pitch and tone: medium pitch, calm and encouraging; never switch to a different character, accent, age, or energy level.",
  "Pace: relaxed conversational pace with natural pauses; not rushed, not slow.",
  "Delivery: clear and steady from the first word, even for very short replies; no dramatic emphasis, singing, or whispering.",
].join(" ");

/** Delivery note for live voice sessions, so they sound like the same coach. */
export const COACH_REALTIME_STYLE =
  "How you sound: a warm, friendly college coach with a calm, steady, medium-pitched voice and a relaxed conversational pace. Keep the same voice and energy for the whole conversation.";

/** Whether the text-to-speech model accepts a style description. */
export function ttsSupportsStyle(model: string) {
  return !/^tts-1/.test(model);
}
