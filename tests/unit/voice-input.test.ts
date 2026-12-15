import { describe, expect, it } from "vitest";

import type { StudentSessionContext } from "@/lib/types";
import {
  isHintEcho,
  studentVoiceWords,
  transcriptionPrompt,
  voiceInputSettings,
} from "@/lib/voice-input";

describe("voice listening settings", () => {
  it("filters room noise and needs louder sound to count as speech", () => {
    const input = voiceInputSettings();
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
