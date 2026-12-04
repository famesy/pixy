import {
  clearNativePhotos,
  createLazyPhotoFromFile,
  decodeBrowserFilePreview,
  decodeBrowserFileThumb,
  exportSinglePhoto,
  generateSampleFiles,
  getNativeThumbProtocolUrl,
  isTauriRuntime,
  loadNativePreviewFast,
  openNativeFileDialog,
  pickExportDirectory,
  registerNativePaths,
  releaseNativePhoto,
} from './imageBackend';
import {
  COLOR_STYLE_PRESETS,
  computeOutputLayout,
  fitCropToAspect,
  resolveCropAspect,
  resolvePresetAspect,
} from './presets';
import {
  cloneEditState,
  createDefaultAdjustments,
  createDefaultEditState,
  createDefaultExportSettings,
  createDefaultFrame,
  createDefaultGeometry,
  type AspectPresetId,
  type ColorAdjustments,
  type CropAspectId,
  type CropRect,
  type EditState,
  type ExportSettings,
  type FrameMode,
  type FrameSettings,
  type InspectorTab,
  type PhotoItem,
} from './types';

export interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

/** Max decoded GPU previews kept in browser/frontend RAM at any time (active + ±2 neighbors). */
const MAX_FRONTEND_PREVIEW_LRU = 5;
const MAX_CONCURRENT_THUMBS = 2;

class EditorStore {
  photos = $state<PhotoItem[]>([]);
  activeId = $state<string | null>(null);
  activeTab = $state<InspectorTab>('frame');
  exportSettings = $state<ExportSettings>(createDefaultExportSettings());

  // Viewport interaction states
  zoom = $state<number>(1);
  fitMode = $state<boolean>(true);
  compareOriginal = $state<boolean>(false);
  splitCompare = $state<boolean>(false);
  splitPosition = $state<number>(0.5);
  editingCrop = $state<boolean>(false);
  isDraggingFiles = $state<boolean>(false);
  isLoading = $state<boolean>(false);
  isExporting = $state<boolean>(false);
  exportProgress = $state<{ current: number; total: number } | null>(null);
  filmstripVisible = $state<boolean>(true);

  // Clipboard for Copy / Paste Edits across photos in batch queue
  copiedEdits = $state<EditState | null>(null);

  // Toast notifications
  toast = $state<ToastMessage | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private historyDebounce: ReturnType<typeof setTimeout> | null = null;
  private hasPendingHistory = $state<boolean>(false);

  // Bounded LRU tracking + deduplicated in-flight loaders
  private previewLruOrder: string[] = [];
  private inFlightPreviews = new Map<string, Promise<void>>();
  private activePreviewLoads = 0;
  private thumbQueue: string[] = [];
  private thumbRequested = new Set<string>();
  private activeThumbJobs = 0;

  get activePhoto(): PhotoItem | null {
    if (!this.activeId) return null;
    return this.photos.find((p) => p.id === this.activeId) ?? null;
  }

  get activeIndex(): number {
    if (!this.activeId) return -1;
    return this.photos.findIndex((p) => p.id === this.activeId);
  }

  get activeLayout() {
    const p = this.activePhoto;
    if (!p) return null;
    return computeOutputLayout(
      p.width,
      p.height,
      p.edits,
      this.exportSettings.resolutionPreset
    );
  }

  get canUndo(): boolean {
    const p = this.activePhoto;
    return !!p && (p.historyIndex > 0 || this.hasPendingHistory);
  }

  get canRedo(): boolean {
    const p = this.activePhoto;
    return !!p && p.historyIndex < p.history.length - 1;
  }

