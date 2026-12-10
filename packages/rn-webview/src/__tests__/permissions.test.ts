import { describe, it, expect, vi, beforeEach } from "vitest";

const rn = vi.hoisted(() => ({
  Platform: { OS: "android" as string },
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: "android.permission.RECORD_AUDIO" },
    RESULTS: { GRANTED: "granted", DENIED: "denied", NEVER_ASK_AGAIN: "never_ask_again" },
    request: vi.fn(),
  },
}));

// The real react-native entry can't load under vitest (Flow syntax); the
// helper only needs Platform + PermissionsAndroid.
vi.mock("react-native", () => rn);

import { requestMicrophonePermission } from "../permissions";

beforeEach(() => {
  rn.Platform.OS = "android";
  rn.PermissionsAndroid.request.mockReset();
});

describe("requestMicrophonePermission", () => {
  it("requests RECORD_AUDIO on Android with the rationale and resolves true when granted", async () => {
    rn.PermissionsAndroid.request.mockResolvedValue("granted");
    const rationale = { title: "Mic", message: "For voice messages", buttonPositive: "OK" };
    await expect(requestMicrophonePermission(rationale)).resolves.toBe(true);
    expect(rn.PermissionsAndroid.request).toHaveBeenCalledWith("android.permission.RECORD_AUDIO", rationale);
  });

  it("resolves false when denied", async () => {
    for (const result of ["denied", "never_ask_again"]) {
      rn.PermissionsAndroid.request.mockResolvedValue(result);
      await expect(requestMicrophonePermission()).resolves.toBe(false);
    }
  });

  it("resolves false instead of rejecting when the request fails", async () => {
    rn.PermissionsAndroid.request.mockRejectedValue(new Error("no activity"));
    await expect(requestMicrophonePermission()).resolves.toBe(false);
  });

  it("resolves true without asking on iOS and web", async () => {
    for (const os of ["ios", "web"]) {
      rn.Platform.OS = os;
      await expect(requestMicrophonePermission()).resolves.toBe(true);
    }
    expect(rn.PermissionsAndroid.request).not.toHaveBeenCalled();
  });
});
