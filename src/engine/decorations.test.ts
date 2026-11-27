import { describe, it, expect } from "vitest";
import { batesLabel, decorationText, matchStandardFont } from "./decorations";
import type { Decoration, PageRef } from "./types";

const pages = ["a", "b", "c", "d"].map((id) => ({ id }) as PageRef);
const base: Decoration = {
  id: "x",
  type: "bates",
  text: "",
  align: "right",
  vertical: "bottom",
  fontSize: 9,
  color: "#000",
  pages: "all",
  prefix: "ACME",
  start: 1,
  digits: 6,
};
const ctx = { file: "doc.pdf", date: "2026-10-21" };

describe("Bates numbering", () => {
  it("pads to the requested digits", () => {
    expect(batesLabel("ACME", 1, 6, 0)).toBe("ACME000001");
  });
  it("numbers only the selected pages, sequentially", () => {
    const d = { ...base, pages: ["b", "d"], start: 100 };
    expect([0, 1, 2, 3].map((i) => decorationText(d, pages, i, ctx))).toEqual([
      null,
      "ACME000100",
      null,
      "ACME000101",
    ]);
  });
});

describe("page number template", () => {
  it("fills page and total", () => {
    const d: Decoration = { ...base, type: "pagenum", text: "Page {page} of {total}" };
    expect(decorationText(d, pages, 2, ctx)).toBe("Page 3 of 4");
  });
});

describe("font matching", () => {
  it("flags a non-standard font as unavailable", () => {
    expect(matchStandardFont("ABCDEF+Calibri-Bold")).toMatchObject({
      family: "Helvetica",
      bold: true,
      available: false,
    });
  });
  it("accepts Times as available", () => {
    expect(matchStandardFont("Times-Italic")).toMatchObject({
      family: "Times",
      italic: true,
      available: true,
    });
  });
});
