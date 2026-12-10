import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore, readAloudStore, SpeechRegistry, type StoredMessage } from "@chativa/core";
import "../MessageActions";
import type { BuiltInMessageActions } from "../MessageActions";
import "../../i18n/i18n";
import { $, $$, flush, installFakeSpeech, mount, resetGlobals, type LitLike } from "../../__tests__/testUtils";

type ActionsEl = LitLike & { message: StoredMessage | null; builtIns: BuiltInMessageActions };

const bot = (id: string, text: string, data: Record<string, unknown> = {}): StoredMessage =>
  ({ id, type: "text", from: "bot", data: { text, ...data }, timestamp: 1 });

function enableReadAloud() {
  chatStore.getState().setTheme({ voice: { readAloud: true } });
}

async function renderActions(message: StoredMessage, builtIns: Partial<BuiltInMessageActions> = {}) {
  return mount<ActionsEl>("message-actions", {
    message,
    builtIns: { copy: false, regenerate: false, edit: false, ...builtIns },
  });
}

const button = (el: ActionsEl) => $<HTMLButtonElement>(el, ".read-aloud");

describe("<message-actions> — read aloud", () => {
  let speech: ReturnType<typeof installFakeSpeech>;
  beforeEach(() => {
    resetGlobals();
    speech = installFakeSpeech();
  });
  afterEach(() => resetGlobals());

  it("is off unless theme.voice.readAloud is true", async () => {
    const el = await renderActions(bot("b1", "Hello"));
    expect($(el, ".actions")).toBeNull();
    expect(button(el)).toBeNull();
  });

  it("shows next to copy / regenerate for a speakable bot message", async () => {
    enableReadAloud();
    const el = await renderActions(bot("b1", "Hello"), { copy: true, regenerate: true });
    const btn = button(el)!;
    expect(btn.getAttribute("aria-label")).toBe("Read aloud");
    expect(btn.getAttribute("title")).toBe("Read aloud");
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect($$<HTMLButtonElement>(el, ".action-btn").map((b) => b.classList[1]))
      .toEqual(["copy", "read-aloud", "regenerate"]);
  });

  it("is hidden for user, streaming and empty messages, and without a synthesizer", async () => {
    enableReadAloud();
    const user: StoredMessage = { id: "u1", type: "text", from: "user", data: { text: "hi" }, timestamp: 1 };
    expect(button(await renderActions(user))).toBeNull();
    expect(button(await renderActions(bot("b1", "partial", { streaming: true })))).toBeNull();
    expect(button(await renderActions(bot("b2", "   ")))).toBeNull();

    SpeechRegistry.clear();
    expect(button(await renderActions(bot("b3", "Hello")))).toBeNull();
  });

  it("reads the message, then shows a pressed stop button that stops it", async () => {
    enableReadAloud();
    const el = await renderActions(bot("b1", "Hello **there**"));
    button(el)!.click();
    await flush();
    await el.updateComplete;
    expect(speech.synthesizer.spoken).toEqual(["Hello there"]);
    expect(readAloudStore.getState().messageId).toBe("b1");

    const btn = button(el)!;
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("Stop reading");
    expect(btn.classList.contains("reading")).toBe(true);

    btn.click();
    await flush();
    await el.updateComplete;
    expect(speech.synthesizer.cancel).toHaveBeenCalled();
    expect(readAloudStore.getState().messageId).toBeNull();
    expect(button(el)!.getAttribute("aria-pressed")).toBe("false");
    expect(button(el)!.getAttribute("aria-label")).toBe("Read aloud");
  });

  it("returns to idle when the speech finishes, and follows the store for other messages", async () => {
    enableReadAloud();
    const el = await renderActions(bot("b1", "Hello"));
    readAloudStore.setState({ messageId: "other" });
    await el.updateComplete;
    expect(button(el)!.getAttribute("aria-pressed")).toBe("false");
    readAloudStore.setState({ messageId: null });

    button(el)!.click();
    await flush();
    await el.updateComplete;
    expect(button(el)!.getAttribute("aria-pressed")).toBe("true");
    await speech.synthesizer.finish();
    await el.updateComplete;
    expect(button(el)!.getAttribute("aria-pressed")).toBe("false");
  });

  it("picks up the current reading state when mounted mid-read", async () => {
    enableReadAloud();
    readAloudStore.setState({ messageId: "b1" });
    const el = await renderActions(bot("b1", "Hello"));
    expect(button(el)!.getAttribute("aria-pressed")).toBe("true");
  });

  it("appears when the theme turns it on at runtime, and uses theme.icons.readAloud", async () => {
    const el = await renderActions(bot("b1", "Hello"));
    expect(button(el)).toBeNull();
    chatStore.getState().setTheme({ voice: { readAloud: true }, icons: { readAloud: '<circle class="custom-speaker" r="4"/>' } });
    await el.updateComplete;
    expect(button(el)).not.toBeNull();
    expect(button(el)!.querySelector(".custom-speaker")).not.toBeNull();

    chatStore.getState().setTyping(true); // not a theme change — no extra render needed
    await el.updateComplete;
    expect(button(el)).not.toBeNull();
  });

  it("stops listening to the stores when removed", async () => {
    enableReadAloud();
    const el = await renderActions(bot("b1", "Hello"));
    el.remove();
    const update = vi.spyOn(el as unknown as { requestUpdate: () => void }, "requestUpdate");
    readAloudStore.setState({ messageId: "b1" });
    chatStore.getState().setTheme({ voice: { readAloud: false } });
    expect(update).not.toHaveBeenCalled();
  });

  it("ignores a toggle without a message", async () => {
    enableReadAloud();
    const el = await renderActions(bot("b1", "Hello"));
    el.message = null;
    (el as unknown as { _toggleReadAloud: () => void })._toggleReadAloud();
    expect(speech.synthesizer.spoken).toEqual([]);
  });
});
