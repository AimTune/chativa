"use client";

import * as React from "react";
import {
  ExtensionRegistry,
  chatStore,
  i18next,
  type IConnector,
  type IExtension,
  type DeepPartial,
  type ThemeConfig,
  type VoiceConfig,
} from "@chativa/core";
import { resolveConnectorName } from "./internal/resolveConnector";

export interface ChativaProviderProps {
  /** Connector name (already registered elsewhere) or an `IConnector` instance to auto-register and activate as the default. */
  connector?: string | IConnector;
  /** Extensions to install once, before any child widget mounts. */
  extensions?: IExtension[];
  /** Theme overrides, deep-merged over the default theme. Reactive — updates re-apply. */
  theme?: DeepPartial<ThemeConfig>;
  /**
   * Voice settings (microphone button, voice mode, read-aloud, speech
   * language, …) — shorthand for `theme.voice`, merged over it. Reactive.
   */
  voice?: VoiceConfig;
  /** Initial locale override (e.g. `"tr"`, `"en"`), skipping browser detection. */
  locale?: string;
  /** Flat i18n translation overrides, applied to every registered language — see `ChativaSettings.i18n` in `@chativa/core` for the full per-language format. */
  i18n?: Record<string, unknown>;
  children?: React.ReactNode;
}

/**
 * Registers a shared connector + extensions once, and applies theme/locale/
 * i18n overrides, for every Chativa widget rendered underneath it. This is
 * the React-idiomatic equivalent of setting `window.chativaSettings` before
 * `<chat-iva>` connects — no global object required.
 *
 * Connector/extension registration happens synchronously during the first
 * render (not inside a `useEffect`) so it's guaranteed to complete before
 * any nested `<ChatIva>` / `<ChatBotButton>` mounts its underlying custom
 * element and reads from `ConnectorRegistry` / `ExtensionRegistry`.
 */
export function ChativaProvider({
  connector,
  extensions,
  theme,
  voice,
  locale,
  i18n,
  children,
}: ChativaProviderProps): React.ReactElement {
  React.useState(() => {
    const name = resolveConnectorName(connector);
    if (name) chatStore.getState().setConnector(name);

    extensions?.forEach((extension) => {
      if (!ExtensionRegistry.has(extension.name)) {
        ExtensionRegistry.install(extension);
      }
    });

    return null;
  });

  React.useEffect(() => {
    if (theme) chatStore.getState().setTheme(theme);
  }, [theme]);

  // Declared after the theme effect so it runs after it: the `voice` prop
  // wins over `theme.voice` when both are given.
  React.useEffect(() => {
    if (voice) chatStore.getState().setTheme({ voice });
  }, [voice]);

  React.useEffect(() => {
    if (!locale) return;
    const apply = () => { void i18next.changeLanguage(locale); };
    if (i18next.isInitialized) {
      apply();
      return;
    }
    i18next.on("initialized", apply);
    return () => { i18next.off("initialized", apply); };
  }, [locale]);

  React.useEffect(() => {
    if (!i18n) return;
    // `i18next.store` only exists once the instance is initialised, and the
    // instance is initialised by `@chativa/ui`, which this provider loads
    // lazily — so on the first render there is nothing to write into yet.
    const applyToLng = (lng: string) => {
      i18next.addResourceBundle(lng, "translation", i18n, true, true);
    };
    const applyToAll = () => Object.keys(i18next.store.data).forEach(applyToLng);
    if (i18next.isInitialized) applyToAll();
    else i18next.on("initialized", applyToAll);
    // Overrides sit on top of a language's own bundle, so switching language
    // would otherwise fall back to the shipped strings.
    i18next.on("languageChanged", applyToLng);
    return () => {
      i18next.off("initialized", applyToAll);
      i18next.off("languageChanged", applyToLng);
    };
  }, [i18n]);

  return <>{children}</>;
}
