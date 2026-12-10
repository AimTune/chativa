import { describe, it, expect } from "vitest";
import {
  stripMarkdown,
  speakableText,
  messageChoices,
  matchChoice,
  normalizeSpoken,
} from "../speakable";

describe("stripMarkdown", () => {
  it("removes emphasis, headings, bullets, quotes and inline code", () => {
    const md = "# Title\n> quoted\n- **bold** and *italic* and _under_ and ~~gone~~\n`code`";
    expect(stripMarkdown(md)).toBe("Title\nquoted\nbold and italic and under and gone\ncode");
  });

  it("drops fenced code, URLs and HTML; keeps link and image labels", () => {
    const md = "See [the docs](https://x.dev) ![logo](a.png) https://y.dev <b>hi</b>\n```js\nconst a = 1;\n```";
    expect(stripMarkdown(md)).toBe("See the docs logo hi");
  });

  it("does not eat a lone asterisk in arithmetic", () => {
    expect(stripMarkdown("2 * 3 = 6")).toBe("2 * 3 = 6");
  });

  it("flattens table pipes", () => {
    expect(stripMarkdown("| a | b |")).toBe("a b");
  });
});

describe("speakableText", () => {
  it("prefers data.speak", () => {
    expect(speakableText({ type: "text", data: { text: "visible", speak: "**spoken**" } })).toBe("spoken");
  });

  it("reads text messages", () => {
    expect(speakableText({ type: "text", data: { text: "Hello *there*" } })).toBe("Hello there");
  });

  it("reads card title and subtitle", () => {
    expect(speakableText({ type: "card", data: { title: "Pro", subtitle: "Best plan" } })).toBe("Pro. Best plan");
  });

  it("reads media captions or transcripts", () => {
    expect(speakableText({ type: "image", data: { caption: "A cat" } })).toBe("A cat");
    expect(speakableText({ type: "audio", data: { transcript: "hi" } })).toBe("hi");
    expect(speakableText({ type: "file", data: {} })).toBe("");
  });

  it("returns empty for messages without text", () => {
    expect(speakableText({ type: "genui" })).toBe("");
  });
});

describe("messageChoices", () => {
  it("reads quick-reply actions first", () => {
    expect(
      messageChoices({ type: "text", actions: [{ label: "Yes", value: "y" }, { label: "No" }], data: { buttons: [{ label: "X" }] } }),
    ).toEqual([{ label: "Yes", value: "y" }, { label: "No" }]);
  });

  it("falls back to data.actions, then data.buttons", () => {
    expect(messageChoices({ type: "quick-reply", data: { actions: [{ label: "A" }] } })).toEqual([{ label: "A" }]);
    expect(messageChoices({ type: "buttons", data: { buttons: [{ label: "B" }] } })).toEqual([{ label: "B" }]);
  });

  it("skips link buttons and malformed entries", () => {
    expect(
      messageChoices({
        type: "buttons",
        data: { buttons: [{ label: "Site", url: "https://x" }, null, "str", { label: "" }, { label: "Ok" }] },
      }),
    ).toEqual([{ label: "Ok" }]);
    expect(messageChoices({ type: "text", data: { buttons: "nope" } })).toEqual([]);
  });
});

describe("normalizeSpoken", () => {
  it("lower-cases, strips accents and punctuation", () => {
    expect(normalizeSpoken("  Çok GÜZEL, değil mi?! ")).toBe("cok guzel degil mi");
    expect(normalizeSpoken("Işık")).toBe("isik");
  });
});

describe("matchChoice", () => {
  const choices = [{ label: "Pizza" }, { label: "Burger", value: "burger_menu" }, { label: "Green salad" }];

  it("returns null with no choices or no speech", () => {
    expect(matchChoice("pizza", [])).toBeNull();
    expect(matchChoice("  ", choices)).toBeNull();
  });

  it("matches the whole label or value", () => {
    expect(matchChoice("Pizza!", choices)).toBe(choices[0]);
    expect(matchChoice("burger menu", choices)).toBe(choices[1]);
  });

  it("matches a label inside a sentence, longest wins", () => {
    expect(matchChoice("I'd like the green salad please", choices)).toBe(choices[2]);
    const overlapping = [{ label: "Tea" }, { label: "Green tea" }];
    expect(matchChoice("green tea please", overlapping)).toBe(overlapping[1]);
  });

  it("matches spoken ordinals in English and Turkish", () => {
    expect(matchChoice("the second one", choices)).toBe(choices[1]);
    expect(matchChoice("üçüncü", choices)).toBe(choices[2]);
    expect(matchChoice("1", choices)).toBe(choices[0]);
  });

  it("ignores ordinals past the list and unrelated speech", () => {
    expect(matchChoice("fifth", choices)).toBeNull();
    expect(matchChoice("something else", choices)).toBeNull();
  });
});
