import type {
  IConnector,
  MessageHandler,
  DisconnectHandler,
  TypingHandler,
  IncomingMessage,
  MessageStatus,
  HistoryResult,
  FeedbackType,
  SurveyPayload,
  MessageStatusHandler,
  GenUIChunkHandler,
  AIChunk,
  Conversation,
  ConversationHandler,
  ToolCall,
  ToolCallHandler,
  CapabilitiesHandler,
  ConnectorCapabilities,
  VoiceSession,
} from "@chativa/core";
import type { OutgoingMessage } from "@chativa/core";

/**
 * A declarative response rule for {@link DummyConnector}.
 *
 * Rules are pure data — pattern matching only, no executable code — so a rule
 * set can travel inside a JSON config blob. They are evaluated in order
 * against every outgoing user message; the first match wins.
 */
export interface DummyRule {
  /**
   * Predicate over the user's outgoing message. Every field that is set must
   * match (logical AND); an empty `when` matches every message.
   */
  when: {
    /** Match by outgoing message `type` (exact comparison), e.g. `"text"`. */
    type?: string;
    /**
     * Regular expression source (no surrounding slashes, no flags) tested
     * against `data.text`. An invalid pattern disables the rule with a
     * `console.warn` instead of throwing.
     */
    textMatches?: string;
  };
  /**
   * What to emit on a match: either a static `IncomingMessage`, or a GenUI
   * chunk script streamed through `onGenUIChunk`.
   */
  then: IncomingMessage | DummyGenUIResponse;
  /** Milliseconds before `then` is emitted. Defaults to `replyDelay`. */
  delay?: number;
}

/** A GenUI chunk script emitted by a {@link DummyRule}. */
export interface DummyGenUIResponse {
  kind: "genui";
  /** Chunks streamed in order under one stream id; the last is flagged `done`. */
  chunks: AIChunk[];
}

/** Constructor options for {@link DummyConnector}. */
export interface DummyConnectorOptions {
  /** Milliseconds before the echo reply is sent. Default `500`. */
  replyDelay?: number;
  /** Milliseconds `connect()` waits before resolving. Default `2000`. */
  connectDelay?: number;
  /** Connector identifier. Default `"dummy"`. */
  name?: string;
  /**
   * Declarative response rules, evaluated in order before the built-in demo
   * commands and the default echo. First match wins; no match falls through.
   */
  rules?: DummyRule[];
  /**
   * Simulated backend permissions for the message actions, announced through
   * `onCapabilities`. The dummy implements regenerate and edit, so both show
   * by default; pass `{ regenerate: false }` to see a server turn one off.
   * Change it at runtime with `setCapabilities()`.
   */
  capabilities?: ConnectorCapabilities;
}

/** A rule paired with its pre-compiled regex (`null` = no text predicate). */
interface CompiledRule {
  rule: DummyRule;
  regex: RegExp | null;
}

function isGenUIResponse(then: DummyRule["then"]): then is DummyGenUIResponse {
  return (then as Partial<DummyGenUIResponse>).kind === "genui";
}

/** Deep-copy JSON-shaped rule data so emitted payloads never share state. */
function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * DummyConnector — local mock connector for development and testing.
 * Automatically replies after a configurable delay.
 * `connectDelay` simulates a real connection handshake (default 2000ms).
 * Sending "/disconnect" as a message triggers a graceful disconnect.
 * Optional `rules` script replies declaratively (see {@link DummyRule}).
 */
export class DummyConnector implements IConnector {
  readonly name: string;
  readonly addSentToHistory = true;

  private messageHandler: MessageHandler | null = null;
  private disconnectHandler: DisconnectHandler | null = null;
  private typingHandler: TypingHandler | null = null;
  private statusHandler: MessageStatusHandler | null = null;
  private genUIChunkHandler: GenUIChunkHandler | null = null;
  private conversationHandler: ConversationHandler | null = null;
  private toolCallHandler: ToolCallHandler | null = null;
  private capabilitiesHandler: CapabilitiesHandler | null = null;
  private _capabilities: ConnectorCapabilities;
  /** The last message the user sent (or edited) — what regenerate replays. */
  private _lastUserMessage: OutgoingMessage | null = null;
  /** Set while replaying for regenerate, so the echo reply says so. */
  private _regenerating = false;
  private replyDelay: number;
  private connectDelay: number;
  private readonly _rules: DummyRule[];
  private readonly _compiledRules: CompiledRule[];
  /** Ids already emitted by rule responses — used to avoid id collisions. */
  private readonly _emittedRuleIds = new Set<string>();
  private _ruleEmitSeq = 0;
  /** The open voice session (voice mode), if any. */
  private _voiceSession: VoiceSession | null = null;
  private _audioTranscriptHandler: ((messageId: string, transcript: string) => void) | null = null;

  // ── Multi-conversation demo state ─────────────────────────────────────

  /** Mutable demo conversations list. Reset on each new DummyConnector instance. */
  private _conversations: Conversation[];
  /** Track which conversations have received their first-visit greeting. */
  private _visitedConversations = new Set<string>();

  private static _makeDemoConversations(): Conversation[] {
    const now = Date.now();
    return [
      {
        id: "conv-1",
        title: "Support Request",
        contact: "Alice Johnson",
        lastMessage: "Hi, I need help with my order",
        lastMessageAt: now - 3 * 60 * 1000,
        unreadCount: 2,
        status: "open",
      },
      {
        id: "conv-2",
        title: "Billing Question",
        contact: "Bob Martinez",
        lastMessage: "Why was I charged twice?",
        lastMessageAt: now - 15 * 60 * 1000,
        unreadCount: 0,
        status: "pending",
      },
      {
        id: "conv-3",
        title: "Account Issue",
        contact: "Carol Smith",
        lastMessage: "I can't log in to my account",
        lastMessageAt: now - 2 * 60 * 60 * 1000,
        unreadCount: 1,
        status: "open",
      },
    ];
  }

