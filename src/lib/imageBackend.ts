import { computeOutputLayout } from './presets';
import type {
  ExportSettings,
  ExtractedPalette,
  PhotoItem,
} from './types';
import { createDefaultEditState } from './types';
import { PixyWebGLRenderer } from './webglRenderer';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

interface NativeLoadedImage {
  id: string;
  name: string;
  path: string;
  width: number;
  height: number;
  previewWidth: number;
  previewHeight: number;
  palette: ExtractedPalette;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Fast palette extractor from a tiny 48x48 downsampled canvas.
 * Extracts dominant average, border/edge average (ideal for IG padding),
 * a muted dark tone, a soft light tone, and up to 5 distinct swatches.
 */
export function extractPaletteFromBitmap(bitmap: ImageBitmap): ExtractedPalette {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      dominant: '#18181b',
      edge: '#f4f4f5',
      dark: '#121215',
      light: '#f5f4f0',
      swatches: ['#ffffff', '#f5f4f0', '#27272a', '#121215', '#000000'],
    };
  }

  ctx.drawImage(bitmap, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  let sumR = 0,
    sumG = 0,
    sumB = 0,
    totalCount = 0;
  let edgeR = 0,
    edgeG = 0,
    edgeB = 0,
    edgeCount = 0;

  // Coarse 4x4x4 color histogram buckets for distinct swatch extraction
  const buckets = new Map<
    number,
    { r: number; g: number; b: number; count: number }
  >();

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      sumR += r;
      sumG += g;
      sumB += b;
      totalCount++;

      if (x < 3 || x >= size - 3 || y < 3 || y >= size - 3) {
        edgeR += r;
        edgeG += g;
        edgeB += b;
        edgeCount++;
      }

      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
        bucket.count++;
      } else {
        buckets.set(key, { r, g, b, count: 1 });
      }
    }
  }

  const domR = sumR / Math.max(1, totalCount);
  const domG = sumG / Math.max(1, totalCount);
  const domB = sumB / Math.max(1, totalCount);

  const eR = edgeR / Math.max(1, edgeCount);
  const eG = edgeG / Math.max(1, edgeCount);
  const eB = edgeB / Math.max(1, edgeCount);

  // Create tinted dark & soft light variants harmonizing with the photo
  const darkHex = rgbToHex(domR * 0.16 + 8, domG * 0.16 + 8, domB * 0.16 + 10);
  const lightHex = rgbToHex(
    domR * 0.12 + 220,
    domG * 0.12 + 219,
    domB * 0.12 + 216
  );

  const sortedBuckets = Array.from(buckets.values()).sort(
    (a, b) => b.count - a.count
  );
  const swatches: string[] = [];
  const chosenRgb: [number, number, number][] = [];

  for (const b of sortedBuckets) {
    if (swatches.length >= 5) break;
    const r = b.r / b.count;
    const g = b.g / b.count;
    const bl = b.b / b.count;
    const tooClose = chosenRgb.some(
      ([cr, cg, cb]) => Math.hypot(r - cr, g - cg, bl - cb) < 42
    );
    if (!tooClose) {
      chosenRgb.push([r, g, bl]);
      swatches.push(rgbToHex(r, g, bl));
    }
  }

  return {
    dominant: rgbToHex(domR, domG, domB),
    edge: rgbToHex(eR, eG, eB),
    dark: darkHex,
    light: lightHex,
    swatches,
  };
}

function createThumbUrl(bitmap: ImageBitmap, maxEdge = 160): string {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.82);
}

async function createPreviewBitmap(
  source: ImageBitmap,
  maxEdge = 2048
): Promise<ImageBitmap> {
  const maxDim = Math.max(source.width, source.height);
  if (maxDim <= maxEdge) {
    return source;
  }
  const scale = maxEdge / maxDim;
  const targetW = Math.max(1, Math.round(source.width * scale));
  const targetH = Math.max(1, Math.round(source.height * scale));
  const resized = await createImageBitmap(source, {
    resizeWidth: targetW,
    resizeHeight: targetH,
    resizeQuality: 'high',
  });
  source.close();
  return resized;
}

