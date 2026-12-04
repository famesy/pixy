<script lang="ts">
  import { RotateCcw } from 'lucide-svelte';

  interface Props {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    defaultValue?: number;
    unit?: string;
    snapPoints?: number[];
    coarseStep?: number;
    onchange: (v: number) => void;
  }

  let {
    label,
    value,
    min,
    max,
    step = 1,
    defaultValue = 0,
    unit = '',
    snapPoints,
    coarseStep,
    onchange,
  }: Props = $props();

  let trackEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let isDragging = $state(false);
  let isEditingText = $state(false);
  let draftText = $state('');

  const range = $derived(Math.max(0.0001, max - min));
  const decimals = $derived.by(() => {
    if (Number.isInteger(step)) return 0;
    const s = step.toString();
    const dot = s.indexOf('.');
    return dot === -1 ? 0 : s.length - dot - 1;
  });

  const isModified = $derived(Math.abs(value - defaultValue) > 0.001);
  const inputName = $derived(
    `slider-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
  );

  const resolvedSnapPoints = $derived.by(() => {
    const pts = new Set<number>([defaultValue]);
    if (snapPoints && snapPoints.length > 0) {
      for (const p of snapPoints) {
        if (p >= min && p <= max) pts.add(p);
      }
    } else if (min < 0 && max > 0) {
      pts.add(0);
      if (Math.abs(min) === Math.abs(max)) {
        pts.add(min / 2);
        pts.add(max / 2);
      }
    } else if (min === 0 && max === 100) {
      pts.add(25);
      pts.add(50);
      pts.add(75);
    }
    return Array.from(pts).sort((a, b) => a - b);
  });

  const isSnappedToDetent = $derived(
    resolvedSnapPoints.some((p) => Math.abs(value - p) < Math.max(step * 0.25, 0.001))
  );

  const percent = $derived(
    Math.max(0, Math.min(100, ((value - min) / range) * 100))
  );
  const originPercent = $derived(
    Math.max(0, Math.min(100, ((defaultValue - min) / range) * 100))
  );
  const fillLeft = $derived(Math.min(percent, originPercent));
  const fillWidth = $derived(Math.abs(percent - originPercent));

  function formatNumber(v: number): string {
    const rounded = decimals === 0 ? Math.round(v) : Number(v.toFixed(decimals));
    const fixed = decimals === 0 ? String(rounded) : rounded.toFixed(decimals);
    return rounded > 0 && min < 0 ? `+${fixed}` : fixed;
  }

  function clampAndRound(raw: number, customStep = step): number {
    const clamped = Math.max(min, Math.min(max, raw));
    const snapped = Math.round((clamped - min) / customStep) * customStep + min;
    const bounded = Math.max(min, Math.min(max, snapped));
    return Number(bounded.toFixed(Math.max(decimals, 2)));
  }

  function applyMagneticSnap(raw: number, shiftKey: boolean, altKey: boolean): number {
    if (shiftKey) {
      const cStep = coarseStep ?? (range <= 5 ? 0.25 : range <= 40 ? 2 : 5);
      return clampAndRound(raw, cStep);
    }

    if (!altKey) {
      const defaultThreshold = range * 0.032;
      if (Math.abs(raw - defaultValue) <= defaultThreshold) {
        return defaultValue;
      }

      const detentThreshold = range * 0.022;
      let closest: number | null = null;
      let bestDist = Infinity;
      for (const pt of resolvedSnapPoints) {
        const d = Math.abs(raw - pt);
        if (d <= detentThreshold && d < bestDist) {
          bestDist = d;
          closest = pt;
        }
      }
      if (closest !== null) {
        return closest;
      }
    }

    return clampAndRound(raw);
  }

  function valueFromPointer(clientX: number, shiftKey: boolean, altKey: boolean): number {
    if (!trackEl) return value;
    const rect = trackEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const raw = min + ratio * range;
    return applyMagneticSnap(raw, shiftKey, altKey);
  }

  function handleTrackPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    isEditingText = false;
    inputEl?.blur();
    isDragging = true;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer cannot be captured
    }
    const next = valueFromPointer(e.clientX, e.shiftKey, e.altKey);
    if (next !== value) onchange(next);
  }

  function handleTrackPointerMove(e: PointerEvent) {
    if (!isDragging) return;
    const next = valueFromPointer(e.clientX, e.shiftKey, e.altKey);
    if (next !== value) onchange(next);
  }

  function handleTrackPointerUp(e: PointerEvent) {
    if (!isDragging) return;
    isDragging = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
  }

  function handleTrackKeyDown(e: KeyboardEvent) {
    const mult = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onchange(clampAndRound(value + step * mult));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onchange(clampAndRound(value - step * mult));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onchange(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      onchange(max);
    } else if (e.key === '0' || e.key === 'Backspace') {
      e.preventDefault();
      onchange(defaultValue);
    }
  }

  function handleReset() {
    isEditingText = false;
    inputEl?.blur();
    onchange(defaultValue);
  }

  function handleNumberFocus() {
    isEditingText = true;
    draftText = decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals);
    requestAnimationFrame(() => {
      if (isEditingText && document.activeElement === inputEl) {
        inputEl?.select();
      }
    });
  }

  function commitNumberDraft() {
    if (!isEditingText) return;
    isEditingText = false;
    const parsed = parseFloat(draftText.replace(',', '.').trim());
    if (!Number.isNaN(parsed)) {
      onchange(clampAndRound(parsed));
    }
  }

  function handleNumberKeyDown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      commitNumberDraft();
      inputEl?.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      isEditingText = false;
      inputEl?.blur();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const mult = e.shiftKey ? 5 : 1;
      const next = clampAndRound(value + step * mult);
      onchange(next);
      draftText = decimals === 0 ? String(Math.round(next)) : next.toFixed(decimals);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const mult = e.shiftKey ? 5 : 1;
      const next = clampAndRound(value - step * mult);
      onchange(next);
      draftText = decimals === 0 ? String(Math.round(next)) : next.toFixed(decimals);
    }
  }

  function handleNumberWheel(e: WheelEvent) {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const mult = e.shiftKey ? 5 : 1;
    const next = clampAndRound(value + dir * step * mult);
    onchange(next);
    if (isEditingText) {
      draftText = decimals === 0 ? String(Math.round(next)) : next.toFixed(decimals);
    }
  }
</script>

<div class="group flex flex-col gap-1.5">
  <!-- Header row: Label + Reset + Minimal Numeric Input Pill -->
  <div class="flex items-center justify-between gap-2 text-[12px] leading-none">
    <button
      type="button"
      class="min-w-0 text-left truncate rounded-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {isModified
        ? 'text-[#f5f5f7] font-medium'
        : 'text-[#aeaeb2] group-hover:text-[#e5e5ea]'}"
      onclick={() => trackEl?.focus()}
      ondblclick={handleReset}
      title="Double-click to reset"
    >
      {label}
    </button>

    <div class="flex items-center gap-1 shrink-0">
      {#if isModified}
        <button
          type="button"
          onclick={handleReset}
          class="p-1 rounded-md text-[#8e8e93] hover:text-white hover:bg-white/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] transition-[opacity,color,background-color] cursor-pointer"
          title="Reset {label} to {formatNumber(defaultValue)}{unit}"
          aria-label="Reset {label}"
        >
          <RotateCcw class="w-2.5 h-2.5" aria-hidden="true" />
        </button>
      {/if}

      <!-- Clean macOS-style inline numeric pill -->
      <div
        class="relative flex items-center h-[22px] rounded-md px-1.5 border transition-[background-color,border-color,box-shadow] focus-within:bg-white/[0.1] focus-within:border-[#0a84ff] focus-within:ring-2 focus-within:ring-[#0a84ff]/30 {isEditingText
          ? 'bg-white/[0.1] border-[#0a84ff] ring-2 ring-[#0a84ff]/25'
          : isModified
            ? 'bg-white/[0.06] border-white/[0.12] hover:border-white/[0.22]'
            : 'bg-black/30 border-white/[0.07] hover:border-white/[0.16]'}"
        onwheel={handleNumberWheel}
        title="Click to type exact value, or scroll to nudge"
      >
        <input
          bind:this={inputEl}
          type="text"
          name={inputName}
          autocomplete="off"
          spellcheck={false}
          inputmode="decimal"
          aria-label="{label} value"
          value={isEditingText ? draftText : formatNumber(value)}
          onfocus={handleNumberFocus}
          oninput={(e) => (draftText = (e.currentTarget as HTMLInputElement).value)}
          onblur={commitNumberDraft}
          onkeydown={handleNumberKeyDown}
          class="w-[40px] bg-transparent text-right font-mono text-[11px] tabular-nums outline-none selection:bg-[#0a84ff]/35 selection:text-white {isEditingText
            ? 'text-white'
            : isModified
              ? 'text-[#f5f5f7] font-medium'
              : 'text-[#98989d]'}"
        />
        {#if unit}
          <span
            aria-hidden="true"
            class="pl-0.5 text-[9.5px] font-mono select-none pointer-events-none {isModified || isEditingText
              ? 'text-[#98989d]'
              : 'text-[#6e6e73]'}"
          >
            {unit}
          </span>
        {/if}
      </div>
    </div>
  </div>

  <!-- Tactile Magnetic Snap Track -->
  <div
    bind:this={trackEl}
    role="slider"
    tabindex="0"
    aria-label={label}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={value}
    aria-valuetext="{formatNumber(value)}{unit}"
    class="relative flex items-center h-5 cursor-pointer touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] rounded-full"
    onpointerdown={handleTrackPointerDown}
    onpointermove={handleTrackPointerMove}
    onpointerup={handleTrackPointerUp}
    onpointercancel={handleTrackPointerUp}
    ondblclick={handleReset}
    onkeydown={handleTrackKeyDown}
    title="Drag to adjust (snaps to ticks · Shift = coarse · Alt = free · Double-click = reset)"
  >
    <!-- Track rail -->
    <div class="pointer-events-none relative w-full h-[3px] rounded-full bg-white/[0.12] overflow-visible">
      <!-- Subtle detent ticks -->
      {#each resolvedSnapPoints as pt}
        {@const ptPct = ((pt - min) / range) * 100}
        {@const isDefaultPt = Math.abs(pt - defaultValue) < 0.001}
        {@const isActivePt = Math.abs(value - pt) < Math.max(step * 0.25, 0.001)}
        <div
          class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors {isDefaultPt
            ? isActivePt
              ? 'w-[2px] h-2.5 bg-[#64b5ff]'
              : 'w-[1.5px] h-2 bg-white/30'
            : isActivePt
              ? 'w-[1.5px] h-2 bg-[#0a84ff]'
              : 'w-[1px] h-1.5 bg-white/[0.14]'}"
          style="left: {ptPct}%;"
        ></div>
      {/each}

      <!-- Active range fill bar -->
      <div
        class="absolute top-0 h-full rounded-full transition-[background-color] {isModified
          ? 'bg-[#0a84ff]'
          : 'bg-white/30'}"
        style="left: {fillLeft}%; width: {fillWidth}%;"
      ></div>

      <!-- Matte White Apple Thumb -->
      <div
        class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform duration-75 {isDragging
          ? isSnappedToDetent
            ? 'w-[15px] h-[15px] bg-white shadow-[0_0_0_4px_rgba(10,132,255,0.32),0_2px_6px_rgba(0,0,0,0.55)] scale-110'
            : 'w-[14px] h-[14px] bg-white shadow-[0_0_0_3px_rgba(10,132,255,0.2),0_2px_6px_rgba(0,0,0,0.55)] scale-105'
          : 'w-[13px] h-[13px] bg-[#f5f5f7] group-hover:bg-white shadow-[0_1px_4px_rgba(0,0,0,0.55),0_0_0_0.5px_rgba(0,0,0,0.25)]'}"
        style="left: {percent}%;"
      ></div>
    </div>
  </div>
</div>
