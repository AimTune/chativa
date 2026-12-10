import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore, EventBus, type RecordedAudio } from "@chativa/core";
import "../ChatInput";
import { $, flush, installFakeSpeech, mount, resetGlobals, type LitLike } from "../../__tests__/testUtils";

type Input = LitLike & { value: string };

const cleanups: (() => void)[] = [];
function listen<T = unknown>(type: string) {
  const events: CustomEvent<T>[] = [];
  const fn = (e: Event) => events.push(e as CustomEvent<T>);
  document.addEventListener(type, fn);
  cleanups.push(() => document.removeEventListener(type, fn));
  return events;
}
function onBus(event: Parameters<typeof EventBus.on>[0]) {
  const calls: unknown[] = [];
  const fn = (p: unknown) => { calls.push(p); };
  EventBus.on(event, fn as never);
  cleanups.push(() => EventBus.off(event, fn as never));
  return calls;
}

const textarea = (el: Input) => $<HTMLTextAreaElement>(el, ".text-input")!;
const mic = (el: Input) => $<HTMLButtonElement>(el, ".mic-btn");
const dictation = (el: Input) => $<HTMLButtonElement>(el, ".dictation-btn");
const voiceMode = (el: Input) => $<HTMLButtonElement>(el, ".voice-mode-btn");

async function type(el: Input, text: string) {
  const ta = textarea(el);
  ta.value = text;
  ta.dispatchEvent(new Event("input"));
  await el.updateComplete;
}

async function render() {
  chatStore.getState().setConnectorStatus("connected");
  return mount<Input>("chat-input");
}

function enableAll() {
  chatStore.getState().setVoiceSupport({ message: "supported", mode: "supported", dictation: "supported" });
}

