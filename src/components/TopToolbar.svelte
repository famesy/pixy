<script lang="ts">
  import {
    ClipboardCopy,
    ClipboardPaste,
    Columns2,
    Crop,
    Download,
    Eye,
    FolderOpen,
    Loader2,
    Maximize2,
    Redo2,
    RotateCcw,
    Undo2,
    ZoomIn,
    ZoomOut,
  } from 'lucide-svelte';
  import { editor } from '../lib/editorStore.svelte';

  interface Props {
    onOpenFiles: () => void;
  }

  let { onOpenFiles }: Props = $props();
  const photo = $derived(editor.activePhoto);

  function zoomStep(delta: number) {
    if (!photo) return;
    editor.fitMode = false;
    editor.zoom = Math.max(0.25, Math.min(4, +(editor.zoom + delta).toFixed(2)));
  }

  function setFit() {
    editor.fitMode = true;
    editor.zoom = 1;
  }

  function handleCompareKeyDown(e: KeyboardEvent) {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      editor.compareOriginal = true;
    }
  }

  function handleCompareKeyUp(e: KeyboardEvent) {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      editor.compareOriginal = false;
    }
  }
</script>

<header
  class="h-12 shrink-0 flex items-center justify-between px-4 bg-[#161618] border-b border-white/[0.08] gap-3"
