import { PermissionsAndroid, Platform, type Rationale } from "react-native";

/**
 * Ask for the Android `RECORD_AUDIO` runtime permission the WebView needs
 * before the page can open the microphone (voice messages, and voice mode /
 * dictation when the WebView's own recognizer is used). The permission must
 * also be declared in `AndroidManifest.xml`.
 *
 * Resolves `true` when granted. On iOS (and react-native-web) it resolves
 * `true` without doing anything: WKWebView shows the system microphone
 * prompt itself, driven by `NSMicrophoneUsageDescription`. Never rejects —
 * a failed request resolves `false`.
 */
export async function requestMicrophonePermission(rationale?: Rationale): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  try {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, rationale);
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}
