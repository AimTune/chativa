/**
 * Factory that builds a ChativaContext from the real Zustand stores.
 */
import type { ChativaContext } from "./ChativaContext";
import messageStore from "./stores/MessageStore";
import chatStore from "./stores/ChatStore";
import voiceStore from "./stores/VoiceStore";
import { EventBus } from "./EventBus";
import {
  getVoiceController,
  type VoiceModeController,
} from "./voice/VoiceModeController";

/**
 * @param voice The engine's voice controller. Omitted (e.g. when a connector is
 *   registered before any engine exists), voice calls resolve the live
 *   engine's controller at call time.
 */
export function createChativaContext(voice?: VoiceModeController): ChativaContext {
  const controller = () => voice ?? getVoiceController();
  const whenActive = (fn: () => void) => {
    if (voiceStore.getState().active) fn();
  };
  return {
    messages: {
      add: (msg) => messageStore.getState().addMessage(msg),
      update: (id, patch) => messageStore.getState().updateById(id, patch),
      remove: (id) => messageStore.getState().removeById(id),
      clear: () => messageStore.getState().clear(),
      getAll: () => messageStore.getState().messages,
    },
    chat: {
      open: () => chatStore.getState().open(),
      close: () => chatStore.getState().close(),
      toggle: () => chatStore.getState().toggle(),
      setTyping: (v, opts) => chatStore.getState().setTyping(v, opts),
      setFullscreen: (v) => chatStore.getState().setFullscreen(v),
      getStatus: () => chatStore.getState().connectorStatus,
      isOpened: () => chatStore.getState().isOpened,
    },
    theme: {
      get: () => chatStore.getState().getTheme(),
      set: (overrides) => chatStore.getState().setTheme(overrides),
    },
    voice: {
      getState: () => {
        const s = voiceStore.getState();
        return {
          active: s.active,
          phase: s.phase,
          muted: s.muted,
          transcript: s.transcript,
          caption: s.caption,
          choices: s.choices,
          choicesPrompt: s.choicesPrompt,
          character: s.character,
          data: s.data,
          error: s.error,
          card: s.card,
          component: s.component,
          progress: s.progress,
          banner: s.banner,
          lang: s.lang,
          voiceName: s.voiceName,
        };
      },
      isActive: () => voiceStore.getState().active,
      start: async () => (await controller()?.start()) ?? false,
      end: async () => {
        await controller()?.end("user");
      },
      setCharacter: (character) => whenActive(() => voiceStore.getState().setCharacter(character)),
      setData: (patch) => whenActive(() => voiceStore.getState().setData(patch)),
      showChoices: (choices, prompt, speak) => controller()?.showChoices(choices, prompt, speak),
      showCaption: (text) => whenActive(() => voiceStore.getState().setCaption(text)),
      speak: (text) => controller()?.speak(text),
      showCard: (card) => whenActive(() => voiceStore.getState().setCard(card)),
      showComponent: (name, props = {}) =>
        whenActive(() => voiceStore.getState().setComponent({ name, props })),
      setProgress: (progress) => whenActive(() => voiceStore.getState().setProgress(progress)),
      showBanner: (text, tone = "info", durationMs = 0) => controller()?.showBanner(text, tone, durationMs),
      clear: (targets) => controller()?.clearScreen(targets),
      setLanguage: (lang) => controller()?.setLanguage(lang),
      setVoice: (voiceName) => controller()?.setVoice(voiceName),
    },
    events: EventBus,
  };
}
