import { describe, expect, it } from "vitest";

import type { StudentSessionContext } from "@/lib/types";
import {
  createVoiceTurns,
  isLikelyNoise,
  isHintEcho,
  studentVoiceWords,
  transcriptionPrompt,
  voiceInputSettings,
} from "@/lib/voice-input";

describe("voice listening settings", () => {
  it("filters room noise and needs louder sound to count as speech", () => {
    const input = voiceInputSettings();
    expect(input.transcription.language).toBe("en");
    expect(input.turn_detection).toMatchObject({ create_response: false, interrupt_response: false });
    expect(input.noise_reduction.type).toBe("far_field");
    expect(input.turn_detection.type).toBe("server_vad");
    expect(input.turn_detection.threshold).toBeGreaterThan(0.5);
    expect(input.turn_detection.silence_duration_ms).toBeGreaterThan(500);
  });

  it("hints college terms and the student's own names, without repeats", () => {
    const prompt = transcriptionPrompt(["Thurgood Marshall Academy", "DECA", "deca", "  Hack   Club "]);
    expect(prompt).toContain("FAFSA");
    expect(prompt).toContain("Names this student uses: Thurgood Marshall Academy, DECA, Hack Club.");
    expect(transcriptionPrompt()).not.toContain("Names this student uses");
  });

  it("keeps the hint short however many names there are", () => {
    const many = Array.from({ length: 200 }, (_, i) => `Activity number ${i}`);
    expect(transcriptionPrompt(many).length).toBeLessThan(1000);
  });

  it("collects names from the student's workspace", () => {
    const context = {
      profile: { school_name: "Lincoln High", location: "Austin, TX" },
      activities: [{ name: "Robotics Club" }],
      awards: [{ name: "Eagle Scout", organization: "Boy Scouts" }],
      collegeList: [{ name: "Georgia Tech" }],
    } as unknown as StudentSessionContext;
    expect(studentVoiceWords(context)).toEqual([
      "Lincoln High",
      "Austin, TX",
      "Robotics Club",
      "Eagle Scout",
      "Boy Scouts",
      "Georgia Tech",
    ]);
  });

  it("spots the hint repeated back instead of real speech", () => {
    expect(isHintEcho(transcriptionPrompt(["Lincoln High"]))).toBe(true);
    expect(isHintEcho("I'm in robotics club and I want to study engineering")).toBe(false);
  });
});

describe("voice turn handling", () => {
  const completed = "conversation.item.input_audio_transcription.completed";
  it.each(["Yes", "No.", "2027", "Music", "José", "I learned to say merci beaucoup", "I study 中文", "Model UN", "3.8"])("keeps %s", (text) => {
    expect(isLikelyNoise(text)).toBe(false);
  });

  it.each(["", "🎵", "[Background noise]", "谢谢", "Merci beaucoup!", "Hola, ¿cómo estás?", "Hola, quiero hablar con mi amigo", "Thanks for watching!"])(
    "discards %s without cutting off playback or starting a reply",
    (transcript) => {
      const sent: unknown[] = [];
      const handle = createVoiceTurns((event) => sent.push(event));
      handle({ type: "output_audio_buffer.started" });
      expect(handle({ type: completed, item_id: "a", transcript })).toBe(false);
      expect(sent).toEqual([{ type: "conversation.item.delete", item_id: "a" }]);
    },
  );

  it("lowers playback while listening and waits for a resumed thought", () => {
    const sent: unknown[] = [];
    const audio = { volume: 0.8 };
    const handle = createVoiceTurns((event) => sent.push(event.type), audio);
    handle({ type: "input_audio_buffer.speech_started" });
    expect(audio.volume).toBeLessThan(0.8);
    handle({ type: completed, item_id: "a", transcript: "I volunteered" });
    expect(sent).toEqual([]);
    handle({ type: "input_audio_buffer.speech_stopped" });
    expect(audio.volume).toBe(0.8);
    handle({ type: completed, item_id: "b", transcript: "at school" });
    expect(sent).toEqual(["response.create"]);
  });

  it("interrupts playback once for a confirmed turn, even with duplicate events", () => {
    const sent: unknown[] = [];
    const handle = createVoiceTurns((event) => sent.push(event.type));
    handle({ type: "response.created" });
    handle({ type: "output_audio_buffer.started" });
    const turn = { type: completed, item_id: "a", transcript: "Wait a second" };
    expect(handle(turn)).toBe(true);
    expect(handle(turn)).toBe(false);
    expect(sent).toEqual(["response.cancel", "output_audio_buffer.clear", "response.create"]);
  });

  it("waits for overlapping turns and recovers from a failed transcription", () => {
    const sent: unknown[] = [];
    const handle = createVoiceTurns((event) => sent.push(event.type));
    for (const item_id of ["a", "b"]) handle({ type: "input_audio_buffer.committed", item_id });
    handle({ type: completed, item_id: "b", transcript: "I played soccer" });
    expect(sent).toEqual([]);
    handle({ type: "conversation.item.input_audio_transcription.failed", item_id: "a" });
    expect(sent).toEqual(["conversation.item.delete", "response.create"]);
  });
});
