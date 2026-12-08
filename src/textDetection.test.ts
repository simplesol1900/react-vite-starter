import { describe, expect, it } from "vitest";
import { applyColourDistance, applyVariant, colouredShare, ocrScale } from "./imageVariants";
import { buildDetectedItems, extractNumbers, mergeOcrPasses } from "./textDetection";

describe("extractNumbers", () => {
  it("finds currency amounts with symbols and codes", () => {
    expect(extractNumbers("Total due: $1,250.00")).toEqual(["$1,250.00"]);
    expect(extractNumbers("Summe 1 250,00 € inkl. 19% MwSt")).toEqual(["1 250,00 €", "19%"]);
    expect(extractNumbers("Paid USD 300 and 45.50 GBP")).toEqual(["USD 300", "45.50 GBP"]);
  });

  it("keeps any currency sign or mark together with its digits and punctuation", () => {
    expect(extractNumbers("₦1,250,000.00 ₹ 4,500 ₱99.50 ₩12,000 ₺75,90 ₿0.015")).toEqual([
      "₦1,250,000.00",
      "₹ 4,500",
      "₱99.50",
      "₩12,000",
      "₺75,90",
      "₿0.015",
    ]);
    expect(extractNumbers("US$1,200.00, R$ 35,90 and HK$88")).toEqual(["US$1,200.00", "R$ 35,90", "HK$88"]);
    expect(extractNumbers("NGN 5,000 or Rp 150.000 or 1.250,- EUR")).toEqual(["NGN 5,000", "Rp 150.000", "1.250,- EUR"]);
    expect(extractNumbers("Fee: -$12.50, refund +€3")).toEqual(["-$12.50", "+€3"]);
  });

  it("treats a letter glued to a money figure as its currency mark", () => {
    expect(extractNumbers("Total N5,000.00 plus R150.00 and Ksh1,200")).toEqual(["N5,000.00", "R150.00", "Ksh1,200"]);
  });

  it("finds plain numbers, dates, times and figures with units", () => {
    expect(extractNumbers("Invoice 0042 dated 12/05/2024 at 10:30")).toEqual([
      "0042",
      "12/05/2024",
      "10:30",
    ]);
    expect(extractNumbers("Qty 3 x 25kg, balance -40")).toEqual(["3", "25kg", "-40"]);
  });

  it("ignores words that only contain digits", () => {
    expect(extractNumbers("Form A4 for Report2024")).toEqual([]);
  });
});

describe("buildDetectedItems", () => {
  it("lists every line together with the numbers inside it", () => {
    expect(
      buildDetectedItems([
        { text: "Acme  Ltd", confidence: 90 },
        { text: "Total: $99.00", confidence: 80 },
      ]),
    ).toEqual(["Acme Ltd", "Total: $99.00", "$99.00"]);
  });

  it("keeps single digits and low-confidence number lines, drops noise", () => {
    expect(
      buildDetectedItems([
        { text: "7", confidence: 60 },
        { text: "€ 12,50", confidence: 25 },
        { text: "|", confidence: 90 },
        { text: "smudge", confidence: 25 },
      ]),
    ).toEqual(["7", "€ 12,50"]);
  });

  it("does not repeat an item that is already listed", () => {
    expect(
      buildDetectedItems([
        { text: "$5.00", confidence: 90 },
        { text: "Fee $5.00", confidence: 90 },
      ]),
    ).toEqual(["$5.00", "Fee $5.00"]);
  });
});

describe("crowded documents", () => {
  it("keeps numbers found last ahead of extra wording", () => {
    const words = Array.from({ length: 120 }, (_, index) => ({
      text: `line ${"abcdefghij"[index % 10]}${"klmnopqrstuv"[Math.floor(index / 10)]}`,
      confidence: 90,
    }));
    const items = buildDetectedItems([...words, { text: "$77.10", confidence: 90 }]);
    expect(items).toHaveLength(100);
    expect(items).toContain("$77.10");
  });
});

