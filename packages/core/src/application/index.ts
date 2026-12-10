// Application — orchestration layer
export { ChatEngine } from "./ChatEngine";
export { MultiConversationEngine } from "./MultiConversationEngine";
export { ConnectorRegistry } from "./registries/ConnectorRegistry";
export { MessageTypeRegistry } from "./registries/MessageTypeRegistry";
export { ExtensionRegistry } from "./registries/ExtensionRegistry";
export { SlashCommandRegistry } from "./registries/SlashCommandRegistry";
export { MessageActionRegistry } from "./registries/MessageActionRegistry";
export { default as chatStore } from "./stores/ChatStore";
export { default as messageStore } from "./stores/MessageStore";
export { default as conversationStore } from "./stores/ConversationStore";
export type {
  ChatStoreState,
  ConnectorStatus,
  TypingOptions,
  CapabilitySupport,
  MessageActionSupport,
} from "./stores/ChatStore";
export type { StoredMessage, MessageStoreState } from "./stores/MessageStore";
export type { ConversationStoreState } from "./stores/ConversationStore";
export type { VoiceSupport } from "./stores/ChatStore";
export { default as voiceStore } from "./stores/VoiceStore";
export type { VoiceStoreState } from "./stores/VoiceStore";
export { SpeechRegistry } from "./registries/SpeechRegistry";
export type { SpeechProviders } from "./registries/SpeechRegistry";
export { VoiceScreenRegistry } from "./registries/VoiceScreenRegistry";
export type {
  VoiceScreenRegion,
  VoiceScreenContext,
  VoiceScreenRenderer,
  VoiceComponentResolver,
} from "./registries/VoiceScreenRegistry";
export { VoiceModeController, getVoiceController } from "./voice/VoiceModeController";
export type { VoiceModeHost, VoiceEndReason } from "./voice/VoiceModeController";
export {
  VOICE_TOOL,
  VOICE_TOOL_DEFINITIONS,
  VOICE_CLEAR_TARGETS,
} from "./voice/voiceTools";
export type { VoiceToolName, VoiceClearTarget } from "./voice/voiceTools";
export { readAloud, stopReadAloud, canReadAloud, readAloudStore } from "./voice/readAloud";
export type { ReadAloudState } from "./voice/readAloud";
export { createVoiceMetrics } from "./voice/voiceMetrics";
export type { VoiceMetrics, VoiceMetricsSnapshot } from "./voice/voiceMetrics";
export {
  stripMarkdown,
  speakableText,
  messageChoices,
  matchChoice,
  matchYesNo,
  normalizeSpoken,
} from "./voice/speakable";
export { genUIDefinitionStore } from "./GenUIDefinitionStore";
export { EventBus } from "./EventBus";
export { getLatestTurn, isReplyStreaming } from "./latestTurn";
export type { LatestTurn } from "./latestTurn";
export type { EventBusPayloadMap, EventBusEventName } from "./EventBus";
export type { ChativaContext } from "./ChativaContext";
export { createChativaContext } from "./createChativaContext";
export { applyGlobalSettings } from "./ChativaSettings";
export type { ChativaSettings } from "./ChativaSettings";
export { LinkPreviewExtension } from "./extensions/LinkPreviewExtension";
export type { LinkPreviewExtensionOptions, PreviewVariant } from "./extensions/LinkPreviewExtension";
