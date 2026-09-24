import { describe, expect, it } from "vitest";
import { ANKI_HEADER, escapeField, formatAnkiFile, toAnkiRow, type AnkiCardInput } from "@/lib/anki";

const ctx = { trackSlug: "3-javascript-typescript", moduleSlug: "async", lessonSlug: "event-loop" };

describe("toAnkiRow", () => {
  it("replaces each ____ with {{cN::…}} in order", () => {
    const card: AnkiCardInput = {
      type: "cloze",
      prompt: "Fill in the blanks.",
      code: "const x = await ____(url);\nreturn x.____();",
      answer: "fetch | json",
      explanation: "fetch returns a Response.",
      tags: [],
    };
    const row = toAnkiRow(card, ctx);
    expect(row.front).toContain("{{c1::fetch}}");
    expect(row.front).toContain("{{c2::json}}");
    expect(row.front.indexOf("{{c1::")).toBeLessThan(row.front.indexOf("{{c2::"));
    expect(row.front).not.toContain("____");
    expect(row.front).toContain("<pre><code>");
    expect(row.front).toContain("<br>return x.");
    expect(row.back).toBe("fetch returns a Response.");
  });

  it("HTML-escapes code and cloze answers", () => {
    const row = toAnkiRow(
      {
        type: "cloze",
        prompt: "Complete the type.",
        code: "const a: ____ = new Map<string, number>();",
        answer: "Map<string, number>",
        explanation: "Generic Map.",
        tags: [],
      },
      ctx,
    );
    expect(row.front).toContain("{{c1::Map&lt;string, number&gt;}}");
    expect(row.front).toContain("new Map&lt;string, number&gt;()");
    expect(row.front).not.toMatch(/<string/);
  });

  it("renders MCQ choices with letters and the answer letter on the back", () => {
    const row = toAnkiRow(
      {
        type: "mcq",
        prompt: "Which runs first?",
        choices: ["setTimeout", "setImmediate", "Promise.then", "I/O callback"],
        answerIndex: 2,
        explanation: "Microtasks drain first.",
        tags: [],
      },
      ctx,
    );
    expect(row.front).toBe(
      "Which runs first?<br><br>A. setTimeout<br>B. setImmediate<br>C. Promise.then<br>D. I/O callback",
    );
    expect(row.back).toBe("Answer: C — Promise.then<hr>Microtasks drain first.");
  });

  it("builds basic back as answer <hr> explanation", () => {
    const row = toAnkiRow(
      { type: "basic", prompt: "Q?", answer: "A <b>", explanation: "Why.", tags: [] },
      ctx,
    );
    expect(row.front).toBe("Q?");
    expect(row.back).toBe("A &lt;b&gt;<hr>Why.");
  });

  it("adds the hierarchical recall tag and replaces spaces inside tags", () => {
    const row = toAnkiRow(
      { type: "basic", prompt: "Q", answer: "A", explanation: "E", tags: ["event loop", "microtasks"] },
      ctx,
    );
    expect(row.tags).toBe("event_loop microtasks recall::3-javascript-typescript::async::event-loop");
  });
});

describe("escapeField / formatAnkiFile", () => {
  it("quotes fields with tabs and doubles internal quotes", () => {
    expect(escapeField("a\tb")).toBe('"a\tb"');
    expect(escapeField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeField("plain")).toBe("plain");
  });

  it("turns newlines into <br> so every note stays on one line", () => {
    expect(escapeField("line1\nline2\r\nline3")).toBe("line1<br>line2<br>line3");
  });

  it("writes exactly 3 header lines + one line per row", () => {
    const rows = [
      toAnkiRow({ type: "basic", prompt: "Q1\nmore", answer: "A\t1", explanation: 'E "1"', tags: [] }, ctx),
      toAnkiRow({ type: "basic", prompt: "Q2", answer: "A2", explanation: "E2", tags: ["x"] }, ctx),
    ];
    const text = formatAnkiFile(rows);
    expect(text.endsWith("\n")).toBe(true);
    const lines = text.slice(0, -1).split("\n");
    expect(lines).toHaveLength(5);
    expect(lines.slice(0, 3)).toEqual([...ANKI_HEADER]);
    expect(ANKI_HEADER).toEqual(["#separator:tab", "#html:true", "#tags column:3"]);
    expect(lines[3]).toBe('Q1<br>more\t"A\t1<hr>E ""1"""\trecall::3-javascript-typescript::async::event-loop');
    expect(lines[4].split("\t")).toHaveLength(3);
  });
});