export async function loadPhotoFromFile(file: File): Promise<PhotoItem> {
  const rawBitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  });
  const width = rawBitmap.width;
  const height = rawBitmap.height;
  const palette = extractPaletteFromBitmap(rawBitmap);
  const thumbUrl = createThumbUrl(rawBitmap, 160);
  const previewBitmap = await createPreviewBitmap(rawBitmap, 2048);

  const initialEdits = createDefaultEditState();
  return {
    id: crypto.randomUUID(),
    name: file.name,
    width,
    height,
    previewBitmap,
    previewWidth: previewBitmap.width,
    previewHeight: previewBitmap.height,
    thumbUrl,
    palette,
    edits: initialEdits,
    history: [structuredClone(initialEdits)],
    historyIndex: 0,
    file,
    dirty: false,
  };
}

export async function loadPhotoFromNativePath(path: string): Promise<PhotoItem> {
  const { invoke } = await import('@tauri-apps/api/core');
  const meta = await invoke<NativeLoadedImage>('load_image', { path });

  // Fetch binary JPEG/PNG preview bytes via raw Tauri IPC Response (zero base64 overhead)
  const previewBytes = await invoke<ArrayBuffer>('get_image_preview', {
    id: meta.id,
  });
  const blob = new Blob([previewBytes], { type: 'image/jpeg' });
  const previewBitmap = await createImageBitmap(blob);
  const thumbUrl = createThumbUrl(previewBitmap, 160);

  const initialEdits = createDefaultEditState();
  return {
    id: meta.id,
    name: meta.name,
    path: meta.path,
    width: meta.width,
    height: meta.height,
    previewBitmap,
    previewWidth: previewBitmap.width,
    previewHeight: previewBitmap.height,
    thumbUrl,
    palette: meta.palette,
    edits: initialEdits,
    history: [structuredClone(initialEdits)],
    historyIndex: 0,
    dirty: false,
  };
}

export async function openNativeFileDialog(): Promise<string[] | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: true,
    filters: [
      {
        name: 'Images',
        extensions: ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'bmp', 'gif', 'tif', 'tiff'],
      },
    ],
  });
  if (!selected) return null;
  return Array.isArray(selected) ? selected : [selected];
}

export async function releaseNativePhoto(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('release_image', { id });
  } catch {
    // Best-effort cleanup
  }
}

export function buildExportFileName(
  originalName: string,
  settings: ExportSettings
): string {
  const base = originalName.replace(/\.[^.]+$/, '');
  const ext = settings.format === 'jpeg' ? 'jpg' : settings.format;
  return `${base}${settings.suffix}.${ext}`;
}

