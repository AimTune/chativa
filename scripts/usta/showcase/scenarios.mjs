/**
 * Usta showcase scenarios — what gets photographed / filmed for every release.
 *
 * Each scenario drives the sandbox (apps/sandbox) through the dummy connector's
 * window hooks (`chativaInject`, `chativaGenUI`, `chativaToolDemo`,
 * `chativaStream`) or by typing into the widget, so it needs no backend.
 *
 *   id        stable key — the same id is compared across tags, so never rename
 *             one; add a new scenario instead. Ids missing from the previous
 *             release show up as "new in this release".
 *   title     caption used in the release notes and the README gallery
 *   tags      feature labels (see TAGS) — the release notes group media by them
 *   paths     path prefixes that belong to this feature only. When a release
 *             changes one of them, this scenario is captured again; otherwise
 *             the previous release's media is carried over unchanged.
 *             Changes under GLOBAL_PATHS recapture everything.
 *   docs      optional [{ block, label }]: where the media appears in the web docs
 *             (blocks are defined in docs-media.mjs; `node scripts/usta/showcase/docs-media.mjs --write`)
 *   video     true → recorded as .webm (and .gif in CI) instead of stills
 *   readme    true → used in the README hero / gallery
 *   rules     optional DummyRule[] seeded into the sandbox before it loads,
 *             so a scenario can script the bot's side of a conversation
 *   run       async (ctx) => void; ctx has page, inject, genui, tools, stream,
 *             send, click, wait, and snap(label) — a still frame inside a
 *             video, which is what the AI review compares
 *
 * To showcase a new feature, add a scenario here in the same PR as the feature.
 */

const UNSPLASH = (id) => `https://images.unsplash.com/photo-${id}?w=400&q=80`;
const UI = "packages/ui/src/chat-ui/";
const GENUI = "packages/genui/src/components/";
const SANDBOX_COMPONENTS = "apps/sandbox/src/components/";
const VOICE_PATHS = ["packages/ui/src/voice/", `${UI}VoiceModeScreen.ts`, "apps/sandbox/src/sandbox/scriptedSpeech.ts"];

/** Feature labels. Release notes list sections in this order. */
export const TAGS = {
  demo: "Demo",
  "human-in-the-loop": "Human in the loop",
  "custom-ui": "Custom components",
  genui: "Generative UI",
  "tool-calls": "Tool calls",
  streaming: "Streaming",
  voice: "Voice",
  survey: "Survey",
  "multi-conversation": "Multi-conversation",
  "message-types": "Message types",
  basics: "Basics",
};

/**
 * Shared code: a change here can affect how every feature looks, so all
 * scenarios are captured again. Everything else is matched per scenario.
 */
export const GLOBAL_PATHS = [
  "packages/core/src/",
  `${UI}ChatWidget.ts`,
  `${UI}ChatMessageList.ts`,
  `${UI}ChatInput.ts`,
  `${UI}ChatHeader.ts`,
  `${UI}ChatBotButton.ts`,
  `${UI}MessageActions.ts`,
  `${UI}MessageFeedback.ts`,
  "packages/ui/src/styles",
  "packages/ui/src/mixins/",
  "packages/ui/src/utils/",
  "packages/ui/src/i18n/",
  "packages/ui/src/index.ts",
  "packages/genui/src/registry/",
  "packages/genui/src/styles/",
  "packages/genui/src/index.ts",
  `${GENUI}GenUIMessage.ts`,
  "packages/connector-dummy/src/",
  "apps/sandbox/src/main.ts",
  "apps/sandbox/src/sandbox/",
  "apps/sandbox/index.html",
  "apps/sandbox/src/index.css",
  "scripts/usta/showcase/",
  "pnpm-lock.yaml",
];

/**
 * The README demo: one conversation that shows the agentic features end to end.
 * The dummy connector's rules play the agent, so nothing is echoed back.
 */