>
  <!-- Left: Minimal Brand + Open + Active Filename -->
  <div class="flex items-center gap-3 min-w-0">
    <div class="flex items-center gap-2">
      <div
        class="w-[22px] h-[22px] rounded-[6px] bg-white/[0.1] border border-white/[0.12] flex items-center justify-center"
        aria-hidden="true"
      >
        <div class="w-2.5 h-2.5 rounded-[2.5px] border-[1.5px] border-white/90"></div>
      </div>
      <h1
        translate="no"
        class="text-[13px] font-semibold tracking-[-0.01em] text-[#f5f5f7]"
      >
        Pixy
      </h1>
    </div>

    <div class="h-4 w-px bg-white/[0.09]" aria-hidden="true"></div>

    <button
      type="button"
      onclick={onOpenFiles}
      class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-[#e5e5ea] hover:text-white bg-white/[0.06] hover:bg-white/[0.11] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
      title="Open photos (Ctrl+O)"
    >
      <FolderOpen class="w-3.5 h-3.5 text-[#98989d]" aria-hidden="true" />
      <span>Open</span>
    </button>

    {#if photo}
      <div class="hidden sm:flex items-center gap-2 min-w-0">
        <span
          class="text-[12px] text-[#98989d] truncate max-w-[190px]"
          title={photo.name}
        >
          {photo.name}
        </span>
        {#if editor.photos.length > 1}
          <span
            class="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[#98989d]"
          >
            {editor.activeIndex + 1}/{editor.photos.length}
          </span>
        {/if}
      </div>
    {/if}
  </div>

  <!-- Center: Calm macOS-style Control Capsules -->
  {#if photo}
    <div class="flex items-center gap-1.5">
      <div
        class="flex items-center bg-black/35 ring-1 ring-inset ring-white/[0.07] rounded-lg p-0.5"
      >
        <button
          type="button"
          onclick={() => zoomStep(-0.25)}
          class="p-1.5 rounded-md hover:bg-white/[0.08] text-[#98989d] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut class="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onclick={setFit}
          aria-pressed={editor.fitMode}
          aria-label={editor.fitMode
            ? 'Fit to screen (active)'
            : `Zoom ${Math.round(editor.zoom * 100)}%, click to fit to screen`}
          class="px-2.5 py-1 rounded-md text-[11px] font-medium font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.fitMode
            ? 'bg-[#2c2c2e] text-white shadow-[0_1px_2px_rgba(0,0,0,0.35)]'
            : 'text-[#d1d1d6] hover:bg-white/[0.08]'}"
          title="Fit to screen (0)"
        >
          {editor.fitMode ? 'Fit' : `${Math.round(editor.zoom * 100)}%`}
        </button>
        <button
          type="button"
          onclick={() => zoomStep(0.25)}
          class="p-1.5 rounded-md hover:bg-white/[0.08] text-[#98989d] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn class="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onclick={() => {
            editor.fitMode = false;
            editor.zoom = 1;
          }}
          class="p-1.5 rounded-md hover:bg-white/[0.08] text-[#98989d] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
          title="Actual 100%"
          aria-label="Zoom to 100%"
        >
          <Maximize2 class="w-3 h-3" aria-hidden="true" />
        </button>
      </div>

      <div class="h-4 w-px bg-white/[0.08] mx-0.5" aria-hidden="true"></div>

      <button
        type="button"
        onclick={() => (editor.editingCrop = !editor.editingCrop)}
        aria-pressed={editor.editingCrop}
        aria-label="Toggle crop mode"
        class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.editingCrop
          ? 'bg-[#0a84ff] text-white'
          : 'text-[#d1d1d6] hover:text-white hover:bg-white/[0.08]'}"
        title="Toggle Crop Box (C)"
      >
        <Crop class="w-3.5 h-3.5" aria-hidden="true" />
        <span class="hidden md:inline">Crop</span>
      </button>

      <button
        type="button"
        onclick={() => editor.toggleSplitCompare()}
        aria-pressed={editor.splitCompare}
        aria-label="Toggle Before and After split view"
        class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.splitCompare
          ? 'bg-[#0a84ff] text-white'
          : 'text-[#d1d1d6] hover:text-white hover:bg-white/[0.08]'}"
        title="Before / After split view (B)"
      >
        <Columns2 class="w-3.5 h-3.5" aria-hidden="true" />
        <span class="hidden md:inline">Before/After</span>
      </button>

      <button
        type="button"
        onpointerdown={() => (editor.compareOriginal = true)}
        onpointerup={() => (editor.compareOriginal = false)}
        onpointerleave={() => (editor.compareOriginal = false)}
        onpointercancel={() => (editor.compareOriginal = false)}
        onblur={() => (editor.compareOriginal = false)}
        onkeydown={handleCompareKeyDown}
        onkeyup={handleCompareKeyUp}
        aria-pressed={editor.compareOriginal}
        aria-label="Hold to compare original"
        class="inline-flex items-center gap-1.5 p-1.5 rounded-lg text-[12px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.compareOriginal
          ? 'bg-white/[0.16] text-white'
          : 'text-[#98989d] hover:text-white hover:bg-white/[0.08]'}"
        title="Hold to compare original (\)"
      >
        <Eye class="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      <div class="h-4 w-px bg-white/[0.08] mx-0.5" aria-hidden="true"></div>

      <button
        type="button"
        disabled={!editor.canUndo}
        onclick={() => editor.undo()}
        class="p-1.5 rounded-lg text-[#98989d] hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Undo (Ctrl+Z)"
        aria-label="Undo"
      >
        <Undo2 class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={!editor.canRedo}
        onclick={() => editor.redo()}
        class="p-1.5 rounded-lg text-[#98989d] hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
      >
        <Redo2 class="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      <div class="h-4 w-px bg-white/[0.08] mx-0.5 hidden lg:block" aria-hidden="true"></div>

      <button
        type="button"
        onclick={() => editor.copyEdits()}
        class="hidden lg:inline-flex p-1.5 rounded-lg text-[#98989d] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Copy Edits (Ctrl+Shift+C)"
        aria-label="Copy edits"
      >
        <ClipboardCopy class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={!editor.copiedEdits}
        onclick={() => editor.pasteEdits()}
        class="hidden lg:inline-flex p-1.5 rounded-lg text-[#98989d] hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Paste Edits (Ctrl+Shift+V)"
        aria-label="Paste edits"
      >
        <ClipboardPaste class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onclick={() => editor.resetAll()}
        class="hidden lg:inline-flex p-1.5 rounded-lg text-[#98989d] hover:text-[#ff453a] hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Reset all edits for this photo"
        aria-label="Reset all edits"
      >
        <RotateCcw class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  {/if}

  <!-- Right: Primary Action -->
  <div class="flex items-center gap-2">
    <button
      type="button"
      disabled={!photo || editor.isExporting}
      onclick={() => editor.exportCurrent()}
      class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium bg-[#0a84ff] hover:bg-[#2997ff] text-white disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      title="Export current photo (Ctrl+E)"
    >
      {#if editor.isExporting}
        <Loader2 class="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
      {:else}
        <Download class="w-3.5 h-3.5" aria-hidden="true" />
      {/if}
      <span>{editor.isExporting ? 'Exporting…' : 'Export'}</span>
    </button>
  </div>
</header>
