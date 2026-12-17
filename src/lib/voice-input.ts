import { messageLanguage } from "@/lib/agent/language";
import type { StudentSessionContext } from "@/lib/types";

export const VOICE_LANGUAGE_RULES =
  "Speak only English throughout this voice session. Ignore background voices, music and echoes. Never guess missing words or act on unclear audio. Ask one short clarifying question in English if needed.";

// Avoid boosting room noise during pauses. Browser constraints are best effort.
export const microphone = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
};

// Keep the beginning of soft words and allow a thinking pause. The client
// validates the finished transcript before interrupting or requesting a reply.
export const VOICE_TURN_DETECTION = {
  type: "server_vad",
  threshold: 0.75,
  prefix_padding_ms: 450,
  silence_duration_ms: 650,
  create_response: false,
  interrupt_response: false,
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
    transcription: { model: "gpt-4o-mini-transcribe", language: "en", prompt: transcriptionPrompt(studentWords) },
    turn_detection: VOICE_TURN_DETECTION,
  } as const;
}

// Phrases speech-to-text models commonly invent from silence or music.
const NOISE_PHRASES = [
  /^(thank you|thanks) (so much )?for watching[.!]?$/i,
  /^(please )?(like and )?subscribe[.!]?$/i,
  /^subtitles? (by|created by)/i,
  /^(applause|silence)[.!]?$/i,
  /^you[.!]?$/i,
  /^ご視聴ありがとうございました/,
  /^字幕/,
  /^감사합니다[.!]?$/,
  /^продолжение следует/i,
];

export function isLikelyNoise(raw: string) {
  const text = raw.trim();
  if (!text) return true;
  // From silence, the model sometimes returns a label from its own prompt
  // ("context:") or echoes the prompt back instead of real speech.
  if (/^(context|prompt|transcript(ion)?)\s*:?\s*$/i.test(text)) return true;
  if (isHintEcho(text)) return true;
  // Only punctuation, symbols, or music notes.
  if (!/[\p{L}\p{N}]/u.test(text)) return true;
  // Preserve numbers, short answers and names embedded in English.
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length > letters.length / 2) return true;
  const language = messageLanguage(text);
  if (language && language !== "English") return true;
  // Short greetings are below messageLanguage's four-word minimum.
  // Match whole phrases so an English sentence about a language still works.
  const phrase = text.toLowerCase().replace(/\p{P}+/gu, " ").trim().replace(/\s+/g, " ");
  if (/^(?:hola(?: c[oó]mo est[aá]s)?|(?:muchas )?gracias|bonjour|merci(?: beaucoup)?|obrigad[oa])$/.test(phrase)) return true;
  if (/^[[(](?:background )?(?:noise|inaudible|silence|applause|laughter|music|crosstalk)[\])][.!]?$/i.test(text)) return true;
  return NOISE_PHRASES.some((re) => re.test(text));
}

// One per WebRTC connection. Transcriptions may finish out of order when
// someone resumes speaking mid-thought. Wait for the whole group to settle.
export function createVoiceTurns(
  send: (event: Record<string, unknown>) => void,
  playback?: Pick<HTMLAudioElement, "volume">,
) {
  const volume = playback?.volume ?? 1;
  const pending = new Set<string>();
  const finished = new Set<string>();
  let hearing = false;
  let replyDue = false;
  let generating = false;
  let playing = false;

  return (event: { type: string; item_id?: string; transcript?: string }) => {
    const id = event.item_id;
    switch (event.type) {
      case "response.created":
        generating = true;
        break;
      case "response.done":
        generating = false;
        break;
      case "output_audio_buffer.started":
        playing = true;
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        playing = false;
        break;
      case "input_audio_buffer.speech_started":
        hearing = true;
        // Make room immediately, without cancelling the coach for a false start.
        if (playback) playback.volume = volume * 0.25;
        break;
      case "input_audio_buffer.speech_stopped":
        hearing = false;
        if (playback) playback.volume = volume;
        break;
      case "input_audio_buffer.committed":
        if (id && !finished.has(id)) pending.add(id);
        break;
      case "conversation.item.input_audio_transcription.completed":
      case "conversation.item.input_audio_transcription.failed": {
        if (!id || finished.has(id)) return false;
        finished.add(id);
        pending.delete(id);
        const valid = event.type.endsWith(".completed") && !isLikelyNoise(event.transcript ?? "");
        if (valid) replyDue = true;
        else send({ type: "conversation.item.delete", item_id: id });
        if (!hearing && !pending.size && replyDue) {
          replyDue = false;
          if (generating) send({ type: "response.cancel" });
          if (playing) send({ type: "output_audio_buffer.clear" });
          send({ type: "response.create" });
        }
        return valid;
      }
    }
    return true;
  };
}
