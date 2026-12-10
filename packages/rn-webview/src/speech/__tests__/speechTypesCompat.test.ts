/**
 * Drift guard: the native speech types in `../types` are local mirrors of
 * `@chativa/core`'s `ISpeech` port types (so the published .d.ts doesn't need
 * a recent core build). These assignability checks fail `tsc --noEmit`
 * (the tsconfig.compat.json pass, which resolves core from source) if the
 * core shapes change underneath the mirrors.
 */
import { describe, it, expect } from "vitest";
import type {
  SpeechErrorReason,
  SpeechRecognitionResult,
  SpeechRecognizeOptions,
  SpeechSynthesizeOptions,
  SpeechVoice,
} from "@chativa/core";
import type {
  NativeSpeechErrorReason,
  NativeSpeechRecognizeOptions,
  NativeSpeechResult,
  NativeSpeechSynthesizeOptions,
  NativeSpeechVoice,
} from "../types";

const checks = [
  (r: NativeSpeechErrorReason): SpeechErrorReason => r,
  (r: SpeechErrorReason): NativeSpeechErrorReason => r,
  (r: NativeSpeechResult): SpeechRecognitionResult => r,
  (r: SpeechRecognitionResult): NativeSpeechResult => r,
  (o: NativeSpeechRecognizeOptions): SpeechRecognizeOptions => o,
  (o: NativeSpeechSynthesizeOptions): SpeechSynthesizeOptions => o,
  (o: SpeechSynthesizeOptions): NativeSpeechSynthesizeOptions => o,
  (v: NativeSpeechVoice): SpeechVoice => v,
  (v: SpeechVoice): NativeSpeechVoice => v,
];

describe("native speech type compatibility", () => {
  it("compiles — assignability is enforced by tsc, not at runtime", () => {
    for (const check of checks) expect(typeof check).toBe("function");
  });
});
