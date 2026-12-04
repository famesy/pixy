import type {
  AspectPresetId,
  ColorAdjustments,
  ComputedLayout,
  CropAspectId,
  CropRect,
  EditState,
  ExtractedPalette,
  FrameSettings,
  ResolutionPreset,
} from './types';

export interface AspectPresetDef {
  id: AspectPresetId;
  label: string;
  tag: string;
  ratio: number | null; // width / height
  igDims?: string;
}

export const ASPECT_PRESETS: AspectPresetDef[] = [
  { id: '4:5', label: '4:5', tag: 'IG Portrait', ratio: 4 / 5, igDims: '1080×1350' },
  { id: '3:4', label: '3:4', tag: 'IG Grid', ratio: 3 / 4, igDims: '1080×1440' },
  { id: '1:1', label: '1:1', tag: 'Square', ratio: 1, igDims: '1080×1080' },
  { id: '9:16', label: '9:16', tag: 'Story / Reel', ratio: 9 / 16, igDims: '1080×1920' },
  { id: '1.91:1', label: '1.91:1', tag: 'IG Wide', ratio: 1.91, igDims: '1080×566' },
  { id: '2:3', label: '2:3', tag: '35mm Tall', ratio: 2 / 3 },
  { id: '3:2', label: '3:2', tag: '35mm Wide', ratio: 3 / 2 },
  { id: '4:3', label: '4:3', tag: 'Classic', ratio: 4 / 3 },
  { id: '5:7', label: '5:7', tag: 'Print', ratio: 5 / 7 },
  { id: '16:9', label: '16:9', tag: 'Widescreen', ratio: 16 / 9 },
  { id: '21:9', label: '21:9', tag: 'Cinema', ratio: 21 / 9 },
  { id: 'original', label: 'Orig', tag: 'Source', ratio: null },
  { id: 'custom', label: 'Custom', tag: 'W : H', ratio: null },
];

export const CURATED_SWATCHES: { name: string; hex: string }[] = [
  { name: 'White', hex: '#ffffff' },
  { name: 'Warm White', hex: '#f5f3ef' },
  { name: 'Light Gray', hex: '#e5e5ea' },
  { name: 'Mid Gray', hex: '#636366' },
  { name: 'Charcoal', hex: '#1c1c1e' },
  { name: 'Black', hex: '#000000' },
];

export interface ColorStylePreset {
  id: string;
  name: string;
  adjustments: Partial<ColorAdjustments>;
}

export const COLOR_STYLE_PRESETS: ColorStylePreset[] = [
  {
    id: 'natural',
    name: 'Natural',
    adjustments: {},
  },
  {
    id: 'crisp',
    name: 'Crisp IG',
    adjustments: {
      exposure: 0.08,
      contrast: 14,
      highlights: -12,
      shadows: 12,
      vibrance: 16,
      sharpen: 22,
    },
  },
  {
    id: 'film-warm',
    name: 'Film Warm',
    adjustments: {
      exposure: 0.05,
      contrast: 10,
      highlights: -18,
      shadows: 14,
      warmth: 18,
      tint: 4,
      saturation: -6,
      vibrance: 12,
      vignette: 18,
    },
  },
  {
    id: 'matte',
    name: 'Matte Soft',
    adjustments: {
      contrast: -12,
      highlights: -20,
      shadows: 26,
      warmth: 6,
      saturation: -14,
      vignette: 12,
    },
  },
  {
    id: 'bw-crisp',
    name: 'B&W Studio',
    adjustments: {
      contrast: 24,
      highlights: -10,
      shadows: -8,
      saturation: -100,
      sharpen: 18,
      vignette: 20,
    },
  },
];

export interface CropAspectDef {
  id: CropAspectId;
  label: string;
  ratio: number | null; // width / height
}

export const CROP_ASPECT_PRESETS: CropAspectDef[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'original', label: 'Orig', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '5:7', label: '5:7', ratio: 5 / 7 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '21:9', label: '21:9', ratio: 21 / 9 },
  { id: 'custom', label: 'Custom', ratio: null },
];

export function formatRatioLabel(
  preset: AspectPresetId | CropAspectId,
  inverted: boolean,
  customW?: number,
  customH?: number
): string {
  if (preset === 'custom') {
    const w = Math.max(0.1, customW ?? 5);
    const h = Math.max(0.1, customH ?? 4);
    const left = inverted ? h : w;
    const right = inverted ? w : h;
    const fmt = (n: number) => (Number.isInteger(n) ? String(n) : Number(n.toFixed(2)).toString());
    return `${fmt(left)}:${fmt(right)}`;
  }
  return `${preset}${inverted ? ' ↻' : ''}`;
}

export function resolveCropAspect(
  cropAspect: CropAspectId,
  inverted: boolean,
  sourceAspect: number,
  customW = 5,
  customH = 4
): number | null {
  if (cropAspect === 'free') return null;
  if (cropAspect === 'original') return inverted ? 1 / sourceAspect : sourceAspect;
  if (cropAspect === 'custom') {
    const base = Math.max(0.05, customW) / Math.max(0.05, customH);
    return inverted ? 1 / base : base;
  }
  const preset = CROP_ASPECT_PRESETS.find((p) => p.id === cropAspect);
  if (!preset || !preset.ratio) return null;
  return inverted ? 1 / preset.ratio : preset.ratio;
}

export function resolvePresetAspect(
  presetId: AspectPresetId,
  inverted: boolean,
  sourceAspect: number,
  customW = 5,
  customH = 4
): number | null {
  if (presetId === 'free') return null;
  if (presetId === 'original') return inverted ? 1 / sourceAspect : sourceAspect;
  if (presetId === 'custom') {
    const base = Math.max(0.05, customW) / Math.max(0.05, customH);
    return inverted ? 1 / base : base;
  }
  const preset = ASPECT_PRESETS.find((p) => p.id === presetId);
  if (!preset || !preset.ratio) return sourceAspect;
  return inverted ? 1 / preset.ratio : preset.ratio;
}

