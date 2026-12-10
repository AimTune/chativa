// Domain — pure types and interfaces
export type { IncomingMessage, OutgoingMessage, MessageSender, MessageAction, MessageStatus, HistoryResult } from "./entities/Message";
export type { AIChunk, AIChunkText, AIChunkUI, AIChunkEvent, GenUIStreamState, GenUIChunkHandler, GenUIComponentAPI, GenUIComponentDefinition, GenUIComponentsHandler, GenUIEventOptions, GenUIEventScope } from "./entities/GenUI";
export type { ToolCall, ToolCallStatus, ToolCallHandler } from "./entities/ToolCall";
export type { ChatFrame, ParseChatFrameOptions } from "./entities/ChatFrame";
export { parseChatFrame, createGenUIEventFrame } from "./entities/ChatFrame";
export { createGenUIComponentCache } from "./entities/GenUIComponentCache";
export type { GenUIComponentCache, GenUIComponentCacheOptions, GenUIComponentCacheStorage, CachedGenUIComponents } from "./entities/GenUIComponentCache";
export { createOutgoingMessage } from "./entities/Message";
export type { Conversation, ConversationStatus } from "./entities/Conversation";
export type {
  AudioMessageData,
  VoiceChoice,
  VoiceCharacter,
  VoicePhase,
  VoiceModeState,
  ClientToolDefinition,
  VoiceSession,
  VoiceCard,
  VoiceCardField,
  VoiceComponent,
  VoiceProgress,
  VoiceBanner,
  VoiceBannerTone,
  VoiceListenMode,
} from "./entities/Voice";
export type {
  ISpeechRecognizer,
  ISpeechSynthesizer,
  SpeechVoice,
  IAudioRecorder,
  RecordedAudio,
  SpeechError,
  SpeechErrorReason,
  SpeechRecognitionResult,
  SpeechRecognizeOptions,
  SpeechSynthesizeOptions,
} from "./ports/ISpeech";
export type {
  IConnector,
  MessageHandler,
  ConnectHandler,
  DisconnectHandler,
  TypingHandler,
  ProgressUpdate,
  ProgressHandler,
  FeedbackType,
  SurveyPayload,
  MessageStatusHandler,
  ConversationHandler,
  ConnectorCapabilities,
  CapabilitiesHandler,
} from "./ports/IConnector";
export type {
  IMessageAction,
  MessageActionContext,
  MessageActionSender,
} from "./ports/IMessageAction";
export { resolveMessageActionLabel, messageActionMatches } from "./ports/IMessageAction";
// Note: GenUIChunkHandler is exported from ./entities/GenUI above
export type { IExtension, ExtensionContext, MessageTransformer } from "./ports/IExtension";
export type { ISlashCommand, CommandContext } from "./ports/ISlashCommand";
export { resolveText } from "./ports/ISlashCommand";
export type { IMessageRenderer } from "./ports/IMessageRenderer";
export type {
  ThemeConfig,
  ThemeColors,
  LayoutConfig,
  ButtonPosition,
  ButtonSize,
  SpaceLevel,
  DeepPartial,
  AvatarConfig,
  WindowMode,
  EndOfConversationSurveyConfig,
  DisclaimerConfig,
  MessageActionsConfig,
  IconName,
  IconsConfig,
  VoiceConfig,
  VoiceCharacterConfig,
} from "./value-objects/Theme";
export { DEFAULT_THEME, mergeTheme, themeToCSS } from "./value-objects/Theme";
export { ThemeBuilder } from "./value-objects/ThemeBuilder";
