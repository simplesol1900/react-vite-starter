import { describe, expect, it } from "vitest";
import { buildDetectedItems, extractNumbers } from "./textDetection";

describe("extractNumbers", () => {
  it("finds currency amounts with symbols and codes", () => {
    expect(extractNumbers("Total due: $1,250.00")).toEqual(["$1,250.00"]);
    expect(extractNumbers("Summe 1 250,00 € inkl. 19% MwSt")).toEqual(["1 250,00 €", "19%"]);
    expect(extractNumbers("Paid USD 300 and 45.50 GBP")).toEqual(["USD 300", "45.50 GBP"]);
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