const TOUR_RULES = [
  {
    when: { textMatches: "latest order" },
    then: { kind: "genui", chunks: [{ type: "text", content: "Let me look that up for you…", id: 1 }] },
    delay: 500,
  },
  {
    when: { textMatches: "refund" },
    then: {
      kind: "genui",
      chunks: [
        { type: "text", content: "Sorry about that! I can refund **$79.90** for order **#ord_1042**. This needs your approval:", id: 1 },
        { type: "ui", component: "approval-form", props: { title: "Refund payment", orderId: "ord_1042", amount: 79.9, tool: "refund_payment" }, id: 2 },
      ],
    },
    delay: 900,
  },
  {
    when: { textMatches: "^approve$" },
    then: {
      kind: "genui",
      chunks: [
        { type: "text", content: "Done! The refund is on its way. Here is the updated order:", id: 1 },
        { type: "ui", component: "order-card", props: { id: "ord_1042", total: 79.9, currency: "$", items: ["Ceramic mug × 2", "Refund approved — 3-5 business days"] }, id: 2 },
      ],
    },
    delay: 800,
  },
];

/**
 * Voice mode without a microphone: `window.chativaVoice` (apps/sandbox/src/sandbox/scriptedSpeech.ts)
 * swaps in scripted speech providers, and `say()` speaks a phrase once the
 * microphone is open. The dummy connector plays the backend with the voice tools.
 */
async function openVoiceMode({ page, wait }) {
  await page.evaluate(() => window.chativaVoice.install());
  await page.locator("chat-input button.voice-mode-btn").first().click();
  await page.locator("chativa-voice-mode").first().waitFor({ state: "visible", timeout: 10000 });
  await wait(1500);
}

async function voiceSay({ page, wait }, text) {
  await page.waitForFunction(() => window.chativaVoice.listening, null, { timeout: 15000 });
  await wait(400);
  await page.evaluate((t) => window.chativaVoice.say(t), text);
}

async function readmeTour({ send, tools, click, wait, snap }) {
  await send("Where is my latest order?");
  await wait(900);
  await tools("multi"); // tool calls resolve to "#ord_1042 ($79.90) is in transit…"
  await wait(4500);
  await snap("tool-calls");
  await send("It arrived damaged, can I get a refund?");
  await wait(2200);
  await snap("approval");
  await click("approval-form button.approve");
  await wait(2500);
  await snap("order-card");
}

