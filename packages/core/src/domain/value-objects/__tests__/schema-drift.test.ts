/**
 * Schema-drift guard for ThemeConfig.
 *
 * Two complementary checks:
 *
 * 1. **Compile-time contract** — `EXPECTED_*` constants below use a mapped
 *    type `{ [K in keyof Required<T>]: true }`. If a developer adds or
 *    removes a field on `ThemeConfig` (or one of its sub-objects) without
 *    updating these constants, `pnpm typecheck` fails.
 *
 * 2. **Runtime check** — at test time we read `schemas/theme.schema.json`
 *    and assert that the JSON Schema `properties` keys exactly match
 *    these constants. Diverging set => failed test => the JSON schema
 *    must be updated in the same commit as the type.
 *
 * Both checks are necessary: (1) catches the TS-only side, (2) catches the
 * JSON-only side. Together they enforce the rule documented in
 * `AGENTS.md → Schema sync` and `schemas/README.md`.
 */

import { describe, it, expect } from "vitest";
import schema from "../../../../../../schemas/theme.schema.json";
import type {
  ThemeConfig,
  ThemeColors,
  LayoutConfig,
  AvatarConfig,
  EndOfConversationSurveyConfig,
  DisclaimerConfig,
  MessageActionsConfig,
  IconName,
  VoiceConfig,
  VoiceCharacterConfig,
} from "../Theme";

// ── Compile-time contracts ─────────────────────────────────────────────
// Adding/removing a key here must match the TypeScript type — TS will
// complain if they drift.

const EXPECTED_THEME: { [K in keyof Required<ThemeConfig>]: true } = {
  buttonTextAlign: true,
  buttonWidth: true,
  colors: true,
  position: true,
  positionMargin: true,
  size: true,
  layout: true,
  avatar: true,
  allowFullscreen: true,
  showMessageStatus: true,
  enableSearch: true,
  enableMultiConversation: true,
  enableFileUpload: true,
  hideButtonOnOpen: true,
  windowMode: true,
  endOfConversationSurvey: true,
  disclaimer: true,
  icons: true,
  messageActions: true,
  voice: true,
};

const EXPECTED_COLORS: { [K in keyof Required<ThemeColors>]: true } = {
  primary: true,
  secondary: true,
  background: true,
  text: true,
  border: true,
  accent: true,
  surface: true,
  textSecondary: true,
  textTertiary: true,
  success: true,
  error: true,
  warning: true,
  info: true,
};

const EXPECTED_LAYOUT: { [K in keyof Required<LayoutConfig>]: true } = {
  width: true,
  height: true,
  maxWidth: true,
  maxHeight: true,
  horizontalSpace: true,
  verticalSpace: true,
};

const EXPECTED_AVATAR: { [K in keyof Required<AvatarConfig>]: true } = {
  bot: true,
  user: true,
  header: true,
  showBot: true,
  showUser: true,
};

const EXPECTED_SURVEY: {
  [K in keyof Required<EndOfConversationSurveyConfig>]: true;
} = {
  enabled: true,
  mode: true,
  trigger: true,
  maxRating: true,
  requireCommentBelow: true,
  kind: true,
  resetOnSubmit: true,
};

const EXPECTED_DISCLAIMER: {
  [K in keyof Required<DisclaimerConfig>]: true;
} = {
  enabled: true,
  bottomText: true,
  conversationStartText: true,
};

const EXPECTED_MESSAGE_ACTIONS: {
  [K in keyof Required<MessageActionsConfig>]: true;
} = {
  copy: true,
  codeBlockCopy: true,
  regenerate: true,
  edit: true,
  fallback: true,
};

const EXPECTED_ICONS: { [K in IconName]: true } = {
  chatLauncher: true,
  close: true,
  minimize: true,
  search: true,
  send: true,
  emoji: true,
  attach: true,
  maximizeFullscreen: true,
  minimizeFullscreen: true,
  microphone: true,
  voiceMode: true,
  dictation: true,
  readAloud: true,
};

const EXPECTED_VOICE: { [K in keyof Required<VoiceConfig>]: true } = {
  messages: true,
  mode: true,
  dictation: true,
  lang: true,
  rate: true,
  pitch: true,
  voiceName: true,
  maxRecordingSeconds: true,
  autoListen: true,
  speakChoices: true,
  showCaptions: true,
  showTranscript: true,
  sendTools: true,
  character: true,
  readAloud: true,
  listenMode: true,
  bargeIn: true,
  languages: true,
  showSettings: true,
  showHistory: true,
  visualizer: true,
};

const EXPECTED_VOICE_CHARACTER: {
  [K in keyof Required<VoiceCharacterConfig>]: true;
} = {
  name: true,
  subtitle: true,
  avatar: true,
};

// ── Schema accessor ────────────────────────────────────────────────────
// `schema` is imported as a typed JSON module (above). Cast through unknown
// to a structural type so we can read nested `.properties` without
// relying on Node fs APIs.

interface JsonSchema {
  properties?: Record<string, JsonSchema>;
}

const themeSchema = schema as unknown as JsonSchema;

function keys(obj: Record<string, unknown> | undefined): string[] {
  return Object.keys(obj ?? {}).sort();
}

// ── Tests ──────────────────────────────────────────────────────────────

describe("schema drift — schemas/theme.schema.json ↔ ThemeConfig", () => {
  it("ThemeConfig top-level fields match the schema", () => {
    expect(keys(themeSchema.properties)).toEqual(keys(EXPECTED_THEME));
  });

  it("ThemeColors fields match schema.properties.colors.properties", () => {
    expect(keys(themeSchema.properties?.colors?.properties)).toEqual(
      keys(EXPECTED_COLORS),
    );
  });

  it("LayoutConfig fields match schema.properties.layout.properties", () => {
    expect(keys(themeSchema.properties?.layout?.properties)).toEqual(
      keys(EXPECTED_LAYOUT),
    );
  });

  it("AvatarConfig fields match schema.properties.avatar.properties", () => {
    expect(keys(themeSchema.properties?.avatar?.properties)).toEqual(
      keys(EXPECTED_AVATAR),
    );
  });

  it("EndOfConversationSurveyConfig fields match schema.properties.endOfConversationSurvey.properties", () => {
    expect(
      keys(themeSchema.properties?.endOfConversationSurvey?.properties),
    ).toEqual(keys(EXPECTED_SURVEY));
  });

  it("DisclaimerConfig fields match schema.properties.disclaimer.properties", () => {
    expect(keys(themeSchema.properties?.disclaimer?.properties)).toEqual(
      keys(EXPECTED_DISCLAIMER),
    );
  });

  it("MessageActionsConfig fields match schema.properties.messageActions.properties", () => {
    expect(keys(themeSchema.properties?.messageActions?.properties)).toEqual(
      keys(EXPECTED_MESSAGE_ACTIONS),
    );
  });

  it("VoiceConfig fields match schema.properties.voice.properties", () => {
    expect(keys(themeSchema.properties?.voice?.properties)).toEqual(
      keys(EXPECTED_VOICE),
    );
  });

  it("VoiceCharacterConfig fields match schema.properties.voice.properties.character.properties", () => {
    expect(
      keys(themeSchema.properties?.voice?.properties?.character?.properties),
    ).toEqual(keys(EXPECTED_VOICE_CHARACTER));
  });

  it("IconName keys match schema.properties.icons.properties", () => {
    expect(keys(themeSchema.properties?.icons?.properties)).toEqual(
      keys(EXPECTED_ICONS),
    );
  });
});
