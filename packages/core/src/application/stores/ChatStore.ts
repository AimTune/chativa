import { createStore } from "zustand/vanilla";
import {
    DEFAULT_THEME,
    mergeTheme,
    type ThemeConfig,
} from "../../domain/value-objects/Theme";
import type { DeepPartial } from "../../domain/value-objects/Theme";
import type { ToolCall } from "../../domain/entities/ToolCall";
import { EventBus } from "../EventBus";

// Re-export for backwards compatibility
export type { ThemeConfig };

export type ConnectorStatus =
    | "idle"
    | "connecting"
    | "connected"
    | "error"
    | "disconnected";

/**
 * How the active connector supports one message action:
 * - `supported`   — the connector implements it and the backend allows it
 * - `unsupported` — the connector does not implement it (the UI may emulate
 *   it when `theme.messageActions.fallback` is on)
 * - `denied`      — the backend reported it as not allowed; never shown
 */
export type CapabilitySupport = "supported" | "unsupported" | "denied";

/** Per-action support, resolved by ChatEngine from the connector + its announcements. */
export interface MessageActionSupport {
    regenerate: CapabilitySupport;
    editMessage: CapabilitySupport;
}

/**
 * Whether the active connector supports the voice features. Written by
 * ChatEngine from the connector's methods and its capability announcements;
 * the UI also checks `theme.voice` and browser support.
 */
export interface VoiceSupport {
    /** Voice messages (`IConnector.sendAudio`). */
    message: CapabilitySupport;
    /** Voice conversation mode (`IConnector.startVoiceSession`). */
    mode: CapabilitySupport;
    /** Speech-to-text dictation (opt-in via `ConnectorCapabilities.dictation`). */
    dictation: CapabilitySupport;
}

const NO_VOICE: VoiceSupport = { message: "unsupported", mode: "unsupported", dictation: "unsupported" };

const NO_MESSAGE_ACTIONS: MessageActionSupport = {
    regenerate: "unsupported",
    editMessage: "unsupported",
};

/**
 * Options for {@link ChatStoreState.setTyping} when turning typing on.
 *
 * - `durationMs` — auto-clear after N ms. Calling `setTyping(true, {durationMs})`
 *   again before it expires resets the timer (extending the indicator).
 * - `untilMessage` — keep typing on indefinitely until the next message arrives.
 *   When set, any previous `durationMs` timer is cancelled.
 *
 * If neither option is given, the indicator stays on until explicitly cleared
 * (e.g. by `setTyping(false)` or by `ChatEngine`'s onMessage handler).
 */
export interface TypingOptions {
    durationMs?: number;
    untilMessage?: boolean;
}

export interface ChatStoreState {
    isOpened: boolean;
    isRendered: boolean;
    isFullscreen: boolean;
    /** When false the fullscreen toggle button in the header is hidden. */
    allowFullscreen: boolean;
    activeConnector: string;
    connectorStatus: ConnectorStatus;
    /** True while the remote peer (bot) is composing a reply. */
    isTyping: boolean;
    /** Backend-supplied progress message for the current reply, if available. */
    typingMessage: string | null;
    /** Number of unread messages received while the chat was closed. */
    unreadCount: number;
    /** Current auto-reconnect attempt (0 = not reconnecting). */
    reconnectAttempt: number;
    theme: ThemeConfig;
    /** Whether the connector has older messages to load. */
    hasMoreHistory: boolean;
    /** True while a history page is being fetched. */
    isLoadingHistory: boolean;
    /** Opaque cursor for the next history page. */
    historyCursor?: string;
    /** Current search query; empty string means no active search. */
    searchQuery: string;
    /**
     * Tool calls collected for the reply currently being produced.
     * Upserted by ChatEngine as the connector reports progress; cleared when
     * the next bot message arrives (the snapshot moves onto that message).
     */
    activeToolCalls: ToolCall[];
    /**
     * Whether the active connector can regenerate / edit messages. Written by
     * ChatEngine on init and whenever the connector reports capabilities.
     */
    messageActionSupport: MessageActionSupport;
    /** Whether the active connector supports voice messages / voice mode. */
    voiceSupport: VoiceSupport;

    toggle: () => void;
    open: () => void;
    close: () => void;
    toggleFullscreen: () => void;
    setFullscreen: (v: boolean) => void;
    setAllowFullscreen: (v: boolean) => void;

    setTheme: (theme: DeepPartial<ThemeConfig>) => void;
    getTheme: () => ThemeConfig;
    setConnector: (name: string) => void;
    setConnectorStatus: (status: ConnectorStatus) => void;
    setTyping: (v: boolean, opts?: TypingOptions) => void;
    setTypingMessage: (message: string | null) => void;
    incrementUnread: () => void;
    resetUnread: () => void;
    setReconnectAttempt: (n: number) => void;
    setHasMoreHistory: (v: boolean) => void;
    setIsLoadingHistory: (v: boolean) => void;
    setHistoryCursor: (cursor: string | undefined) => void;
    setSearchQuery: (q: string) => void;
    clearSearch: () => void;
    /** Insert or merge a tool call by `id` (later events win field-by-field). */
    upsertToolCall: (toolCall: ToolCall) => void;
    /** Drop all collected tool calls (e.g. after attaching them to a message). */
    clearToolCalls: () => void;
    setMessageActionSupport: (support: MessageActionSupport) => void;
    setVoiceSupport: (support: VoiceSupport) => void;
    /**
     * Reset all per-session runtime fields (history pagination, typing,
     * unread, reconnect attempts) back to their initial values. Preserves
     * UI shell state (open/fullscreen), theme, and connector identity, so
     * the widget keeps the user's customizations but starts a clean session.
     */
    resetSession: () => void;
    subscribe: (cb: () => void) => () => void;
}

