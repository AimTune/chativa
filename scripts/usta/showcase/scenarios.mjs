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

/** Feature labels. Release notes list sections in this order. */
export const TAGS = {
  demo: "Demo",
  "human-in-the-loop": "Human in the loop",
  "custom-ui": "Custom components",
  genui: "Generative UI",
  "tool-calls": "Tool calls",
  streaming: "Streaming",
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
    paths: [`${UI}QuickReplyMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "quick-reply", data: { text: "Which option do you prefer?", actions: [{ label: "Option A" }, { label: "Option B" }, { label: "Option C" }] } });
    },
  },
  {
    id: "buttons",
    title: "Buttons",
    tags: ["message-types"],
    paths: [`${UI}ButtonsMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "buttons", data: { text: "How can I help you?", buttons: [{ label: "Track order" }, { label: "Return" }, { label: "Agent" }] } });
    },
  },
  {
    id: "card",
    title: "Card",
    tags: ["message-types"],
    paths: [`${UI}CardMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "card", data: { image: UNSPLASH("1461749280684-dccba630e2f6"), title: "Getting Started", subtitle: "Learn how to use Chativa.", buttons: [{ label: "Read Docs", value: "/docs" }] } });
    },
  },
  {
    id: "carousel",
    title: "Carousel",
    tags: ["message-types"],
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
    paths: [`${UI}FileMessage.ts`],
    run: async ({ inject }) => {
      await inject({ type: "file", data: { url: "https://example.com/report.pdf", name: "Q4-Report.pdf", size: 2457600, mimeType: "application/pdf" } });
    },
  },
  {
    id: "link-preview",
    title: "Link preview",
    tags: ["message-types"],
    paths: [`${UI}LinkPreviewCard.ts`],
    run: async ({ inject }) => {
      await inject({ type: "text", data: { text: "Check out this link: https://github.com" } });
    },
  },
];

/** Viewports every still scenario is captured in. Videos use the first one. */
export const VIEWPORTS = [
  { id: "desktop", width: 1280, height: 800 },
  { id: "mobile", width: 390, height: 844, isMobile: true },
];
