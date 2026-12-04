<script lang="ts">
  import { onMount } from 'svelte';
  import CanvasViewport from './components/CanvasViewport.svelte';
  import Filmstrip from './components/Filmstrip.svelte';
  import InspectorPanel from './components/InspectorPanel.svelte';
  import TopToolbar from './components/TopToolbar.svelte';
  import { editor } from './lib/editorStore.svelte';
  import { isTauriRuntime } from './lib/imageBackend';

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let dragDepth = 0;

  function triggerOpenFiles() {
    editor.openDialogOrFallback(fileInputEl);
  }

  function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      const picked = Array.from(input.files);
      input.value = '';
      void editor.addFiles(picked);
    }
  }

  function handleDragEnter(e: DragEvent) {
    e.preventDefault();
    dragDepth++;
    editor.isDraggingFiles = true;
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(e: DragEvent) {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) editor.isDraggingFiles = false;
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    dragDepth = 0;
    editor.isDraggingFiles = false;
    // Inside Tauri desktop, native onDragDropEvent handles OS file drops with full native paths
    if (isTauriRuntime()) return;
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void editor.addFiles(e.dataTransfer.files);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    // Ignore shortcuts when typing in text inputs
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if ((e.target as HTMLInputElement).type !== 'range') return;
    }

    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      triggerOpenFiles();
      return;
    }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      void editor.exportCurrent();
      return;
    }
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      editor.undo();
      return;
    }
    if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      editor.redo();
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      editor.copyEdits();
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      editor.pasteEdits();
      return;
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      editor.selectNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      editor.selectPrev();
    } else if (e.key === '\\') {
      editor.compareOriginal = true;
    } else if (e.key.toLowerCase() === 'b' && !mod && editor.activePhoto) {
      editor.toggleSplitCompare();
    } else if (e.key.toLowerCase() === 'c' && !mod && editor.activePhoto) {
      editor.editingCrop = !editor.editingCrop;
    } else if (e.key === 'Enter' && editor.editingCrop) {
      editor.editingCrop = false;
    } else if (
      e.key === 'Escape' &&
      editor.editingCrop &&
      !document.querySelector('[role="dialog"]')
    ) {
      editor.editingCrop = false;
    } else if (e.key === '0' && !mod) {
      editor.fitMode = true;
      editor.zoom = 1;
    }
  }

  function handleKeyUp(e: KeyboardEvent) {
    if (e.key === '\\') {
      editor.compareOriginal = false;
    }
  }

  function handleBeforeUnload(e: BeforeUnloadEvent) {
    if (editor.photos.some((p) => p.dirty && !p.exported)) {
      e.preventDefault();
      e.returnValue = '';
    }
  }

  // Subscribe to native Tauri v2 drag-drop events so dropping OS files gets native paths
  // (enabling zero-copy Rust decoding & multi-threaded native export!)
  onMount(() => {
    let unlisten: (() => void) | null = null;
    if (isTauriRuntime()) {
      void (async () => {
        try {
          const { getCurrentWebview } = await import('@tauri-apps/api/webview');
          unlisten = await getCurrentWebview().onDragDropEvent((event) => {
            if (event.payload.type === 'enter' || event.payload.type === 'over') {
              editor.isDraggingFiles = true;
            } else if (event.payload.type === 'leave') {
              editor.isDraggingFiles = false;
            } else if (event.payload.type === 'drop') {
              editor.isDraggingFiles = false;
              if (event.payload.paths.length > 0) {
                void editor.addNativePaths(event.payload.paths);
              }
            }
          });
        } catch (err) {
          console.warn('Tauri drag-drop listener unavailable:', err);
        }
      })();
    }

    return () => {
      unlisten?.();
    };
  });
</script>

<svelte:window
  onkeydown={handleKeyDown}
  onkeyup={handleKeyUp}
  onbeforeunload={handleBeforeUnload}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="w-screen h-dvh flex flex-col bg-[#0e0e10] text-[#f5f5f7] overflow-hidden pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
  ondragenter={handleDragEnter}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
>
  <a
    href="#main-canvas"
    class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-1.5 focus:rounded-lg focus:bg-[#0a84ff] focus:text-white focus:text-[12px] focus:font-medium focus:outline-none focus:ring-2 focus:ring-white"
  >
    Skip to Canvas
  </a>

  <input
    bind:this={fileInputEl}
    type="file"
    accept="image/*,.jpg,.jpeg,.jfif,.png,.webp,.bmp,.gif,.tif,.tiff"
    multiple
    class="sr-only"
    tabindex="-1"
    aria-hidden="true"
    onchange={handleFileInputChange}
  />

  <TopToolbar onOpenFiles={triggerOpenFiles} />

  <div class="flex-1 flex min-h-0 overflow-hidden">
    <div class="flex-1 flex flex-col min-w-0 min-h-0">
      <CanvasViewport onOpenFiles={triggerOpenFiles} />
      <Filmstrip onOpenFiles={triggerOpenFiles} />
    </div>

    <InspectorPanel />
  </div>

  <!-- Floating Toast Notification Live Region -->
  <div
    class="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 pointer-events-none"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    {#if editor.toast}
      <div
        class="px-4 py-2 rounded-full text-[12px] font-medium shadow-[0_10px_30px_rgba(0,0,0,0.5)] border backdrop-blur-xl transition-[opacity,transform] {editor
          .toast.kind === 'success'
          ? 'bg-[#1c1c1e]/95 border-white/[0.12] text-[#f5f5f7]'
          : editor.toast.kind === 'error'
            ? 'bg-[#2c1517]/95 border-red-400/30 text-red-200'
            : 'bg-[#1c1c1e]/95 border-white/[0.12] text-[#f5f5f7]'}"
      >
        {editor.toast.text}
      </div>
    {/if}
  </div>
</div>