export async function exportSinglePhoto(
  photo: PhotoItem,
  settings: ExportSettings,
  targetDirectory?: string
): Promise<{ savedPath: string; width: number; height: number; elapsedMs: number }> {
  const start = performance.now();
  const layout = computeOutputLayout(
    photo.width,
    photo.height,
    photo.edits,
    settings.resolutionPreset
  );

  // Native Tauri path: use high-speed multi-threaded Rust export engine
  if (isTauriRuntime() && photo.path) {
    const { invoke } = await import('@tauri-apps/api/core');
    let outputPath: string | null = null;
    const fileName = buildExportFileName(photo.name, settings);

    if (targetDirectory) {
      const sep = targetDirectory.includes('\\') ? '\\' : '/';
      outputPath = `${targetDirectory.replace(/[\\/]+$/, '')}${sep}${fileName}`;
    } else {
      const { save } = await import('@tauri-apps/plugin-dialog');
      outputPath = await save({
        defaultPath: fileName,
        filters: [
          {
            name: settings.format.toUpperCase(),
            extensions: [settings.format === 'jpeg' ? 'jpg' : settings.format],
          },
        ],
      });
    }

    if (!outputPath) {
      throw new Error('EXPORT_CANCELLED');
    }

    const result = await invoke<{
      path: string;
      width: number;
      height: number;
      elapsedMs: number;
    }>('export_image', {
      request: {
        id: photo.id,
        outputPath,
        edits: photo.edits,
        palette: photo.palette,
        export: settings,
      },
    });

    return {
      savedPath: result.path,
      width: result.width,
      height: result.height,
      elapsedMs: result.elapsedMs,
    };
  }

  // GPU WebGL2 Full-Resolution Export (browser fallback / dropped File objects)
  let fullBitmap: ImageBitmap | null = null;
  let ownsBitmap = false;
  if (photo.file) {
    fullBitmap = await createImageBitmap(photo.file, {
      imageOrientation: 'from-image',
    });
    ownsBitmap = true;
  } else if (photo.previewBitmap) {
    fullBitmap = photo.previewBitmap;
  }

  if (!fullBitmap) {
    throw new Error('No source image available for export.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = layout.canvasWidth;
  canvas.height = layout.canvasHeight;
  const renderer = new PixyWebGLRenderer(canvas);

  try {
    renderer.uploadImage(fullBitmap);
    renderer.render({
      edits: photo.edits,
      palette: photo.palette,
      resolutionPreset: settings.resolutionPreset,
      canvasWidth: layout.canvasWidth,
      canvasHeight: layout.canvasHeight,
    });

    const mime =
      settings.format === 'jpeg'
        ? 'image/jpeg'
        : settings.format === 'webp'
          ? 'image/webp'
          : 'image/png';

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))),
        mime,
        settings.format === 'png' ? undefined : settings.quality / 100
      );
    });

    const fileName = buildExportFileName(photo.name, settings);

    // Inside Tauri desktop (e.g., Sample Set photos without native source path),
    // write directly to disk via Tauri dialog + fs plugin instead of relying on <a download>.
    if (isTauriRuntime()) {
      let outPath: string | null = null;
      if (targetDirectory) {
        const sep = targetDirectory.includes('\\') ? '\\' : '/';
        outPath = `${targetDirectory.replace(/[\\/]+$/, '')}${sep}${fileName}`;
      } else {
        const { save } = await import('@tauri-apps/plugin-dialog');
        outPath = await save({
          defaultPath: fileName,
          filters: [
            {
              name: settings.format.toUpperCase(),
              extensions: [settings.format === 'jpeg' ? 'jpg' : settings.format],
            },
          ],
        });
      }
      if (!outPath) {
        throw new Error('EXPORT_CANCELLED');
      }
      const { writeFile } = await import('@tauri-apps/plugin-fs');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await writeFile(outPath, bytes);
      return {
        savedPath: outPath,
        width: layout.canvasWidth,
        height: layout.canvasHeight,
        elapsedMs: Math.round(performance.now() - start),
      };
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    return {
      savedPath: fileName,
      width: layout.canvasWidth,
      height: layout.canvasHeight,
      elapsedMs: Math.round(performance.now() - start),
    };
  } finally {
    renderer.dispose();
    if (ownsBitmap) {
      fullBitmap.close();
    }
  }
}

export async function pickExportDirectory(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false });
  return typeof dir === 'string' ? dir : null;
}

/**
 * Generates 3 crisp high-resolution sample photos (landscape, portrait, square)
 * so users can immediately test IG padding, cropping, auto-color, blur fill, and batch workflow.
 */
