import { isValidElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { renderInline } from "@/lib/inline-code";

type Shape = string | { code: string };

function shape(text: string): Shape[] {
  return renderInline(text).map((node) => {
    if (typeof node === "string") return node;
    if (isValidElement(node) && node.type === "code") {
      return { code: (node as ReactElement<{ children: string }>).props.children };
    }
    throw new Error(`unexpected node ${String(node)}`);
  });
}

describe("renderInline", () => {
  it("returns plain text unchanged", () => {
    expect(shape("no code here")).toEqual(["no code here"]);
    expect(shape("")).toEqual([]);
  });

  it("turns backtick spans into <code>", () => {
    expect(shape("Use `Array.map` or `for`.")).toEqual(["Use ", { code: "Array.map" }, " or ", { code: "for" }, "."]);
    expect(shape("`x`")).toEqual([{ code: "x" }]);
  });

  it("never parses HTML: markup stays text, including inside code", () => {
    expect(shape("<b>bold</b> `<script>alert(1)</script>`")).toEqual([
      "<b>bold</b> ",
      { code: "<script>alert(1)</script>" },
    ]);
  });

  it("shows an unmatched backtick literally", () => {
    expect(shape("a `b` c ` d")).toEqual(["a ", { code: "b" }, " c ` d"]);
    expect(shape("it`s")).toEqual(["it`s"]);
  });

  it("shows an empty pair literally", () => {
    expect(shape("empty `` pair")).toEqual(["empty `` pair"]);
  });

  it("gives code elements distinct keys", () => {
    const keys = renderInline("`a` `b` `c`")
      .filter((n): n is ReactElement => isValidElement(n))
      .map((n) => n.key);
    expect(new Set(keys).size).toBe(3);
  });
});
