export type AspectPresetId =
  | '4:5'
  | '3:4'
  | '1:1'
  | '9:16'
  | '1.91:1'
  | '2:3'
  | '3:2'
  | '4:3'
  | '5:7'
  | '16:9'
  | '21:9'
  | 'original'
  | 'custom'
  | 'free';

export type CropAspectId =
  | 'free'
  | 'original'
  | '1:1'
  | '4:5'
  | '3:4'
  | '2:3'
  | '3:2'
  | '4:3'
  | '5:7'
  | '16:9'
  | '21:9'
  | 'custom';

export type FrameMode = 'pad' | 'crop' | 'pad-crop';

export type PaddingFillType = 'solid' | 'auto' | 'blur';

export type AutoColorMode = 'dominant' | 'edge' | 'dark' | 'light';

export type ExportFormat = 'jpeg' | 'webp' | 'png';

export type ResolutionPreset = 'ig-1080' | 'ig-1440' | '4k-2160' | 'original';

export type InspectorTab = 'frame' | 'adjust' | 'export';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ColorAdjustments {
  exposure: number; // -2.0 to +2.0 EV
  contrast: number; // -100 to +100
  highlights: number; // -100 to +100
  shadows: number; // -100 to +100
  warmth: number; // -100 to +100
  tint: number; // -100 to +100
  saturation: number; // -100 to +100
  vibrance: number; // -100 to +100
  sharpen: number; // 0 to 100
  vignette: number; // 0 to 100
}

export interface FrameSettings {
  mode: FrameMode;
  aspectPreset: AspectPresetId;
  aspectInverted: boolean;
  customAspectW: number;
  customAspectH: number;
  paddingPercent: number; // 0 to 30
  fillType: PaddingFillType;
  solidColor: string;
  autoColorMode: AutoColorMode;
  blurRadius: number; // 4 to 60
  blurBrightness: number; // -60 to +40
  blurSaturation: number; // -80 to +40
  cornerRadius: number; // 0 to 12 (% of image short side)
  shadowOpacity: number; // 0 to 100
  innerBorderWidth: number; // 0 to 12 (relative to 1080px reference)
  innerBorderColor: string;
}

export interface GeometrySettings {
  rotation90: 0 | 90 | 180 | 270;
  straighten: number; // -45 to +45 degrees
  flipH: boolean;
  flipV: boolean;
  crop: CropRect;
  cropAspect: CropAspectId;
  cropAspectInverted: boolean;
  customCropW: number;
  customCropH: number;
}

export interface EditState {
  frame: FrameSettings;
  geometry: GeometrySettings;
  adjustments: ColorAdjustments;
}

export interface ExportSettings {
  format: ExportFormat;
  quality: number; // 1 to 100
  resolutionPreset: ResolutionPreset;
  suffix: string;
}

export interface ExtractedPalette {
  dominant: string;
  edge: string;
  dark: string;
  light: string;
  swatches: string[];
}

export interface PhotoItem {
  id: string;
  name: string;
  path?: string;
  width: number;
  height: number;
  /** Raw RGBA8 buffer from Rust IPC (zero JPEG re-decode) — bounded by frontend LRU */
  previewRgba?: Uint8Array;
  /** Browser ImageBitmap fallback — bounded by frontend LRU and .close()'d on eviction */
  previewBitmap?: ImageBitmap;
  previewWidth: number;
  previewHeight: number;
  /** Monotonic counter bumped when preview finishes loading so WebGL2 uploads cleanly */
  previewVersion: number;
  previewLoading?: boolean;
  /** Lazily generated 160px thumbnail URL (populated when visible in filmstrip) */
  thumbUrl: string;
  palette: ExtractedPalette;
  edits: EditState;
  history: EditState[];
  historyIndex: number;
  file?: File;
  dirty: boolean;
  exported?: boolean;
}

export interface ComputedLayout {
  orientedWidth: number;
  orientedHeight: number;
  croppedWidth: number;
  croppedHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  canvasAspect: number;
  /** Normalized image destination rect inside canvas (0..1) */
  destRect: { x: number; y: number; width: number; height: number };
}

export function createDefaultAdjustments(): ColorAdjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    warmth: 0,
    tint: 0,
    saturation: 0,
    vibrance: 0,
    sharpen: 0,
    vignette: 0,
  };
}

export function createDefaultFrame(): FrameSettings {
  return {
    mode: 'pad',
    aspectPreset: '4:5',
    aspectInverted: false,
    customAspectW: 5,
    customAspectH: 4,
    paddingPercent: 6,
    fillType: 'solid',
    solidColor: '#ffffff',
    autoColorMode: 'edge',
    blurRadius: 28,
    blurBrightness: -14,
    blurSaturation: -10,
    cornerRadius: 0,
    shadowOpacity: 0,
    innerBorderWidth: 0,
    innerBorderColor: '#ffffff',
  };
}

export function createDefaultGeometry(): GeometrySettings {
  return {
    rotation90: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    cropAspect: 'free',
    cropAspectInverted: false,
    customCropW: 5,
    customCropH: 4,
  };
}

export function createDefaultEditState(): EditState {
  return {
    frame: createDefaultFrame(),
    geometry: createDefaultGeometry(),
    adjustments: createDefaultAdjustments(),
  };
}

export function createDefaultExportSettings(): ExportSettings {
  return {
    format: 'jpeg',
    quality: 92,
    resolutionPreset: 'ig-1440',
    suffix: '_ig',
  };
}

export function cloneEditState(state: EditState): EditState {
  return {
    frame: { ...state.frame },
    geometry: {
      ...state.geometry,
      crop: { ...state.geometry.crop },
    },
    adjustments: { ...state.adjustments },
  };
}
