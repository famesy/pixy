<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Image as ImageIcon,
    Plus,
    Trash2,
    X,
  } from 'lucide-svelte';
  import { editor } from '../lib/editorStore.svelte';

  interface Props {
    onOpenFiles: () => void;
  }

  let { onOpenFiles }: Props = $props();
  let scrollerEl = $state<HTMLDivElement | null>(null);
  let confirmingClear = $state(false);
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

  function requestClear() {
    confirmingClear = true;
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      confirmingClear = false;
      clearTimer = null;
    }, 4500);
  }

  function cancelClear() {
    confirmingClear = false;
    if (clearTimer) {
      clearTimeout(clearTimer);
      clearTimer = null;
    }
  }

  function confirmClear() {
    cancelClear();
    editor.clearQueue();
  }

  // Lazy IntersectionObserver action: only generates 160px thumbnails when visible (+240px buffer)
  // so dropping 500+ photos never spikes CPU or RAM!
  function lazyThumb(node: HTMLElement, photoId: string) {
    if (typeof IntersectionObserver === 'undefined') {
      editor.ensureThumbnail(photoId);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            editor.ensureThumbnail(photoId);
            io.disconnect();
            break;
          }
        }
      },
      {
        root: scrollerEl,
        rootMargin: '0px 240px 0px 240px',
      }
    );
    io.observe(node);
    return {
      destroy() {
        io.disconnect();
      },
    };
  }

  // Smoothly keep the active photo scrolled into view when stepping through large queues
  $effect(() => {
    const activeId = editor.activeId;
    if (!activeId || !scrollerEl) return;
    const activeEl = scrollerEl.querySelector<HTMLElement>(
      `[data-photo-id="${CSS.escape(activeId)}"]`
    );
    activeEl?.scrollIntoView({
      behavior: 'auto',
      block: 'nearest',
      inline: 'nearest',
    });
  });

  $effect(() => {
    if (editor.photos.length <= 1 && confirmingClear) {
      cancelClear();
    }
  });

  onDestroy(() => {
    if (clearTimer) clearTimeout(clearTimer);
  });
</script>

{#if editor.photos.length > 0}
  <footer
    aria-label="Photo queue"
    class="h-[84px] shrink-0 flex items-center gap-2.5 px-3.5 bg-[#161618] border-t border-white/[0.08]"
  >
    <!-- Prev / Next one-by-one stepper -->
    <div class="flex flex-col gap-1 shrink-0">
      <button
        type="button"
        disabled={editor.photos.length <= 1}
        onclick={() => editor.selectPrev()}
        aria-label="Previous photo"
        class="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] text-[#aeaeb2] hover:text-white disabled:opacity-25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Previous photo (←)"
      >
        <ChevronLeft class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={editor.photos.length <= 1}
        onclick={() => editor.selectNext()}
        aria-label="Next photo"
        class="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] text-[#aeaeb2] hover:text-white disabled:opacity-25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Next photo (→)"
      >
        <ChevronRight class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- Scrollable Filmstrip (Lazy Thumbnail Generation for 500+ Photos) -->
    <div
      bind:this={scrollerEl}
      class="flex-1 flex items-center gap-2 overflow-x-auto overscroll-x-contain py-1.5 px-1"
    >
      {#each editor.photos as item, i (item.id)}
        {@const active = item.id === editor.activeId}
        <div
          data-photo-id={item.id}
          use:lazyThumb={item.id}
          class="group relative shrink-0 w-[62px] h-[62px]"
          style="content-visibility: auto; contain-intrinsic-size: 62px 62px;"
        >
          <button
            type="button"
            onclick={() => editor.selectPhoto(item.id)}
            aria-current={active ? 'true' : undefined}
            aria-label="Select photo {i + 1}: {item.name}"
            title="{i + 1}. {item.name}"
            class="relative block w-full h-full rounded-lg overflow-hidden bg-white/[0.04] transition-[opacity,transform,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {active
              ? 'ring-2 ring-white shadow-[0_4px_14px_rgba(0,0,0,0.45)] opacity-100'
              : 'ring-1 ring-white/[0.1] opacity-65 hover:opacity-100'}"
          >
            {#if item.thumbUrl}
              <img
                src={item.thumbUrl}
                alt=""
                width="62"
                height="62"
                loading="lazy"
                decoding="async"
                onerror={() => {
                  // Clear broken URL cleanly so placeholder shows instead of broken-image icon
                  item.thumbUrl = '';
                }}
                class="w-full h-full object-cover pointer-events-none"
                draggable="false"
              />
            {:else}
              <div
                class="w-full h-full flex items-center justify-center text-white/20"
                aria-hidden="true"
              >
                <ImageIcon class="w-4 h-4" />
              </div>
            {/if}

            <!-- Index pill -->
            <span
              class="absolute bottom-1 left-1 px-1 py-[1px] rounded bg-black/65 backdrop-blur-sm text-[9.5px] font-mono tabular-nums text-white/90"
            >
              {i + 1}
            </span>

            <!-- Edited / Exported indicator -->
            {#if item.exported}
              <span
                class="absolute bottom-1 right-1 text-[#30d158] drop-shadow"
                title="Exported"
                aria-label="Exported"
              >
                <CheckCircle2 class="w-3.5 h-3.5 fill-black/70" aria-hidden="true" />
              </span>
            {:else if item.dirty}
              <span
                class="absolute bottom-1.5 right-1.5 w-2 h-2 rounded-full bg-[#0a84ff] shadow"
                title="Edited"
                aria-label="Edited"
              ></span>
            {/if}
          </button>

          <!-- Remove button (sibling, not nested inside thumbnail button) -->
          <button
            type="button"
            onclick={() => editor.removePhoto(item.id)}
            aria-label="Remove {item.name} from queue"
            class="absolute top-1 right-1 w-4 h-4 rounded-full bg-black/75 text-white/85 hover:text-white hover:bg-[#ff453a] flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
            title="Remove from queue"
          >
            <X class="w-2.5 h-2.5" aria-hidden="true" />
          </button>
        </div>
      {/each}

      <!-- Add More Photos button -->
      <button
        type="button"
        onclick={onOpenFiles}
        class="shrink-0 w-[62px] h-[62px] rounded-lg border border-dashed border-white/[0.16] hover:border-white/[0.32] bg-white/[0.03] hover:bg-white/[0.07] flex flex-col items-center justify-center gap-1 text-[#98989d] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
        title="Add more photos"
      >
        <Plus class="w-4 h-4" aria-hidden="true" />
        <span class="text-[10px] font-medium">Add</span>
      </button>
    </div>

    <!-- Clear Queue button with inline confirmation -->
    {#if editor.photos.length > 1}
      {#if confirmingClear}
        <div class="shrink-0 flex items-center gap-1 bg-[#202023] border border-[#ff453a]/35 rounded-lg p-1">
          <button
            type="button"
            onclick={confirmClear}
            class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#ff453a] hover:bg-[#ff6961] text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white tabular-nums"
          >
            Clear {editor.photos.length}
          </button>
          <button
            type="button"
            onclick={cancelClear}
            aria-label="Cancel clearing queue"
            class="p-1 rounded-md text-[#98989d] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
            title="Cancel"
          >
            <X class="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      {:else}
        <button
          type="button"
          onclick={requestClear}
          aria-label="Clear all photos from queue"
          class="shrink-0 p-2 rounded-lg text-[#8e8e93] hover:text-[#ff453a] hover:bg-white/[0.06] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
          title="Clear all photos from queue"
        >
          <Trash2 class="w-4 h-4" aria-hidden="true" />
        </button>
      {/if}
    {/if}
  </footer>
{/if}