  showToast(text: string, kind: 'info' | 'success' | 'error' = 'info'): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast = { id: Date.now(), text, kind };
    this.toastTimer = setTimeout(() => {
      this.toast = null;
    }, 3200);
  }

  // --- Bounded Frontend Preview LRU & Neighbor Prefetching ---

  private touchPreviewLru(id: string): void {
    const idx = this.previewLruOrder.indexOf(id);
    if (idx !== -1) this.previewLruOrder.splice(idx, 1);
    this.previewLruOrder.push(id);

    while (this.previewLruOrder.length > MAX_FRONTEND_PREVIEW_LRU) {
      const evictId = this.previewLruOrder.shift();
      if (!evictId || evictId === this.activeId) {
        if (evictId) this.previewLruOrder.push(evictId);
        break;
      }
      const victim = this.photos.find((p) => p.id === evictId);
      if (victim) {
        victim.previewBitmap?.close();
        victim.previewBitmap = undefined;
        victim.previewRgba = undefined;
      }
    }
  }

  async ensurePreviewLoaded(id: string, isBackgroundPrefetch = false): Promise<void> {
    const photo = this.photos.find((p) => p.id === id);
    if (!photo) return;

    // Fast path: already warm in frontend LRU
    if (photo.previewRgba || photo.previewBitmap) {
      this.touchPreviewLru(id);
      return;
    }

    const existing = this.inFlightPreviews.get(id);
    if (existing) return existing;

    const job = (async () => {
      if (!isBackgroundPrefetch) {
        photo.previewLoading = true;
        this.activePreviewLoads++;
      }
      try {
        if (isTauriRuntime() && photo.path) {
          const loaded = await loadNativePreviewFast(photo.id, photo.name);
          if (!this.photos.some((p) => p.id === id)) {
            loaded.previewBitmap?.close();
            return;
          }
          photo.width = loaded.width;
          photo.height = loaded.height;
          photo.previewWidth = loaded.previewWidth;
          photo.previewHeight = loaded.previewHeight;
          photo.palette = loaded.palette;
          if (loaded.previewBitmap) {
            photo.previewBitmap?.close();
            photo.previewBitmap = loaded.previewBitmap;
            photo.previewRgba = undefined;
          } else if (loaded.rgba) {
            photo.previewRgba = loaded.rgba;
            photo.previewBitmap?.close();
            photo.previewBitmap = undefined;
          }
          if (!photo.thumbUrl) {
            photo.thumbUrl = loaded.thumbUrl ?? getNativeThumbProtocolUrl(photo.id);
          }
          photo.previewVersion += 1;
          this.touchPreviewLru(id);
        } else if (photo.file) {
          const decoded = await decodeBrowserFilePreview(photo.file);
          if (!this.photos.some((p) => p.id === id)) {
            decoded.previewBitmap.close();
            return;
          }
          photo.width = decoded.width;
          photo.height = decoded.height;
          photo.previewWidth = decoded.previewWidth;
          photo.previewHeight = decoded.previewHeight;
          photo.palette = decoded.palette;
          photo.previewBitmap?.close();
          photo.previewBitmap = decoded.previewBitmap;
          if (!photo.thumbUrl) {
            photo.thumbUrl = decoded.thumbUrl;
          }
          photo.previewVersion += 1;
          this.touchPreviewLru(id);
        }
      } catch (err) {
        console.error('Preview decode failed for', photo.name, err);
        if (!isBackgroundPrefetch) {
          this.showToast(`Failed to decode ${photo.name}`, 'error');
        }
      } finally {
        photo.previewLoading = false;
        if (!isBackgroundPrefetch) {
          this.activePreviewLoads = Math.max(0, this.activePreviewLoads - 1);
          if (this.activePreviewLoads === 0) {
            this.pumpThumbQueue();
          }
        }
        this.inFlightPreviews.delete(id);
      }
    })();

    this.inFlightPreviews.set(id, job);
    return job;
  }

  private scheduleNeighborPrefetch(): void {
    const idx = this.activeIndex;
    if (idx === -1 || this.photos.length <= 1) return;

    // Pre-warm +1, +2, and -1 directly into frontend GPU ImageBitmap LRU so -> / <- is ~1-3ms instant!
    const offsets = [1, 2, -1];
    void (async () => {
      for (const off of offsets) {
        if (this.activePreviewLoads > 0) return;
        const nIdx = idx + off;
        if (nIdx < 0 || nIdx >= this.photos.length) continue;
        const neighbor = this.photos[nIdx];
        if (!neighbor || neighbor.previewBitmap || neighbor.previewRgba) continue;
        await this.ensurePreviewLoaded(neighbor.id, true);
      }
    })();
  }

  // --- On-Demand Priority-Aware Filmstrip Thumbnails ---

  ensureThumbnail(id: string): void {
    const photo = this.photos.find((p) => p.id === id);
    if (!photo || photo.thumbUrl || this.thumbRequested.has(id)) return;
    this.thumbRequested.add(id);

    // In Tauri desktop, assign the async `pixy://thumb/{id}` URL directly (0.3ms EXIF extraction,
    // zero JS IPC / Blob overhead, native Chromium HTTP cache & lazy decoding!).
    if (isTauriRuntime() && photo.path) {
      photo.thumbUrl = getNativeThumbProtocolUrl(photo.id);
      return;
    }

    this.thumbQueue.push(id);
    this.pumpThumbQueue();
  }

  private pumpThumbQueue(): void {
    // Pause background thumbnails whenever an active photo preview is loading
    if (this.activePreviewLoads > 0) return;

    while (
      this.activeThumbJobs < MAX_CONCURRENT_THUMBS &&
      this.thumbQueue.length > 0
    ) {
      const id = this.thumbQueue.shift()!;
      const photo = this.photos.find((p) => p.id === id);
      if (!photo || photo.thumbUrl) {
        this.thumbRequested.delete(id);
        continue;
      }

      this.activeThumbJobs++;
      void (async () => {
        try {
          if (photo.file) {
            const res = await decodeBrowserFileThumb(photo.file);
            if (this.photos.some((p) => p.id === id)) {
              photo.width = res.width;
              photo.height = res.height;
              photo.thumbUrl = res.thumbUrl;
            }
          }
        } catch (err) {
          console.warn('Thumb generation skipped for', photo.name, err);
        } finally {
          this.activeThumbJobs--;
          this.pumpThumbQueue();
        }
      })();
    }
  }

  // --- Instant Batch Queue Registration (500+ Photos Safe) ---

  async addFiles(files: FileList | File[]): Promise<void> {
    const valid = Array.from(files).filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(jpe?g|jfif|png|webp|bmp|gif|tiff?)$/i.test(f.name)
    );
    if (valid.length === 0) {
      this.showToast(
        'Please select an image file (JPEG, PNG, WebP, BMP, GIF, TIFF).',
        'error'
      );
      return;
    }

    // Register all files lazily in <5ms (zero upfront decode of 500 photos!)
    const lazyItems = valid.map((f) => createLazyPhotoFromFile(f));
    this.photos = [...this.photos, ...lazyItems];

    const first = lazyItems[0];
    this.activeId = first.id;
    this.editingCrop = false;
    this.fitMode = true;
    this.zoom = 1;

    this.isLoading = true;
    try {
      await this.ensurePreviewLoaded(first.id, false);
      this.scheduleNeighborPrefetch();
      this.showToast(
        lazyItems.length === 1
          ? `Loaded ${first.name}`
          : `Queued ${lazyItems.length} photos (lazy LRU active)`,
        'success'
      );
    } finally {
      this.isLoading = false;
    }
  }

  async addNativePaths(paths: string[]): Promise<void> {
    if (paths.length === 0) return;

    this.isLoading = true;
    try {
      // Parallel header-only registration in Rust (~50ms for 500 photos!)
      const items = await registerNativePaths(paths);
      if (items.length === 0) {
        this.showToast('Could not read any supported image files.', 'error');
        return;
      }

      this.photos = [...this.photos, ...items];
      const first = items[0];
      this.activeId = first.id;
      this.editingCrop = false;
      this.fitMode = true;
      this.zoom = 1;

      // Immediately decode photo #1 via raw RGBA IPC, then prefetch neighbors
      await this.ensurePreviewLoaded(first.id, false);
      this.scheduleNeighborPrefetch();

      this.showToast(
        items.length === 1
          ? `Loaded ${first.name}`
          : `Queued ${items.length} photos`,
        'success'
      );
    } catch (err) {
      console.error('Native registration failed:', err);
      this.showToast(`Failed to open images: ${String(err)}`, 'error');
    } finally {
      this.isLoading = false;
    }
  }

  openDialogOrFallback(fileInput?: HTMLInputElement | null): void {
    if (!isTauriRuntime()) {
      if (fileInput) {
        fileInput.value = '';
        fileInput.click();
      }
      return;
    }

    void (async () => {
      try {
        const paths = await openNativeFileDialog();
        if (paths && paths.length > 0) {
          await this.addNativePaths(paths);
        }
      } catch (err) {
        console.error('Native file dialog failed:', err);
        this.showToast(`Could not open native dialog: ${String(err)}`, 'error');
      }
    })();
  }

  async loadSamplePhotos(): Promise<void> {
    this.isLoading = true;
    try {
      const files = await generateSampleFiles();
      await this.addFiles(files);
    } finally {
      this.isLoading = false;
    }
  }

  selectPhoto(id: string): void {
    if (this.activeId === id) return;
    this.commitHistoryNow();
    this.activeId = id;
    this.editingCrop = false;
    this.fitMode = true;
    this.zoom = 1;

    void this.ensurePreviewLoaded(id, false).then(() => {
      if (this.activeId === id) {
        this.scheduleNeighborPrefetch();
      }
    });
  }

  selectNext(): void {
    if (this.photos.length <= 1) return;
    const idx = this.activeIndex;
    const nextIdx = (idx + 1) % this.photos.length;
    this.selectPhoto(this.photos[nextIdx].id);
  }

  selectPrev(): void {
    if (this.photos.length <= 1) return;
    const idx = this.activeIndex;
    const prevIdx = (idx - 1 + this.photos.length) % this.photos.length;
    this.selectPhoto(this.photos[prevIdx].id);
  }

  removePhoto(id: string): void {
    const idx = this.photos.findIndex((p) => p.id === id);
    if (idx === -1) return;
    const target = this.photos[idx];
    target.previewBitmap?.close();
    target.previewRgba = undefined;
    if (target.thumbUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.thumbUrl);
    }
    this.thumbRequested.delete(id);
    const lruIdx = this.previewLruOrder.indexOf(id);
    if (lruIdx !== -1) this.previewLruOrder.splice(lruIdx, 1);
    void releaseNativePhoto(target.id);

    const remaining = this.photos.filter((p) => p.id !== id);
    this.photos = remaining;

    if (this.activeId === id) {
      if (remaining.length === 0) {
        this.activeId = null;
        this.editingCrop = false;
        this.splitCompare = false;
      } else {
        const nextIdx = Math.min(idx, remaining.length - 1);
        const nextId = remaining[nextIdx].id;
        this.activeId = nextId;
        void this.ensurePreviewLoaded(nextId, false).then(() => {
          this.scheduleNeighborPrefetch();
        });
      }
    }
  }

  clearQueue(): void {
    for (const p of this.photos) {
      p.previewBitmap?.close();
      p.previewRgba = undefined;
      if (p.thumbUrl.startsWith('blob:')) {
        URL.revokeObjectURL(p.thumbUrl);
      }
    }
    this.previewLruOrder = [];
    this.thumbQueue = [];
    this.thumbRequested.clear();
    void clearNativePhotos();
    this.photos = [];
    this.activeId = null;
    this.editingCrop = false;
    this.splitCompare = false;
  }

  // --- Before / After Split Compare ---

  toggleSplitCompare(): void {
    if (!this.activePhoto) return;
    this.splitCompare = !this.splitCompare;
    if (this.splitCompare) {
      this.compareOriginal = false;
    }
  }

  setSplitPosition(pos: number): void {
    this.splitPosition = Math.max(0.04, Math.min(0.96, pos));
  }

  // --- History (Undo / Redo) ---

  private scheduleHistoryCommit(photo: PhotoItem): void {
    photo.dirty = true;
    this.hasPendingHistory = true;
    if (this.historyDebounce) clearTimeout(this.historyDebounce);
    this.historyDebounce = setTimeout(() => {
      this.historyDebounce = null;
      this.hasPendingHistory = false;
      this.pushHistorySnapshot(photo);
    }, 240);
  }

  private commitHistoryNow(): void {
    if (this.historyDebounce) {
      clearTimeout(this.historyDebounce);
      this.historyDebounce = null;
      this.hasPendingHistory = false;
      const p = this.activePhoto;
      if (p) this.pushHistorySnapshot(p);
    }
  }

  private pushHistorySnapshot(photo: PhotoItem): void {
    const snap = cloneEditState(photo.edits);
    const trimmed = photo.history.slice(0, photo.historyIndex + 1);
    trimmed.push(snap);
    if (trimmed.length > 60) trimmed.shift();
    photo.history = trimmed;
    photo.historyIndex = trimmed.length - 1;
  }

  undo(): void {
    const p = this.activePhoto;
    if (!p) return;
    this.commitHistoryNow();
    if (p.historyIndex <= 0) return;
    p.historyIndex -= 1;
    p.edits = cloneEditState(p.history[p.historyIndex]);
    p.dirty = p.historyIndex > 0;
  }

  redo(): void {
    const p = this.activePhoto;
    if (!p || p.historyIndex >= p.history.length - 1) return;
    p.historyIndex += 1;
    p.edits = cloneEditState(p.history[p.historyIndex]);
    p.dirty = true;
  }

  // --- Frame & Crop Mutations ---

  setFrameMode(mode: FrameMode): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.frame.mode = mode;

    if (mode === 'crop') {
      this.syncCropAspectFromFrame(p);
      this.autoFitCropToPreset(p);
      this.editingCrop = true;
    } else if (mode === 'pad-crop') {
      this.editingCrop = true;
    } else if (mode === 'pad') {
      this.editingCrop = false;
    }
    this.scheduleHistoryCommit(p);
  }

  setAspectPreset(preset: AspectPresetId): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.frame.aspectPreset = preset;
    p.edits.frame.aspectInverted = false;
    if (p.edits.frame.mode === 'crop') {
      this.syncCropAspectFromFrame(p);
      this.autoFitCropToPreset(p);
    }
    this.scheduleHistoryCommit(p);
  }

  toggleAspectOrientation(): void {
    const p = this.activePhoto;
    if (!p) return;
    if (
      p.edits.frame.aspectPreset === '1:1' ||
      p.edits.frame.aspectPreset === 'free'
    ) {
      return;
    }
    p.edits.frame.aspectInverted = !p.edits.frame.aspectInverted;
    if (p.edits.frame.mode === 'crop') {
      p.edits.geometry.cropAspectInverted = p.edits.frame.aspectInverted;
      this.autoFitCropToPreset(p);
    }
    this.scheduleHistoryCommit(p);
  }

  private syncCropAspectFromFrame(p: PhotoItem): void {
    const preset = p.edits.frame.aspectPreset;
    if (
      preset === 'free' ||
      preset === 'original' ||
      preset === '1:1' ||
      preset === '4:5' ||
      preset === '3:4' ||
      preset === '2:3' ||
      preset === '3:2' ||
      preset === '4:3' ||
      preset === '5:7' ||
      preset === '16:9' ||
      preset === '21:9' ||
      preset === 'custom'
    ) {
      p.edits.geometry.cropAspect = preset;
      p.edits.geometry.cropAspectInverted = p.edits.frame.aspectInverted;
      if (preset === 'custom') {
        p.edits.geometry.customCropW = p.edits.frame.customAspectW;
        p.edits.geometry.customCropH = p.edits.frame.customAspectH;
      }
    } else if (preset === '9:16') {
      p.edits.geometry.cropAspect = '16:9';
      p.edits.geometry.cropAspectInverted = !p.edits.frame.aspectInverted;
    } else {
      p.edits.geometry.cropAspect = 'free';
      p.edits.geometry.cropAspectInverted = false;
    }
  }

  setCustomFrameAspect(w: number, h: number): void {
    const p = this.activePhoto;
    if (!p) return;
    const cw = Math.max(0.1, Math.min(100, Number.isFinite(w) ? w : 5));
    const ch = Math.max(0.1, Math.min(100, Number.isFinite(h) ? h : 4));
    p.edits.frame.aspectPreset = 'custom';
    p.edits.frame.aspectInverted = false;
    p.edits.frame.customAspectW = cw;
    p.edits.frame.customAspectH = ch;
    if (p.edits.frame.mode === 'crop') {
      p.edits.geometry.cropAspect = 'custom';
      p.edits.geometry.cropAspectInverted = false;
      p.edits.geometry.customCropW = cw;
      p.edits.geometry.customCropH = ch;
      this.autoFitCropToPreset(p);
    }
    this.scheduleHistoryCommit(p);
  }

  setCropAspect(aspect: CropAspectId): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.geometry.cropAspect = aspect;
    p.edits.geometry.cropAspectInverted = false;
    if (aspect !== 'free') {
      this.autoFitCropToCropAspect(p);
    }
    this.editingCrop = true;
    this.scheduleHistoryCommit(p);
  }

  setCustomCropAspect(w: number, h: number): void {
    const p = this.activePhoto;
    if (!p) return;
    const cw = Math.max(0.1, Math.min(100, Number.isFinite(w) ? w : 5));
    const ch = Math.max(0.1, Math.min(100, Number.isFinite(h) ? h : 4));
    p.edits.geometry.cropAspect = 'custom';
    p.edits.geometry.cropAspectInverted = false;
    p.edits.geometry.customCropW = cw;
    p.edits.geometry.customCropH = ch;
    this.autoFitCropToCropAspect(p);
    this.editingCrop = true;
    this.scheduleHistoryCommit(p);
  }

  toggleCropAspectOrientation(): void {
    const p = this.activePhoto;
    if (!p) return;
    if (
      p.edits.geometry.cropAspect === 'free' ||
      p.edits.geometry.cropAspect === '1:1'
    ) {
      return;
    }
    p.edits.geometry.cropAspectInverted = !p.edits.geometry.cropAspectInverted;
    this.autoFitCropToCropAspect(p);
    this.editingCrop = true;
    this.scheduleHistoryCommit(p);
  }

  private autoFitCropToCropAspect(p: PhotoItem): void {
    const rot90 = p.edits.geometry.rotation90;
    const ow = rot90 === 90 || rot90 === 270 ? p.height : p.width;
    const oh = rot90 === 90 || rot90 === 270 ? p.width : p.height;
    const target = resolveCropAspect(
      p.edits.geometry.cropAspect,
      p.edits.geometry.cropAspectInverted,
      ow / Math.max(1, oh),
      p.edits.geometry.customCropW,
      p.edits.geometry.customCropH
    );
    if (target) {
      p.edits.geometry.crop = fitCropToAspect(ow, oh, target, p.edits.geometry.crop);
    }
  }

  private autoFitCropToPreset(p: PhotoItem): void {
    const rot90 = p.edits.geometry.rotation90;
    const ow = rot90 === 90 || rot90 === 270 ? p.height : p.width;
    const oh = rot90 === 90 || rot90 === 270 ? p.width : p.height;
    const target = resolvePresetAspect(
      p.edits.frame.aspectPreset,
      p.edits.frame.aspectInverted,
      ow / Math.max(1, oh),
      p.edits.frame.customAspectW,
      p.edits.frame.customAspectH
    );
    if (target) {
      p.edits.geometry.crop = fitCropToAspect(ow, oh, target, p.edits.geometry.crop);
    }
  }

  updateFrame<K extends keyof FrameSettings>(key: K, value: FrameSettings[K]): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.frame[key] = value;
    this.scheduleHistoryCommit(p);
  }

  rotate90(delta: 90 | -90): void {
    const p = this.activePhoto;
    if (!p) return;
    const next = ((p.edits.geometry.rotation90 + delta + 360) % 360) as
      | 0
      | 90
      | 180
      | 270;
    p.edits.geometry.rotation90 = next;
    if (p.edits.frame.mode === 'crop') {
      this.autoFitCropToPreset(p);
    }
    this.scheduleHistoryCommit(p);
  }

  toggleFlip(axis: 'h' | 'v'): void {
    const p = this.activePhoto;
    if (!p) return;
    if (axis === 'h') p.edits.geometry.flipH = !p.edits.geometry.flipH;
    else p.edits.geometry.flipV = !p.edits.geometry.flipV;
    this.scheduleHistoryCommit(p);
  }

  setStraighten(deg: number): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.geometry.straighten = Math.max(-45, Math.min(45, deg));
    this.scheduleHistoryCommit(p);
  }

  setCropRect(crop: CropRect): void {
    const p = this.activePhoto;
    if (!p) return;
    const width = Math.max(0.05, Math.min(1, crop.width));
    const height = Math.max(0.05, Math.min(1, crop.height));
    const x = Math.max(0, Math.min(1 - width, crop.x));
    const y = Math.max(0, Math.min(1 - height, crop.y));
    p.edits.geometry.crop = { x, y, width, height };
    this.scheduleHistoryCommit(p);
  }

  resetCrop(): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.geometry.crop = { x: 0, y: 0, width: 1, height: 1 };
    p.edits.geometry.cropAspect = 'free';
    p.edits.geometry.cropAspectInverted = false;
    p.edits.geometry.straighten = 0;
    this.scheduleHistoryCommit(p);
  }

  resetFrameAndGeometry(): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.frame = createDefaultFrame();
    p.edits.geometry = createDefaultGeometry();
    this.editingCrop = false;
    this.scheduleHistoryCommit(p);
  }

  // --- Color Adjustments ---

  updateAdjustment<K extends keyof ColorAdjustments>(
    key: K,
    value: ColorAdjustments[K]
  ): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.adjustments[key] = value;
    this.scheduleHistoryCommit(p);
  }

  applyColorPreset(presetId: string): void {
    const p = this.activePhoto;
    if (!p) return;
    const preset = COLOR_STYLE_PRESETS.find((c) => c.id === presetId);
    if (!preset) return;
    p.edits.adjustments = {
      ...createDefaultAdjustments(),
      ...preset.adjustments,
    };
    this.scheduleHistoryCommit(p);
  }

  resetAdjustments(): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits.adjustments = createDefaultAdjustments();
    this.scheduleHistoryCommit(p);
  }

  resetAll(): void {
    const p = this.activePhoto;
    if (!p) return;
    p.edits = createDefaultEditState();
    this.editingCrop = false;
    this.scheduleHistoryCommit(p);
  }

  // --- Batch Helpers (Copy/Paste & Apply to Queue) ---

  copyEdits(): void {
    const p = this.activePhoto;
    if (!p) return;
    this.copiedEdits = cloneEditState(p.edits);
    this.showToast('Copied frame & color edits', 'info');
  }

  pasteEdits(): void {
    const p = this.activePhoto;
    if (!p || !this.copiedEdits) return;
    p.edits = {
      frame: { ...this.copiedEdits.frame },
      adjustments: { ...this.copiedEdits.adjustments },
      geometry: { ...p.edits.geometry },
    };
    this.scheduleHistoryCommit(p);
    this.showToast('Pasted edits to current photo', 'success');
  }

  applyFrameToAll(): void {
    const active = this.activePhoto;
    if (!active || this.photos.length <= 1) return;
    for (const p of this.photos) {
      if (p.id === active.id) continue;
      p.edits.frame = { ...active.edits.frame };
      if (p.edits.frame.mode === 'crop') {
        this.autoFitCropToPreset(p);
      }
      this.pushHistorySnapshot(p);
      p.dirty = true;
    }
    this.showToast(
      `Applied IG frame settings to all ${this.photos.length} photos`,
      'success'
    );
  }

  applyAllEditsToAll(): void {
    const active = this.activePhoto;
    if (!active || this.photos.length <= 1) return;
    for (const p of this.photos) {
      if (p.id === active.id) continue;
      p.edits.frame = { ...active.edits.frame };
      p.edits.adjustments = { ...active.edits.adjustments };
      if (p.edits.frame.mode === 'crop') {
        this.autoFitCropToPreset(p);
      }
      this.pushHistorySnapshot(p);
      p.dirty = true;
    }
    this.showToast(
      `Applied frame & color edits to all ${this.photos.length} photos`,
      'success'
    );
  }

  // --- Export ---

  async exportCurrent(): Promise<void> {
    const p = this.activePhoto;
    if (!p || this.isExporting) return;
    this.isExporting = true;
    try {
      const res = await exportSinglePhoto(p, this.exportSettings);
      p.exported = true;
      this.showToast(
        `Exported ${res.width}×${res.height} in ${res.elapsedMs}ms`,
        'success'
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'EXPORT_CANCELLED') {
        return;
      }
      console.error(err);
      this.showToast('Export failed. See console for details.', 'error');
    } finally {
      this.isExporting = false;
    }
  }

  async exportAll(): Promise<void> {
    if (this.photos.length === 0 || this.isExporting) return;
    this.isExporting = true;
    this.exportProgress = { current: 0, total: this.photos.length };
    try {
      const dir = await pickExportDirectory();
      if (dir === null && isTauriRuntime()) {
        return;
      }

      let totalMs = 0;
      for (let i = 0; i < this.photos.length; i++) {
        const p = this.photos[i];
        this.exportProgress = { current: i + 1, total: this.photos.length };
        const res = await exportSinglePhoto(
          p,
          this.exportSettings,
          dir ?? undefined
        );
        p.exported = true;
        totalMs += res.elapsedMs;
        if (!isTauriRuntime() && i + 1 < this.photos.length) {
          await new Promise((r) => setTimeout(r, 140));
        }
      }
      this.showToast(
        `Exported ${this.photos.length} photos in ${(totalMs / 1000).toFixed(2)}s`,
        'success'
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'EXPORT_CANCELLED') return;
      console.error(err);
      this.showToast('Batch export encountered an error.', 'error');
    } finally {
      this.isExporting = false;
      this.exportProgress = null;
    }
  }
}

export const editor = new EditorStore();
