/**
 * The voice-mode accessibility tools offered to the backend.
 *
 * When the user enters voice mode, these definitions go to the connector
 * (`VoiceSession.tools`); the backend model can then drive the voice screen:
 * show choices that are also read aloud, put captions on screen, set the
 * character, pass context to custom screens, read the user's voice settings,
 * and end the session.
 */
import type {
  ClientToolDefinition,
  VoiceBannerTone,
  VoiceCard,
  VoiceCardField,
  VoiceChoice,
  VoiceProgress,
} from "../../domain/entities/Voice";

export const VOICE_TOOL = {
  showChoices: "voice_show_choices",
  showCaption: "voice_show_caption",
  setCharacter: "voice_set_character",
  setContext: "voice_set_context",
  getState: "voice_get_state",
  endSession: "voice_end_session",
  showCard: "voice_show_card",
  showComponent: "voice_show_component",
  setProgress: "voice_set_progress",
  showBanner: "voice_show_banner",
  confirm: "voice_confirm",
  handoff: "voice_handoff",
  clear: "voice_clear",
} as const;

/** What `voice_clear` can remove from the screen. */
export const VOICE_CLEAR_TARGETS = ["card", "component", "progress", "banner", "choices", "caption"] as const;
export type VoiceClearTarget = (typeof VOICE_CLEAR_TARGETS)[number];

export type VoiceToolName = (typeof VOICE_TOOL)[keyof typeof VOICE_TOOL];

const CHOICE_SCHEMA = {
  type: "object",
  properties: {
    label: { type: "string", description: "Text shown on the button and read aloud." },
    value: { type: "string", description: "Text sent back when chosen. Defaults to label." },
  },
  required: ["label"],
  additionalProperties: false,
};

export const VOICE_TOOL_DEFINITIONS: readonly ClientToolDefinition[] = Object.freeze([
  {
    name: VOICE_TOOL.showChoices,
    description:
      "The user is in voice mode. Offer a short list of choices: they are shown as large buttons AND read aloud, and the user can answer by voice (label or 'the second one') or by tapping. Use it whenever the user must pick from options — never list options only in prose. With waitForChoice=true the tool returns the picked choice instead of sending it as a user message.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Question shown above the choices and read aloud first." },
        choices: { type: "array", items: CHOICE_SCHEMA, minItems: 1, maxItems: 8 },
        speak: { type: "boolean", description: "Read the prompt and choices aloud. Default true." },
        waitForChoice: {
          type: "boolean",
          description: "Return { choice } when the user picks, instead of sending it as a message. Default false.",
        },
      },
      required: ["choices"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.showCaption,
    description:
      "Put text on the voice-mode screen in large type (for example a code, an address or a number the user must note down), optionally reading it aloud.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to show." },
        speak: { type: "boolean", description: "Also read it aloud. Default false." },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.setCharacter,
    description: "Set the name, subtitle and avatar of the character the user is talking to, shown on the voice-mode screen.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        subtitle: { type: "string" },
        avatar: { type: "string", description: "Image URL." },
      },
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.setContext,
    description:
      "Merge key/value pairs into the voice-mode screen context. The host page's custom screen may display them (for example a mood, a step counter or an order number).",
    parameters: {
      type: "object",
      properties: {
        data: { type: "object", description: "JSON object merged into the context.", additionalProperties: true },
      },
      required: ["data"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.getState,
    description:
      "Read the user's voice-mode settings: language, whether captions are on, speaking rate, and the current phase. Use it to adapt answers (short, spoken-friendly sentences; no tables or code).",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: VOICE_TOOL.showCard,
    description:
      "Show a card on the voice-mode screen — an order summary, a product, a place, an appointment. Use it for details the user should see as well as hear. speak=true reads the title and body aloud.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        subtitle: { type: "string" },
        image: { type: "string", description: "Image URL." },
        imageAlt: { type: "string", description: "Alt text for the image; omit when decorative." },
        body: { type: "string", description: "A short paragraph." },
        fields: {
          type: "array",
          maxItems: 8,
          items: {
            type: "object",
            properties: { label: { type: "string" }, value: { type: "string" } },
            required: ["label", "value"],
            additionalProperties: false,
          },
          description: "Label/value rows, e.g. Total → $12.50.",
        },
        speak: { type: "boolean", description: "Read the title and body aloud. Default false." },
      },
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.showComponent,
    description:
      "Show an interactive UI component (a form, date picker, chart, …) on the voice-mode screen, for input that is hard to give by voice. With waitForEvent=true the tool returns the component's first event ({ eventType, payload }, e.g. a form submit) instead of forwarding it.",
    parameters: {
      type: "object",
      properties: {
        component: { type: "string", description: "Registered Generative UI component name." },
        props: { type: "object", additionalProperties: true },
        waitForEvent: { type: "boolean", description: "Return the first component event. Default false." },
      },
      required: ["component"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.setProgress,
    description:
      "Show where the user is in a multi-step flow, e.g. step 2 of 4 'Delivery address'. Clear it with voice_clear when the flow ends.",
    parameters: {
      type: "object",
      properties: {
        step: { type: "integer", minimum: 1 },
        total: { type: "integer", minimum: 1 },
        label: { type: "string", description: "What the current step is about." },
      },
      required: ["step", "total"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.showBanner,
    description:
      "Show a short status line across the top of the voice screen (e.g. 'Payment received', 'Searching flights…'). It is not read aloud.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        tone: { type: "string", enum: ["info", "success", "warning", "error"], description: "Default info." },
        durationMs: { type: "integer", minimum: 500, description: "Hide after this long. Default: stays until cleared." },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.confirm,
    description:
      "Ask a yes/no question and wait for the answer. The question is read aloud and Yes/No buttons are shown; the user can answer by voice ('yes', 'sure', 'no thanks') or tap. Returns { confirmed: true | false | null, answer }. null means the answer was neither — read 'answer' to understand it.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string" },
        yesLabel: { type: "string", description: "Default: 'Yes' in the user's language." },
        noLabel: { type: "string", description: "Default: 'No' in the user's language." },
      },
      required: ["question"],
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.handoff,
    description:
      "Hand the conversation to a human agent. Shows a 'connecting you to a person' banner, optionally reads a message, and (unless endVoice=false) leaves voice mode so the agent continues in the text chat.",
    parameters: {
      type: "object",
      properties: {
        message: { type: "string", description: "Said and shown to the user. Default: a localised 'Connecting you to a person…'." },
        reason: { type: "string", description: "Short reason, for analytics." },
        endVoice: { type: "boolean", description: "Leave voice mode after the message. Default true." },
      },
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.clear,
    description: "Remove items from the voice screen. Without targets everything except the character is cleared.",
    parameters: {
      type: "object",
      properties: {
        targets: { type: "array", items: { type: "string", enum: [...VOICE_CLEAR_TARGETS] } },
      },
      additionalProperties: false,
    },
  },
  {
    name: VOICE_TOOL.endSession,
    description: "End voice mode and return to the text chat, for example after the user says goodbye.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Short reason, for analytics." },
      },
      additionalProperties: false,
    },
  },
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Validate a `choices` argument; throws a descriptive error for the model. */
export function parseToolChoices(raw: unknown): VoiceChoice[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("choices must be a non-empty array of { label, value? }");
  }
  return raw.slice(0, 8).map((item, i) => {
    if (typeof item === "string" && item) return { label: item };
    if (!isRecord(item) || typeof item.label !== "string" || !item.label) {
      throw new Error(`choices[${i}] needs a non-empty string label`);
    }
    return typeof item.value === "string" && item.value
      ? { label: item.label, value: item.value }
      : { label: item.label };
  });
}