  /** Fake history pages — two pages of 5 messages each. */
  private static _historyPages: IncomingMessage[][] = [
    Array.from({ length: 5 }, (_, i) => ({
      id: `history-p1-${i}`,
      type: "text",
      from: i % 2 === 0 ? ("bot" as const) : ("user" as const),
      data: { text: i % 2 === 0 ? `Earlier bot message ${i + 1}` : `Earlier user message ${i + 1}` },
      timestamp: Date.now() - (600 - i * 60) * 1000,
    })),
    Array.from({ length: 5 }, (_, i) => ({
      id: `history-p2-${i}`,
      type: "text",
      from: i % 2 === 0 ? ("bot" as const) : ("user" as const),
      data: { text: i % 2 === 0 ? `Much earlier bot message ${i + 1}` : `Much earlier user message ${i + 1}` },
      timestamp: Date.now() - (1200 - i * 60) * 1000,
    })),
  ];

  constructor(options: DummyConnectorOptions = {}) {
    this.name = options.name ?? "dummy";
    this.replyDelay = options.replyDelay ?? 500;
    this.connectDelay = options.connectDelay ?? 2000;
    this._conversations = DummyConnector._makeDemoConversations();
    this._rules = [...(options.rules ?? [])];
    this._compiledRules = DummyConnector._compileRules(this._rules);
    this._capabilities = { ...(options.capabilities ?? {}) };
  }

  /** The rule set this instance was constructed with. */
  get rules(): readonly DummyRule[] {
    return this._rules;
  }

  /**
   * Pre-compile every rule's `textMatches` pattern. A rule whose pattern is
   * not a valid regular expression is skipped with a warning — a typo in a
   * demo config must never take the connector down.
   */
  private static _compileRules(rules: DummyRule[]): CompiledRule[] {
    const compiled: CompiledRule[] = [];
    rules.forEach((rule, index) => {
      const pattern = rule.when?.textMatches;
      if (pattern === undefined) {
        compiled.push({ rule, regex: null });
        return;
      }
      try {
        compiled.push({ rule, regex: new RegExp(pattern) });
      } catch (err) {
        console.warn(
          `[DummyConnector] Skipping rule #${index}: invalid textMatches regex ${JSON.stringify(pattern)} — ${(err as Error).message}`,
        );
      }
    });
    return compiled;
  }

  /** First rule matching `message`, or `undefined` to fall through. */
  private _findRule(message: OutgoingMessage, text: string): DummyRule | undefined {
    for (const { rule, regex } of this._compiledRules) {
      const when = rule.when ?? {};
      if (when.type !== undefined && when.type !== message.type) continue;
      if (regex && !regex.test(text)) continue;
      // A GenUI rule can only fire when the engine listens for chunks.
      if (isGenUIResponse(rule.then) && !this.genUIChunkHandler) continue;
      return rule;
    }
    return undefined;
  }

  /** Emit a matched rule's response after its delay. */
  private _runRule(rule: DummyRule, message: OutgoingMessage): void {
    const then = rule.then;
    this.typingHandler?.(true);
    setTimeout(() => {
      this.typingHandler?.(false);
      // Same read-receipt timing as the echo reply.
      this.statusHandler?.(message.id, "read" as MessageStatus);

      if (isGenUIResponse(then)) {
        const handler = this.genUIChunkHandler;
        if (!handler) return;
        const streamId = `dummy-rule-${Date.now()}-${++this._ruleEmitSeq}`;
        const chunks = then.chunks ?? [];
        chunks.forEach((chunk, i) => {
          handler(streamId, cloneJson(chunk), i === chunks.length - 1);
        });
        return;
      }

      const reply = cloneJson(then);
      reply.id = this._uniqueRuleId(reply.id);
      reply.timestamp = reply.timestamp ?? Date.now();
      this.messageHandler?.(reply);
    }, rule.delay ?? this.replyDelay);
  }

  /**
   * Keep the template id on its first emission; afterwards (or when the
   * template has no id) mint a fresh one so repeated matches never collide.
   */
  private _uniqueRuleId(templateId: string | undefined): string {
    let id = templateId;
    if (!id || this._emittedRuleIds.has(id)) {
      id = `${templateId || "dummy-rule"}-${Date.now()}-${++this._ruleEmitSeq}`;
    }
    this._emittedRuleIds.add(id);
    return id;
  }

