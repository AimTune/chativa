/**
 * Turning transcript messages into speech, and speech back into choices.
 * Pure functions — no stores, no browser APIs.
 */
import type { MessageAction } from "../../domain/entities/Message";
import type { VoiceChoice } from "../../domain/entities/Voice";

/** The parts of a stored message voice mode reads. */
export interface SpeakableMessage {
  type: string;
  data?: Record<string, unknown>;
  actions?: MessageAction[];
}

/** Plain text from Markdown, for the synthesizer (no asterisks, no URLs read out). */
export function stripMarkdown(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ") // fenced code is not read aloud
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // images → alt text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links → label
    .replace(/https?:\/\/\S+/g, "") // bare URLs
    .replace(/^\s{0,3}#{1,6}\s+/gm, "") // headings
    .replace(/^\s{0,3}>\s?/gm, "") // block quotes
    .replace(/^\s*[-*+]\s+/gm, "") // bullets
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?!\s)([^_\n]+?)_(?!\w)/g, "$1$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/<[^>]+>/g, "") // inline HTML
    .replace(/\|/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/**
 * What to say for a message, or `""` when there is nothing to read.
 * A `data.speak` string (Bot Framework style) wins over the visible text.
 */
export function speakableText(msg: SpeakableMessage): string {
  const data = msg.data ?? {};
  const speak = str(data.speak);
  if (speak) return stripMarkdown(speak);
  switch (msg.type) {
    case "card":
      return stripMarkdown([str(data.title), str(data.subtitle)].filter(Boolean).join(". "));
    case "image":
    case "video":
    case "file":
    case "audio":
      return stripMarkdown(str(data.caption) || str(data.transcript));
    default:
      return stripMarkdown(str(data.text));
  }
}

function toChoices(list: unknown): VoiceChoice[] {
  if (!Array.isArray(list)) return [];
  const out: VoiceChoice[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const a = item as Partial<MessageAction>;
    // Link buttons open a page — there is nothing to say back.
    if (typeof a.label !== "string" || !a.label || a.url) continue;
    out.push(a.value ? { label: a.label, value: a.value } : { label: a.label });
  }
  return out;
}

/** Choices a message offers: quick-reply chips, `data.actions` or `data.buttons`. */
export function messageChoices(msg: SpeakableMessage): VoiceChoice[] {
  const data = msg.data ?? {};
  const fromActions = toChoices(msg.actions);
  if (fromActions.length > 0) return fromActions;
  const fromDataActions = toChoices(data.actions);
  if (fromDataActions.length > 0) return fromDataActions;
  return toChoices(data.buttons);
}

/** Lower-case, accent-free, punctuation-free text for loose comparison. */
export function normalizeSpoken(text: string): string {
  return text
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Spoken ordinals ("first", "birinci", "2", "two" …) → zero-based index. */
const ORDINALS: Record<string, number> = {
  "1": 0, one: 0, first: 0, bir: 0, birinci: 0, ilk: 0, ilki: 0,
  "2": 1, two: 1, second: 1, iki: 1, ikinci: 1, ikincisi: 1,
  "3": 2, three: 2, third: 2, uc: 2, ucuncu: 2, ucuncusu: 2,
  "4": 3, four: 3, fourth: 3, dort: 3, dorduncu: 3,
  "5": 4, five: 4, fifth: 4, bes: 4, besinci: 4,
  "6": 5, six: 5, sixth: 5, alti: 5, altinci: 5,
};

/**
 * The choice the user meant, or `null`. Matches, in order: the whole label
 * (or value), a label contained in what was said (longest wins), then a
 * spoken ordinal ("the second one", "ikinci").
 */
export function matchChoice(transcript: string, choices: readonly VoiceChoice[]): VoiceChoice | null {
  if (choices.length === 0) return null;
  const said = normalizeSpoken(transcript);
  if (!said) return null;

  for (const c of choices) {
    if (normalizeSpoken(c.label) === said) return c;
    if (c.value && normalizeSpoken(c.value) === said) return c;
  }

  let best: VoiceChoice | null = null;
  let bestLen = 0;
  for (const c of choices) {
    const label = normalizeSpoken(c.label);
    if (label && ` ${said} `.includes(` ${label} `) && label.length > bestLen) {
      best = c;
      bestLen = label.length;
    }
  }
  if (best) return best;

  for (const word of said.split(" ")) {
    const index = ORDINALS[word];
    if (index !== undefined && index < choices.length) return choices[index];
  }
  return null;
}

/** Spoken "yes" / "no" in the bundled languages (normalised: lower case, no accents). */
const YES = new Set([
  "yes", "yeah", "yep", "yup", "sure", "ok", "okay", "correct", "right", "confirm", "absolutely", "of course",
  "evet", "tamam", "olur", "elbette", "aynen", "dogru", "onayla", "onayliyorum",
  "si", "claro", "oui", "ouais", "d accord", "ja", "jawohl", "genau", "sim", "certo", "tak", "jazeker",
  "ya", "iya", "vang", "co", "da", "так", "да", "はい", "ええ", "네", "예", "是", "是的", "对", "好", "好的",
  "haan", "ha", "हाँ", "हां", "نعم", "أجل", "כן",
]);
const NO = new Set([
  "no", "nope", "nah", "not", "cancel", "never", "no thanks", "no thank you",
  "hayir", "yok", "istemiyorum", "iptal", "vazgec", "olmaz",
  "non", "nein", "nao", "nie", "nee", "tidak", "bukan", "khong", "нет", "ні", "いいえ", "아니요", "아니", "不", "不是", "不要",
  "nahin", "नहीं", "لا", "לא",
]);

/**
 * Whether a spoken answer means yes (`true`), no (`false`) or neither (`null`).
 * A phrase counts when it starts with a yes/no word ("yes please", "no, thanks").
 */
export function matchYesNo(transcript: string, yesLabel?: string, noLabel?: string): boolean | null {
  const said = normalizeSpoken(transcript);
  if (!said) return null;
  if (yesLabel && normalizeSpoken(yesLabel) === said) return true;
  if (noLabel && normalizeSpoken(noLabel) === said) return false;
  const words = said.split(" ");
  const candidates = [said, words.slice(0, 3).join(" "), words.slice(0, 2).join(" "), words[0]];
  for (const c of candidates) {
    if (NO.has(c)) return false;
    if (YES.has(c)) return true;
  }
  return null;
}
