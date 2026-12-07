// Builds extra versions of a scanned image so text of any colour, weight or size
// becomes dark-on-light before OCR. Tesseract drops coloured, pale or tiny text
// when it only sees the original picture.

export type VariantKind = "minChannel" | "invertedMaxChannel" | "saturation";

const TARGET_LONG_SIDE = 2200;
const MAX_UPSCALE = 3;
const MAX_PIXELS = 12_000_000;
// Below this share of clearly coloured pixels the saturation pass adds nothing.
const MIN_COLOURED_SHARE = 0.0005;
const COLOURED_THRESHOLD = 60;

/** How much to enlarge an image so small print is big enough to be read. */
export function ocrScale(width: number, height: number): number {
  const longSide = Math.max(width, height, 1);
  let scale = Math.min(MAX_UPSCALE, Math.max(1, TARGET_LONG_SIDE / longSide));
  const pixels = width * height * scale * scale;
  if (pixels > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / Math.max(width * height, 1));
  return scale;
}

/** Share of pixels that are clearly coloured (not black, white or grey). */
export function colouredShare(rgba: Uint8ClampedArray): number {
  let coloured = 0;
  const total = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > COLOURED_THRESHOLD) coloured++;
  }
  return total ? coloured / total : 0;
}

/**
 * Rewrites RGBA pixels in place as a high-contrast greyscale picture:
 * - minChannel: any coloured or dark text on a light background turns dark.
 * - invertedMaxChannel: any coloured or light text on a dark background turns dark.
 * - saturation: coloured text on any grey background turns dark.
 */
export function applyVariant(rgba: Uint8ClampedArray, kind: VariantKind): void {
  const total = rgba.length / 4;
  const grey = new Uint8Array(total);
  const histogram = new Uint32Array(256);

  for (let i = 0, p = 0; p < total; i += 4, p++) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const min = Math.min(r, g, b);
    const max = Math.max(r, g, b);
    const value = kind === "minChannel" ? min : kind === "invertedMaxChannel" ? 255 - max : 255 - (max - min);
    grey[p] = value;
    histogram[value]++;
  }

  // Stretch contrast between the 1st and 99th percentile so pale text stands out.
  const cut = total * 0.01;
  let low = 0;
  let high = 255;
  for (let sum = 0; low < 255; low++) {
    sum += histogram[low];
    if (sum > cut) break;
  }
  for (let sum = 0; high > 0; high--) {
    sum += histogram[high];
    if (sum > cut) break;
  }
  const range = Math.max(1, high - low);

  for (let i = 0, p = 0; p < total; i += 4, p++) {
    const value = Math.max(0, Math.min(255, Math.round(((grey[p] - low) * 255) / range)));
    rgba[i] = value;
    rgba[i + 1] = value;
    rgba[i + 2] = value;
    rgba[i + 3] = 255;
  }
}

/** The original picture (enlarged if small) followed by its colour-flattened versions. */
export async function buildOcrImages(file: Blob): Promise<HTMLCanvasElement[]> {
  const bitmap = await createImageBitmap(file);
  const scale = ocrScale(bitmap.width, bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const makeCanvas = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };

  const base = makeCanvas();
  const baseContext = base.getContext("2d", { willReadFrequently: true });
  if (!baseContext) throw new Error("Canvas is not available.");
  baseContext.fillStyle = "#ffffff";
  baseContext.fillRect(0, 0, width, height);
  baseContext.imageSmoothingQuality = "high";
  baseContext.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const source = baseContext.getImageData(0, 0, width, height);
  const kinds: VariantKind[] = ["minChannel", "invertedMaxChannel"];
  if (colouredShare(source.data) >= MIN_COLOURED_SHARE) kinds.push("saturation");

  const canvases = [base];
  for (const kind of kinds) {
    const pixels = new ImageData(new Uint8ClampedArray(source.data), width, height);
    applyVariant(pixels.data, kind);
    const canvas = makeCanvas();
    canvas.getContext("2d")?.putImageData(pixels, 0, 0);
    canvases.push(canvas);
  }
  return canvases;
}
