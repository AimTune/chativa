# AGENTS.md — Chativa

Guidelines for AI agents (Claude, Copilot, Cursor, etc.) contributing to this codebase.

---

## Project Summary

Chativa is a **Ports & Adapters (Hexagonal) architecture** chat widget library built as a **pnpm monorepo** with:

- **LitElement** — Web Components framework
- **Zustand (vanilla)** — state management
- **i18next** — internationalization
- **Vitest** — testing
- **TypeScript strict mode**
- **@shoelace-style/shoelace** — UI primitives
- **@lit-labs/virtualizer** — virtual scrolling

Read [PRD.md](./PRD.md) for full product context before making changes.

---

## Monorepo Structure

```
packages/
├── core/               @chativa/core     — Domain + Application layers
├── ui/                 @chativa/ui       — LitElement chat widget
├── genui/              @chativa/genui    — Generative UI streaming
├── connector-dummy/    @chativa/connector-dummy
├── connector-websocket/ @chativa/connector-websocket
├── connector-signalr/  @chativa/connector-signalr
├── connector-directline/ @chativa/connector-directline
├── react/              @chativa/react    — React / Next.js wrapper
├── vue2/               @chativa/vue2     — Vue 2.7 / Nuxt 2 wrapper (maintenance mode)
├── angular/            @chativa/angular  — Angular 16+ wrapper (ng-packagr build, publishes from dist/)
└── svelte/             @chativa/svelte   — Svelte 5 / SvelteKit wrapper
apps/
└── sandbox/            — Interactive demo app
```

Each package has its own `package.json`, `tsconfig.json`, and `src/` directory.
Tests live at `src/foo/__tests__/foo.test.ts` mirroring the source path.

---

## Schema Sync Rule (CRITICAL)

Several `domain/` types have a paired JSON Schema under `schemas/` (see [schemas/README.md](./schemas/README.md) for the full pairing table). Editors and downstream consumers depend on those schemas being in lock-step with the TypeScript source.

**Rule.** When you change one of these TypeScript types, you MUST update its schema in the same commit. The opposite is also true: do not edit a schema without changing the source type.

Enforcement is automated:

1. **Compile-time** — each `schema-drift.test.ts` declares mapped-type contracts (`{ [K in keyof Required<T>]: true }`). Adding or removing a field on a paired type fails `pnpm typecheck` until the contract is updated.
2. **Runtime** — the same test reads the paired schema under `schemas/` and asserts that its `properties` keys exactly match those contracts. A drift fails `pnpm test`.

Drift tests live next to the type they guard:

| Test | Guards |
|---|---|
| `packages/core/src/domain/value-objects/__tests__/schema-drift.test.ts` | `ThemeConfig` and its sub-objects ↔ `theme.schema.json` |
| `packages/core/src/domain/entities/__tests__/schema-drift.test.ts` | `IncomingMessage`, `OutgoingMessage`, `MessageAction`, `HistoryResult`, `Conversation`, `SurveyPayload`, `ToolCall` ↔ `messages/*.schema.json`; every `AIChunk` variant ↔ `genui/ai-chunk.schema.json` `oneOf` |
| `packages/connector-*/src/__tests__/schema-drift.test.ts` | each connector's options type ↔ `connectors/<name>.schema.json` (kept in the connector's own package — no cross-package imports into core) |

When you add a new schema-paired type:

