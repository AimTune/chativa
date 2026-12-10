import { describe, expect, it } from "vitest";
import { VoiceScreenRegistry } from "@chativa/core";
import { GenUIRegistry, GenUICard, GenUIForm } from "../../index";

describe("voice-mode component resolver", () => {
  it("resolves voice_show_component names through GenUIRegistry on import", () => {
    expect(VoiceScreenRegistry.resolveComponent("genui-card")).toBe(GenUICard);
    expect(VoiceScreenRegistry.resolveComponent("genui-form")).toBe(GenUIForm);
    expect(VoiceScreenRegistry.resolveComponent("no-such-component")).toBeUndefined();
  });

  it("sees components registered after import", () => {
    class VoiceTestWidget extends HTMLElement {}
    customElements.define("voice-test-widget", VoiceTestWidget);
    GenUIRegistry.register("voice-test-widget", VoiceTestWidget);
    expect(VoiceScreenRegistry.resolveComponent("voice-test-widget")).toBe(VoiceTestWidget);
  });
});
