<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    ArrowLeftRight,
    Check,
    ImagePlus,
    Loader2,
    RotateCcw,
    Sparkles,
    Upload,
  } from 'lucide-svelte';
  import { editor } from '../lib/editorStore.svelte';
  import {
    CROP_ASPECT_PRESETS,
    computeOutputLayout,
    resolveCropAspect,
  } from '../lib/presets';
  import { PixyWebGLRenderer } from '../lib/webglRenderer';
  import type { CropRect } from '../lib/types';
  import FramedPreviewPip from './FramedPreviewPip.svelte';

  interface Props {
    onOpenFiles: () => void;
  }

  let { onOpenFiles }: Props = $props();

  let stageEl = $state<HTMLElement | null>(null);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let renderer: PixyWebGLRenderer | null = null;
  let rendererCanvas: HTMLCanvasElement | null = null;
  let uploadedPhotoId: string | null = null;
  let rafId: number | null = null;

  let stageWidth = $state(800);
  let stageHeight = $state(600);
  let panX = $state(0);
  let panY = $state(0);
  let isPanning = $state(false);
  let panStart = { x: 0, y: 0, panX: 0, panY: 0 };

  // Crop interaction state
  type CropHandle =
    | 'move'
    | 'nw'
    | 'ne'
    | 'sw'
    | 'se'
    | 'n'
    | 's'
    | 'e'
    | 'w'
    | null;
  let activeHandle = $state<CropHandle>(null);
  let cropDragStart = {
    clientX: 0,
    clientY: 0,
    crop: { x: 0, y: 0, width: 1, height: 1 } as CropRect,
  };

  const photo = $derived(editor.activePhoto);
  const layout = $derived(
    photo
      ? computeOutputLayout(
          photo.width,
          photo.height,
          photo.edits,
          editor.exportSettings.resolutionPreset
        )
      : null
  );

  // Display dimensions of canvas in CSS pixels inside stage
  const displayMetrics = $derived.by(() => {
    if (!photo || !layout) return { cssW: 0, cssH: 0 };
    const padding = 44;
    const availW = Math.max(120, stageWidth - padding * 2);
    const availH = Math.max(120, stageHeight - padding * 2);

    const aspect = editor.editingCrop
      ? layout.orientedWidth / Math.max(1, layout.orientedHeight)
      : layout.canvasAspect;

    let baseW = availW;
    let baseH = availW / aspect;
    if (baseH > availH) {
      baseH = availH;
      baseW = availH * aspect;
    }

    const scale = editor.fitMode ? 1 : editor.zoom;
    return {
      cssW: Math.max(1, Math.round(baseW * scale)),
      cssH: Math.max(1, Math.round(baseH * scale)),
    };
  });

  function scheduleRender() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      renderFrame();
    });
  }

  function renderFrame() {
    if (!canvasEl || !photo || !photo.previewBitmap) return;
    if (!renderer || rendererCanvas !== canvasEl) {
      renderer?.dispose();
      renderer = null;
      rendererCanvas = null;
      uploadedPhotoId = null;
      try {
        renderer = new PixyWebGLRenderer(canvasEl);
        rendererCanvas = canvasEl;
      } catch (err) {
        console.error(err);
        return;
      }
    }

    if (uploadedPhotoId !== photo.id) {
      renderer.uploadImage(photo.previewBitmap);
      uploadedPhotoId = photo.id;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(displayMetrics.cssW * dpr));
    const targetH = Math.max(1, Math.round(displayMetrics.cssH * dpr));

    renderer.render({
      edits: photo.edits,
      palette: photo.palette,
      resolutionPreset: editor.exportSettings.resolutionPreset,
      bypassAdjustments: editor.compareOriginal,
      cropEditMode: editor.editingCrop,
      canvasWidth: targetW,
      canvasHeight: targetH,
    });
  }

  // Re-render whenever active photo, edits, compare toggle, crop mode, or size changes
  $effect(() => {
    if (!photo) {
      renderer?.dispose();
      renderer = null;
      rendererCanvas = null;
      uploadedPhotoId = null;
      return;
    }
    // Track reactive dependencies cleanly
    const _edits = photo.edits;
    const _frame = _edits.frame;
    const _geo = _edits.geometry;
    const _crop = _geo.crop;
    const _adj = _edits.adjustments;
    void [
      photo.id,
      _frame.mode,
      _frame.aspectPreset,
      _frame.aspectInverted,
      _frame.paddingPercent,
      _frame.fillType,
      _frame.solidColor,
      _frame.autoColorMode,
      _frame.blurRadius,
      _frame.blurBrightness,
      _frame.blurSaturation,
      _frame.cornerRadius,
      _frame.shadowOpacity,
      _frame.innerBorderWidth,
      _frame.innerBorderColor,
      _geo.rotation90,
      _geo.straighten,
      _geo.flipH,
      _geo.flipV,
      _crop.x,
      _crop.y,
      _crop.width,
      _crop.height,
      _adj.exposure,
      _adj.contrast,
      _adj.highlights,
      _adj.shadows,
      _adj.warmth,
      _adj.tint,
      _adj.saturation,
      _adj.vibrance,
      _adj.sharpen,
      _adj.vignette,
      editor.compareOriginal,
      editor.editingCrop,
      displayMetrics.cssW,
      displayMetrics.cssH,
    ];
    scheduleRender();
  });

  // Reset pan when returning to fit mode or switching photos
  $effect(() => {
    void [editor.fitMode, editor.activeId, editor.editingCrop];
    if (editor.fitMode || editor.editingCrop) {
      panX = 0;
      panY = 0;
    }
  });

  onMount(() => {
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        stageWidth = entry.contentRect.width;
        stageHeight = entry.contentRect.height;
      }
    });
    if (stageEl) ro.observe(stageEl);

    return () => {
      ro.disconnect();
    };
  });

  onDestroy(() => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    window.removeEventListener('pointermove', handleCropDragMove);
    window.removeEventListener('pointerup', stopCropDrag);
    window.removeEventListener('pointercancel', stopCropDrag);
    renderer?.dispose();
    renderer = null;
    rendererCanvas = null;
  });

  // --- Zoom & Pan handlers ---

  function handleWheel(e: WheelEvent) {
    if (!photo || editor.editingCrop) return;
    if (e.ctrlKey || e.metaKey || !editor.fitMode) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const next = Math.max(0.25, Math.min(5, editor.zoom * factor));
      editor.fitMode = false;
      editor.zoom = next;
    }
  }

  function handleStagePointerDown(e: PointerEvent) {
    if (!photo || editor.editingCrop || editor.fitMode) return;
    if (e.button !== 0) return;
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY, panX, panY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handleStagePointerMove(e: PointerEvent) {
    if (activeHandle) {
      handleCropDragMove(e);
      return;
    }
    if (!isPanning) return;
    panX = panStart.panX + (e.clientX - panStart.x);
    panY = panStart.panY + (e.clientY - panStart.y);
  }

  function handleStagePointerUp() {
    isPanning = false;
    activeHandle = null;
  }

  // --- Interactive Crop Box Dragging ---

  function startCropDrag(handle: CropHandle, e: PointerEvent) {
    if (!photo) return;
    e.stopPropagation();
    activeHandle = handle;
    cropDragStart = {
      clientX: e.clientX,
      clientY: e.clientY,
      crop: { ...photo.edits.geometry.crop },
    };
    window.addEventListener('pointermove', handleCropDragMove);
    window.addEventListener('pointerup', stopCropDrag, { once: true });
    window.addEventListener('pointercancel', stopCropDrag, { once: true });
  }

  function stopCropDrag() {
    activeHandle = null;
    window.removeEventListener('pointermove', handleCropDragMove);
    window.removeEventListener('pointerup', stopCropDrag);
    window.removeEventListener('pointercancel', stopCropDrag);
  }

  function applyCropDelta(
    handle: Exclude<CropHandle, null>,
    orig: CropRect,
    dx: number,
    dy: number
  ) {
    if (!photo || !layout) return;
    const minSize = 0.08;

    // Lock aspect ratio to the user's chosen Crop Ratio preset (null when 'free')
    const orientedAspect =
      layout.orientedWidth / Math.max(1, layout.orientedHeight);
    const lockedAspect = resolveCropAspect(
      photo.edits.geometry.cropAspect,
      photo.edits.geometry.cropAspectInverted,
      orientedAspect
    );

    let { x, y, width, height } = orig;

    if (handle === 'move') {
      x = Math.max(0, Math.min(1 - width, orig.x + dx));
      y = Math.max(0, Math.min(1 - height, orig.y + dy));
      editor.setCropRect({ x, y, width, height });
      return;
    }

    let left = orig.x;
    let top = orig.y;
    let right = orig.x + orig.width;
    let bottom = orig.y + orig.height;

    if (handle.includes('w')) left = Math.max(0, Math.min(right - minSize, orig.x + dx));
    if (handle.includes('e')) right = Math.min(1, Math.max(left + minSize, orig.x + orig.width + dx));
    if (handle.includes('n')) top = Math.max(0, Math.min(bottom - minSize, orig.y + dy));
    if (handle.includes('s')) bottom = Math.min(1, Math.max(top + minSize, orig.y + orig.height + dy));

    width = right - left;
    height = bottom - top;

    if (lockedAspect) {
      // Normalized crop ratio: (width * orientedW) / (height * orientedH) = lockedAspect
      // => width / height = lockedAspect / orientedAspect
      const normRatio = lockedAspect / orientedAspect;
      if (handle === 'n' || handle === 's') {
        width = height * normRatio;
        const cx = orig.x + orig.width / 2;
        left = cx - width / 2;
      } else {
        height = width / normRatio;
        if (handle.includes('n')) {
          top = bottom - height;
        }
      }

      // Clamp to image bounds while preserving aspect ratio
      if (left < 0) left = 0;
      if (top < 0) top = 0;
      if (left + width > 1) {
        width = 1 - left;
        height = width / normRatio;
      }
      if (top + height > 1) {
        height = 1 - top;
        width = height * normRatio;
      }
      if (handle.includes('w')) left = Math.max(0, right - width);
      if (handle.includes('n')) top = Math.max(0, bottom - height);
    }

    editor.setCropRect({
      x: Math.max(0, Math.min(1 - minSize, left)),
      y: Math.max(0, Math.min(1 - minSize, top)),
      width: Math.max(minSize, Math.min(1, width)),
      height: Math.max(minSize, Math.min(1, height)),
    });
  }

  function handleCropDragMove(e: PointerEvent) {
    if (!activeHandle || !photo || !layout || displayMetrics.cssW <= 0) return;

    const dx = (e.clientX - cropDragStart.clientX) / displayMetrics.cssW;
    const dy = (e.clientY - cropDragStart.clientY) / displayMetrics.cssH;
    applyCropDelta(activeHandle, cropDragStart.crop, dx, dy);
  }

  function handleCropKeyDown(
    handle: Exclude<CropHandle, null>,
    e: KeyboardEvent
  ) {
    if (!photo) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    applyCropDelta(handle, { ...photo.edits.geometry.crop }, dx, dy);
  }
</script>

<main
  id="main-canvas"
  tabindex="-1"
  bind:this={stageEl}
  class="relative flex-1 flex items-center justify-center overflow-hidden bg-[#0e0e10] focus:outline-none"
  onwheel={handleWheel}
  onpointerdown={handleStagePointerDown}
  onpointermove={handleStagePointerMove}
  onpointerup={handleStagePointerUp}
>
  {#if !photo}
    <!-- Clean Apple-style Empty Drop Zone -->
    <div
      class="flex flex-col items-center justify-center max-w-[400px] mx-6 px-9 py-10 rounded-2xl border border-white/[0.08] bg-[#161618] text-center shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
    >
      <div
        class="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center mb-5 text-[#e5e5ea]"
        aria-hidden="true"
      >
        <ImagePlus class="w-6 h-6" aria-hidden="true" />
      </div>
      <h2 class="text-[17px] font-semibold tracking-[-0.015em] text-[#f5f5f7] text-balance">
        Drop Photos to Frame &amp; Edit
      </h2>
      <p class="mt-2 text-[13px] text-[#98989d] leading-relaxed text-pretty">
        Drop one or multiple photos to frame for Instagram, crop, and adjust colors with real-time GPU rendering.
      </p>

      <div class="mt-6 flex items-center gap-2.5">
        <button
          type="button"
          onclick={onOpenFiles}
          class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0a84ff] hover:bg-[#2997ff] text-white font-medium text-[13px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Upload class="w-4 h-4" aria-hidden="true" />
          Open Photos
        </button>

        <button
          type="button"
          onclick={() => editor.loadSamplePhotos()}
          class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[#f5f5f7] font-medium text-[13px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        >
          <Sparkles class="w-3.5 h-3.5 text-[#98989d]" aria-hidden="true" />
          Try Sample Set
        </button>
      </div>

      <div
        class="mt-6 flex items-center gap-3 text-[11px] text-[#8e8e93] font-mono tabular-nums"
      >
        <span>4:5 · 3:4 · 1:1 · 9:16</span>
        <span aria-hidden="true">·</span>
        <span><span translate="no">WebGL2</span></span>
        <span aria-hidden="true">·</span>
        <span><span translate="no">Rust</span> Export</span>
      </div>
    </div>
  {:else}
    <!-- Active GPU Canvas Wrapper -->
    <div
      class="relative"
      style="
        width: {displayMetrics.cssW}px;
        height: {displayMetrics.cssH}px;
        transform: translate3d({panX}px, {panY}px, 0);
        cursor: {editor.editingCrop ? 'default' : editor.fitMode ? 'default' : isPanning ? 'grabbing' : 'grab'};
      "
    >
      <canvas
        bind:this={canvasEl}
        aria-label="Preview of {photo.name}"
        class="block w-full h-full rounded-[2px] shadow-[0_24px_70px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.08]"
      ></canvas>

      <!-- Interactive Crop Overlay -->
      {#if editor.editingCrop && layout}
        {@const crop = photo.edits.geometry.crop}
        <div class="absolute inset-0 pointer-events-none">
          <div
            class="absolute border-[1.5px] border-white shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
            style="
              left: {crop.x * 100}%;
              top: {crop.y * 100}%;
              width: {crop.width * 100}%;
              height: {crop.height * 100}%;
            "
          >
            <!-- Move crop frame (sibling button, no nested buttons) -->
            <button
              type="button"
              aria-label="Move crop frame (use arrow keys or drag)"
              class="absolute inset-0 w-full h-full pointer-events-auto cursor-move touch-none bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('move', e)}
              onkeydown={(e) => handleCropKeyDown('move', e)}
            ></button>

            <!-- Rule of thirds grid -->
            <div class="absolute inset-0 pointer-events-none" aria-hidden="true">
              <div class="absolute top-1/3 inset-x-0 h-px bg-white/30"></div>
              <div class="absolute top-2/3 inset-x-0 h-px bg-white/30"></div>
              <div class="absolute left-1/3 inset-y-0 w-px bg-white/30"></div>
              <div class="absolute left-2/3 inset-y-0 w-px bg-white/30"></div>
            </div>

            <!-- Corner handles -->
            <button
              type="button"
              aria-label="Resize crop from top-left corner"
              class="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 pointer-events-auto touch-none bg-white border border-black/60 rounded-[3px] cursor-nwse-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('nw', e)}
              onkeydown={(e) => handleCropKeyDown('nw', e)}
            ></button>
            <button
              type="button"
              aria-label="Resize crop from top-right corner"
              class="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 pointer-events-auto touch-none bg-white border border-black/60 rounded-[3px] cursor-nesw-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('ne', e)}
              onkeydown={(e) => handleCropKeyDown('ne', e)}
            ></button>
            <button
              type="button"
              aria-label="Resize crop from bottom-left corner"
              class="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 pointer-events-auto touch-none bg-white border border-black/60 rounded-[3px] cursor-nesw-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('sw', e)}
              onkeydown={(e) => handleCropKeyDown('sw', e)}
            ></button>
            <button
              type="button"
              aria-label="Resize crop from bottom-right corner"
              class="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 pointer-events-auto touch-none bg-white border border-black/60 rounded-[3px] cursor-nwse-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('se', e)}
              onkeydown={(e) => handleCropKeyDown('se', e)}
            ></button>

            <!-- Edge mid handles -->
            <button
              type="button"
              aria-label="Resize crop top edge"
              class="absolute -top-1 left-1/2 -translate-x-1/2 w-6 h-2 pointer-events-auto touch-none bg-white/95 rounded-full cursor-ns-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('n', e)}
              onkeydown={(e) => handleCropKeyDown('n', e)}
            ></button>
            <button
              type="button"
              aria-label="Resize crop bottom edge"
              class="absolute -bottom-1 left-1/2 -translate-x-1/2 w-6 h-2 pointer-events-auto touch-none bg-white/95 rounded-full cursor-ns-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('s', e)}
              onkeydown={(e) => handleCropKeyDown('s', e)}
            ></button>
            <button
              type="button"
              aria-label="Resize crop left edge"
              class="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-6 pointer-events-auto touch-none bg-white/95 rounded-full cursor-ew-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('w', e)}
              onkeydown={(e) => handleCropKeyDown('w', e)}
            ></button>
            <button
              type="button"
              aria-label="Resize crop right edge"
              class="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-6 pointer-events-auto touch-none bg-white/95 rounded-full cursor-ew-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              onpointerdown={(e) => startCropDrag('e', e)}
              onkeydown={(e) => handleCropKeyDown('e', e)}
            ></button>

            <!-- Crop dimension badge -->
            <div
              class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[10px] font-mono tabular-nums text-white/95 pointer-events-none"
            >
              {layout.croppedWidth} × {layout.croppedHeight}
            </div>
          </div>
        </div>
      {/if}
    </div>

    <!-- Floating Crop Toolbar with Quick Fixed / Freeform Ratio Presets -->
    {#if editor.editingCrop}
      {@const activeCropAspect = photo.edits.geometry.cropAspect}
      <div
        class="absolute bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#1c1c1e]/95 border border-white/[0.12] shadow-[0_12px_32px_rgba(0,0,0,0.5)] backdrop-blur-xl z-20 max-w-[calc(100%-24px)]"
      >
        <div
          class="flex items-center gap-0.5 bg-black/35 rounded-full p-0.5 ring-1 ring-inset ring-white/[0.06]"
          role="group"
          aria-label="Crop aspect ratio"
        >
          {#each CROP_ASPECT_PRESETS.filter((p) => ['free', 'original', '1:1', '4:5', '2:3', '16:9'].includes(p.id)) as cp}
            {@const isSelected = activeCropAspect === cp.id}
            <button
              type="button"
              aria-pressed={isSelected}
              onclick={() => editor.setCropAspect(cp.id)}
              class="px-2 py-1 rounded-full text-[11px] font-medium font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {isSelected
                ? 'bg-[#2c2c2e] text-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
                : 'text-[#98989d] hover:text-white'}"
            >
              {cp.label}
            </button>
          {/each}
        </div>

        <button
          type="button"
          disabled={activeCropAspect === 'free' || activeCropAspect === '1:1'}
          onclick={() => editor.toggleCropAspectOrientation()}
          aria-label="Flip crop orientation"
          title="Flip crop orientation (portrait / landscape)"
          class="p-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[#d1d1d6] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        >
          <ArrowLeftRight class="w-3 h-3" aria-hidden="true" />
        </button>

        <div class="h-4 w-px bg-white/[0.1]" aria-hidden="true"></div>

        <button
          type="button"
          onclick={() => editor.resetCrop()}
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.08] hover:bg-white/[0.14] text-[#f5f5f7] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        >
          <RotateCcw class="w-3 h-3" aria-hidden="true" />
          Reset
        </button>
        <button
          type="button"
          onclick={() => (editor.editingCrop = false)}
          class="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-medium bg-[#0a84ff] hover:bg-[#2997ff] text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Check class="w-3.5 h-3.5" aria-hidden="true" />
          Done
        </button>
      </div>
    {/if}

    <!-- Compare Original badge -->
    {#if editor.compareOriginal}
      <div
        role="status"
        aria-live="polite"
        class="absolute top-4 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-full bg-[#1c1c1e]/95 border border-white/[0.14] text-[#f5f5f7] font-medium text-[11.5px] shadow-lg backdrop-blur-xl z-20"
      >
        Original — Release \ to return
      </div>
    {/if}

    <!-- Subtle Bottom-Left Output HUD -->
    {#if layout}
      <div
        class="absolute bottom-3.5 left-3.5 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#161618]/85 border border-white/[0.08] backdrop-blur-md text-[11px] font-mono tabular-nums text-[#98989d] pointer-events-none"
      >
        <span>{photo.width}×{photo.height}</span>
        <span class="text-white/25" aria-hidden="true">→</span>
        <span class="text-[#f5f5f7]">
          {layout.canvasWidth}×{layout.canvasHeight}
        </span>
        <span class="text-[#64b5ff]">
          {photo.edits.frame.aspectPreset}{photo.edits.frame.aspectInverted
            ? ' ↻'
            : ''}
        </span>
      </div>
    {/if}

    <!-- Live After Crop + Pad Mini Preview + Click-to-Expand Popup -->
    <FramedPreviewPip />
  {/if}

  <!-- Subtle Loading Pill when decoding photos -->
  {#if editor.isLoading}
    <div
      role="status"
      aria-live="polite"
      class="absolute top-4 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#1c1c1e]/95 border border-white/[0.12] text-[12px] font-medium text-[#f5f5f7] shadow-xl backdrop-blur-xl z-30"
    >
      <Loader2 class="w-3.5 h-3.5 animate-spin text-[#0a84ff]" aria-hidden="true" />
      <span>Loading photo…</span>
    </div>
  {/if}

  <!-- Full-window Drag Overlay -->
  {#if editor.isDraggingFiles}
    <div
      role="status"
      aria-live="polite"
      class="absolute inset-4 rounded-2xl border-2 border-dashed border-[#0a84ff] bg-[#0a84ff]/10 backdrop-blur-xs flex flex-col items-center justify-center z-40 pointer-events-none"
    >
      <Upload class="w-9 h-9 text-[#0a84ff] mb-2" aria-hidden="true" />
      <p class="text-[14px] font-medium text-white">
        Drop photos to open
      </p>
    </div>
  {/if}
</main>