// Re-export for downstream consumers
export type { DeepPartial };

// Module-level timer so it doesn't cause store re-renders.
let _typingTimer: ReturnType<typeof setTimeout> | null = null;

const store = createStore<ChatStoreState>((setState, getState) => ({
    isOpened: false,
    isRendered: false,
    isFullscreen: false,
    allowFullscreen: true,
    activeConnector: "dummy",
    connectorStatus: "idle",
    isTyping: false,
    typingMessage: null,
    unreadCount: 0,
    reconnectAttempt: 0,
    theme: DEFAULT_THEME,
    hasMoreHistory: false,
    isLoadingHistory: false,
    historyCursor: undefined,
    showMessageStatus: true,
    searchQuery: "",
    activeToolCalls: [],
    messageActionSupport: NO_MESSAGE_ACTIONS,
    voiceSupport: NO_VOICE,

    toggle: () => {
        setState((s) => ({
            isOpened: !s.isOpened,
            isRendered: true,
            unreadCount: 0,
        }));
        EventBus.emit(
            getState().isOpened ? "widget_opened" : "widget_closed",
            undefined,
        );
    },

    open: () => {
        setState(() => ({ isOpened: true, isRendered: true, unreadCount: 0 }));
        EventBus.emit("widget_opened", undefined);
    },

    close: () => {
        setState(() => ({ isOpened: false }));
        EventBus.emit("widget_closed", undefined);
    },

    toggleFullscreen: () =>
        setState((s) => ({ isFullscreen: !s.isFullscreen })),

    setFullscreen: (v: boolean) => setState(() => ({ isFullscreen: v })),

    setAllowFullscreen: (v: boolean) =>
        setState(() => ({ allowFullscreen: v })),

    setTheme: (overrides) =>
        setState((s) => {
            const theme = mergeTheme(s.theme, overrides);
            // `allowFullscreen` is duplicated as a top-level store field
            // (the chat header reads it directly from there). Mirror the
            // theme value into the top-level field whenever a setTheme
            // override sets it, so the fullscreen toggle button hides
            // immediately when callers do `setTheme({ allowFullscreen: false })`.
            if (overrides.allowFullscreen !== undefined) {
                return { theme, allowFullscreen: overrides.allowFullscreen };
            }
            return { theme };
        }),

    getTheme: () => getState().theme,

    setConnector: (name: string) => setState(() => ({ activeConnector: name })),

    setConnectorStatus: (status: ConnectorStatus) =>
        setState(() => ({ connectorStatus: status })),

    setTyping: (v: boolean, opts?: TypingOptions) => {
        if (_typingTimer !== null) {
            clearTimeout(_typingTimer);
            _typingTimer = null;
        }
        if (v && opts?.durationMs !== undefined && !opts.untilMessage) {
            const ms = Math.max(0, opts.durationMs);
            _typingTimer = setTimeout(() => {
                _typingTimer = null;
                setState(() => ({ isTyping: false, typingMessage: null }));
            }, ms);
        }
        setState(() => ({ isTyping: v, ...(v ? {} : { typingMessage: null }) }));
    },

    setTypingMessage: (message: string | null) => {
        setState(() => ({
            typingMessage: message,
            ...(message ? { isTyping: true } : {}),
        }));
    },

    incrementUnread: () =>
        setState((s) => ({ unreadCount: s.unreadCount + 1 })),
    resetUnread: () => setState(() => ({ unreadCount: 0 })),
    setReconnectAttempt: (n: number) =>
        setState(() => ({ reconnectAttempt: n })),
    setHasMoreHistory: (v: boolean) => setState(() => ({ hasMoreHistory: v })),
    setIsLoadingHistory: (v: boolean) =>
        setState(() => ({ isLoadingHistory: v })),
    setHistoryCursor: (cursor: string | undefined) =>
        setState(() => ({ historyCursor: cursor })),

    setSearchQuery: (q: string) => {
        setState(() => ({ searchQuery: q }));
        EventBus.emit("search_query_changed", { query: q });
    },

    clearSearch: () => {
        setState(() => ({ searchQuery: "" }));
        EventBus.emit("search_query_changed", { query: "" });
    },

    upsertToolCall: (toolCall: ToolCall) => {
        setState((s) => {
            const idx = s.activeToolCalls.findIndex((tc) => tc.id === toolCall.id);
            if (idx === -1) {
                return { activeToolCalls: [...s.activeToolCalls, toolCall] };
            }
            const merged = [...s.activeToolCalls];
            merged[idx] = { ...merged[idx], ...toolCall };
            return { activeToolCalls: merged };
        });
        EventBus.emit("tool_call_updated", toolCall);
    },

    clearToolCalls: () => setState(() => ({ activeToolCalls: [] })),

    setMessageActionSupport: (support: MessageActionSupport) =>
        setState(() => ({ messageActionSupport: { ...support } })),

    setVoiceSupport: (support: VoiceSupport) =>
        setState(() => ({ voiceSupport: { ...support } })),

    resetSession: () => {
        if (_typingTimer !== null) {
            clearTimeout(_typingTimer);
            _typingTimer = null;
        }
        const hadSearch = getState().searchQuery !== "";
        setState(() => ({
            isTyping: false,
            typingMessage: null,
            unreadCount: 0,
            reconnectAttempt: 0,
            hasMoreHistory: false,
            isLoadingHistory: false,
            historyCursor: undefined,
            searchQuery: "",
            activeToolCalls: [],
        }));
        if (hadSearch) {
            EventBus.emit("search_query_changed", { query: "" });
        }
    },

    subscribe: (cb: () => void): (() => void) => store.subscribe(() => cb()),
}));

export default store;