export const SCENARIOS = [
  // ── README demo ─────────────────────────────────────────────────────────
  {
    id: "readme-tour",
    title: "Agent conversation: streaming, tool calls, approval and a custom card",
    tags: ["demo", "human-in-the-loop", "custom-ui", "tool-calls", "streaming"],
    docs: [{ block: "tour" }],
    paths: [`${SANDBOX_COMPONENTS}ApprovalForm.ts`, `${SANDBOX_COMPONENTS}OrderCard.ts`, `${UI}ToolCallActivity.ts`, `${UI}ToolCallCard.ts`, `${GENUI}GenUITextBlock.ts`],
    video: true,
    readme: true,
    rules: TOUR_RULES,
    run: readmeTour,
  },

  // ── Human in the loop & custom components ──────────────────────────────
  {
    id: "approval-form",
    title: "Approval request (human in the loop)",
    tags: ["human-in-the-loop", "custom-ui"],
    docs: [{ block: "hitl", label: "Approval request" }],
    paths: [`${SANDBOX_COMPONENTS}ApprovalForm.ts`],
    readme: true,
    run: async ({ stream }) => {
      await stream([
        { type: "text", content: "This refund needs your approval:", id: 1 },
        { type: "ui", component: "approval-form", props: { title: "Refund payment", orderId: "ORD-42", amount: 249.9, tool: "refund_payment" }, id: 2 },
      ]);
    },
  },
  {
    id: "custom-order-card",
    title: "Your own component: order card",
    tags: ["custom-ui"],
    docs: [{ block: "genui-custom", label: "Order card" }],
    paths: [`${SANDBOX_COMPONENTS}OrderCard.ts`],
    readme: true,
    run: async ({ stream }) => {
      await stream([
        { type: "text", content: "Here is your order:", id: 1 },
        { type: "ui", component: "order-card", props: { id: "ORD-42", total: 249.9, currency: "$", items: ["Ceramic mug × 2", "Shipping"] }, id: 2 },
      ]);
    },
  },
  {
    id: "custom-data-table",
    title: "Your own component: data table",
    tags: ["custom-ui"],
    docs: [{ block: "genui-custom", label: "Data table" }],
    paths: [`${SANDBOX_COMPONENTS}DataTable.ts`],
    run: async ({ stream }) => {
      await stream([
        { type: "text", content: "Top regions by revenue:", id: 1 },
        {
          type: "ui",
          component: "data-table",
          props: { columns: ["region", "revenue"], rows: [{ region: "Europe", revenue: 182000 }, { region: "Americas", revenue: 141000 }, { region: "Asia", revenue: 97000 }] },
          id: 2,
        },
      ]);
    },
  },

  // ── Generative UI ───────────────────────────────────────────────────────
  {
    id: "genui-weather",
    title: "Generative UI: streamed weather widget",
    tags: ["genui", "custom-ui", "streaming"],
    docs: [{ block: "genui-custom", label: "Weather widget (streamed)" }],
    paths: [`${SANDBOX_COMPONENTS}WeatherWidget.ts`],
    video: true,
    run: async ({ genui, wait }) => {
      await genui("weather");
      await wait(4000);
    },
  },
  {
    id: "genui-form",
    title: "Generative UI: appointment form",
    tags: ["genui", "custom-ui"],
    docs: [{ block: "genui-custom", label: "Appointment form" }],
    paths: [`${SANDBOX_COMPONENTS}AIForm.ts`, `${GENUI}GenUIForm.ts`],
    readme: true,
    run: async ({ genui, wait }) => {
      await genui("form");
      await wait(3000);
    },
  },
  {
    id: "genui-chart",
    title: "Generative UI: chart",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-chart`" }],
    paths: [`${GENUI}GenUIChart.ts`],
    readme: true,
    run: async ({ genui, wait }) => {
      await genui("chart");
      await wait(3000);
    },
  },
  {
    id: "genui-table",
    title: "Generative UI: table",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-table`" }],
    paths: [`${GENUI}GenUITable.ts`],
    run: async ({ genui, wait }) => {
      await genui("table");
      await wait(3000);
    },
  },
  {
    id: "text-stream",
    title: "Streaming text",
    tags: ["streaming", "genui"],
    paths: [`${GENUI}GenUITextBlock.ts`, `${UI}DefaultTextMessage.ts`],
    video: true,
    run: async ({ genui, wait }) => {
      await genui("text-stream");
      await wait(5000);
    },
  },

  // ── Tool calls ──────────────────────────────────────────────────────────
  {
    id: "tool-calls",
    title: "Tool calls (multi-step)",
    tags: ["tool-calls"],
    docs: [{ block: "tool-calls", label: "Multi-step tool calls" }],
    paths: [`${UI}ToolCallActivity.ts`, `${UI}ToolCallCard.ts`],
    video: true,
    run: async ({ tools, wait }) => {
      await tools("multi");
      await wait(5000);
    },
  },

  // ── Basics ──────────────────────────────────────────────────────────────
  {
    id: "widget-open",
    title: "Widget opens with the launcher",
    tags: ["basics"],
    paths: [],
    run: async () => {},
  },
  {
    id: "text-echo",
    title: "Send a message, typing indicator, read receipt",
    tags: ["basics"],
    paths: [`${UI}DefaultTextMessage.ts`],
    video: true,
    run: async ({ send, wait }) => {
      await send("Hello Chativa! What can you do?");
      await wait(2500);
    },
  },
  {
    id: "markdown-code",
    title: "Markdown and code blocks",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`text` (markdown, code)" }],
    paths: [`${UI}DefaultTextMessage.ts`],
    run: async ({ inject }) => {
      await inject({
        type: "text",
        data: {
          text: [
            "Here is a **fetch** helper with _markdown_:",
            "",
            "```ts",
            "export async function getJson<T>(url: string): Promise<T> {",
            "  const res = await fetch(url);",
            "  return res.json() as Promise<T>;",
            "}",
            "```",
          ].join("\n"),
        },
      });
    },
  },

  // ── Built-in message types ──────────────────────────────────────────────
  {
    id: "quick-reply",
    title: "Quick replies",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`quick-reply`" }],
    paths: [`${UI}QuickReplyMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "quick-reply", data: { text: "Which option do you prefer?", actions: [{ label: "Option A" }, { label: "Option B" }, { label: "Option C" }] } });
    },
  },
  {
    id: "buttons",
    title: "Buttons",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`buttons`" }],
    paths: [`${UI}ButtonsMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "buttons", data: { text: "How can I help you?", buttons: [{ label: "Track order" }, { label: "Return" }, { label: "Agent" }] } });
    },
  },
  {
    id: "card",
    title: "Card",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`card`" }],
    paths: [`${UI}CardMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "card", data: { image: UNSPLASH("1461749280684-dccba630e2f6"), title: "Getting Started", subtitle: "Learn how to use Chativa.", buttons: [{ label: "Read Docs", value: "/docs" }] } });
    },
  },
  {
    id: "carousel",
    title: "Carousel",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`carousel`" }],
    paths: [`${UI}CarouselMessage.ts`, `${UI}CardMessage.ts`],
    run: async ({ inject }) => {
      await inject({
        type: "carousel",
        data: {
          cards: [
            { image: UNSPLASH("1568702846914-96b305d2aaeb"), title: "Fresh Apples", subtitle: "Crispy", buttons: [{ label: "Add to cart", value: "/cart/apple" }] },
            { image: UNSPLASH("1587132137056-bfbf0166836e"), title: "Ripe Bananas", subtitle: "Potassium", buttons: [{ label: "Add to cart", value: "/cart/banana" }] },
          ],
        },
      });
    },
  },
  {
    id: "file",
    title: "File attachment",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`file`" }],
    paths: [`${UI}FileMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "file", data: { url: "https://example.com/report.pdf", name: "Q4-Report.pdf", size: 2457600, mimeType: "application/pdf" } });
    },
  },
  {
    id: "link-preview",
    title: "Link preview",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`text` with a link preview" }],
    paths: [`${UI}LinkPreviewCard.ts`],
    run: async ({ inject }) => {
      await inject({ type: "text", data: { text: "Check out this link: https://github.com" } });
    },
  },

  // ── Built-in message types (docs visual reference) ──────────────────────
  {
    id: "image",
    title: "Image",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`image`" }],
    paths: [`${UI}ImageMessage.ts`],
    run: async ({ inject, wait }) => {
      await inject({ type: "image", data: { src: UNSPLASH("1506905925346-21bda4d32df4"), alt: "Mountain", caption: "Beautiful mountain view" } });
      await wait(1200); // let the image load
    },
  },
  {
    id: "video",
    title: "Video",
    tags: ["message-types"],
    docs: [{ block: "message-types", label: "`video`" }],
    paths: [`${UI}VideoMessage.ts`],
    run: async ({ inject, wait }) => {
      await inject({ type: "video", data: { src: "https://www.w3schools.com/html/mov_bbb.mp4", poster: "https://www.w3schools.com/html/pic_trulli.jpg", caption: "Sample clip" } });
      await wait(1200);
    },
  },

  // ── Built-in GenUI components (docs visual reference) ───────────────────
  {
    id: "genui-card",
    title: "Generative UI: card",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-card`" }],
    paths: [`${GENUI}GenUICard.ts`],
    run: async ({ stream }) => {
      await stream([
        { type: "text", content: "Here is a plan that fits:", id: 1 },
        { type: "ui", component: "genui-card", props: { title: "Pro Plan", description: "Unlimited API calls, priority support and early access features.", actions: [{ label: "Select", value: "select_pro" }, { label: "Learn more", value: "learn_pro" }] }, id: 2 },
      ]);
    },
  },
  {
    id: "genui-form-builtin",
    title: "Generative UI: form",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-form`" }],
    paths: [`${GENUI}GenUIForm.ts`],
    run: async ({ stream }) => {
      await stream([
        { type: "text", content: "Leave your details and we will get back to you:", id: 1 },
        { type: "ui", component: "genui-form", props: { title: "Get in touch", buttonText: "Send", fields: [{ name: "name", label: "Full Name", type: "text", placeholder: "Jane Doe" }, { name: "email", label: "Email", type: "email", placeholder: "jane@example.com" }] }, id: 2 },
      ]);
    },
  },
  {
    id: "genui-alert",
    title: "Generative UI: alert",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-alert`" }],
    paths: [`${GENUI}GenUIAlert.ts`],
    run: async ({ genui, wait }) => {
      await genui("alert");
      await wait(3000);
    },
  },
  {
    id: "genui-quick-replies",
    title: "Generative UI: quick replies",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-quick-replies`" }],
    paths: [`${GENUI}GenUIQuickReplies.ts`],
    run: async ({ genui, wait }) => {
      await genui("quick-replies");
      await wait(3000);
    },
  },
  {
    id: "genui-list",
    title: "Generative UI: list",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-list`" }],
    paths: [`${GENUI}GenUIList.ts`],
    run: async ({ genui, wait }) => {
      await genui("list");
      await wait(3000);
    },
  },
  {
    id: "genui-rating",
    title: "Generative UI: rating",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-rating`" }],
    paths: [`${GENUI}GenUIRating.ts`],
    run: async ({ genui, wait }) => {
      await genui("rating");
      await wait(3000);
    },
  },
  {
    id: "genui-progress",
    title: "Generative UI: progress",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-progress`" }],
    paths: [`${GENUI}GenUIProgress.ts`],
    run: async ({ genui, wait }) => {
      await genui("progress");
      await wait(3000);
    },
  },
  {
    id: "genui-steps",
    title: "Generative UI: steps",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-steps`" }],
    paths: [`${GENUI}GenUISteps.ts`],
    run: async ({ genui, wait }) => {
      await genui("steps");
      await wait(3000);
    },
  },
  {
    id: "genui-image-gallery",
    title: "Generative UI: image gallery",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-image-gallery`" }],
    paths: [`${GENUI}GenUIImageGallery.ts`],
    run: async ({ genui, wait }) => {
      await genui("image-gallery");
      await wait(3000);
    },
  },
  {
    id: "genui-date-picker",
    title: "Generative UI: date picker",
    tags: ["genui"],
    docs: [{ block: "genui-built-in", label: "`genui-date-picker`" }],
    paths: [`${GENUI}GenUIDatePicker.ts`],
    run: async ({ genui, wait }) => {
      await genui("date-picker");
      await wait(3000);
    },
  },

  // ── Survey and multi-conversation ───────────────────────────────────────
  {
    id: "survey-screen",
    title: "End-of-conversation survey (screen mode)",
    tags: ["survey"],
    docs: [{ block: "survey", label: "`screen` (default)" }],
    paths: [`${UI}EndOfConversationSurvey.ts`],
    run: async ({ send, click, wait }) => {
      await send("Thanks, that's all!");
      await wait(1500);
      await click('chat-header button[aria-label="Close"]');
      await wait(1200);
    },
  },
  {
    id: "multi-conversation",
    title: "Multi-conversation: the conversation list",
    tags: ["multi-conversation"],
    docs: [{ block: "multi-conversation", label: "Conversation list" }],
    paths: [`${UI}ConversationList.ts`, `${UI}AgentPanel.ts`],
    run: async ({ page, wait }) => {
      await page.evaluate(() => window.chativaSetTheme({ enableMultiConversation: true }));
      await wait(1500);
      const back = page.locator('chat-header button[aria-label="Back to conversations"]').first();
      if (await back.isVisible().catch(() => false)) await back.click();
      await page.locator("chat-iva conversation-list").first().waitFor({ state: "visible", timeout: 10000 });
      await wait(1200);
    },
  },

  // ── Voice ───────────────────────────────────────────────────────────────
  {
    id: "voice-mode-tour",
    title: "Voice mode: choices, a card and a spoken confirmation",
    tags: ["voice"],
    docs: [{ block: "voice-mode", label: "A whole voice conversation" }],
    paths: VOICE_PATHS,
    video: true,
    run: async (ctx) => {
      const { wait, snap } = ctx;
      await openVoiceMode(ctx);
      await wait(2500);
      await snap("greeting");
      await voiceSay(ctx, "what are my options");
      await wait(3500);
      await snap("choices");
      await voiceSay(ctx, "the second one");
      await wait(3000);
      await voiceSay(ctx, "show my order");
      await wait(4000);
      await snap("card");
      await voiceSay(ctx, "confirm it");
      await wait(3000);
      await snap("confirm");
      await voiceSay(ctx, "yes please");
      await wait(3000);
      await snap("placed");
    },
  },
  {
    id: "voice-mode-choices",
    title: "Voice mode: numbered choices, read aloud",
    tags: ["voice"],
    docs: [{ block: "voice-mode", label: "Choices (`voice_show_choices`)" }],
    paths: VOICE_PATHS,
    run: async (ctx) => {
      await openVoiceMode(ctx);
      await voiceSay(ctx, "what are my options");
      await ctx.wait(3500);
    },
  },
  {
    id: "voice-mode-card",
    title: "Voice mode: a card and a step indicator",
    tags: ["voice"],
    docs: [{ block: "voice-mode", label: "Card and progress (`voice_show_card`, `voice_set_progress`)" }],
    paths: VOICE_PATHS,
    run: async (ctx) => {
      await openVoiceMode(ctx);
      await voiceSay(ctx, "show my order");
      await ctx.wait(4000);
    },
  },
  {
    id: "voice-mode-component",
    title: "Voice mode: a GenUI date picker on the voice screen",
    tags: ["voice", "genui"],
    docs: [{ block: "voice-mode", label: "A GenUI component (`voice_show_component`)" }],
    paths: VOICE_PATHS,
    run: async (ctx) => {
      await openVoiceMode(ctx);
      await voiceSay(ctx, "book a date");
      await ctx.wait(3500);
    },
  },
  {
    id: "voice-message",
    title: "Voice messages: the audio player with a transcript",
    tags: ["voice", "message-types"],
    docs: [{ block: "voice-messages", label: "Voice messages" }],
    paths: [`${UI}AudioMessage.ts`],
    run: async ({ page, wait }) => {
      // A one-second silent WAV, so the player has a real duration without a network fetch.
      await page.evaluate(() => {
        const rate = 8000;
        const buf = new ArrayBuffer(44 + rate);
        const v = new DataView(buf);
        const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
        str(0, "RIFF"); v.setUint32(4, 36 + rate, true); str(8, "WAVE"); str(12, "fmt ");
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true);
        v.setUint16(34, 8, true); str(36, "data"); v.setUint32(40, rate, true);
        new Uint8Array(buf, 44).fill(128);
        const url = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
        const waveform = Array.from({ length: 40 }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 0.55)) * (0.6 + 0.4 * Math.cos(i * 0.21)));
        window.chativaInject({
          id: "voice-demo-1",
          type: "audio",
          data: {
            url,
            mimeType: "audio/wav",
            durationMs: 6400,
            waveform,
            transcript: "Your parcel left the warehouse this morning and should arrive on Thursday.",
          },
          timestamp: Date.now(),
        });
      });
      await wait(1500);
    },
  },
];

/** Viewports every still scenario is captured in. Videos use the first one. */
export const VIEWPORTS = [
  { id: "desktop", width: 1280, height: 800 },
  { id: "mobile", width: 390, height: 844, isMobile: true },
];
