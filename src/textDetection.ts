// Turns OCR lines into the list of selectable items: every text line plus every
// number, figure and currency amount found inside those lines.

export type OcrLine = { text: string; confidence: number };

export const MAX_DETECTED_ITEMS = 60;

const MIN_LINE_CONFIDENCE = 35;
// Digits are often read with lower confidence than words, so lines carrying
// numbers are kept at a lower threshold instead of being dropped.
const MIN_NUMERIC_LINE_CONFIDENCE = 20;
const MAX_LINE_LENGTH = 160;

const SYMBOL = "[$€£¥₹₽₩₺₦₱₫₪฿]";
const CODE =
  "(?:USD|EUR|GBP|JPY|CHF|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|INR|CNY|RMB|BRL|MXN|ZAR|AED|SAR|TRY|RUB|KRW|SGD|HKD|Rs\\.?|kr|zł|Kč)";
const SIGN = "[-+−]?";
const CORE = "\\d+(?:[ \\u00a0]\\d{3}(?!\\d))*(?:[.,:/\\-'’]\\d+)*";

const NUMBER_PATTERN = new RegExp(
  "(?<![\\p{L}\\d])" +
    SIGN +
    `(?:(?:${SYMBOL}|${CODE})\\s?)?` +
    SIGN +
    CORE +
    `(?:\\s?%|\\s?${SYMBOL}|\\s?${CODE}(?![\\p{L}\\d])|\\p{L}{1,3}(?![\\p{L}\\d]))?` +
    "(?![\\p{L}\\d])",
  "gu",
);

/** Numbers, figures and currency amounts in a piece of text, in reading order. */
export function extractNumbers(text: string): string[] {
  return Array.from(text.matchAll(NUMBER_PATTERN), (match) => match[0].trim());
}

/** All selectable items for a scanned document: lines first, each followed by its numbers. */
export function buildDetectedItems(lines: OcrLine[]): string[] {
  const items = new Map<string, string>();
  const add = (value: string) => {
    const key = value.toLocaleLowerCase();
    if (!items.has(key)) items.set(key, value);
  };

  for (const line of lines) {
    const text = line.text.replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_LINE_LENGTH) continue;

    const numbers = extractNumbers(text);
    const minimum = numbers.length ? MIN_NUMERIC_LINE_CONFIDENCE : MIN_LINE_CONFIDENCE;
    if (line.confidence < minimum) continue;
    // A lone character is OCR noise unless it is a digit.
    if (text.length < 2 && !numbers.length) continue;

    add(text);
    numbers.forEach(add);
  }

  return Array.from(items.values()).slice(0, MAX_DETECTED_ITEMS);
}
