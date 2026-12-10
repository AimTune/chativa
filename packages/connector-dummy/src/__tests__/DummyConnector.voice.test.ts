import { afterEach, describe, expect, it, vi } from "vitest";
import { VOICE_TOOL_DEFINITIONS, type IncomingMessage, type VoiceSession } from "@chativa/core";
import { DummyConnector } from "../DummyConnector";

function setup() {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  const connector = new DummyConnector({ replyDelay: 10, connectDelay: 0 });
  const replies: IncomingMessage[] = [];
  const statuses: Array<[string, string]> = [];
  connector.onMessage((m) => replies.push(m));
  connector.onMessageStatus((id, s) => statuses.push([id, s]));
  return { connector, replies, statuses };
}

function session(invokeTool: VoiceSession["invokeTool"] = vi.fn().mockResolvedValue({ ok: true }), tools = VOICE_TOOL_DEFINITIONS) {
  return { lang: "en", tools: [...tools], invokeTool } as VoiceSession;
}

const voiceTurn = (id: string, text: string) => ({
  id,
  type: "text",
  data: { text, inputMode: "voice" },
  timestamp: 1,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("DummyConnector — voice", () => {
  it("echoes a voice message back as a bot audio message and marks it read", async () => {
    const { connector, replies, statuses } = setup();
    const blob = new Blob([new Uint8Array(8)], { type: "audio/webm" });
    await connector.sendAudio(blob, { id: "a1", type: "audio", data: { durationMs: 1600, mimeType: "audio/webm" }, timestamp: 1 });
    await vi.advanceTimersByTimeAsync(20);
    expect(statuses).toContainEqual(["a1", "read"]);
    const reply = replies.at(-1)!;
    expect(reply.type).toBe("audio");
    expect(reply.data).toMatchObject({ mimeType: "audio/webm", durationMs: 1600, transcript: "Echo of your 1.6 s voice message." });
  });

  it("falls back to the blob type and a zero duration", async () => {
    const { connector, replies } = setup();
    await connector.sendAudio(new Blob([], { type: "audio/ogg" }), { id: "a2", type: "audio", data: {}, timestamp: 1 });
    await vi.advanceTimersByTimeAsync(20);
    expect(replies.at(-1)!.data).toMatchObject({ mimeType: "audio/ogg", durationMs: 0 });
  });

  it("starts a session: sets the character and context, then greets", async () => {
    const { connector, replies } = setup();
    const invoke = vi.fn().mockResolvedValue({ ok: true });
    await connector.startVoiceSession(session(invoke));
    expect(connector.voiceSession).not.toBeNull();
    expect(invoke).toHaveBeenCalledWith("voice_set_character", { name: "Ava", subtitle: "Dummy voice assistant" });
    expect(invoke).toHaveBeenCalledWith("voice_set_context", { data: { turn: 0 } });
    await vi.advanceTimersByTimeAsync(20);
    expect(String(replies.at(-1)!.data.text)).toContain("Hi, I'm Ava");

    await connector.endVoiceSession();
    expect(connector.voiceSession).toBeNull();
  });

  it("answers voice turns with the voice-tool demos", async () => {
    const { connector, replies } = setup();
    const invoke = vi.fn(async (name: string) =>
      name === "voice_show_choices" ? { choice: { label: "Large" } } : { ok: true },
    );
    await connector.startVoiceSession(session(invoke));

    await connector.sendMessage(voiceTurn("v1", "show me the options"));
    expect(invoke).toHaveBeenCalledWith("voice_show_choices", expect.objectContaining({ prompt: "What would you like to eat?" }));

    await connector.sendMessage(voiceTurn("v2", "pick"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_show_choices", expect.objectContaining({ waitForChoice: true }));
    expect(replies.at(-1)!.data.text).toBe("Large it is — the tool returned your choice.");

    await connector.sendMessage(voiceTurn("v3", "quick"));
    await vi.advanceTimersByTimeAsync(20);
    expect(replies.at(-1)!.actions).toHaveLength(3);

    await connector.sendMessage(voiceTurn("v4", "code please"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_show_caption", { text: "ORDER-4821", speak: false });

    await connector.sendMessage(voiceTurn("v5", "hello there"));
    await vi.advanceTimersByTimeAsync(20);
    expect(replies.at(-1)!.data.text).toBe("You said: hello there");

    await connector.sendMessage(voiceTurn("v6", "goodbye"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(invoke).toHaveBeenCalledWith("voice_end_session", { reason: "user said goodbye" });
    expect(invoke).toHaveBeenCalledWith("voice_set_context", { data: { turn: 6 } });
  });

  it("uses quick replies instead of tools when the session sends none", async () => {
    const { connector, replies } = setup();
    const invoke = vi.fn();
    await connector.startVoiceSession(session(invoke, []));
    await connector.sendMessage(voiceTurn("v1", "menu"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).not.toHaveBeenCalled();
    expect(replies.at(-1)!.actions?.map((a) => a.label)).toEqual(["Pizza", "Burger", "Salad"]);

    await connector.sendMessage(voiceTurn("v2", "pick"));
    await vi.advanceTimersByTimeAsync(20);
    expect(replies.at(-1)!.data.text).toBe("No size picked.");
  });

  it("survives a failing tool", async () => {
    const { connector, replies } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await connector.startVoiceSession(session(vi.fn().mockRejectedValue(new Error("nope"))));
    await vi.advanceTimersByTimeAsync(20);
    expect(warn).toHaveBeenCalled();
    expect(String(replies.at(-1)!.data.text)).toContain("Hi, I'm Ava");
  });

  it("sends a server transcript for the user's voice message", async () => {
    const { connector } = setup();
    const transcripts: Array<[string, string]> = [];
    connector.onAudioTranscript((id, text) => transcripts.push([id, text]));
    await connector.sendAudio(new Blob([new Uint8Array(4)]), { id: "a9", type: "audio", data: { durationMs: 2000 }, timestamp: 1 });
    await vi.advanceTimersByTimeAsync(700);
    expect(transcripts).toEqual([["a9", "(dummy transcript of your 2.0 s recording)"]]);
  });

  it("demos the screen tools: order card, confirm, date picker, rating, banner, hand-off, clear", async () => {
    const { connector, replies } = setup();
    const results: Record<string, unknown> = {
      voice_confirm: { confirmed: true, answer: "Yes" },
      voice_show_component: { eventType: "date_select", payload: { date: "2026-12-24" } },
    };
    const invoke = vi.fn(async (name: string) => results[name] ?? { ok: true });
    await connector.startVoiceSession(session(invoke));
    const last = () => replies.at(-1)!.data.text;

    await connector.sendMessage(voiceTurn("o1", "show my order"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_set_progress", { step: 2, total: 3, label: "Review your order" });
    expect(invoke).toHaveBeenCalledWith("voice_show_card", expect.objectContaining({ title: "Order #4821" }));

    await connector.sendMessage(voiceTurn("o2", "confirm the order"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_confirm", { question: "Shall I place the order?" });
    expect(last()).toBe("Done — your order is on its way.");

    results.voice_confirm = { confirmed: false, answer: "No" };
    await connector.sendMessage(voiceTurn("o3", "onayla"));
    await vi.advanceTimersByTimeAsync(20);
    expect(last()).toBe("Okay, I cancelled it.");

    results.voice_confirm = { confirmed: null, answer: "hmm" };
    await connector.sendMessage(voiceTurn("o4", "confirm"));
    await vi.advanceTimersByTimeAsync(20);
    expect(last()).toContain("hmm");

    await connector.sendMessage(voiceTurn("d1", "book a date"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_show_component", expect.objectContaining({ component: "genui-date-picker", waitForEvent: true }));
    expect(replies.map((r) => r.data.text)).toContain("Booked for 2026-12-24.");

    results.voice_show_component = { cancelled: true };
    await connector.sendMessage(voiceTurn("d2", "tarih"));
    await vi.advanceTimersByTimeAsync(20);
    expect(replies.map((r) => r.data.text)).toContain("No date picked.");

    await connector.sendMessage(voiceTurn("r1", "rate you"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_show_component", expect.objectContaining({ component: "genui-rating" }));
    connector.receiveComponentEvent("voice", "rating_submit", { rating: 4 });
    connector.receiveComponentEvent("voice", "other", null);
    await vi.advanceTimersByTimeAsync(20);
    expect(last()).toBe("Thanks for the 4-star rating!");
    connector.receiveComponentEvent("voice", "rating_submit", null);
    await vi.advanceTimersByTimeAsync(20);
    expect(last()).toBe("Thanks for the 0-star rating!");

    await connector.sendMessage(voiceTurn("b1", "show a banner"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_show_banner", expect.objectContaining({ text: "Searching flights…" }));

    await connector.sendMessage(voiceTurn("c1", "clear"));
    await vi.advanceTimersByTimeAsync(20);
    expect(invoke).toHaveBeenCalledWith("voice_clear", {});

    await connector.sendMessage(voiceTurn("h1", "let me talk to a human"));
    expect(invoke).toHaveBeenCalledWith("voice_handoff", expect.objectContaining({ reason: "user asked for a human" }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(last()).toContain("Sam from support");
  });

  it("treats voice-tagged text as a normal message outside voice mode", async () => {
    const { connector, replies } = setup();
    await connector.sendMessage(voiceTurn("v1", "options"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(replies.some((r) => r.data.text === "What would you like to eat?")).toBe(false);
  });
});
