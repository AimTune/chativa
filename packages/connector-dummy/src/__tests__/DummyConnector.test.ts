import { describe, it, expect, vi, beforeEach } from "vitest";
import { DummyConnector } from "../DummyConnector";

describe("DummyConnector", () => {
  let connector: DummyConnector;

  beforeEach(() => {
    connector = new DummyConnector({ replyDelay: 0, connectDelay: 0 });
  });

  it("has name 'dummy'", () => {
    expect(connector.name).toBe("dummy");
  });

  it("addSentToHistory is true", () => {
    expect(connector.addSentToHistory).toBe(true);
  });

  it("connect() resolves without error", async () => {
    await expect(connector.connect()).resolves.toBeUndefined();
  });

  it("disconnect() resolves without error", async () => {
    await connector.connect();
    await expect(connector.disconnect()).resolves.toBeUndefined();
  });

  it("replies with an echo message after sendMessage", async () => {
    await connector.connect();
    const handler = vi.fn();
    connector.onMessage(handler);
    await connector.sendMessage({
      id: "1",
      type: "text",
      data: { text: "ping" },
      timestamp: Date.now(),
    });
    await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
    const reply = handler.mock.calls[0][0];
    expect(reply.type).toBe("text");
    expect(reply.data.text).toContain("ping");
  });

  it("emits 'read' status for the user message at the same tick as the bot reply", async () => {
    await connector.connect();
    const messageHandler = vi.fn();
    const statusHandler = vi.fn();
    connector.onMessage(messageHandler);
    connector.onMessageStatus(statusHandler);

    await connector.sendMessage({
      id: "tick-test",
      type: "text",
      data: { text: "hello" },
      timestamp: Date.now(),
    });

    // Reply + read receipt must arrive together — no extra delay between them.
    await vi.waitFor(() => expect(messageHandler).toHaveBeenCalledOnce());

    expect(statusHandler).toHaveBeenCalledWith("tick-test", "read");
    // Ordering rule: status arrives before (or at the same tick as) the reply
    // so the UI flips to double-tick simultaneously with the new bubble.
    expect(statusHandler.mock.invocationCallOrder[0]).toBeLessThanOrEqual(
      messageHandler.mock.invocationCallOrder[0],
    );
  });

  it("does not reply after disconnect", async () => {
    await connector.connect();
    const handler = vi.fn();
    connector.onMessage(handler);
    await connector.disconnect();
    await connector.sendMessage({
      id: "2",
      type: "text",
      data: { text: "ghost" },
      timestamp: Date.now(),
    });
    // Wait a tick — handler should NOT be called
    await new Promise((r) => setTimeout(r, 20));
    expect(handler).not.toHaveBeenCalled();
  });

  it("/disconnect command triggers onDisconnect callback", async () => {
    await connector.connect();
    const disconnectHandler = vi.fn();
    connector.onDisconnect(disconnectHandler);
    await connector.sendMessage({
      id: "3",
      type: "text",
      data: { text: "/disconnect" },
      timestamp: Date.now(),
    });
    expect(disconnectHandler).toHaveBeenCalledOnce();
    expect(disconnectHandler).toHaveBeenCalledWith("user");
  });

  it("/disconnect command clears message handler", async () => {
    await connector.connect();
    const msgHandler = vi.fn();
    connector.onMessage(msgHandler);
    await connector.sendMessage({
      id: "4",
      type: "text",
      data: { text: "/disconnect" },
      timestamp: Date.now(),
    });
    // Subsequent messages should not reach the handler
    await connector.sendMessage({
      id: "5",
      type: "text",
      data: { text: "hello?" },
      timestamp: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(msgHandler).not.toHaveBeenCalled();
  });

  // ── Name customisation ────────────────────────────────────────────

  it("accepts a custom name via options", () => {
    const named = new DummyConnector({ name: "my-connector", replyDelay: 0, connectDelay: 0 });
    expect(named.name).toBe("my-connector");
  });

  // ── Tool calls ────────────────────────────────────────────────────

  describe("tool calls", () => {
    it("triggerToolCalls('success') emits running→completed per tool, then a reply", () => {
      vi.useFakeTimers();
      try {
        const toolHandler = vi.fn();
        const messageHandler = vi.fn();
        connector.onToolCall(toolHandler);
        connector.onMessage(messageHandler);

        connector.triggerToolCalls("success");
        vi.runAllTimers();

        // 2 demo tools × (running + completed)
        expect(toolHandler).toHaveBeenCalledTimes(4);
        const events = toolHandler.mock.calls.map((c) => c[0]);
        expect(events[0]).toMatchObject({ name: "get_weather", status: "running" });
        expect(events[1]).toMatchObject({ name: "get_weather", status: "completed" });
        expect(events[1].result).toBeDefined();
        expect(events[3]).toMatchObject({ name: "get_forecast", status: "completed" });
        // running/completed pairs share the same id
        expect(events[0].id).toBe(events[1].id);

        expect(messageHandler).toHaveBeenCalledOnce();
        expect(messageHandler.mock.calls[0][0].type).toBe("text");
      } finally {
        vi.useRealTimers();
      }
    });

    it("triggerToolCalls('error') settles the tool with status error", () => {
      vi.useFakeTimers();
      try {
        const toolHandler = vi.fn();
        const messageHandler = vi.fn();
        connector.onToolCall(toolHandler);
        connector.onMessage(messageHandler);

        connector.triggerToolCalls("error");
        vi.runAllTimers();

        const events = toolHandler.mock.calls.map((c) => c[0]);
        expect(events.at(-1)).toMatchObject({ status: "error", error: "fetch failed" });
        expect(messageHandler).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it("'/tools' chat command triggers the demo instead of an echo", async () => {
      await connector.connect();
      vi.useFakeTimers();
      try {
        const toolHandler = vi.fn();
        connector.onToolCall(toolHandler);
        connector.onMessage(vi.fn());

        await connector.sendMessage({ id: "1", type: "text", data: { text: "/tools" }, timestamp: Date.now() });
        vi.runAllTimers();
        expect(toolHandler).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("triggerToolCalls('genui') finishes with a GenUI stream instead of text", () => {
      vi.useFakeTimers();
      try {
        const toolHandler = vi.fn();
        const messageHandler = vi.fn();
        const genUIHandler = vi.fn();
        connector.onToolCall(toolHandler);
        connector.onMessage(messageHandler);
        connector.onGenUIChunk(genUIHandler);

        connector.triggerToolCalls("genui");
        vi.runAllTimers();

        expect(toolHandler).toHaveBeenCalledTimes(2); // running + completed
        expect(messageHandler).not.toHaveBeenCalled();
        expect(genUIHandler).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // ── Multi-conversation ────────────────────────────────────────────

  describe("multi-conversation", () => {
    beforeEach(async () => {
      await connector.connect();
    });

    it("listConversations returns 3 demo conversations", async () => {
      const convs = await connector.listConversations!();
      expect(convs).toHaveLength(3);
    });

    it("listConversations conversations have required fields", async () => {
      const convs = await connector.listConversations!();
      for (const c of convs) {
        expect(c.id).toBeDefined();
        expect(c.title).toBeDefined();
        expect(typeof c.status).toBe("string");
      }
    });

    it("listConversations returns a copy — mutations do not affect internal state", async () => {
      const convs = await connector.listConversations!();
      convs.splice(0, convs.length); // clear the returned array
      const convs2 = await connector.listConversations!();
      expect(convs2).toHaveLength(3);
    });

    it("createConversation returns a new conversation with the given title", async () => {
      const conv = await connector.createConversation!("Test Chat");
      expect(conv.title).toBe("Test Chat");
      expect(conv.id).toBeDefined();
      expect(conv.status).toBe("open");
    });

    it("createConversation uses a default title when none is provided", async () => {
      const conv = await connector.createConversation!();
      expect(conv.title).toBeDefined();
      expect(conv.title.length).toBeGreaterThan(0);
    });

    it("createConversation adds the new conversation to the list", async () => {
      await connector.createConversation!("Extra Conv");
      const convs = await connector.listConversations!();
      expect(convs).toHaveLength(4);
      expect(convs.some((c) => c.title === "Extra Conv")).toBe(true);
    });

    it("switchConversation resolves without error", async () => {
      await expect(connector.switchConversation!("conv-1")).resolves.toBeUndefined();
    });

    it("switchConversation injects a greeting on first visit", async () => {
      const handler = vi.fn();
      connector.onMessage(handler);
      await connector.switchConversation!("conv-1");
      await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
      const msg = handler.mock.calls[0][0];
      expect(msg.type).toBe("text");
      expect(msg.from).toBe("bot");
    });

    it("switchConversation does not inject a greeting on subsequent visits", async () => {
      const handler = vi.fn();
      connector.onMessage(handler);
      await connector.switchConversation!("conv-2");
      await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
      handler.mockClear();
      // Visit again — no greeting this time
      await connector.switchConversation!("conv-2");
      await new Promise((r) => setTimeout(r, 300));
      expect(handler).not.toHaveBeenCalled();
    });

    it("closeConversation resolves without error", async () => {
      await expect(connector.closeConversation!("conv-1")).resolves.toBeUndefined();
    });

    it("closeConversation fires the onConversationUpdate callback", async () => {
      const updateHandler = vi.fn();
      connector.onConversationUpdate!(updateHandler);
      await connector.closeConversation!("conv-1");
      expect(updateHandler).toHaveBeenCalledOnce();
      expect(updateHandler.mock.calls[0][0]).toMatchObject({ id: "conv-1", status: "closed" });
    });

    it("onConversationUpdate registers without throwing", () => {
      expect(() => connector.onConversationUpdate!(() => {})).not.toThrow();
    });
  });
});

describe("DummyConnector.streamGenUI", () => {
  it("emits the chunks in order, interval apart, and completes on the last one", () => {
    vi.useFakeTimers();
    try {
      const c = new DummyConnector();
      const seen: Array<[string, unknown, boolean]> = [];
      c.onGenUIChunk((id, chunk, done) => seen.push([id, chunk, done]));
      const chunks = [
        { type: "text", content: "hi", id: 1 },
        { type: "ui", component: "order-card", props: { id: "ORD-1" }, id: 2 },
      ] as const;
      const id = c.streamGenUI(chunks as never, { interval: 100 });

      expect(id).toMatch(/^genui-stream-/);
      expect(seen).toEqual([[id, chunks[0], false]]);
      vi.advanceTimersByTime(100);
      expect(seen).toEqual([[id, chunks[0], false], [id, chunks[1], true]]);
      expect(seen[1][1]).not.toBe(chunks[1]); // cloned, callers' objects stay untouched
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns an empty id and emits nothing without a GenUI listener or chunks", () => {
    const c = new DummyConnector();
    expect(c.streamGenUI([{ type: "text", content: "x", id: 1 }] as never)).toBe("");
    c.onGenUIChunk(() => {});
    expect(c.streamGenUI([])).toBe("");
  });
});