1. Add the type in the appropriate `domain/` file.
2. Mirror it in a new file under `schemas/` (copy the closest sibling as a template).
3. Add a row to [schemas/README.md](./schemas/README.md).
4. Extend the nearest `schema-drift.test.ts` with a new mapped-type contract + `expect(keys(...)).toEqual(...)` block. A new connector package gets its own `src/__tests__/schema-drift.test.ts` (copy a sibling connector's).

---

## Architecture Rules (CRITICAL)

### Dependency Direction
```
UI → Application → Domain ← Infrastructure
```

1. **Domain layer** (`packages/core/src/domain/`) — ZERO external imports. Only TypeScript types/interfaces.
2. **Application layer** (`packages/core/src/application/`) — imports from `domain/` only. No UI, no infrastructure.
3. **Infrastructure layer** (connector packages) — imports from `@chativa/core` domain types only. Implements ports.
4. **UI layer** (`packages/ui/`, `packages/genui/`) — imports from `@chativa/core` application + domain. Never directly from connector packages.

**Violation example (WRONG):**
```ts
// packages/core/src/application/ChatEngine.ts — WRONG!
import { DummyConnector } from "@chativa/connector-dummy";
```

**Correct:**
```ts
// packages/core/src/application/ChatEngine.ts — CORRECT
import type { IConnector } from "../domain/IConnector";
```

---

## Layer Descriptions

### `packages/core/src/domain/` — Core Domain
- **Only TypeScript interfaces, types, and pure value object logic**
- No classes with side effects, no external library imports
- Key files:
  - `IConnector.ts` — required + optional connector methods
  - `IExtension.ts` — extension port + `ExtensionContext`
  - `ISlashCommand.ts` — slash command contract
  - `IMessageRenderer.ts` — message component contract
  - `Message.ts` — `IncomingMessage`, `OutgoingMessage`, `HistoryResult`, `MessageStatus`
  - `GenUI.ts` — `AIChunk`, `GenUIStreamState`, `GenUIChunkHandler`
  - `Theme.ts` — `ThemeConfig`, `AvatarConfig`, `mergeTheme()`, `themeToCSS()`

### `packages/core/src/application/` — Use Cases
- Orchestrates domain ports
- Contains: `ChatEngine`, `ConnectorRegistry`, `MessageTypeRegistry`, `ExtensionRegistry`, `SlashCommandRegistry`, `ChatStore`, `MessageStore`
- Uses dependency injection — receives `IConnector` instances, never instantiates them
- Registries are singletons with `.register()`, `.get()`, `.has()`, `.list()`, `.clear()` pattern

### `packages/core/src/ui/` — Shared UI Utilities
- `I18nMixin.ts` — LitElement mixin that subscribes to i18next and provides reactive `t(key)` method
- Re-exports `i18next` and `t` for convenience

### Connector packages (`packages/connector-*/`) — Adapters
- Each package = one connector class implementing `IConnector`
- Must handle `connect()` / `disconnect()` lifecycle
- Optional capabilities are feature-detected: `sendFile`, `loadHistory`, `onMessageStatus`, `sendFeedback`, `onGenUIChunk`, `receiveComponentEvent`, `regenerate`, `editMessage`
- `onCapabilities(cb)` lets the backend narrow those at runtime (`cb({ regenerate: false })`); a reported `false` always hides the action

### `packages/ui/src/` — Chat Widget
- LitElement Web Components only
- State via `chatStore` and `messageStore` subscriptions
- All components extend `ChatbotMixin(LitElement)` which extends `I18nMixin(LitElement)`
- Virtual scrolling via `@lit-labs/virtualizer/virtualize.js`

### `packages/genui/src/` — Generative UI
- `GenUIMessage` — master container that assembles streaming `AIChunk` objects
- `GenUIRegistry` — maps component names to LitElement constructors
- Each built-in component self-registers on import
- All custom components receive `GenUIComponentAPI` injection at render time

---

## When Creating a New Connector

1. Create a new package directory `packages/connector-[name]/`
2. Add `package.json` (follow existing connector packages as template)
3. Create `src/[Name]Connector.ts` implementing `IConnector` from `@chativa/core`
4. Add tests in `src/__tests__/[Name]Connector.test.ts`
5. Export from `src/index.ts`
6. Document in the root `README.md` under the Connectors section

**Full template with optional capabilities:**
```ts
import type {
  IConnector,
  MessageHandler,
  OutgoingMessage,
  IncomingMessage,
  HistoryResult,
  GenUIChunkHandler,
} from "@chativa/core";

export class MyConnector implements IConnector {
  readonly name = "my-connector";
  readonly addSentToHistory = true;

  private messageHandler: MessageHandler | null = null;
  private statusCallback: ((id: string, status: "sent" | "read") => void) | null = null;
  private genUICallback: GenUIChunkHandler | null = null;

  async connect(): Promise<void> {
    // establish connection
  }

  async disconnect(): Promise<void> {
    // cleanup
  }

  async sendMessage(message: OutgoingMessage): Promise<void> {
    // send to backend
  }

  onMessage(callback: MessageHandler): void {
    this.messageHandler = callback;
  }

  onConnect(callback: () => void): void { }
  onDisconnect(callback: (reason?: string) => void): void { }
  onTyping(callback: (isTyping: boolean) => void): void { }

  // Optional: file upload
  async sendFile(file: File, metadata?: Record<string, unknown>): Promise<void> { }

  // Optional: history pagination
  async loadHistory(cursor?: string): Promise<HistoryResult> {
    return { messages: [], hasMore: false };
  }

  // Optional: delivery/read receipts
  onMessageStatus(cb: (id: string, status: "sent" | "read") => void): void {
    this.statusCallback = cb;
  }

  // Optional: like/dislike feedback
  async sendFeedback(messageId: string, value: "like" | "dislike"): Promise<void> { }

  // Optional: GenUI streaming
  onGenUIChunk(callback: GenUIChunkHandler): void {
    this.genUICallback = callback;
  }

  // `opts` carries the interaction's routing metadata (`scope`, `component`) for
  // protocols that model it; ignoring it is fine.
  receiveComponentEvent(
    streamId: string,
    eventType: string,
    payload: unknown,
    opts?: GenUIEventOptions,
  ): void { }
}
```

---

## When Creating a New Extension

1. Create the extension class anywhere (no required package — extensions are user-land)
2. Implement `IExtension` from `@chativa/core`
3. Install via `ExtensionRegistry.install(new MyExtension())`

**Template:**
```ts
import type { IExtension, ExtensionContext } from "@chativa/core";

export class MyExtension implements IExtension {
  readonly name = "my-extension";
  readonly version = "1.0.0";

  install(context: ExtensionContext): void {
    context.onAfterReceive((msg) => {
      // transform or react to incoming messages; return null to drop
      return msg;
    });

    context.onBeforeSend((msg) => {
      // transform or react to outgoing messages; return null to cancel
      return msg;
    });

    context.onWidgetOpen(() => { /* ... */ });

    // Register a slash command from within the extension
    context.registerCommand({
      name: "mycommand",
      description: "Does something cool",
      execute({ args }) { /* ... */ },
    });
  }

  uninstall(): void {
    // cleanup
  }
}
```

---

## When Creating a New Message Type Component

1. Create `packages/ui/src/chat-ui/messages/[Name]Message.ts`
2. Extend `ChatbotMixin(LitElement)`
3. Accept `messageData` property
4. Register with `MessageTypeRegistry` inside the component file (side-effect on import)
5. Re-export from `packages/ui/src/index.ts`
6. Add tests

**Template:**
```ts
import { LitElement, html, css } from "lit";
import { customElement, property } from "lit/decorators.js";
import { ChatbotMixin } from "../../mixins/ChatbotMixin";
import { MessageTypeRegistry } from "@chativa/core";

@customElement("my-message")
export class MyMessage extends ChatbotMixin(LitElement) {
  @property({ type: Object }) messageData: Record<string, unknown> = {};

  static styles = css`
    :host { display: block; }
  `;

  render() {
    const { text } = this.messageData as { text: string };
    return html`<div class="my-message">${text}</div>`;
  }
}

// Self-register
MessageTypeRegistry.register("my-type", MyMessage);
```

---

## When Creating a New GenUI Component

1. Create `packages/genui/src/components/[Name].ts`
2. Extend `GenUIElement` from `@chativa/core` (not ChatbotMixin — GenUI components are standalone)
3. Self-register in `GenUIRegistry`
4. Add tests

`GenUIElement` extends `ChativaElement` (i18n + auto re-render on locale switch) and implements the full
`GenUIComponentAPI` with working defaults, so `this.sendEvent(...)`, `this.listenEvent(...)` and
`this.tFn(...)` are always callable. `GenUIMessage` shadows them with message-scoped versions at mount
time. Do NOT redeclare those four as class fields — that shadows the defaults with `undefined`.

**Template:**
```ts
import { html, css } from "lit";
import { customElement, property } from "lit/decorators.js";
import { GenUIElement } from "@chativa/core";
import { GenUIRegistry } from "../registry/GenUIRegistry";

@customElement("my-genui-widget")
export class MyGenUIWidget extends GenUIElement {
  static override styles = css`
    :host { display: block; }
  `;

  @property({ type: String }) title = "";

  override connectedCallback() {
    super.connectedCallback();
    // Server-pushed event chunks targeting this component
    this.listenEvent("widget_updated", (payload) => {
      this.title = (payload as { title: string }).title;
    });
  }

  private _handleAction() {
    this.sendEvent("widget_action", { title: this.title });
  }

  override render() {
    return html`
      <div>
        <h3>${this.title}</h3>
        <button @click=${this._handleAction}>${this.tFn("widget.submit", "Submit")}</button>
      </div>
    `;
  }
}

// Self-register
GenUIRegistry.register("my-widget", MyGenUIWidget);
```

### Backend-authored components — `<chativa-html>`

When the markup should come from the backend instead of a compiled widget, stream the built-in
`GenUIHtmlElement` (registered as both `genui-html` and `html`):

```json
{ "type": "ui", "component": "html",
  "props": { "html": "<button data-event='track' data-payload='{\"id\":1}'>Track</button>",
             "css":  "button { border-radius: 8px; }" } }
```

Markup is sanitized by default (`sanitizeHtml` — drops `<script>`/`<iframe>`, `on*` attributes and
`javascript:` URLs); the `unsafe` prop opts out. Clicks and form submits round-trip to
`IConnector.receiveComponentEvent`. Three attributes trigger one, and which one you write says who
the interaction is addressed to: `component-event` (scope `"component"` — the widget's own
conversation with the backend node that mounted it), `mekik-event` (scope `"graph"` — the app),
`data-event` (no scope — the backend decides). Most specific wins. Outside a `GenUIMessage` the
element dispatches a bubbling, composed `genui-component-event` instead.

---

## Testing Requirements

**Every PR must include tests. No exceptions.**

- Test file location mirrors source: `src/foo/bar.ts` → `src/foo/__tests__/bar.test.ts`
- Run tests: `pnpm test`
- Run with coverage: `pnpm test:coverage` (one package: `pnpm --filter @chativa/ui test:coverage`)
- Coverage threshold: 80% for application layer. `packages/ui` enforces per-metric thresholds in `packages/ui/vitest.config.ts` — raise them when coverage goes up, never lower them to make CI pass
- UI component tests mount the real element in jsdom (`document.body.appendChild`, `await el.updateComplete`, query `el.shadowRoot`). Use the helpers in `packages/ui/src/__tests__/testUtils.ts`: `mount()`, `createFakeConnector()` / `registerFakeConnector()` (an `IConnector` double whose methods are `vi.fn`s) and `resetGlobals()` (resets `chatStore`, `messageStore`, `conversationStore` and the connector / slash-command registries) in `beforeEach`
- Always call `.clear()` on registries in `beforeEach`

### Test Patterns

**Unit test (registry):**
```ts
import { describe, it, expect, beforeEach } from "vitest";
import { ConnectorRegistry } from "../ConnectorRegistry";

describe("ConnectorRegistry", () => {
  beforeEach(() => ConnectorRegistry.clear());

  it("registers and retrieves a connector by name", () => {
    const mock = { name: "mock" } as any;
    ConnectorRegistry.register(mock);
    expect(ConnectorRegistry.get("mock")).toBe(mock);
  });
});
```

**Integration test (ChatEngine):**
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatEngine } from "../ChatEngine";
import { messageStore } from "../MessageStore";

