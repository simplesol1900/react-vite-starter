// Builds extra versions of a scanned image so text of any colour, weight or size
// becomes dark-on-light before OCR. Tesseract drops coloured, pale or tiny text
// when it only sees the original picture.

export type VariantKind = "minChannel" | "invertedMaxChannel";

const TARGET_LONG_SIDE = 2200;
const MAX_UPSCALE = 3;
const MAX_PIXELS = 12_000_000;
// Below this share of clearly coloured pixels the colour-difference pass adds nothing.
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
    const value = kind === "minChannel" ? min : 255 - max;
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

/** Smallest or largest value within `radius` cells, along rows then columns. */
function spread(source: Float32Array, width: number, height: number, radius: number, pick: (a: number, b: number) => number) {
  const rows = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = source[y * width + x];
      for (let k = Math.max(0, x - radius); k <= Math.min(width - 1, x + radius); k++) {
        value = pick(value, source[y * width + k]);
      }
      rows[y * width + x] = value;
    }
  }
  const result = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = rows[y * width + x];
      for (let k = Math.max(0, y - radius); k <= Math.min(height - 1, y + radius); k++) {
        value = pick(value, rows[k * width + x]);
      }
      result[y * width + x] = value;
    }
  }
  return result;
}

function average(source: Float32Array, width: number, height: number, radius: number) {
  const mean = (a: number, b: number) => a + b;
  const rows = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let k = Math.max(0, x - radius); k <= Math.min(width - 1, x + radius); k++, count++) {
        sum = mean(sum, source[y * width + k]);
      }
      rows[y * width + x] = sum / count;
    }
  }
  const result = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let k = Math.max(0, y - radius); k <= Math.min(height - 1, y + radius); k++, count++) {
        sum = mean(sum, rows[k * width + x]);
      }
      result[y * width + x] = sum / count;
    }
  }
  return result;
}

// Brightness differences smaller than this are treated as paper texture, not text.
const MIN_LOCAL_RANGE = 12;

/**
 * Rewrites RGBA pixels in place so text stands out against its own surroundings:
 * each pixel is measured against the local background, so faint or tiny print
 * (pale grey on white, dark grey on black) becomes solid dark on light.
 */
