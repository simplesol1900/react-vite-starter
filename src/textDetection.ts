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

// Any Unicode currency sign ($ € £ ¥ ₹ ₦ ₱ ₩ ₺ ₽ ₫ ₪ ฿ ₿ ...) or a lettered dollar (US$, R$, HK$).
const SYMBOL = "(?:[A-Z]{1,3}\\$|\\p{Sc})";
const CODE =
  "(?:USD|EUR|GBP|JPY|CHF|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|INR|CNY|RMB|BRL|MXN|ZAR|AED|SAR|TRY|RUB|KRW|SGD|HKD" +
  "|NGN|GHS|KES|UGX|TZS|EGP|MAD|XOF|XAF|ILS|THB|IDR|MYR|PHP|VND|PKR|BDT|LKR|TWD|ARS|CLP|COP|PEN|UAH|RON|BGN|ISK" +
  "|QAR|KWD|BHD|OMR|JOD|BTC|ETH|Rs\\.?|Rp\\.?|RM|kr|zł|Kč|лв|руб\\.?|грн)";
const SIGN = "[-+−]?";
const CORE = "\\d+(?:[ \\u00a0]\\d{3}(?!\\d))*(?:[.,:/\\-'’]\\d+)*";
// A short capitalised prefix glued to a money-shaped figure (N5,000.00, R150.00, Ksh1,200)
// is a currency mark, often a currency sign the scan read as a letter.
const LETTER_PREFIX = "[A-Z][A-Za-z]{0,2}\\.?";
const MONEY_CORE = "(?:\\d{1,3}(?:[., \\u00a0]\\d{3})+(?:[.,]\\d{1,2})?|\\d+[.,]\\d{2})(?![.,]?\\d)";

// European "1.250,-" style endings stay attached to the amount.
const DASH_END = "(?:[.,][-–—](?![\\p{L}\\d]))?";
const UNIT = "\\s?%|\\p{L}{1,3}(?![\\p{L}\\d])";

const NUMBER_PATTERN = new RegExp(
  "(?<![\\p{L}\\d])" +
    SIGN +
    "(?:" +
    // A currency mark in front already claims the amount, so none is taken from behind it.
    `(?:${SYMBOL}|${CODE})\\s?${SIGN}${CORE}${DASH_END}(?:${UNIT})?` +
    `|${LETTER_PREFIX}${MONEY_CORE}` +
    `|${CORE}${DASH_END}(?:${UNIT}|\\s?${SYMBOL}|\\s?${CODE}(?![\\p{L}\\d]))?` +
    ")" +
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

  return capItems(Array.from(items.values()));
}

/** Trims a list to the selectable maximum; on a crowded document numbers win the places. */
function capItems(all: string[]): string[] {
  if (all.length <= MAX_DETECTED_ITEMS) return all;

  const isNumber = (value: string) => extractNumbers(value)[0] === value;
  const keep = new Set(all.filter(isNumber).slice(0, MAX_DETECTED_ITEMS));
  for (const value of all) {
    if (keep.size >= MAX_DETECTED_ITEMS) break;
    keep.add(value);
  }
  return all.filter((value) => keep.has(value));
}

export type DetectedItem = { text: string; location?: string };

const MAX_REMOTE_TEXT_LENGTH = 200;
const MAX_LOCATION_LENGTH = 120;

/**
 * Selectable items from the Retype detection service: every item it found, each
 * followed by the numbers inside it. An item keeps its location hint only when its
 * text appears once, because one edit applies to every copy of repeated text.
 */
export function buildRemoteItems(payload: unknown): DetectedItem[] {
  const raw = (payload as { items?: unknown } | null)?.items;
  if (!Array.isArray(raw)) return [];

  const items = new Map<string, DetectedItem>();
  const repeated = new Set<string>();
  const add = (text: string, location?: string) => {
    const key = text.toLocaleLowerCase();
    if (items.has(key)) repeated.add(key);
    else items.set(key, location ? { text, location } : { text });
  };

  for (const entry of raw) {
    const record = entry as { text?: unknown; location?: unknown } | null;
    if (typeof record?.text !== "string") continue;
    const text = clean(record.text);
    if (!text || text.length > MAX_REMOTE_TEXT_LENGTH) continue;
    const location = typeof record.location === "string" ? clean(record.location) : "";

    add(text, location && location.length <= MAX_LOCATION_LENGTH ? location : undefined);
    for (const number of extractNumbers(text)) {
      if (!items.has(number.toLocaleLowerCase())) add(number);
    }
  }

  const kept = new Set(capItems(Array.from(items.values(), (item) => item.text)));
  return Array.from(items.entries())
    .filter(([, item]) => kept.has(item.text))
    .map(([key, item]) => (repeated.has(key) ? { text: item.text } : item));
}

/**
 * Rows after a new scan: rows the user already worked on (a replacement typed, or
 * an original typed by hand) stay, and every newly detected item is selected.
 */
export function mergeDetectedIntoRows<Row extends { from: string; to: string; location?: string }>(
  rows: Row[],
  previouslyDetected: string[],
  detected: DetectedItem[],
  makeRow: (item: DetectedItem) => Row,
): Row[] {
  const before = new Set(previouslyDetected);
  const locations = new Map(detected.map((item) => [item.text, item.location]));
  const kept = rows
    .filter((row) => row.to.trim() || (row.from.trim() && !before.has(row.from)))
    .map((row) => ({ ...row, location: locations.get(row.from) }));
  const taken = new Set(kept.map((row) => row.from));
  return [...kept, ...detected.filter((item) => !taken.has(item.text)).map(makeRow)];
}