describe("ChatEngine", () => {
  beforeEach(() => messageStore.getState().clear());

  it("routes incoming messages to message store", async () => {
    const onMessageCbs: Function[] = [];
    const connector = {
      name: "mock",
      connect: vi.fn(),
      disconnect: vi.fn(),
      sendMessage: vi.fn(),
      onMessage: (cb: Function) => onMessageCbs.push(cb),
    } as any;

    const engine = new ChatEngine(connector);
    await engine.init();
    onMessageCbs[0]({ id: "1", type: "text", from: "bot", data: { text: "Hi" } });
    expect(messageStore.getState().messages).toHaveLength(1);
  });
});
```

---

## Code Style

- TypeScript strict mode — no `any` without justification comment
- Interfaces for all public contracts (prefix with `I`: `IConnector`, `IExtension`)
- Registries are singletons — use `Registry.get()` / `Registry.register()` pattern
- No `console.log` in production code — remove debug logs before committing
- Async methods that can fail should throw typed errors
- Use `import type` for type-only imports

---

## Commit Message Convention

```
feat(connector): add WebSocketConnector with reconnect support
fix(store): prevent duplicate message IDs in MessageStore
feat(genui): add GenUIRating component
test(engine): add ChatEngine integration tests
docs(prd): update connector interface spec
refactor(ui): extract ChatHeader into separate component
```

Format: `type(scope): description`
Types: `feat | fix | test | docs | refactor | chore | style`

---

## File Naming

| Type | Convention | Example |
|---|---|---|
| Interface/Port | PascalCase, `I` prefix | `IConnector.ts` |
| Class | PascalCase | `WebSocketConnector.ts` |
| Test file | Same name + `.test.ts` | `WebSocketConnector.test.ts` |
| Test folder | `__tests__/` next to source | `connectors/__tests__/` |
| Lit component | PascalCase | `ChatWidget.ts` |
| GenUI component | PascalCase | `GenUIForm.ts` |
| Store | PascalCase + `Store` suffix | `MessageStore.ts` |
| Registry | PascalCase + `Registry` suffix | `ConnectorRegistry.ts` |

---

## What NOT to Do

- Do NOT import infrastructure/connector packages in `packages/core` or `packages/ui`/`packages/genui`
- Do NOT use `document.querySelector` or DOM APIs in domain/application layers
- Do NOT add connector-specific logic to `ChatEngine`
- Do NOT skip tests when adding a new connector/extension/GenUI component
- Do NOT use `any` types in domain or application layers
- Do NOT put business logic in LitElement `render()` methods
- Do NOT use `console.log` — remove debug logs before committing
- Do NOT make `ChatStore` or `MessageStore` non-singleton without an explicit architectural decision (multi-session support is a planned future feature)
- Do NOT import `@lit-labs/virtualizer` with the bare package name — always use `@lit-labs/virtualizer/virtualize.js`
- Do NOT add named `tFn` as `translate` in GenUI components — `HTMLElement.translate` conflicts

---

## Documentation (CRITICAL)

Any user-facing feature or behavior change MUST update the web docs in the **same PR**: `website/docs/` (the published Docusaurus site, the only docs tree; the old `docs/` mirror was retired). Docs are part of the definition of done — a feature is not finished until it is documented where a reader would look. Register new pages in `website/sidebars.ts`, and use real API names taken from the source, never invented ones.

### Usta (docs drift agent)

`.github/workflows/usta.yml` enforces the rule above. On every PR, `scripts/usta/docs-drift.mjs` reports user-facing changes the docs do not cover. These include new connectors without a page, public export, theme, event, connector-contract or schema changes with no doc edit, files added under the retired `docs/` folder, and pages missing from `website/sidebars.ts`. The report appears as a single sticky comment. A weekly run scans `main` and keeps one "Usta: docs drift report" issue up to date.

- Run it locally before pushing: `node scripts/usta/docs-drift.mjs` or the `/usta-docs` command.
- Labels: `usta:fix` lets Claude Code write the missing docs (same-repo PRs only, commits marked `[usta]`), `usta:skip` turns Usta off for a PR, and `usta:strict` turns warnings into a failing check.
- Credentials: `usta:fix` and the showcase review need one repository secret, either `ANTHROPIC_API_KEY` (an API key) or `CLAUDE_CODE_OAUTH_TOKEN` (a personal Claude subscription: run `claude setup-token`). The Claude GitHub App is not required. Without a secret, Usta still reports and captures but skips the Claude steps.

### Usta showcase (release photos and videos)

`.github/workflows/usta-showcase.yml` runs after every release (a new `v*` tag). It drives the sandbox through `scripts/usta/showcase/scenarios.mjs` and captures only the widget with transparent corners: PNG stills (desktop and mobile) and animated GIFs. The media goes to the `usta-showcase` branch under `<tag>/` and `latest/`. README.md and the web docs show `latest/`. The release notes get only the features that release changed, and nothing when nothing changed visually. Claude Code compares each new image with the previous release, and visual problems open an issue.

- **Only what changed is captured again.** Each scenario lists its own `paths`. A change under `GLOBAL_PATHS` (core, the widget shell, styles, the sandbox and so on) recaptures everything. Any other scenario keeps the previous release's media.
- **Showcase a new feature** by adding a scenario with `id`, `title`, `tags`, `paths` and `run` in the same PR. Never rename an id. Scripted conversations can seed dummy `rules`, and streams use `DummyConnector.streamGenUI`.
- **Web docs:** a scenario's `docs: [{ block, label }]` places its media on a doc page, inside generated `usta:media` blocks in `website/docs/` (`scripts/usta/showcase/docs-media.mjs`). After changing scenarios, run `node scripts/usta/showcase/docs-media.mjs --write`. CI checks it.
- **Run it locally:**
  1. `pnpm -F sandbox build && (cd apps/sandbox && npx vite preview --port 4173)`
  2. `npm i --no-save --prefix .usta-tools playwright@1.57.0 gifenc@1.0.3 pngjs@7.0.0 && npx --prefix .usta-tools playwright install chromium`
  3. `node scripts/usta/showcase/capture.mjs --out .usta-showcase [--only id1,id2]`