/** Validate `voice_show_card` arguments. */
export function parseToolCard(args: Record<string, unknown>): VoiceCard {
  const card: VoiceCard = {};
  for (const key of ["title", "subtitle", "image", "imageAlt", "body"] as const) {
    const v = optionalString(args, key);
    if (v) card[key] = v;
  }
  if (args.fields !== undefined) {
    if (!Array.isArray(args.fields)) throw new Error("fields must be an array of { label, value }");
    card.fields = args.fields.slice(0, 8).map((f, i): VoiceCardField => {
      if (!isRecord(f) || typeof f.label !== "string" || (typeof f.value !== "string" && typeof f.value !== "number")) {
        throw new Error(`fields[${i}] needs a string label and value`);
      }
      return { label: f.label, value: String(f.value) };
    });
  }
  if (!card.title && !card.body && !card.image && !card.fields?.length) {
    throw new Error("a card needs at least a title, body, image or fields");
  }
  return card;
}

/** Validate `voice_set_progress` arguments. */
export function parseToolProgress(args: Record<string, unknown>): VoiceProgress {
  const step = Number(args.step);
  const total = Number(args.total);
  if (!Number.isInteger(step) || !Number.isInteger(total) || step < 1 || total < 1 || step > total) {
    throw new Error("step and total must be integers with 1 <= step <= total");
  }
  const label = optionalString(args, "label");
  return label ? { step, total, label } : { step, total };
}

const TONES: readonly VoiceBannerTone[] = ["info", "success", "warning", "error"];

export function parseToolTone(raw: unknown): VoiceBannerTone {
  if (raw === undefined) return "info";
  if (typeof raw === "string" && (TONES as readonly string[]).includes(raw)) return raw as VoiceBannerTone;
  throw new Error(`tone must be one of ${TONES.join(", ")}`);
}

export function parseToolClearTargets(raw: unknown): VoiceClearTarget[] {
  if (raw === undefined) return [...VOICE_CLEAR_TARGETS];
  if (!Array.isArray(raw)) throw new Error("targets must be an array");
  return raw.map((t) => {
    if (typeof t !== "string" || !(VOICE_CLEAR_TARGETS as readonly string[]).includes(t)) {
      throw new Error(`unknown clear target "${String(t)}"`);
    }
    return t as VoiceClearTarget;
  });
}

export function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" ? v : undefined;
}

export { isRecord as isToolArgsRecord };