describe("mergeOcrPasses", () => {
  const box = (y: number, x0 = 0, x1 = 400) => ({ x0, y0: y, x1, y1: y + 20 });

  it("adds text that only a colour pass could read", () => {
    expect(
      mergeOcrPasses([
        [{ text: "Invoice", confidence: 90, bbox: box(0) }],
        [
          { text: "Invoice", confidence: 88, bbox: box(0) },
          { text: "$480.00", confidence: 85, bbox: box(100) },
        ],
      ]),
    ).toEqual([
      { text: "Invoice", confidence: 90 },
      { text: "$480.00", confidence: 85 },
    ]);
  });

  it("adds a coloured number missing from a line that was already read", () => {
    expect(
      mergeOcrPasses([
        [{ text: "Total due:", confidence: 90, bbox: box(0, 0, 200) }],
        [{ text: "Total due: $1,250.00", confidence: 80, bbox: box(0) }],
      ]),
    ).toEqual([
      { text: "Total due:", confidence: 90 },
      { text: "$1,250.00", confidence: 80 },
    ]);
  });

  it("does not repeat lines or numbers every pass agrees on", () => {
    const line = { text: "Qty 3 at 19%", confidence: 90, bbox: box(0) };
    expect(mergeOcrPasses([[line], [line], [line]])).toEqual([{ text: "Qty 3 at 19%", confidence: 90 }]);
  });

  it("ignores unsure re-reads of a known line", () => {
    expect(
      mergeOcrPasses([
        [{ text: "Total 55", confidence: 90, bbox: box(0) }],
        [{ text: "Total 56", confidence: 30, bbox: box(0) }],
      ]),
    ).toEqual([{ text: "Total 55", confidence: 90 }]);
  });
});

describe("image variants", () => {
  const pixels = (...colours: number[][]) => new Uint8ClampedArray(colours.flatMap((c) => [...c, 255]));

  it("turns coloured text on a light background dark", () => {
    const data = pixels([255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 0, 0], [255, 230, 0]);
    applyVariant(data, "minChannel");
    expect([data[0], data[12], data[16]]).toEqual([255, 0, 0]);
  });

  it("turns light and coloured text on a dark background dark", () => {
    const data = pixels([0, 0, 0], [0, 0, 0], [0, 0, 0], [255, 255, 255], [0, 255, 255]);
    applyVariant(data, "invertedMaxChannel");
    expect([data[0], data[12], data[16]]).toEqual([255, 0, 0]);
  });

  it("reads bright coloured text as strongly as black text, on any background colour", () => {
    const paint = (background: number[], marks: number[][]) => {
      const data = new Uint8ClampedArray(16 * 16 * 4);
      for (let p = 0; p < 256; p++) data.set([...(marks[p] ?? background), 255], p * 4);
      applyColourDistance(data, 16, 16);
      return [data[0], data[4], data[8], data[12]];
    };
    // Black, bright green, bright blue and bright red marks on white.
    expect(paint([255, 255, 255], [[255, 255, 255], [0, 0, 0], [0, 255, 0], [0, 0, 255]])).toEqual([255, 0, 0, 0]);
    expect(paint([255, 255, 255], [[255, 255, 255], [255, 0, 0], [0, 230, 118], [41, 121, 255]])).toEqual([255, 0, 0, 0]);
    // White and green marks on a red background of similar brightness to the green.
    expect(paint([200, 0, 0], [[200, 0, 0], [255, 255, 255], [0, 200, 0], [0, 0, 0]])).toEqual([255, 0, 0, 0]);
  });

  it("measures how much of a picture is coloured", () => {
    expect(colouredShare(pixels([0, 0, 0], [255, 255, 255], [200, 30, 30], [90, 90, 90]))).toBe(0.25);
  });

  it("enlarges small pictures and never shrinks normal ones", () => {
    expect(ocrScale(600, 400)).toBe(3);
    expect(ocrScale(1100, 800)).toBe(2);
    expect(ocrScale(3000, 2000)).toBe(1);
  });
});
