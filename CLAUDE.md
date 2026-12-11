# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Chativa is a Ports & Adapters (hexagonal) chat widget library — LitElement Web Components, Zustand state, TypeScript strict — built as a pnpm monorepo: `packages/` (core, ui, genui, connector-*, react, vue, vue2, svelte, angular, rn-webview), `apps/` (sandbox, chrome-extension), `examples/` (per-framework integration apps), `website/` (Docusaurus docs site; pages in `website/docs/`) and `schemas/` (JSON Schemas paired with domain types).

[AGENTS.md](./AGENTS.md) is the authoritative guide for architecture rules, layer boundaries, schema sync, test patterns and the templates for connectors, extensions, message types and GenUI components — read it before structural changes. (Its "Monorepo Structure" list is out of date; the package list above and in README.md is current.) Product context is in [PRD.md](./PRD.md).

## Commands

```bash
pnpm install
pnpm dev                 # sandbox at http://localhost:5173
pnpm build               # all @chativa/* packages (vite; angular uses ng-packagr)
pnpm test                # vitest run in every @chativa/* package
pnpm typecheck           # tsc --noEmit per package
pnpm test:coverage       # fails below per-package thresholds in each vitest.config.ts
pnpm i18n:check          # verifies every ui/genui locale against English (CI runs this)

# One package / one file / one test
pnpm --filter @chativa/core test
pnpm --filter @chativa/ui exec vitest run src/chat-ui/__tests__/ChatInput.test.ts
pnpm --filter @chativa/connector-mekik exec vitest run -t "reconnect"

pnpm --filter website start   # docs site dev server
```

CI (`.github/workflows/ci.yml`) runs: i18n check → build → typecheck → test → coverage. Tests do **not** need a prior build: every non-core package's `vitest.config.ts` aliases `@chativa/core` (and `@chativa/core/frames`) to `packages/core/src`. Keep that alias when adding a package. The root `vitest.workspace.ts` only lists core and ui and is not what `pnpm test` uses.

## Architecture (big picture)

- **Dependency direction:** `UI → Application → Domain ← Infrastructure`. `packages/core/src/domain/` has no runtime imports; `application/` imports only domain; connectors import only `@chativa/core` types; `ui`/`genui` never import connector packages.
- **Wiring is through singleton registries in core**, not imports: `ConnectorRegistry`, `MessageTypeRegistry`, `ExtensionRegistry`, `SlashCommandRegistry`, `GenUIRegistry`. UI components, message types and GenUI components self-register on import (side-effect modules), so re-exports from `src/index.ts` matter. Tests must `.clear()` registries / use `resetGlobals()` from `packages/ui/src/__tests__/testUtils.ts`.
- **Request flow:** `chatStore.setConnector(name)` → `ChatEngine` pulls the connector from `ConnectorRegistry`, runs extension middleware (`onBeforeSend` / `onAfterReceive`), and writes into `messageStore`; LitElement components subscribe to the Zustand stores. `MultiConversationEngine` + `conversationStore` power the agent-panel mode. `EventBus` carries analytics/lifecycle events.
- **Connector capabilities are feature-detected:** optional `IConnector` methods (`sendFile`, `loadHistory`, `sendFeedback`, `onGenUIChunk`, `regenerate`, `editMessage`, …) toggle UI features; `onCapabilities(cb)` can narrow them at runtime. Never add connector-specific logic to `ChatEngine`.
- **GenUI:** connectors stream `AIChunk`s via `onGenUIChunk`; `GenUIMessage` assembles them and mounts components from `GenUIRegistry`; component interactions round-trip through `IConnector.receiveComponentEvent`.
- **Stores are global singletons today** (one widget per page assumption). Instance isolation is a tracked open issue (#103) — don't make them non-singleton ad hoc.
- `connector-converger` extends `connector-mekik`; `@chativa/core/frames` is a separate entry used by the mekik wire parser.

## Rules that CI enforces

- **Schema sync:** changing a schema-paired type (`ThemeConfig`, message entities, `AIChunk`, `*ConnectorOptions`, …) requires updating `schemas/` in the same commit; `schema-drift.test.ts` files fail typecheck/test otherwise. See AGENTS.md → Schema Sync Rule and `schemas/README.md`.
- **Coverage thresholds** live in each package's `vitest.config.ts`; raise them when coverage goes up, never lower them to pass CI.
- **i18n:** new UI strings go in `packages/ui/src/i18n/en.json` (and genui strings in `packages/genui/src/i18n/index.ts`) and must be added to every locale, or `pnpm i18n:check` fails.

## Documentation

- Any user-facing feature or behavior change MUST update the web docs in the **same PR**: `website/docs/` (the published site at https://chativa.aimtune.dev, the only docs tree — the old `docs/` mirror was retired). Docs are part of the definition of done — a feature is not finished until it is documented where a reader would look.
- New pages must be registered in `website/sidebars.ts`.
- Match the existing pages' language (English), tone and formatting; use real API names taken from the source, never invented ones.

## Project tooling

`.claude/agents/` (chativa-architect, chativa-scaffolder, chativa-schema-sync) and `.claude/commands/` (new-connector, new-extension, new-message-type, new-genui-component, add-test) encode the scaffolding and schema-sync workflows — prefer them over hand-rolling those steps. Commits follow `type(scope): description` (see AGENTS.md).
