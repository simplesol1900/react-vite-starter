// Turns OCR lines into the list of selectable items: every text line plus every
// number, figure and currency amount found inside those lines.

export type OcrLine = { text: string; confidence: number };

export type OcrBox = { x0: number; y0: number; x1: number; y1: number };
export type OcrPassLine = OcrLine & { bbox: OcrBox };

export const MAX_DETECTED_ITEMS = 100;

const MIN_LINE_CONFIDENCE = 35;
// Digits are often read with lower confidence than words, so lines carrying
// numbers are kept at a lower threshold instead of being dropped.
const MIN_NUMERIC_LINE_CONFIDENCE = 20;
const MAX_LINE_LENGTH = 160;
// A number that only an extra colour pass found, inside a line another pass
// already read, must be read this confidently to be added on its own.
const MIN_EXTRA_NUMBER_CONFIDENCE = 50;
const MIN_BOX_OVERLAP = 0.4;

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

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

function isUsable(text: string, confidence: number): boolean {
  if (!text || text.length > MAX_LINE_LENGTH) return false;
  const numbers = extractNumbers(text);
  if (confidence < (numbers.length ? MIN_NUMERIC_LINE_CONFIDENCE : MIN_LINE_CONFIDENCE)) return false;
  // A lone character is OCR noise unless it is a digit.
  return text.length >= 2 || numbers.length > 0;
}

function overlaps(a: OcrBox, b: OcrBox): boolean {
  const width = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const height = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (width <= 0 || height <= 0) return false;
  const area = (box: OcrBox) => Math.max(1, (box.x1 - box.x0) * (box.y1 - box.y0));
  return (width * height) / Math.min(area(a), area(b)) >= MIN_BOX_OVERLAP;
}

/**
 * Combines several OCR passes over the same picture (original plus colour-flattened
 * versions). Text found only by a later pass is added; where a later pass re-reads
 * a known line, only the numbers the earlier passes missed are added.
 */
export function mergeOcrPasses(passes: OcrPassLine[][]): OcrLine[] {
  const kept: OcrPassLine[] = [];

  for (const pass of passes) {
    const additions: OcrPassLine[] = [];
    for (const line of pass) {
      const text = clean(line.text);
      if (!isUsable(text, line.confidence)) continue;

      const known = kept.filter((other) => overlaps(other.bbox, line.bbox));
      if (!known.length) {
        additions.push({ ...line, text });
        continue;
      }
      if (line.confidence < MIN_EXTRA_NUMBER_CONFIDENCE) continue;
      const knownText = known.map((other) => other.text.toLocaleLowerCase());
      for (const number of extractNumbers(text)) {
        const key = number.toLocaleLowerCase();
        if (!knownText.some((value) => value.includes(key))) {
          additions.push({ ...line, text: number });
        }
      }
    }
    kept.push(...additions);
  }

  return kept.map(({ text, confidence }) => ({ text, confidence }));
}

/** All selectable items for a scanned document: lines first, each followed by its numbers. */
export function buildDetectedItems(lines: OcrLine[]): string[] {
  const items = new Map<string, string>();
  const add = (value: string) => {
    const key = value.toLocaleLowerCase();
    if (!items.has(key)) items.set(key, value);
  };

  for (const line of lines) {
    const text = clean(line.text);
    if (!isUsable(text, line.confidence)) continue;
    const numbers = extractNumbers(text);

    add(text);
    numbers.forEach(add);
  }

  const all = Array.from(items.values());
  if (all.length <= MAX_DETECTED_ITEMS) return all;

  // On a crowded document numbers win the available places, wherever they were found.
  const isNumber = (value: string) => extractNumbers(value)[0] === value;
  const keep = new Set(all.filter(isNumber).slice(0, MAX_DETECTED_ITEMS));
  for (const value of all) {
    if (keep.size >= MAX_DETECTED_ITEMS) break;
    keep.add(value);
  }
  return all.filter((value) => keep.has(value));
}