export function resolveBackgroundColor(
  frame: FrameSettings,
  palette: ExtractedPalette
): string {
  if (frame.fillType === 'auto') {
    switch (frame.autoColorMode) {
      case 'dominant':
        return palette.dominant;
      case 'edge':
        return palette.edge;
      case 'dark':
        return palette.dark;
      case 'light':
        return palette.light;
    }
  }
  return frame.solidColor;
}

export function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [1, 1, 1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export function fitCropToAspect(
  orientedWidth: number,
  orientedHeight: number,
  targetAspect: number,
  currentCrop?: CropRect
): CropRect {
  const srcAspect = orientedWidth / Math.max(1, orientedHeight);
  const cx = currentCrop ? currentCrop.x + currentCrop.width / 2 : 0.5;
  const cy = currentCrop ? currentCrop.y + currentCrop.height / 2 : 0.5;

  let width = 1;
  let height = 1;
  if (srcAspect > targetAspect) {
    // Source is wider than target -> constrain width
    width = targetAspect / srcAspect;
    height = 1;
  } else {
    // Source is taller than target -> constrain height
    width = 1;
    height = srcAspect / targetAspect;
  }

  let x = cx - width / 2;
  let y = cy - height / 2;
  x = Math.max(0, Math.min(1 - width, x));
  y = Math.max(0, Math.min(1 - height, y));

  return { x, y, width, height };
}

export function computeOutputLayout(
  srcWidth: number,
  srcHeight: number,
  edits: EditState,
  resolutionPreset: ResolutionPreset = 'ig-1440'
): ComputedLayout {
  const rot90 = edits.geometry.rotation90;
  const orientedWidth = rot90 === 90 || rot90 === 270 ? srcHeight : srcWidth;
  const orientedHeight = rot90 === 90 || rot90 === 270 ? srcWidth : srcHeight;
  const orientedAspect = orientedWidth / Math.max(1, orientedHeight);

  const crop = edits.geometry.crop;
  const croppedWidth = Math.max(1, Math.round(orientedWidth * crop.width));
  const croppedHeight = Math.max(1, Math.round(orientedHeight * crop.height));
  const croppedAspect = croppedWidth / Math.max(1, croppedHeight);

  const targetAspect =
    resolvePresetAspect(
      edits.frame.aspectPreset,
      edits.frame.aspectInverted,
      orientedAspect,
      edits.frame.customAspectW,
      edits.frame.customAspectH
    ) ?? croppedAspect;

  const isPadMode = edits.frame.mode === 'pad' || edits.frame.mode === 'pad-crop';
  const canvasAspect = isPadMode ? targetAspect : croppedAspect;

  // Determine target pixel dimensions
  let canvasWidth: number;
  let canvasHeight: number;

  const targetShortOrWidth =
    resolutionPreset === 'ig-1080'
      ? 1080
      : resolutionPreset === 'ig-1440'
        ? 1440
        : resolutionPreset === '4k-2160'
          ? 2160
          : null;

  if (targetShortOrWidth !== null) {
    // Instagram standard: width is 1080/1440 for portrait/square/wide,
    // except 9:16 stories where width is 1080 and height is 1920.
    if (canvasAspect >= 1) {
      canvasWidth = targetShortOrWidth;
      canvasHeight = Math.max(1, Math.round(targetShortOrWidth / canvasAspect));
    } else {
      canvasWidth = targetShortOrWidth;
      canvasHeight = Math.max(1, Math.round(targetShortOrWidth / canvasAspect));
    }
  } else {
    // Original resolution: preserve full cropped pixel count
    const padFactor = isPadMode
      ? 1 / Math.max(0.2, 1 - (edits.frame.paddingPercent / 100) * 2)
      : 1;
    if (croppedAspect >= canvasAspect) {
      canvasWidth = Math.round(croppedWidth * padFactor);
      canvasHeight = Math.max(1, Math.round(canvasWidth / canvasAspect));
    } else {
      canvasHeight = Math.round(croppedHeight * padFactor);
      canvasWidth = Math.max(1, Math.round(canvasHeight * canvasAspect));
    }
  }

  // Compute destination rect of the cropped image inside canvas (0..1)
  let destX = 0;
  let destY = 0;
  let destW = 1;
  let destH = 1;

  if (isPadMode) {
    const padRatio = Math.max(0, Math.min(0.42, edits.frame.paddingPercent / 100));
    // Uniform visual margin relative to canvas shorter edge
    const minDim = Math.min(canvasWidth, canvasHeight);
    const padPx = minDim * padRatio;
    const availW = Math.max(1, canvasWidth - padPx * 2);
    const availH = Math.max(1, canvasHeight - padPx * 2);
    const availAspect = availW / availH;

    let imgW: number;
    let imgH: number;
    if (croppedAspect > availAspect) {
      imgW = availW;
      imgH = availW / croppedAspect;
    } else {
      imgH = availH;
      imgW = availH * croppedAspect;
    }

    destW = imgW / canvasWidth;
    destH = imgH / canvasHeight;
    destX = (1 - destW) / 2;
    destY = (1 - destH) / 2;
  }

  return {
    orientedWidth,
    orientedHeight,
    croppedWidth,
    croppedHeight,
    canvasWidth,
    canvasHeight,
    canvasAspect,
    destRect: { x: destX, y: destY, width: destW, height: destH },
  };
}