export async function generateSampleFiles(): Promise<File[]> {
  const specs = [
    {
      name: 'golden-ridge-landscape.jpg',
      width: 2400,
      height: 1600,
      draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
        // Golden hour sky gradient
        const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
        sky.addColorStop(0, '#172554');
        sky.addColorStop(0.38, '#7c3aed');
        sky.addColorStop(0.68, '#f97316');
        sky.addColorStop(1, '#fde68a');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // Warm sun glow
        const sun = ctx.createRadialGradient(
          w * 0.66,
          h * 0.56,
          10,
          w * 0.66,
          h * 0.56,
          w * 0.34
        );
        sun.addColorStop(0, 'rgba(255, 250, 225, 0.96)');
        sun.addColorStop(0.22, 'rgba(253, 186, 116, 0.55)');
        sun.addColorStop(1, 'rgba(253, 186, 116, 0)');
        ctx.fillStyle = sun;
        ctx.fillRect(0, 0, w, h);

        // Layered mountain silhouettes
        const layers = [
          { y: 0.62, amp: 0.14, freq: 2.3, phase: 0.5, color: '#431407' },
          { y: 0.7, amp: 0.1, freq: 3.1, phase: 2.1, color: '#27121b' },
          { y: 0.79, amp: 0.08, freq: 4.2, phase: 4.0, color: '#110d14' },
        ];
        for (const l of layers) {
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let x = 0; x <= w; x += 24) {
            const t = x / w;
            const y =
              h * l.y -
              Math.sin(t * Math.PI * l.freq + l.phase) * h * l.amp -
              Math.cos(t * Math.PI * (l.freq * 2.1) + l.phase) * h * l.amp * 0.35;
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = l.color;
          ctx.fill();
        }
      },
    },
    {
      name: 'nordic-studio-portrait.jpg',
      width: 1600,
      height: 2400,
      draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
        const bg = ctx.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, '#d6d3cd');
        bg.addColorStop(0.5, '#b8b2a6');
        bg.addColorStop(1, '#78716c');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Architectural sunlit window shadow geometry
        ctx.fillStyle = 'rgba(255, 248, 232, 0.45)';
        ctx.beginPath();
        ctx.moveTo(w * 0.12, h * 0.08);
        ctx.lineTo(w * 0.88, h * 0.18);
        ctx.lineTo(w * 0.82, h * 0.88);
        ctx.lineTo(w * 0.18, h * 0.78);
        ctx.closePath();
        ctx.fill();

        // Warm sculptural ceramic vase & sphere
        const sphere = ctx.createRadialGradient(
          w * 0.44,
          h * 0.46,
          20,
          w * 0.5,
          h * 0.52,
          w * 0.28
        );
        sphere.addColorStop(0, '#f59e0b');
        sphere.addColorStop(0.55, '#b45309');
        sphere.addColorStop(1, '#451a03');
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.52, w * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = sphere;
        ctx.fill();

        // Pedestal
        ctx.fillStyle = '#292524';
        ctx.fillRect(w * 0.28, h * 0.72, w * 0.44, h * 0.28);
      },
    },
    {
      name: 'tokyo-rain-night.jpg',
      width: 2200,
      height: 1500,
      draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, '#020617');
        bg.addColorStop(0.6, '#0f172a');
        bg.addColorStop(1, '#1e1b4b');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Neon bokeh lights
        const lights = [
          { x: 0.24, y: 0.36, r: 220, color: 'rgba(244, 63, 94, 0.75)' },
          { x: 0.52, y: 0.42, r: 260, color: 'rgba(56, 189, 248, 0.7)' },
          { x: 0.76, y: 0.33, r: 200, color: 'rgba(251, 191, 36, 0.65)' },
          { x: 0.4, y: 0.68, r: 190, color: 'rgba(168, 85, 247, 0.55)' },
        ];
        for (const l of lights) {
          const grad = ctx.createRadialGradient(
            w * l.x,
            h * l.y,
            10,
            w * l.x,
            h * l.y,
            l.r
          );
          grad.addColorStop(0, l.color);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
        }

        // Skyline buildings
        ctx.fillStyle = '#090d1a';
        const bars = [
          [0.05, 0.3, 0.11],
          [0.18, 0.2, 0.09],
          [0.3, 0.38, 0.12],
          [0.45, 0.16, 0.1],
          [0.58, 0.32, 0.13],
          [0.74, 0.24, 0.11],
          [0.87, 0.4, 0.1],
        ];
        for (const [bx, by, bw] of bars) {
          ctx.fillRect(w * bx, h * by, w * bw, h * (1 - by));
        }

        // Wet street reflection streaks
        for (let i = 0; i < 16; i++) {
          const rx = w * (0.1 + i * 0.055);
          ctx.fillStyle =
            i % 2 === 0 ? 'rgba(244, 63, 94, 0.32)' : 'rgba(56, 189, 248, 0.28)';
          ctx.fillRect(rx, h * 0.76, 26, h * 0.2);
        }
      },
    },
  ];

  const files: File[] = [];
  for (const s of specs) {
    const c = document.createElement('canvas');
    c.width = s.width;
    c.height = s.height;
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    s.draw(ctx, s.width, s.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Sample generation failed'))),
        'image/jpeg',
        0.93
      )
    );
    files.push(new File([blob], s.name, { type: 'image/jpeg' }));
  }
  return files;
}