export function applyLocalContrast(rgba: Uint8ClampedArray, width: number, height: number): void {
  const total = width * height;
  const grey = new Float32Array(total);
  for (let i = 0, p = 0; p < total; i += 4, p++) {
    grey[p] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }

  // Local darkest, brightest and average values are measured on a coarse grid.
  const cell = Math.max(2, Math.round(Math.max(width, height) / 275));
  const gridWidth = Math.ceil(width / cell);
  const gridHeight = Math.ceil(height / cell);
  const cells = gridWidth * gridHeight;
  let low = new Float32Array(cells).fill(255);
  let high = new Float32Array(cells);
  let mean = new Float32Array(cells);
  const counts = new Uint32Array(cells);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / cell) * gridWidth;
    for (let x = 0; x < width; x++) {
      const index = row + Math.floor(x / cell);
      const value = grey[y * width + x];
      if (value < low[index]) low[index] = value;
      if (value > high[index]) high[index] = value;
      mean[index] += value;
      counts[index]++;
    }
  }
  for (let index = 0; index < cells; index++) mean[index] /= Math.max(1, counts[index]);

  low = average(spread(low, gridWidth, gridHeight, 2, Math.min), gridWidth, gridHeight, 4);
  high = average(spread(high, gridWidth, gridHeight, 2, Math.max), gridWidth, gridHeight, 4);
  mean = average(mean, gridWidth, gridHeight, 5);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(gridHeight - 1, Math.max(0, (y + 0.5) / cell - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(gridHeight - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < width; x++) {
      const gx = Math.min(gridWidth - 1, Math.max(0, (x + 0.5) / cell - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(gridWidth - 1, x0 + 1);
      const fx = gx - x0;
      const sample = (grid: Float32Array) =>
        (grid[y0 * gridWidth + x0] * (1 - fx) + grid[y0 * gridWidth + x1] * fx) * (1 - fy) +
        (grid[y1 * gridWidth + x0] * (1 - fx) + grid[y1 * gridWidth + x1] * fx) * fy;

      const darkest = sample(low);
      const brightest = sample(high);
      const middle = sample(mean);
      // The background is whichever extreme the surroundings sit closer to.
      const background = brightest - middle < middle - darkest ? brightest : darkest;
      const p = y * width + x;
      const distance = Math.abs(grey[p] - background) / Math.max(brightest - darkest, MIN_LOCAL_RANGE);
      const value = Math.round(255 * (1 - Math.min(1, distance)));
      const i = p * 4;
      rgba[i] = value;
      rgba[i + 1] = value;
      rgba[i + 2] = value;
      rgba[i + 3] = 255;
    }
  }
}

// Colour differences below this are compression noise, not text.
const COLOUR_NOISE = 10;
const MIN_FULL_DIFFERENCE = 40;

/**
 * Rewrites RGBA pixels in place by how far each pixel's colour is from the
 * background colour around it, using all three colour channels rather than
 * brightness. Bright green, blue, red or white text on any background, even one
 * of equal brightness, turns as dark as black text on white.
 */
export function applyColourDistance(rgba: Uint8ClampedArray, width: number, height: number): void {
  const total = width * height;
  const cell = Math.max(8, Math.round(Math.max(width, height) / 100));
  const gridWidth = Math.ceil(width / cell);
  const gridHeight = Math.ceil(height / cell);
  const background = new Uint8Array(gridWidth * gridHeight * 3);
  const counts = new Uint32Array(512);
  const sums = new Float64Array(512 * 3);

  // The background of each cell is its most common colour.
  for (let gy = 0; gy < gridHeight; gy++) {
    for (let gx = 0; gx < gridWidth; gx++) {
      counts.fill(0);
      sums.fill(0);
      const yEnd = Math.min(height, (gy + 1) * cell);
      const xEnd = Math.min(width, (gx + 1) * cell);
      for (let y = gy * cell; y < yEnd; y++) {
        for (let x = gx * cell; x < xEnd; x++) {
          const i = (y * width + x) * 4;
          const bin = ((rgba[i] >> 5) << 6) | ((rgba[i + 1] >> 5) << 3) | (rgba[i + 2] >> 5);
          counts[bin]++;
          sums[bin * 3] += rgba[i];
          sums[bin * 3 + 1] += rgba[i + 1];
          sums[bin * 3 + 2] += rgba[i + 2];
        }
      }
      let best = 0;
      for (let bin = 1; bin < 512; bin++) if (counts[bin] > counts[best]) best = bin;
      const index = (gy * gridWidth + gx) * 3;
      for (let c = 0; c < 3; c++) background[index + c] = Math.round(sums[best * 3 + c] / Math.max(1, counts[best]));
    }
  }

  const distance = new Uint8Array(total);
  const histogram = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / cell) * gridWidth;
    for (let x = 0; x < width; x++) {
      const index = (row + Math.floor(x / cell)) * 3;
      const i = (y * width + x) * 4;
      const value = Math.max(
        Math.abs(rgba[i] - background[index]),
        Math.abs(rgba[i + 1] - background[index + 1]),
        Math.abs(rgba[i + 2] - background[index + 2]),
      );
      distance[y * width + x] = value;
      histogram[value]++;
    }
  }

  // Half the strongest difference in the picture already counts as solid text.
  let strongest = 255;
  for (let sum = 0; strongest > 0; strongest--) {
    sum += histogram[strongest];
    if (sum > total * 0.01) break;
  }
  const full = Math.max(MIN_FULL_DIFFERENCE, strongest / 2);

  for (let p = 0; p < total; p++) {
    const strength = Math.max(0, Math.min(1, (distance[p] - COLOUR_NOISE) / (full - COLOUR_NOISE)));
    const value = Math.round(255 * (1 - strength));
    const i = p * 4;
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

  const canvases = [base];
  for (const kind of kinds) {
    const pixels = new ImageData(new Uint8ClampedArray(source.data), width, height);
    applyVariant(pixels.data, kind);
    const canvas = makeCanvas();
    canvas.getContext("2d")?.putImageData(pixels, 0, 0);
    canvases.push(canvas);
  }

  if (colouredShare(source.data) >= MIN_COLOURED_SHARE) {
    const coloured = new ImageData(new Uint8ClampedArray(source.data), width, height);
    applyColourDistance(coloured.data, width, height);
    const canvas = makeCanvas();
    canvas.getContext("2d")?.putImageData(coloured, 0, 0);
    canvases.push(canvas);
  }

  const faint = new ImageData(new Uint8ClampedArray(source.data), width, height);
  applyLocalContrast(faint.data, width, height);
  const faintCanvas = makeCanvas();
  faintCanvas.getContext("2d")?.putImageData(faint, 0, 0);
  // Read straight after the original so faint print is not crowded out by later passes.
  canvases.splice(1, 0, faintCanvas);
  return canvases;
}