describe("ChatInput — voice", () => {
  let speech: ReturnType<typeof installFakeSpeech>;
  beforeEach(() => {
    resetGlobals();
    speech = installFakeSpeech();
  });
  afterEach(() => {
    cleanups.splice(0).forEach((fn) => fn());
    vi.useRealTimers();
    resetGlobals();
  });

  describe("visibility", () => {
    it("shows no voice controls when the connector supports none (the default)", async () => {
      const el = await render();
      expect(mic(el)).toBeNull();
      expect(dictation(el)).toBeNull();
      expect(voiceMode(el)).toBeNull();
      expect($(el, ".send-btn")).not.toBeNull();
      expect($(el, ".input-area")!.classList.contains("compact")).toBe(false);
    });

    it("shows all three when supported, and the mic yields to send once there is text", async () => {
      enableAll();
      const el = await render();
      expect(mic(el)).not.toBeNull();
      expect(dictation(el)!.getAttribute("aria-label")).toBe("Dictate (speech to text)");
      expect(voiceMode(el)!.getAttribute("aria-label")).toBe("Start voice mode");
      expect($(el, ".input-area")!.classList.contains("compact")).toBe(true);
      expect($(el, ".send-btn")).toBeNull();

      await type(el, "hi");
      expect(mic(el)).toBeNull();
      expect($(el, ".send-btn")).not.toBeNull();
    });

    it("hides each control when the theme turns it off", async () => {
      enableAll();
      chatStore.getState().setTheme({ voice: { messages: false, dictation: false, mode: false } });
      const el = await render();
      expect(mic(el)).toBeNull();
      expect(dictation(el)).toBeNull();
      expect(voiceMode(el)).toBeNull();
    });

    it("disables voice controls while disconnected", async () => {
      enableAll();
      const el = await mount<Input>("chat-input");
      expect(mic(el)!.disabled).toBe(true);
      expect(dictation(el)!.disabled).toBe(true);
      expect(voiceMode(el)!.disabled).toBe(true);
    });
  });

  describe("voice messages", () => {
    beforeEach(enableAll);

    it("records, shows the recording bar and sends the audio", async () => {
      const sent = listen<RecordedAudio>("send-audio");
      const el = await render();
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      expect(speech.recorder.start).toHaveBeenCalled();
      expect($(el, ".recording-bar")).not.toBeNull();
      expect($(el, ".rec-label")!.textContent).toBe("Recording…");
      expect(el.shadowRoot!.activeElement).toBe($(el, ".rec-send"));

      $<HTMLButtonElement>(el, ".rec-send")!.click();
      await flush();
      await el.updateComplete;
      expect(speech.recorder.stop).toHaveBeenCalled();
      expect(sent).toHaveLength(1);
      expect(sent[0].detail.durationMs).toBe(1500);
      expect($(el, ".recording-bar")).toBeNull();
    });

    it("updates the timer and level and auto-sends at the maximum length", async () => {
      vi.useFakeTimers();
      chatStore.getState().setTheme({ voice: { maxRecordingSeconds: 1 } });
      const sent = listen("send-audio");
      const el = await render();
      mic(el)!.click();
      await vi.advanceTimersByTimeAsync(300);
      await el.updateComplete;
      expect($<HTMLElement>(el, ".rec-level-fill")!.style.width).toBe("50%");
      expect($(el, ".rec-time")!.getAttribute("aria-label")).toContain("0:01");
      await vi.advanceTimersByTimeAsync(1000);
      expect(sent).toHaveLength(1);
    });

    it("drops recordings that are too short or empty", async () => {
      const sent = listen("send-audio");
      const el = await render();
      speech.recorder.durationMs = 100;
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      $<HTMLButtonElement>(el, ".rec-send")!.click();
      await flush();
      speech.recorder.durationMs = 2000;
      speech.recorder.size = 0;
      await el.updateComplete;
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      $<HTMLButtonElement>(el, ".rec-send")!.click();
      await flush();
      expect(sent).toHaveLength(0);
    });

    it("ignores a failing stop()", async () => {
      const sent = listen("send-audio");
      const el = await render();
      speech.recorder.stop.mockRejectedValueOnce(new Error("gone"));
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      $<HTMLButtonElement>(el, ".rec-send")!.click();
      await flush();
      expect(sent).toHaveLength(0);
    });

    it("discards with the cancel button or Escape", async () => {
      const sent = listen("send-audio");
      const el = await render();
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      $<HTMLButtonElement>(el, ".rec-cancel")!.click();
      await el.updateComplete;
      expect(speech.recorder.cancel).toHaveBeenCalledTimes(1);
      expect($(el, ".recording-bar")).toBeNull();

      mic(el)!.click();
      await flush();
      await el.updateComplete;
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      $(el, ".rec-send")!.dispatchEvent(esc);
      await el.updateComplete;
      expect(esc.defaultPrevented).toBe(true);
      expect(speech.recorder.cancel).toHaveBeenCalledTimes(2);
      $(el, ".input-area")!.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      expect(sent).toHaveLength(0);
    });

    it("shows a translated error banner when the microphone is denied, cleared by typing", async () => {
      const errors = onBus("voice_error");
      const el = await render();
      speech.recorder.failWith = "not-allowed";
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      expect($(el, ".voice-error")!.textContent).toContain("Microphone access was denied");
      expect(errors).toEqual([{ reason: "not-allowed", source: "recording" }]);
      await type(el, "x");
      expect($(el, ".voice-error")).toBeNull();
    });

    it("maps unknown recorder errors to the generic message", async () => {
      const el = await render();
      speech.recorder.start.mockRejectedValueOnce(new Error("???"));
      mic(el)!.click();
      await flush();
      await el.updateComplete;
      expect($(el, ".voice-error")!.textContent).toContain("Something went wrong");
    });

    it("cancels a running recording when removed", async () => {
      const el = await render();
      mic(el)!.click();
      await flush();
      el.remove();
      expect(speech.recorder.cancel).toHaveBeenCalled();
    });
  });

  describe("hold to record", () => {
    beforeEach(() => {
      enableAll();
      vi.useFakeTimers();
    });

    function pointer(type: string, init: { x?: number; y?: number; id?: number; button?: number } = {}) {
      return new PointerEvent(type, {
        bubbles: true,
        composed: true,
        clientX: init.x ?? 100,
        clientY: init.y ?? 100,
        pointerId: init.id ?? 1,
        button: init.button ?? 0,
      });
    }
    const press = (el: Input, init?: Parameters<typeof pointer>[1]) => mic(el)!.dispatchEvent(pointer("pointerdown", init));
    const docPointer = (type: string, init?: Parameters<typeof pointer>[1]) => document.dispatchEvent(pointer(type, init));
    const bar = (el: Input) => $(el, ".recording-bar");
    const label = (el: Input) => $(el, ".rec-label")!.textContent!.trim();

    async function hold(el: Input) {
      press(el);
      await vi.advanceTimersByTimeAsync(350);
      await el.updateComplete;
    }

    it("a quick tap starts recording and keeps the send / cancel bar", async () => {
      const el = await render();
      press(el);
      await vi.advanceTimersByTimeAsync(0);
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(500);
      await el.updateComplete;
      expect(speech.recorder.start).toHaveBeenCalledTimes(1);
      expect(bar(el)!.classList.contains("hold")).toBe(false);
      expect(label(el)).toBe("Recording…");
      expect($(el, ".rec-send")).not.toBeNull();
      expect($(el, ".rec-cancel")).not.toBeNull();
      // The gesture is over — later pointer events do nothing.
      docPointer("pointermove", { y: 0 });
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).not.toHaveBeenCalled();
      expect(speech.recorder.cancel).not.toHaveBeenCalled();
    });

    it("holding shows the hint, and releasing sends", async () => {
      const sent = listen<RecordedAudio>("send-audio");
      const el = await render();
      await hold(el);
      expect(bar(el)!.classList.contains("hold")).toBe(true);
      expect(label(el)).toBe("Release to send · slide up to lock · slide left to cancel");

      docPointer("pointermove", { x: 95, y: 90 }); // small moves do nothing
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      await el.updateComplete;
      expect(speech.recorder.stop).toHaveBeenCalled();
      expect(sent).toHaveLength(1);
      expect(bar(el)).toBeNull();
    });

    it("sliding up locks the recording and announces it", async () => {
      const el = await render();
      await hold(el);
      docPointer("pointermove", { y: 30 });
      await el.updateComplete;
      expect(bar(el)!.classList.contains("hold")).toBe(false);
      expect(bar(el)!.getAttribute("role")).toBe("status");
      expect(label(el)).toBe("Recording locked");
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).not.toHaveBeenCalled();
      expect(bar(el)).not.toBeNull();

      // A new recording starts unlocked.
      $<HTMLButtonElement>(el, ".rec-cancel")!.click();
      await el.updateComplete;
      mic(el)!.click();
      await vi.advanceTimersByTimeAsync(0);
      await el.updateComplete;
      expect(label(el)).toBe("Recording…");
    });

    it("sliding towards the start edge cancels (left in LTR)", async () => {
      const el = await render();
      await hold(el);
      docPointer("pointermove", { x: 150 }); // the wrong way
      expect(speech.recorder.cancel).not.toHaveBeenCalled();
      docPointer("pointermove", { x: 15 });
      await el.updateComplete;
      expect(speech.recorder.cancel).toHaveBeenCalled();
      expect(bar(el)).toBeNull();
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).not.toHaveBeenCalled();
    });

    it("cancels by sliding right in RTL", async () => {
      const el = await render();
      el.style.direction = "rtl";
      await hold(el);
      docPointer("pointermove", { x: 10 });
      expect(speech.recorder.cancel).not.toHaveBeenCalled();
      docPointer("pointermove", { x: 190 });
      expect(speech.recorder.cancel).toHaveBeenCalled();
    });

    it("pointercancel locks a held recording, and only ends a tap", async () => {
      const el = await render();
      await hold(el);
      docPointer("pointercancel");
      await el.updateComplete;
      expect(label(el)).toBe("Recording locked");

      $<HTMLButtonElement>(el, ".rec-cancel")!.click();
      await el.updateComplete;
      press(el);
      await vi.advanceTimersByTimeAsync(0);
      docPointer("pointercancel");
      await vi.advanceTimersByTimeAsync(500);
      await el.updateComplete;
      expect(label(el)).toBe("Recording…");
      expect(bar(el)!.classList.contains("hold")).toBe(false);
    });

    it("ignores other pointers, secondary buttons, a second press and a disabled mic", async () => {
      const el = await render();
      press(el, { button: 2 });
      expect(speech.recorder.start).not.toHaveBeenCalled();

      press(el, { id: 1 });
      press(el, { id: 2 }); // second finger while the first is down
      await vi.advanceTimersByTimeAsync(350);
      await el.updateComplete;
      expect(speech.recorder.start).toHaveBeenCalledTimes(1);
      docPointer("pointermove", { id: 2, y: 0 });
      docPointer("pointerup", { id: 2 });
      docPointer("pointercancel", { id: 2 });
      await el.updateComplete;
      expect(bar(el)!.classList.contains("hold")).toBe(true);
      docPointer("pointerup", { id: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).toHaveBeenCalled();

      chatStore.getState().setConnectorStatus("disconnected");
      await el.updateComplete;
      press(el);
      expect(speech.recorder.start).toHaveBeenCalledTimes(1);
    });

    it("ignores slides until the recorder has started, and enters hold mode after a slow start", async () => {
      let started!: () => void;
      speech.recorder.start.mockImplementationOnce(() => new Promise<void>((r) => { started = r; }));
      const el = await render();
      press(el);
      await vi.advanceTimersByTimeAsync(350); // hold timer fires while starting
      docPointer("pointermove", { y: 0 }); // not recording yet — ignored
      started();
      await vi.advanceTimersByTimeAsync(0);
      await el.updateComplete;
      expect(bar(el)!.classList.contains("hold")).toBe(true);
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).toHaveBeenCalled();
    });

    it("releasing before a slow start finishes leaves the recording in tap mode", async () => {
      let started!: () => void;
      speech.recorder.start.mockImplementationOnce(() => new Promise<void>((r) => { started = r; }));
      const el = await render();
      press(el);
      await vi.advanceTimersByTimeAsync(350);
      docPointer("pointerup");
      started();
      await vi.advanceTimersByTimeAsync(0);
      await el.updateComplete;
      expect(label(el)).toBe("Recording…");
      expect(speech.recorder.stop).not.toHaveBeenCalled();
    });

    it("removes the document listeners when removed mid-hold", async () => {
      const el = await render();
      await hold(el);
      const removeSpy = vi.spyOn(document, "removeEventListener");
      el.remove();
      expect(speech.recorder.cancel).toHaveBeenCalled();
      expect(removeSpy.mock.calls.map((c) => c[0])).toEqual(
        expect.arrayContaining(["pointermove", "pointerup", "pointercancel"]),
      );
      removeSpy.mockRestore();
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).not.toHaveBeenCalled();
    });

    it("the maximum length ends a hold too", async () => {
      chatStore.getState().setTheme({ voice: { maxRecordingSeconds: 1 } });
      const sent = listen("send-audio");
      const el = await render();
      await hold(el);
      await vi.advanceTimersByTimeAsync(1000);
      await el.updateComplete;
      expect(sent).toHaveLength(1);
      docPointer("pointerup");
      await vi.advanceTimersByTimeAsync(0);
      expect(speech.recorder.stop).toHaveBeenCalledTimes(1);
    });
  });

  describe("dictation", () => {
    beforeEach(enableAll);

    it("types interim and final speech after the existing text", async () => {
      const started = onBus("voice_dictation_started");
      const ended = onBus("voice_dictation_ended");
      chatStore.getState().setTheme({ voice: { lang: "tr-TR" } });
      const el = await render();
      await type(el, "Order: ");
      // The mic hides once there is text; dictation stays available.
      dictation(el)!.click();
      await el.updateComplete;
      expect(speech.recognizer.lastOptions).toEqual({ lang: "tr-TR", interim: true });
      expect(dictation(el)!.getAttribute("aria-pressed")).toBe("true");
      expect(dictation(el)!.getAttribute("aria-label")).toBe("Stop dictation");
      expect(textarea(el).placeholder).toBe("Listening… speak now");
      expect(started).toHaveLength(1);

      speech.recognizer.hear("two piz", false);
      await el.updateComplete;
      expect(el.value).toBe("Order: two piz");
      speech.recognizer.hear("two pizzas");
      await el.updateComplete;
      expect(el.value).toBe("Order: two pizzas");
      expect(dictation(el)!.getAttribute("aria-pressed")).toBe("false");
      expect(ended).toEqual([{ text: "Order: two pizzas" }]);
    });

    it("stops with the button or Escape and keeps the text", async () => {
      const el = await render();
      dictation(el)!.click();
      await el.updateComplete;
      dictation(el)!.click();
      expect(speech.recognizer.stop).toHaveBeenCalledTimes(1);
      await el.updateComplete;

      dictation(el)!.click();
      await el.updateComplete;
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      textarea(el).dispatchEvent(esc);
      expect(speech.recognizer.stop).toHaveBeenCalledTimes(2);
    });

    it("shows errors except silence, and ignores results after it ended", async () => {
      const errors = onBus("voice_error");
      const el = await render();
      dictation(el)!.click();
      await el.updateComplete;
      speech.recognizer.fail("no-speech");
      await el.updateComplete;
      expect($(el, ".voice-error")).toBeNull();

      dictation(el)!.click();
      await el.updateComplete;
      speech.recognizer.fail("network");
      await el.updateComplete;
      expect($(el, ".voice-error")!.textContent).toContain("unreachable");
      expect(errors).toEqual([
        { reason: "no-speech", source: "recognition" },
        { reason: "network", source: "recognition" },
      ]);

      speech.recognizer.hear("late");
      await el.updateComplete;
      expect(el.value).toBe("");
    });

    it("is aborted by sending, recording, voice mode and removal", async () => {
      const el = await render();
      dictation(el)!.click();
      await type(el, "hello");
      textarea(el).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
      expect(speech.recognizer.abort).toHaveBeenCalledTimes(1);
      speech.recognizer.fail("aborted");

      await el.updateComplete;
      dictation(el)!.click();
      mic(el)!.click();
      await flush();
      expect(speech.recognizer.abort).toHaveBeenCalledTimes(2);
      $<HTMLButtonElement>(el, ".rec-cancel")!.click();
      await el.updateComplete;

      dictation(el)!.click();
      voiceMode(el)!.click();
      expect(speech.recognizer.abort).toHaveBeenCalledTimes(3);

      dictation(el)!.click();
      el.remove();
      expect(speech.recognizer.abort).toHaveBeenCalledTimes(4);
    });

    it("does nothing when the recognizer is unsupported", async () => {
      speech.recognizer.supported = false;
      const el = await render();
      expect(dictation(el)).toBeNull();
      expect(voiceMode(el)).toBeNull();
    });
  });

  describe("voice mode", () => {
    it("dispatches voice-mode-start", async () => {
      enableAll();
      const started = listen("voice-mode-start");
      const el = await render();
      voiceMode(el)!.click();
      expect(started).toHaveLength(1);
    });
  });
});
