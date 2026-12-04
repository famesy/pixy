<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Download, Loader2, Maximize2, X } from 'lucide-svelte';
  import { editor } from '../lib/editorStore.svelte';
  import { computeOutputLayout, formatRatioLabel } from '../lib/presets';
  import { PixyWebGLRenderer } from '../lib/webglRenderer';

  let pipCanvasEl = $state<HTMLCanvasElement | null>(null);
  let modalCanvasEl = $state<HTMLCanvasElement | null>(null);
  let triggerBtnEl = $state<HTMLButtonElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);

  let popupOpen = $state(false);

  let pipRenderer: PixyWebGLRenderer | null = null;
  let pipRendererCanvas: HTMLCanvasElement | null = null;
  let pipUploadedKey: string | null = null;
  let pipRafId: number | null = null;

  let modalRenderer: PixyWebGLRenderer | null = null;
  let modalRendererCanvas: HTMLCanvasElement | null = null;
  let modalUploadedKey: string | null = null;
  let modalRafId: number | null = null;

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

  const showPip = $derived(
    !!photo &&
      (photo.edits.frame.mode === 'pad-crop' ||
        (editor.editingCrop && photo.edits.frame.mode === 'pad'))
  );

  // Compact PiP dimensions locked to target IG aspect ratio (max 124px box)
  const pipDims = $derived.by(() => {
    if (!layout) return { w: 96, h: 120 };
    const maxW = 128;
    const maxH = 128;
    const aspect = layout.canvasAspect;
    let w = maxW;
    let h = maxW / aspect;
    if (h > maxH) {
      h = maxH;
      w = maxH * aspect;
    }
    return { w: Math.max(36, Math.round(w)), h: Math.max(36, Math.round(h)) };
  });

  // Large crisp modal dimensions locked to target IG aspect ratio
  const modalDims = $derived.by(() => {
    if (!layout) return { w: 480, h: 600 };
    const maxW = Math.min(760, Math.round(window.innerWidth * 0.78));
    const maxH = Math.min(760, Math.round(window.innerHeight * 0.72));
    const aspect = layout.canvasAspect;
    let w = maxW;
    let h = maxW / aspect;
    if (h > maxH) {
      h = maxH;
      w = maxH * aspect;
    }
    return { w: Math.max(160, Math.round(w)), h: Math.max(160, Math.round(h)) };
  });

  function renderPipFrame() {
    if (!pipCanvasEl || !photo || !showPip) return;
    if (!photo.previewRgba && !photo.previewBitmap) return;
    if (!pipRenderer || pipRendererCanvas !== pipCanvasEl) {
      pipRenderer?.dispose();
      pipRenderer = null;
      pipRendererCanvas = null;
      pipUploadedKey = null;
      try {
        pipRenderer = new PixyWebGLRenderer(pipCanvasEl);
        pipRendererCanvas = pipCanvasEl;
      } catch (err) {
        console.error('PiP WebGL2 init error:', err);
        return;
      }
    }

    const nextKey = `${photo.id}:${photo.previewVersion}`;
    if (pipUploadedKey !== nextKey) {
      if (photo.previewRgba && photo.previewWidth > 0 && photo.previewHeight > 0) {
        pipRenderer.uploadRgba(photo.previewRgba, photo.previewWidth, photo.previewHeight);
        pipUploadedKey = nextKey;
      } else if (photo.previewBitmap) {
        pipRenderer.uploadImage(photo.previewBitmap);
        pipUploadedKey = nextKey;
      } else {
        return;
      }
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    pipRenderer.render({
      edits: photo.edits,
      palette: photo.palette,
      resolutionPreset: editor.exportSettings.resolutionPreset,
      bypassAdjustments: editor.compareOriginal,
      cropEditMode: false, // Always show final cropped + padded result
      canvasWidth: Math.round(pipDims.w * dpr),
      canvasHeight: Math.round(pipDims.h * dpr),
    });
  }

  function renderModalFrame() {
    if (!modalCanvasEl || !photo || !popupOpen) return;
    if (!photo.previewRgba && !photo.previewBitmap) return;
    if (!modalRenderer || modalRendererCanvas !== modalCanvasEl) {
      modalRenderer?.dispose();
      modalRenderer = null;
      modalRendererCanvas = null;
      modalUploadedKey = null;
      try {
        modalRenderer = new PixyWebGLRenderer(modalCanvasEl);
        modalRendererCanvas = modalCanvasEl;
      } catch (err) {
        console.error('Modal WebGL2 init error:', err);
        return;
      }
    }

    const nextKey = `${photo.id}:${photo.previewVersion}`;
    if (modalUploadedKey !== nextKey) {
      if (photo.previewRgba && photo.previewWidth > 0 && photo.previewHeight > 0) {
        modalRenderer.uploadRgba(photo.previewRgba, photo.previewWidth, photo.previewHeight);
        modalUploadedKey = nextKey;
      } else if (photo.previewBitmap) {
        modalRenderer.uploadImage(photo.previewBitmap);
        modalUploadedKey = nextKey;
      } else {
        return;
      }
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    modalRenderer.render({
      edits: photo.edits,
      palette: photo.palette,
      resolutionPreset: editor.exportSettings.resolutionPreset,
      bypassAdjustments: editor.compareOriginal,
      cropEditMode: false,
      canvasWidth: Math.round(modalDims.w * dpr),
      canvasHeight: Math.round(modalDims.h * dpr),
    });
  }

  function schedulePipRender() {
    if (pipRafId !== null) return;
    pipRafId = requestAnimationFrame(() => {
      pipRafId = null;
      renderPipFrame();
    });
  }

  function scheduleModalRender() {
    if (modalRafId !== null) return;
    modalRafId = requestAnimationFrame(() => {
      modalRafId = null;
      renderModalFrame();
    });
  }

  // Re-render PiP and Modal whenever photo or any edit parameter changes
  $effect(() => {
    if (!showPip || !photo) {
      pipRenderer?.dispose();
      pipRenderer = null;
      pipRendererCanvas = null;
      pipUploadedKey = null;
      if (!photo) popupOpen = false;
      return;
    }

    const _e = photo.edits;
    const _f = _e.frame;
    const _g = _e.geometry;
    const _c = _g.crop;
    const _a = _e.adjustments;
    void [
      photo.id,
      photo.previewVersion,
      photo.previewRgba,
      photo.previewBitmap,
      pipCanvasEl,
      pipDims.w,
      pipDims.h,
      _f.mode,
      _f.aspectPreset,
      _f.aspectInverted,
      _f.customAspectW,
      _f.customAspectH,
      _f.paddingPercent,
      _f.fillType,
      _f.solidColor,
      _f.autoColorMode,
      _f.blurRadius,
      _f.blurBrightness,
      _f.blurSaturation,
      _f.cornerRadius,
      _f.shadowOpacity,
      _f.innerBorderWidth,
      _f.innerBorderColor,
      _g.rotation90,
      _g.straighten,
      _g.flipH,
      _g.flipV,
      _c.x,
      _c.y,
      _c.width,
      _c.height,
      _a.exposure,
      _a.contrast,
      _a.highlights,
      _a.shadows,
      _a.warmth,
      _a.tint,
      _a.saturation,
      _a.vibrance,
      _a.sharpen,
      _a.vignette,
      editor.compareOriginal,
    ];
    schedulePipRender();

    if (popupOpen && modalCanvasEl) {
      void [modalDims.w, modalDims.h];
      scheduleModalRender();
    }
  });

  // Dispose modal WebGL context cleanly when popup closes
  $effect(() => {
    if (!popupOpen) {
      modalRenderer?.dispose();
      modalRenderer = null;
      modalRendererCanvas = null;
      modalUploadedKey = null;
    } else {
      requestAnimationFrame(() => closeBtnEl?.focus());
    }
  });

  function openPopup() {
    popupOpen = true;
  }

  function closePopup() {
    popupOpen = false;
    requestAnimationFrame(() => triggerBtnEl?.focus());
  }

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (popupOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
      closePopup();
    }
  }

  onDestroy(() => {
    if (pipRafId !== null) cancelAnimationFrame(pipRafId);
    if (modalRafId !== null) cancelAnimationFrame(modalRafId);
    pipRenderer?.dispose();
    modalRenderer?.dispose();
  });
</script>

<svelte:window onkeydowncapture={handleWindowKeyDown} />

{#if showPip && photo && layout}
  <!-- Floating Apple-style Live Result Mini Preview (Bottom-Right of Stage) -->
  <button
    bind:this={triggerBtnEl}
    type="button"
    onclick={openPopup}
    aria-label="Open full preview of cropped and padded result ({layout.canvasWidth} by {layout.canvasHeight} pixels)"
    title="Click to inspect full cropped + padded preview"
    class="group absolute bottom-3.5 right-3.5 z-20 flex flex-col items-center gap-1.5 p-2 rounded-xl bg-[#161618]/92 hover:bg-[#1c1c1e] border border-white/[0.12] hover:border-white/[0.24] shadow-[0_14px_36px_rgba(0,0,0,0.58)] backdrop-blur-xl transition-[background-color,border-color,transform] hover:-translate-y-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
  >
    <div class="w-full flex items-center justify-between gap-2 px-0.5">
      <span class="text-[10px] font-medium text-[#d1d1d6] tracking-[-0.01em]">
        Result
      </span>
      <span class="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums text-[#8e8e93] group-hover:text-white transition-colors">
        <span>
          {formatRatioLabel(
            photo.edits.frame.aspectPreset,
            photo.edits.frame.aspectInverted,
            photo.edits.frame.customAspectW,
            photo.edits.frame.customAspectH
          )}
        </span>
        <Maximize2 class="w-2.5 h-2.5" aria-hidden="true" />
      </span>
    </div>

    <div
      class="relative rounded-[4px] overflow-hidden ring-1 ring-white/[0.1] bg-black/40"
      style="width: {pipDims.w}px; height: {pipDims.h}px;"
    >
      <canvas
        bind:this={pipCanvasEl}
        aria-hidden="true"
        class="block w-full h-full"
      ></canvas>
    </div>
  </button>

  <!-- Click-to-Expand Lightbox Popup Modal -->
  {#if popupOpen}
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      class="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/80 backdrop-blur-md"
    >
      <!-- Backdrop click target -->
      <button
        type="button"
        aria-label="Close preview popup"
        tabindex="-1"
        onclick={closePopup}
        class="absolute inset-0 w-full h-full cursor-default bg-transparent"
      ></button>

      <!-- Modal Surface -->
      <div
        class="relative z-10 flex flex-col items-center gap-4 p-4 rounded-2xl bg-[#161618] border border-white/[0.12] shadow-[0_32px_90px_rgba(0,0,0,0.75)] max-w-[92vw] max-h-[92vh]"
      >
        <!-- Modal Header -->
        <div class="w-full flex items-center justify-between gap-6 px-1">
          <div class="flex items-center gap-2.5 min-w-0">
            <h2
              id="preview-modal-title"
              class="text-[13px] font-semibold tracking-[-0.01em] text-[#f5f5f7] truncate"
            >
              After Crop &amp; Pad Preview
            </h2>
            <span class="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md bg-white/[0.07] text-[#d1d1d6] shrink-0">
              {layout.canvasWidth} × {layout.canvasHeight}&nbsp;px · {formatRatioLabel(
                photo.edits.frame.aspectPreset,
                photo.edits.frame.aspectInverted,
                photo.edits.frame.customAspectW,
                photo.edits.frame.customAspectH
              )}
            </span>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={editor.isExporting}
              onclick={() => editor.exportCurrent()}
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#0a84ff] hover:bg-[#2997ff] text-white disabled:opacity-35 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {#if editor.isExporting}
                <Loader2 class="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Exporting…</span>
              {:else}
                <Download class="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export</span>
              {/if}
            </button>

            <button
              bind:this={closeBtnEl}
              type="button"
              onclick={closePopup}
              aria-label="Close preview"
              title="Close (Esc)"
              class="p-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[#d1d1d6] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
            >
              <X class="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <!-- Crisp Full-Resolution Live WebGL2 Preview -->
        <div
          class="relative rounded-[4px] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.1]"
          style="width: {modalDims.w}px; height: {modalDims.h}px;"
        >
          <canvas
            bind:this={modalCanvasEl}
            aria-label="Full framed preview of {photo.name}"
            class="block w-full h-full"
          ></canvas>
        </div>

        <p class="text-[11px] text-[#8e8e93]">
          Press <kbd class="px-1.5 py-0.5 rounded bg-white/[0.08] font-mono text-[10px] text-[#d1d1d6]">Esc</kbd> or click outside to return to editing
        </p>
      </div>
    </div>
  {/if}
{/if}
