import {
  exportSinglePhoto,
  generateSampleFiles,
  isTauriRuntime,
  loadPhotoFromFile,
  loadPhotoFromNativePath,
  openNativeFileDialog,
  pickExportDirectory,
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

class EditorStore {
  photos = $state<PhotoItem[]>([]);
  activeId = $state<string | null>(null);
  activeTab = $state<InspectorTab>('frame');
  exportSettings = $state<ExportSettings>(createDefaultExportSettings());

  // Viewport interaction states
  zoom = $state<number>(1);
  fitMode = $state<boolean>(true);
  compareOriginal = $state<boolean>(false);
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

  async addFiles(files: FileList | File[]): Promise<void> {
    const valid = Array.from(files).filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(jpe?g|jfif|png|webp|bmp|gif|tiff?)$/i.test(f.name)
    );
    if (valid.length === 0) {
      this.showToast('Please select an image file (JPEG, PNG, WebP, BMP, GIF, TIFF).', 'error');
      return;
    }

    this.isLoading = true;
    let loadedCount = 0;
    let failedCount = 0;
    let firstLoadedName = '';
    try {
      for (const file of valid) {
        try {
          const item = await loadPhotoFromFile(file);
          this.photos = [...this.photos, item];
          loadedCount++;
          if (loadedCount === 1) {
            firstLoadedName = item.name;
            this.activeId = item.id;
            this.editingCrop = false;
            this.fitMode = true;
            this.zoom = 1;
          }
        } catch (err) {
          failedCount++;
          console.error('Failed to decode', file.name, err);
        }
      }
      if (loadedCount > 0) {
        const suffix = failedCount > 0 ? ` (${failedCount} failed)` : '';
        this.showToast(
          loadedCount === 1
            ? `Loaded ${firstLoadedName}${suffix}`
            : `Added ${loadedCount} photos to queue${suffix}`,
          'success'
        );
      } else if (failedCount > 0) {
        this.showToast(
          `Could not decode ${failedCount} image${failedCount > 1 ? 's' : ''}. Try JPEG, PNG, or WebP.`,
          'error'
        );
      }
    } finally {
      this.isLoading = false;
    }
  }

  async addNativePaths(paths: string[]): Promise<void> {
    if (paths.length === 0) return;

    this.isLoading = true;
    let loadedCount = 0;
    let firstLoadedName = '';
    let firstError = '';
    try {
      for (const p of paths) {
        try {
          const item = await loadPhotoFromNativePath(p);
          this.photos = [...this.photos, item];
          loadedCount++;
          if (loadedCount === 1) {
            firstLoadedName = item.name;
            this.activeId = item.id;
            this.editingCrop = false;
            this.fitMode = true;
            this.zoom = 1;
          }
        } catch (err) {
          if (!firstError) firstError = String(err);
          console.error('Native load failed for', p, err);
        }
      }
      if (loadedCount > 0) {
        this.showToast(
          loadedCount === 1
            ? `Loaded ${firstLoadedName}`
            : `Added ${loadedCount} photos to queue`,
          'success'
        );
      } else if (firstError) {
        this.showToast(`Failed to open image: ${firstError}`, 'error');
      }
    } finally {
      this.isLoading = false;
    }
  }

  openDialogOrFallback(fileInput?: HTMLInputElement | null): void {
    // In browser mode, invoke fileInput.click() SYNCHRONOUSLY inside the user click gesture
    // so Chromium/Edge/Safari never block the file picker due to lost user activation.
    if (!isTauriRuntime()) {
      if (fileInput) {
        fileInput.value = '';
        fileInput.click();
      }
      return;
    }

    // In Tauri desktop mode, use the native OS file dialog (never double-prompt on cancel).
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
    void releaseNativePhoto(target.id);

    const remaining = this.photos.filter((p) => p.id !== id);
    this.photos = remaining;

    if (this.activeId === id) {
      if (remaining.length === 0) {
        this.activeId = null;
        this.editingCrop = false;
      } else {
        const nextIdx = Math.min(idx, remaining.length - 1);
        this.activeId = remaining[nextIdx].id;
      }
    }
  }

  clearQueue(): void {
    for (const p of this.photos) {
      p.previewBitmap?.close();
      void releaseNativePhoto(p.id);
    }
    this.photos = [];
    this.activeId = null;
    this.editingCrop = false;
  }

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

    // Auto-fit crop rect to the chosen IG ratio when entering Crop mode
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
    if (p.edits.frame.aspectPreset === '1:1' || p.edits.frame.aspectPreset === 'free') {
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
      preset === '3:4'
    ) {
      p.edits.geometry.cropAspect = preset;
      p.edits.geometry.cropAspectInverted = p.edits.frame.aspectInverted;
    } else if (preset === '9:16') {
      p.edits.geometry.cropAspect = '16:9';
      p.edits.geometry.cropAspectInverted = !p.edits.frame.aspectInverted;
    } else {
      p.edits.geometry.cropAspect = 'free';
      p.edits.geometry.cropAspectInverted = false;
    }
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
      ow / Math.max(1, oh)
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
      ow / Math.max(1, oh)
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
      geometry: { ...p.edits.geometry }, // Keep each photo's own rotation/crop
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
      // In Tauri, cancelling folder picker aborts batch export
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
