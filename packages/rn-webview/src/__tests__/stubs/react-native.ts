/**
 * Test-only stand-in for `react-native`, aliased in vitest.config.ts: the real
 * entry is Flow source that vitest can't parse, even when a test `vi.mock`s it.
 * Tests override these with `vi.mock("react-native", ...)` as needed.
 */
export const Platform = { OS: "ios" as string };

export const PermissionsAndroid = {
  PERMISSIONS: { RECORD_AUDIO: "android.permission.RECORD_AUDIO" },
  RESULTS: { GRANTED: "granted", DENIED: "denied", NEVER_ASK_AGAIN: "never_ask_again" },
  request: async (_permission: string, _rationale?: unknown): Promise<string> => "denied",
};