  async connect(): Promise<void> {
    if (this.connectDelay > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.connectDelay));
    }
  }

  async disconnect(): Promise<void> {
    this.messageHandler = null;
    this.disconnectHandler?.("user");
    this.disconnectHandler = null;
  }

  async sendMessage(message: OutgoingMessage): Promise<void> {
    const text = (message.data as { text?: string }).text ?? "";
    this._lastUserMessage = message;
    const regenerated = this._regenerating;
    this._regenerating = false;

    if (text.trim() === "/disconnect") {
      await this.disconnect();
      return;
    }

    // Declarative rules run before the built-in demo commands and the echo.
    const rule = this._findRule(message, text);
    if (rule) {
      this._runRule(rule, message);
      return;
    }

    // Voice mode: answer spoken turns with the voice-tool demos.
    if (this._voiceSession && message.data.inputMode === "voice") {
      this._replyToVoice(message, text.trim());
      return;
    }

    // Trigger demo GenUI streams by command prefix (most-specific first)
    const trimmed = text.trim();
    if (trimmed.startsWith("/tools-error") && this.toolCallHandler) {
      this.triggerToolCalls("error");
      return;
    }
    if (trimmed.startsWith("/tools") && this.toolCallHandler) {
      this.triggerToolCalls("success");
      return;
    }
    if (trimmed.startsWith("/genui-weather") && this.genUIChunkHandler) {
      this._streamWeatherDemo(message.id);
      return;
    }
    if (trimmed.startsWith("/genui-form") && this.genUIChunkHandler) {
      this._streamAppointmentFormDemo(message.id);
      return;
    }
    if (trimmed.startsWith("/genui") && this.genUIChunkHandler) {
      this._streamGenUIDemo(message.id);
      return;
    }

    this.typingHandler?.(true);
    setTimeout(() => {
      this.typingHandler?.(false);
      // Mark the user's message as read at the moment the bot's reply arrives
      // (double-tick) — paired with ChatEngine's "sent" flip on send (single-tick).
      this.statusHandler?.(message.id, "read" as MessageStatus);
      const replyId = `dummy-reply-${Date.now()}`;
      
      // If user sent a URL, include a link in the reply for preview demo
      const hasUrl = /https?:\/\//i.test(text);
      const echo = regenerated ? "Echo (regenerated)" : "Echo";
      const replyText = hasUrl
        ? `${echo}: ${text}\n\nHere's a related resource: https://example.com`
        : `${echo}: ${text}`;
      
      this.messageHandler?.({
        id: replyId,
        type: "text",
        data: { text: replyText },
        timestamp: Date.now(),
      });
    }, this.replyDelay);
  }

  private _streamGenUIDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here are some options for you:", id: 1 },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-card",
          props: {
            title: "Pro Plan",
            description: "Unlimited API calls, priority support and early access features.",
            actions: [
              { label: "Select", value: "select_pro" },
              { label: "Learn more", value: "learn_pro" },
            ],
          },
          id: 2,
        },
        wait: 500,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-form",
          props: {
            title: "Get in touch",
            buttonText: "Send",
            fields: [
              { name: "name", label: "Full Name", type: "text", placeholder: "Jane Doe" },
              { name: "email", label: "Email", type: "email", placeholder: "jane@example.com" },
            ],
          },
          id: 3,
        },
        wait: 700,
        done: false,
      },
      // Success event targets the form (id: 3)
      {
        chunk: {
          type: "event",
          name: "form_success",
          payload: { message: "Thanks! We'll be in touch shortly." },
          id: 4,
          for: 3,
        },
        wait: 1800,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamWeatherDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here's the current weather for Istanbul:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "weather",
          props: {
            city: "Istanbul",
            country: "TR",
            temp: 22,
            unit: "C",
            condition: "Partly Cloudy",
            humidity: 65,
            wind: 12,
          },
          id: 2,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamAppointmentFormDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Please fill in the form to book your appointment:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-appointment-form",
          props: {
            fields: [
              { name: "name", label: "Full Name", type: "text", placeholder: "Jane Doe" },
              { name: "date", label: "Preferred Date", type: "date" },
              { name: "notes", label: "Notes", type: "text", placeholder: "Optional notes..." },
            ],
          },
          id: 2,
        },
        wait: 400,
        done: false,
      },
      // form_success pre-defined in the stream — form uses _pendingSuccess on submit (no round-trip)
      {
        chunk: {
          type: "event",
          name: "form_success",
          payload: { code: "APT-7X4K2" },
          id: 3,
          for: 2,
        },
        wait: 100,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamAlertDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here are some status notifications:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-alert",
          props: { variant: "success", title: "Payment Received", message: "Your payment of $49.00 was processed successfully." },
          id: 2,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-alert",
          props: { variant: "warning", title: "Session Expiring", message: "Your session will expire in 5 minutes. Please save your work." },
          id: 3,
        },
        wait: 500,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-alert",
          props: { variant: "error", title: "Connection Failed", message: "Unable to reach the server. Please check your connection and try again." },
          id: 4,
        },
        wait: 500,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-alert",
          props: { variant: "info", title: "Maintenance Window", message: "Scheduled maintenance on Saturday from 02:00–04:00 UTC." },
          id: 5,
        },
        wait: 500,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamQuickRepliesDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "How would you like to proceed?", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-quick-replies",
          props: {
            label: "Choose an option:",
            items: [
              { label: "Track my order", value: "track_order" },
              { label: "Return a product", value: "return_product" },
              { label: "Talk to an agent", value: "talk_agent" },
              { label: "Check FAQ", value: "faq" },
            ],
          },
          id: 2,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamListDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here's a summary of your recent activity:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-list",
          props: {
            title: "Recent Orders",
            ordered: true,
            items: [
              { text: "Order #4821 — MacBook Pro", secondary: "Delivered · Jan 15" },
              { text: "Order #4756 — AirPods Max", secondary: "In transit · ETA Jan 28" },
              { text: "Order #4690 — iPhone Case", secondary: "Processing · Jan 22" },
            ],
          },
          id: 2,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-list",
          props: {
            title: "Recommended Next Steps",
            ordered: false,
            items: [
              { text: "Confirm your shipping address", icon: "📦" },
              { text: "Add a payment method", icon: "💳" },
              { text: "Enable order notifications", icon: "🔔" },
            ],
          },
          id: 3,
        },
        wait: 500,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamTableDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here's a comparison of available plans:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-table",
          props: {
            title: "Plan Comparison",
            columns: ["Plan", "Price", "API Calls", "Support"],
            rows: [
              ["Free",       "$0/mo",   "1,000/mo",    "Community"],
              ["Starter",    "$19/mo",  "50,000/mo",   "Email"],
              ["Pro",        "$49/mo",  "500,000/mo",  "Priority"],
              ["Enterprise", "Custom",  "Unlimited",   "Dedicated"],
            ],
          },
          id: 2,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-table",
          props: {
            title: "Your Account Summary",
            rows: [
              ["Plan",          "Pro"],
              ["Billing cycle", "Monthly"],
              ["Next invoice",  "Feb 1, 2026"],
              ["API usage",     "312,450 / 500,000"],
            ],
          },
          id: 3,
        },
        wait: 500,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamRatingDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "How was your experience with our support team?", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-rating",
          props: { title: "Rate your experience", maxStars: 5 },
          id: 2,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamProgressDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here's the current status of your onboarding:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-progress",
          props: { label: "Profile Setup", value: 100, caption: "Complete", variant: "success" },
          id: 2,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-progress",
          props: { label: "API Integration", value: 65, caption: "In progress — 2 steps remaining" },
          id: 3,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-progress",
          props: { label: "Team Invitations", value: 30, caption: "3 of 10 members joined", variant: "warning" },
          id: 4,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-progress",
          props: { label: "Billing Setup", value: 0, caption: "Not started", variant: "error" },
          id: 5,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamDatePickerDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const today = new Date().toISOString().slice(0, 10);
    const maxDate = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Please select a date for your appointment:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-date-picker",
          props: { label: "Preferred appointment date", min: today, max: maxDate },
          id: 2,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamChartDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here are your sales analytics:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-chart",
          props: {
            type: "bar",
            title: "Monthly Revenue (K$)",
            labels: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
            datasets: [
              { label: "2025", data: [42, 38, 55, 61, 48, 72] },
              { label: "2026", data: [50, 45, 60, 75, 58, 88] },
            ],
          },
          id: 2,
        },
        wait: 400,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-chart",
          props: {
            type: "line",
            title: "Daily Active Users",
            labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
            datasets: [
              { label: "This week", data: [1200, 1450, 1380, 1600, 1520, 980, 840] },
            ],
          },
          id: 3,
        },
        wait: 500,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-chart",
          props: {
            type: "pie",
            title: "Revenue by Region",
            datasets: [
              { label: "Europe", data: [38] },
              { label: "Americas", data: [31] },
              { label: "Asia", data: [22] },
              { label: "Other", data: [9] },
            ],
          },
          id: 4,
        },
        wait: 500,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamStepsDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here's the current status of your order:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-steps",
          props: {
            steps: [
              { label: "Order placed", status: "done" },
              { label: "Payment confirmed", status: "done" },
              { label: "Preparing shipment", status: "active", description: "Your items are being packed and labeled." },
              { label: "Out for delivery", status: "pending" },
              { label: "Delivered", status: "pending" },
            ],
          },
          id: 2,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  private _streamImageGalleryDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const chunks: Array<{ chunk: AIChunk; wait: number; done: boolean }> = [
      {
        chunk: { type: "text", content: "Here are some product photos:", id: 1 },
        wait: 300,
        done: false,
      },
      {
        chunk: {
          type: "ui",
          component: "genui-image-gallery",
          props: {
            columns: 3,
            images: [
              { src: "https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?w=300&q=80", alt: "Camera", caption: "Polaroid" },
              { src: "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=300&q=80", alt: "Headphones", caption: "Audio" },
              { src: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=300&q=80", alt: "Watch", caption: "Premium Watch" },
              { src: "https://images.unsplash.com/photo-1585386959984-a4155224a1ad?w=300&q=80", alt: "Perfume" },
              { src: "https://images.unsplash.com/photo-1491553895911-0055eca6402d?w=300&q=80", alt: "Sneakers", caption: "Sport" },
              { src: "https://images.unsplash.com/photo-1488590528505-98d2b5aba04b?w=300&q=80", alt: "Laptop", caption: "Tech" },
            ],
          },
          id: 2,
        },
        wait: 400,
        done: true,
      },
    ];

    let accumulated = 0;
    chunks.forEach(({ chunk, wait, done }) => {
      accumulated += wait;
      setTimeout(() => handler(streamId, chunk, done), accumulated);
    });
  }

  /**
   * Token-by-token text streaming demo. Every chunk shares the same `id`, so
   * ChatEngine concatenates the deltas into one growing bot bubble (with a
   * blinking caret) rather than one bubble per token — this is what replaced
   * the old `<genui-typewriter>` component. The final chunk sets `done: true`,
   * which clears the caret and marks the message settled.
   */
  private _streamTextDemo(streamId: string): void {
    const handler = this.genUIChunkHandler;
    if (!handler) return;

    const fullText =
      "Sure! Let me explain how **streaming** works in Chativa.\n\n" +
      "Each token arrives as its own `text` chunk sharing the same `id`, so the " +
      "engine appends it to the *same* growing bubble. A blinking caret shows " +
      "while the reply is still in flight and disappears once the stream is " +
      "marked done — no special component required. ✨";

    // Split into word-sized tokens, keeping the trailing whitespace so the
    // reassembled text reads naturally as it grows.
    const tokens = fullText.match(/\S+\s*/g) ?? [fullText];

    let accumulated = 200;
    tokens.forEach((token, i) => {
      const isLast = i === tokens.length - 1;
      // A little jitter makes the cadence feel like a real model, not a metronome.
      accumulated += 30 + Math.floor(Math.random() * 45);
      setTimeout(
        () => handler(streamId, { type: "text", content: token, id: 1 }, isLast),
        accumulated,
      );
    });
  }

  /**
   * Directly trigger a GenUI demo stream — used by the sandbox demo buttons.
   */
  triggerGenUI(command: string): void {
    if (!this.genUIChunkHandler) return;
    const streamId = `genui-trigger-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    switch (command) {
      case "weather":       this._streamWeatherDemo(streamId); break;
      case "form":          this._streamAppointmentFormDemo(streamId); break;
      case "alert":         this._streamAlertDemo(streamId); break;
      case "quick-replies": this._streamQuickRepliesDemo(streamId); break;
      case "list":          this._streamListDemo(streamId); break;
      case "table":         this._streamTableDemo(streamId); break;
      case "rating":        this._streamRatingDemo(streamId); break;
      case "progress":      this._streamProgressDemo(streamId); break;
      case "date-picker":   this._streamDatePickerDemo(streamId); break;
      case "chart":         this._streamChartDemo(streamId); break;
      case "steps":         this._streamStepsDemo(streamId); break;
      case "image-gallery": this._streamImageGalleryDemo(streamId); break;
      case "text-stream":   this._streamTextDemo(streamId); break;
      default:              this._streamGenUIDemo(streamId); break;
    }
  }

  /**
   * Directly trigger a tool-call demo sequence — used by the sandbox demo
   * buttons and the `/tools` / `/tools-error` chat commands. Emits lifecycle
   * events (running → completed/error) followed by a final bot reply.
   * The "genui" scenario finishes with a GenUI weather widget stream instead
   * of a text message, demonstrating traces on custom components.
   */
  triggerToolCalls(scenario: "success" | "error" | "multi" | "genui" = "success"): void {
    const emit = (tc: ToolCall) => this.toolCallHandler?.(tc);
    const runId = `tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    interface DemoStep {
      name: string;
      description: string;
      params: Record<string, unknown>;
      /** How long the tool "runs" before settling. */
      duration: number;
      result?: unknown;
      error?: string;
    }

    const steps: DemoStep[] =
      scenario === "error"
        ? [
            {
              name: "get_weather",
              description: "Fetching current weather",
              params: { city: "San Francisco" },
              duration: 900,
              error: "fetch failed",
            },
          ]
        : scenario === "genui"
          ? [
              {
                name: "get_weather",
                description: "Fetching current weather",
                params: { city: "San Francisco", days: 3 },
                duration: 1000,
                result: { tempC: 18, condition: "partly cloudy" },
              },
            ]
        : scenario === "multi"
          ? [
              {
                name: "lookup_customer",
                description: "Looking up customer account",
                params: { email: "jane@example.com" },
                duration: 700,
                result: { customerId: "cus_481", name: "Jane Doe" },
              },
              {
                name: "list_orders",
                description: "Listing recent orders",
                params: { customerId: "cus_481", limit: 5 },
                duration: 800,
                result: { orders: [{ id: "ord_1042", total: 79.9 }, { id: "ord_1017", total: 24.5 }] },
              },
              {
                name: "get_shipment_status",
                description: "Checking shipment status",
                params: { orderId: "ord_1042" },
                duration: 1200,
                result: { status: "in_transit", carrier: "DHL", eta: "2 days" },
              },
            ]
          : [
              {
                name: "get_weather",
                description: "Fetching current weather",
                params: { city: "San Francisco" },
                duration: 900,
                result: { tempC: 18, condition: "partly cloudy" },
              },
              {
                name: "get_forecast",
                description: "Fetching 3-day forecast",
                params: { city: "San Francisco", days: 3 },
                duration: 1100,
                result: [
                  { day: "Tue", tempC: 19 },
                  { day: "Wed", tempC: 17 },
                  { day: "Thu", tempC: 21 },
                ],
              },
            ];

    this.typingHandler?.(true);

    let at = 300;
    steps.forEach((step, i) => {
      const id = `${runId}-${i}`;
      const startAt = at;
      setTimeout(() => {
        emit({
          id,
          name: step.name,
          description: step.description,
          status: "running",
          params: step.params,
          startedAt: Date.now(),
        });
      }, startAt);

      at += step.duration;
      const endAt = at;
      setTimeout(() => {
        emit({
          id,
          name: step.name,
          description: step.description,
          status: step.error ? "error" : "completed",
          params: step.params,
          result: step.result,
          error: step.error,
          endedAt: Date.now(),
        });
      }, endAt);

      at += 150; // small gap before the next tool starts
    });

    setTimeout(() => {
      this.typingHandler?.(false);

      // GenUI finale: the reply is a streamed weather widget, not text
      if (scenario === "genui") {
        this._streamWeatherDemo(`${runId}-genui`);
        return;
      }

      const failed = steps.some((s) => s.error);
      this.messageHandler?.({
        id: `dummy-tools-${Date.now()}`,
        type: "text",
        data: {
          text: failed
            ? "I tried to fetch the weather but the service is unreachable right now. Please try again later."
            : scenario === "multi"
              ? "Your latest order **#ord_1042** ($79.90) is **in transit** with DHL — estimated delivery in **2 days**."
              : "It's **18°C** and partly cloudy in San Francisco. The next days look similar: 19° / 17° / 21°.",
        },
        timestamp: Date.now(),
      });
    }, at + 300);
  }

  receiveComponentEvent(streamId: string, eventType: string, _payload: unknown): void {
    if (streamId === "voice") {
      // A component shown on the voice screen (voice_show_component without waitForEvent).
      if (eventType === "rating_submit") {
        const stars = Number((_payload as { rating?: number } | null)?.rating) || 0;
        void this._voiceTool("voice_clear", { targets: ["component"] });
        this._botSay(`Thanks for the ${stars}-star rating!`);
      }
      return;
    }
    if (eventType === "form_submit") {
      // Simulate server processing then respond with success
      setTimeout(() => {
        this.genUIChunkHandler?.(
          streamId,
          {
            type: "event",
            name: "form_success",
            payload: { code: "APT-7X4K2" },
            id: 10,
            for: 2,
          },
          true, // done — marks the stream complete
        );
      }, 1000);
    }
  }

  onMessage(callback: MessageHandler): void {
    this.messageHandler = callback;
  }

  onDisconnect(callback: DisconnectHandler): void {
    this.disconnectHandler = callback;
  }

  onTyping(callback: TypingHandler): void {
    this.typingHandler = callback;
  }

  onMessageStatus(callback: MessageStatusHandler): void {
    this.statusHandler = callback;
  }

  onGenUIChunk(callback: GenUIChunkHandler): void {
    this.genUIChunkHandler = callback;
  }

  onToolCall(callback: ToolCallHandler): void {
    this.toolCallHandler = callback;
  }

  // ── Message actions ──────────────────────────────────────────────

  onCapabilities(callback: CapabilitiesHandler): void {
    this.capabilitiesHandler = callback;
    callback(this._announced());
  }

  /** Simulate the backend changing which features it allows. */
  setCapabilities(capabilities: ConnectorCapabilities): void {
    this._capabilities = { ...capabilities };
    this.capabilitiesHandler?.(this._announced());
  }

  /** What the simulated backend announces. Dictation is opt-in, and the dummy opts in. */
  private _announced(): ConnectorCapabilities {
    return { dictation: true, ...this._capabilities };
  }

  /** Replay the last user message; the echo reply is marked "(regenerated)". */
  async regenerate(_messageId: string): Promise<void> {
    if (!this._lastUserMessage) return;
    this._regenerating = true;
    await this.sendMessage(this._lastUserMessage);
  }

  /** Answer the edited message as if it had just been sent. */
  async editMessage(_messageId: string, message: OutgoingMessage): Promise<void> {
    await this.sendMessage(message);
  }

  async sendFeedback(messageId: string, feedback: FeedbackType): Promise<void> {
    console.log(`[DummyConnector] Feedback received — messageId: ${messageId}, feedback: ${feedback}`);
  }

  async sendSurvey(payload: SurveyPayload): Promise<void> {
    console.log("[DummyConnector] Survey received:", payload);
  }

  async sendFile(file: File, metadata?: Record<string, unknown>): Promise<void> {
    console.log(`[DummyConnector] File received — name: ${file.name}, size: ${file.size}`, metadata);
    // Echo back a file message so the UI reflects the upload
    setTimeout(() => {
      this.messageHandler?.({
        id: `dummy-file-reply-${Date.now()}`,
        type: "file",
        data: {
          name: file.name,
          size: file.size,
          mimeType: file.type,
          url: URL.createObjectURL(file),
          caption: (metadata?.caption as string | undefined) ?? undefined,
        },
        timestamp: Date.now(),
      });
    }, this.replyDelay);
  }

  async loadHistory(cursor?: string): Promise<HistoryResult> {
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    const pageIndex = cursor ? parseInt(cursor, 10) : 0;
    const page = DummyConnector._historyPages[pageIndex];
    if (!page) {
      return { messages: [], hasMore: false };
    }
    const messages = [...page].reverse(); // oldest-first within page
    // Regenerate replays the user's last message. Before they type anything,
    // that is the last user message of the first history page, in the order
    // the transcript shows it — remember it, or regenerating a history reply
    // would remove it with nothing to replace it.
    if (!this._lastUserMessage && pageIndex === 0) {
      const lastUser = [...messages].reverse().find((m) => m.from === "user");
      if (lastUser) {
        this._lastUserMessage = {
          id: lastUser.id,
          type: lastUser.type,
          data: { ...lastUser.data },
          timestamp: lastUser.timestamp,
        };
      }
    }
    const nextPage = pageIndex + 1;
    return {
      messages,
      hasMore: nextPage < DummyConnector._historyPages.length,
      cursor: nextPage < DummyConnector._historyPages.length ? String(nextPage) : undefined,
    };
  }

  // ── Voice messages + voice mode ──────────────────────────────────────

  /** The open voice session — its tool definitions and `invokeTool`. Null outside voice mode. */
  get voiceSession(): VoiceSession | null {
    return this._voiceSession;
  }

  /**
   * Voice message: mark it read and answer with the recording played back as
   * a bot audio message, so both sides of the audio bubble can be seen.
   */
  async sendAudio(audio: Blob, message: OutgoingMessage): Promise<void> {
    const durationMs = Number(message.data.durationMs) || 0;
    const mimeType = typeof message.data.mimeType === "string" ? message.data.mimeType : audio.type;
    console.log(`[DummyConnector] Voice message received — ${durationMs} ms, ${mimeType}, ${audio.size} bytes`);
    this.typingHandler?.(true);
    setTimeout(() => {
      this.typingHandler?.(false);
      this.statusHandler?.(message.id, "read" as MessageStatus);
      this.messageHandler?.({
        id: `dummy-audio-reply-${Date.now()}`,
        type: "audio",
        data: {
          url: typeof URL.createObjectURL === "function" ? URL.createObjectURL(audio) : "",
          mimeType,
          durationMs,
          transcript: `Echo of your ${(durationMs / 1000).toFixed(1)} s voice message.`,
        },
        timestamp: Date.now(),
      });
    }, this.replyDelay);
    // Server-side speech-to-text arrives a moment later and fills in the user's bubble.
    setTimeout(() => {
      this._audioTranscriptHandler?.(
        message.id,
        `(dummy transcript of your ${(durationMs / 1000).toFixed(1)} s recording)`,
      );
    }, this.replyDelay + 600);
  }

  /** Transcripts for the user's voice messages (server-side speech-to-text). */
  onAudioTranscript(callback: (messageId: string, transcript: string) => void): void {
    this._audioTranscriptHandler = callback;
  }

  /**
   * Voice mode opened. A real connector would forward `session.tools` to its
   * backend; the dummy keeps the session and plays the backend itself — it
   * sets the character, greets, and answers spoken turns with tool calls.
   */
  async startVoiceSession(session: VoiceSession): Promise<void> {
    this._voiceSession = session;
    console.log(
      "[DummyConnector] Voice session started — tools:",
      session.tools.map((t) => t.name),
    );
    await this._voiceTool("voice_set_character", {
      name: "Ava",
      subtitle: "Dummy voice assistant",
    });
    await this._voiceTool("voice_set_context", { data: { turn: 0 } });
    this._botSay(
      `Hi, I'm Ava. Try "options", "pick", "order", "confirm", "date", "rate", "code", "banner", "agent" or "goodbye".`,
    );
  }

  async endVoiceSession(): Promise<void> {
    console.log("[DummyConnector] Voice session ended");
    this._voiceSession = null;
  }

  /** Invoke a voice tool when the session offers it; resolves undefined otherwise. */
  private async _voiceTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const session = this._voiceSession;
    if (!session || !session.tools.some((t) => t.name === name)) return undefined;
    try {
      return await session.invokeTool(name, args);
    } catch (err) {
      console.warn(`[DummyConnector] voice tool ${name} failed:`, err);
      return undefined;
    }
  }

  /** A bot text reply after the usual typing delay. */
  private _botSay(text: string, extra: Partial<IncomingMessage> = {}, delay = this.replyDelay): void {
    this.typingHandler?.(true);
    setTimeout(() => {
      this.typingHandler?.(false);
      this.messageHandler?.({
        id: `dummy-voice-${Date.now()}-${++this._ruleEmitSeq}`,
        type: "text",
        data: { text },
        timestamp: Date.now(),
        ...extra,
      });
    }, delay);
  }

  private _voiceTurn = 0;

  /** Scripted voice-mode replies that exercise each voice tool. */
  private _replyToVoice(message: OutgoingMessage, text: string): void {
    this.statusHandler?.(message.id, "read" as MessageStatus);
    void this._voiceTool("voice_set_context", { data: { turn: ++this._voiceTurn } });
    const said = text.toLocaleLowerCase();

    if (/\b(bye|goodbye)\b|güle|hoşça|bitir|kapat/.test(said)) {
      this._botSay("Goodbye! Closing voice mode.");
      setTimeout(() => void this._voiceTool("voice_end_session", { reason: "user said goodbye" }), this.replyDelay + 2500);
      return;
    }
    if (/option|choice|menu|seçenek|yemek/.test(said)) {
      if (this._voiceSession?.tools.length) {
        void this._voiceTool("voice_show_choices", {
          prompt: "What would you like to eat?",
          choices: [{ label: "Pizza" }, { label: "Burger" }, { label: "Salad" }],
        });
      } else {
        this._botSay("What would you like to eat?", {
          actions: [{ label: "Pizza" }, { label: "Burger" }, { label: "Salad" }],
        });
      }
      return;
    }
    if (/\bpick\b|wait|bekle/.test(said)) {
      void (async () => {
        const result = (await this._voiceTool("voice_show_choices", {
          prompt: "Which size?",
          choices: [{ label: "Small" }, { label: "Medium" }, { label: "Large" }],
          waitForChoice: true,
        })) as { choice?: { label: string } | null } | undefined;
        const picked = result?.choice?.label;
        this._botSay(picked ? `${picked} it is — the tool returned your choice.` : "No size picked.");
      })();
      return;
    }
    if (/quick|hızlı/.test(said)) {
      this._botSay("These are quick replies on a normal message:", {
        actions: [{ label: "Yes" }, { label: "No" }, { label: "Maybe" }],
      });
      return;
    }
    if (/\border|sipariş/.test(said) && !/confirm|onay/.test(said)) {
      void (async () => {
        await this._voiceTool("voice_set_progress", { step: 2, total: 3, label: "Review your order" });
        await this._voiceTool("voice_show_card", {
          title: "Order #4821",
          subtitle: "Pizza Margherita · Large",
          image: "https://images.unsplash.com/photo-1513104890138-7c749659a591?w=320&h=180&fit=crop&q=80",
          imageAlt: "A pizza",
          fields: [
            { label: "Delivery", value: "25–35 min" },
            { label: "Total", value: "$14.90" },
          ],
        });
      })();
      this._botSay("Here is your order. Say \"confirm\" to place it.");
      return;
    }
    if (/confirm|onay/.test(said)) {
      void (async () => {
        const result = (await this._voiceTool("voice_confirm", { question: "Shall I place the order?" })) as
          | { confirmed: boolean | null; answer: string }
          | undefined;
        if (result?.confirmed === true) {
          await this._voiceTool("voice_set_progress", { step: 3, total: 3, label: "Order placed" });
          await this._voiceTool("voice_show_banner", { text: "Order placed", tone: "success", durationMs: 4000 });
          this._botSay("Done — your order is on its way.");
        } else if (result?.confirmed === false) {
          await this._voiceTool("voice_clear", { targets: ["card", "progress"] });
          this._botSay("Okay, I cancelled it.");
        } else {
          this._botSay(`I wasn't sure what "${result?.answer ?? ""}" meant, so I left the order as it is.`);
        }
      })();
      return;
    }
    if (/\bdate\b|tarih|randevu/.test(said)) {
      void (async () => {
        await this._voiceTool("voice_clear", { targets: ["card", "progress"] });
        const result = (await this._voiceTool("voice_show_component", {
          component: "genui-date-picker",
          props: { label: "Pick a day for your appointment" },
          waitForEvent: true,
        })) as { payload?: { date?: string }; cancelled?: boolean } | undefined;
        await this._voiceTool("voice_clear", { targets: ["component"] });
        const date = result?.payload?.date;
        this._botSay(date ? `Booked for ${date}.` : "No date picked.");
      })().catch(() => this._botSay("The date picker needs @chativa/genui on the page."));
      this._botSay("Pick a day on the screen.");
      return;
    }
    if (/\brate\b|puan/.test(said)) {
      void this._voiceTool("voice_show_component", {
        component: "genui-rating",
        props: { title: "How was this conversation?" },
      });
      this._botSay("Tap the stars to rate me.");
      return;
    }
    if (/banner|bildirim/.test(said)) {
      void this._voiceTool("voice_show_banner", { text: "Searching flights…", tone: "info", durationMs: 4000 });
      this._botSay("That status line at the top came from the voice_show_banner tool.");
      return;
    }
    if (/\b(agent|human|person)\b|temsilci|insan/.test(said)) {
      void this._voiceTool("voice_handoff", {
        message: "Connecting you to a person. One moment.",
        reason: "user asked for a human",
      });
      this._botSay("Hi, I'm Sam from support (a dummy agent). How can I help?", {}, this.replyDelay + 4000);
      return;
    }
    if (/clear|temizle/.test(said)) {
      void this._voiceTool("voice_clear", {});
      this._botSay("Screen cleared.");
      return;
    }
    if (/code|kod/.test(said)) {
      void this._voiceTool("voice_show_caption", { text: "ORDER-4821", speak: false });
      this._botSay("Your order code is on the screen: ORDER 4 8 2 1.", {}, this.replyDelay);
      return;
    }
    this._botSay(`You said: ${text}`);
  }

  // ── Multi-conversation (IConnector optional methods) ──────────────────

  async listConversations(): Promise<Conversation[]> {
    return [...this._conversations];
  }

  async createConversation(title?: string): Promise<Conversation> {
    const id = `conv-${Date.now()}`;
    const conv: Conversation = {
      id,
      title: title ?? "New Conversation",
      contact: "New Customer",
      lastMessage: "",
      lastMessageAt: Date.now(),
      unreadCount: 0,
      status: "open",
    };
    this._conversations.push(conv);
    return conv;
  }

  async switchConversation(conversationId: string): Promise<void> {
    // Inject a greeting on first visit to this conversation
    if (!this._visitedConversations.has(conversationId)) {
      this._visitedConversations.add(conversationId);
      const conv = this._conversations.find((c) => c.id === conversationId);
      if (conv) {
        setTimeout(() => {
          this.messageHandler?.({
            id: `greeting-${conversationId}-${Date.now()}`,
            type: "text",
            from: "bot",
            data: {
              text: `You are now talking with **${conv.contact ?? conv.title}**. How can I help?`,
            },
            timestamp: Date.now(),
          });
        }, 200);
      }
    }
  }

  async closeConversation(conversationId: string): Promise<void> {
    const conv = this._conversations.find((c) => c.id === conversationId);
    if (conv) {
      conv.status = "closed";
      this.conversationHandler?.(conv);
    }
  }

  onConversationUpdate(callback: ConversationHandler): void {
    this.conversationHandler = callback;
  }

  /**
   * Directly inject a bot message — used by the sandbox demo buttons.
   * Does not go through the extension pipeline.
   */
  /**
   * Stream your own GenUI chunks, e.g. for scripted demos and screenshots.
   * Chunks are emitted `interval` ms apart (the first one right away); the
   * last one completes the stream. Returns the stream id, or `""` when the
   * engine is not listening for GenUI chunks.
   */
  streamGenUI(chunks: AIChunk[], options: { interval?: number } = {}): string {
    const handler = this.genUIChunkHandler;
    if (!handler || chunks.length === 0) return "";
    const interval = options.interval ?? 300;
    const streamId = `genui-stream-${Date.now()}-${++this._ruleEmitSeq}`;
    chunks.forEach((chunk, i) => {
      const emit = () => this.genUIChunkHandler?.(streamId, cloneJson(chunk), i === chunks.length - 1);
      if (i === 0) emit();
      else setTimeout(emit, interval * i);
    });
    return streamId;
  }

  injectMessage(msg: Omit<IncomingMessage, "id" | "timestamp">): void {
    this.messageHandler?.({
      id: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      ...msg,
    });
  }
}
