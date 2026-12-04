<script lang="ts">
  import {
    ArrowLeftRight,
    Check,
    Crop,
    Download,
    FlipHorizontal2,
    FlipVertical2,
    Frame,
    Layers,
    Loader2,
    RotateCcw,
    RotateCw,
    SlidersHorizontal,
  } from 'lucide-svelte';
  import { editor } from '../lib/editorStore.svelte';
  import {
    ASPECT_PRESETS,
    COLOR_STYLE_PRESETS,
    CROP_ASPECT_PRESETS,
    CURATED_SWATCHES,
    formatRatioLabel,
  } from '../lib/presets';
  import type {
    AutoColorMode,
    ExportFormat,
    FrameMode,
    InspectorTab,
    PaddingFillType,
    ResolutionPreset,
  } from '../lib/types';
  import StudioSlider from './StudioSlider.svelte';

  const photo = $derived(editor.activePhoto);
  const layout = $derived(editor.activeLayout);

  const isPadEnabled = $derived(
    photo
      ? photo.edits.frame.mode === 'pad' || photo.edits.frame.mode === 'pad-crop'
      : true
  );

  const frameModes: { id: FrameMode; label: string }[] = [
    { id: 'pad', label: 'Pad' },
    { id: 'crop', label: 'Crop' },
    { id: 'pad-crop', label: 'Pad + Crop' },
  ];

  const fillTypes: { id: PaddingFillType; label: string }[] = [
    { id: 'solid', label: 'Solid' },
    { id: 'auto', label: 'Auto' },
    { id: 'blur', label: 'Blur' },
  ];

  const autoColorModes: { id: AutoColorMode; label: string }[] = [
    { id: 'edge', label: 'Edge Match' },
    { id: 'dominant', label: 'Dominant' },
    { id: 'light', label: 'Soft Tint' },
    { id: 'dark', label: 'Deep Tint' },
  ];

  const resolutionOptions: { id: ResolutionPreset; label: string; desc: string }[] = [
    { id: 'ig-1080', label: 'IG Standard', desc: '1080\u00A0px width' },
    { id: 'ig-1440', label: 'IG High-Res', desc: '1440\u00A0px width' },
    { id: '4k-2160', label: '4K Crisp', desc: '2160\u00A0px width' },
    { id: 'original', label: 'Original', desc: 'Full sensor' },
  ];

  const exportFormats: { id: ExportFormat; label: string }[] = [
    { id: 'jpeg', label: 'JPEG' },
    { id: 'webp', label: 'WebP' },
    { id: 'png', label: 'PNG' },
  ];

  const inspectorTabs: InspectorTab[] = ['frame', 'adjust', 'export'];

  function isLightHex(hex: string): boolean {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return r * 0.299 + g * 0.587 + b * 0.114 > 155;
  }

  function handleTabKeyDown(e: KeyboardEvent, currentIndex: number) {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % inspectorTabs.length;
    else if (e.key === 'ArrowLeft')
      nextIndex = (currentIndex - 1 + inspectorTabs.length) % inspectorTabs.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = inspectorTabs.length - 1;

    if (nextIndex === null) return;
    e.preventDefault();
    const nextTab = inspectorTabs[nextIndex];
    editor.activeTab = nextTab;
    document.getElementById(`inspector-tab-${nextTab}`)?.focus();
  }
</script>

<aside
  aria-label="Photo inspector"
  class="w-[324px] shrink-0 flex flex-col bg-[#18181a] border-l border-white/[0.08] h-full overflow-hidden"
>
  <h2 class="sr-only">Inspector</h2>

  <!-- Apple-style Segmented Top Tabs -->
  <div class="px-3.5 py-2.5 border-b border-white/[0.08] bg-[#161618]">
    <div
      role="tablist"
      aria-label="Inspector sections"
      class="grid grid-cols-3 p-[3px] gap-0.5 rounded-[9px] bg-black/40 ring-1 ring-inset ring-white/[0.06]"
    >
      <button
        id="inspector-tab-frame"
        type="button"
        role="tab"
        aria-selected={editor.activeTab === 'frame'}
        aria-controls="inspector-tabpanel"
        tabindex={editor.activeTab === 'frame' ? 0 : -1}
        onclick={() => (editor.activeTab = 'frame')}
        onkeydown={(e) => handleTabKeyDown(e, 0)}
        class="flex items-center justify-center gap-1.5 py-1.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.activeTab ===
        'frame'
          ? 'bg-[#2c2c2e] text-white shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_0.5px_0_rgba(255,255,255,0.12)]'
          : 'text-[#98989d] hover:text-[#e5e5ea]'}"
      >
        <Frame class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Frame</span>
      </button>

      <button
        id="inspector-tab-adjust"
        type="button"
        role="tab"
        aria-selected={editor.activeTab === 'adjust'}
        aria-controls="inspector-tabpanel"
        tabindex={editor.activeTab === 'adjust' ? 0 : -1}
        onclick={() => (editor.activeTab = 'adjust')}
        onkeydown={(e) => handleTabKeyDown(e, 1)}
        class="flex items-center justify-center gap-1.5 py-1.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.activeTab ===
        'adjust'
          ? 'bg-[#2c2c2e] text-white shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_0.5px_0_rgba(255,255,255,0.12)]'
          : 'text-[#98989d] hover:text-[#e5e5ea]'}"
      >
        <SlidersHorizontal class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Adjust</span>
      </button>

      <button
        id="inspector-tab-export"
        type="button"
        role="tab"
        aria-selected={editor.activeTab === 'export'}
        aria-controls="inspector-tabpanel"
        tabindex={editor.activeTab === 'export' ? 0 : -1}
        onclick={() => (editor.activeTab = 'export')}
        onkeydown={(e) => handleTabKeyDown(e, 2)}
        class="flex items-center justify-center gap-1.5 py-1.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.activeTab ===
        'export'
          ? 'bg-[#2c2c2e] text-white shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_0.5px_0_rgba(255,255,255,0.12)]'
          : 'text-[#98989d] hover:text-[#e5e5ea]'}"
      >
        <Download class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Export</span>
      </button>
    </div>
  </div>

  {#if !photo}
    <div
      id="inspector-tabpanel"
      role="tabpanel"
      aria-labelledby="inspector-tab-{editor.activeTab}"
      class="flex-1 flex flex-col items-center justify-center px-8 text-center"
    >
      <p class="text-[12.5px] text-[#8e8e93] leading-relaxed text-pretty">
        Open or drop photos to adjust Instagram framing, crop, and color.
      </p>
    </div>
  {:else}
    <div
      id="inspector-tabpanel"
      role="tabpanel"
      aria-labelledby="inspector-tab-{editor.activeTab}"
      class="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain p-3.5 space-y-3"
    >
      <!-- ==================== TAB 1: FRAME & CROP ==================== -->
      {#if editor.activeTab === 'frame'}
        <!-- Card 1: Layout & Aspect Ratio -->
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
              Instagram Format
            </h3>
            <button
              type="button"
              onclick={() => editor.resetFrameAndGeometry()}
              class="text-[11.5px] text-[#8e8e93] hover:text-[#0a84ff] transition-colors cursor-pointer rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
            >
              Reset
            </button>
          </div>

          <!-- Framing Mode Segmented Control -->
          <div class="grid grid-cols-3 gap-0.5 p-[3px] rounded-[9px] bg-black/35 ring-1 ring-inset ring-white/[0.06]">
            {#each frameModes as m}
              <button
                type="button"
                aria-pressed={photo.edits.frame.mode === m.id}
                onclick={() => editor.setFrameMode(m.id)}
                class="py-1.5 rounded-[7px] text-[11.5px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {photo.edits
                  .frame.mode === m.id
                  ? 'bg-[#2c2c2e] text-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-[#98989d] hover:text-white'}"
              >
                {m.label}
              </button>
            {/each}
          </div>

          <!-- Aspect Ratio Header + Flip -->
          <div class="flex items-center justify-between pt-0.5">
            <span class="text-[11px] font-medium text-[#8e8e93]">Aspect Ratio</span>
            <button
              type="button"
              onclick={() => editor.toggleAspectOrientation()}
              disabled={photo.edits.frame.aspectPreset === '1:1' ||
                photo.edits.frame.aspectPreset === 'free'}
              class="inline-flex items-center gap-1 text-[11px] text-[#98989d] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              title="Swap portrait / landscape orientation"
            >
              <ArrowLeftRight class="w-3 h-3" aria-hidden="true" />
              <span>Flip</span>
            </button>
          </div>

          <div class="grid grid-cols-3 gap-1.5">
            {#each ASPECT_PRESETS as preset}
              {@const active = photo.edits.frame.aspectPreset === preset.id}
              <button
                type="button"
                aria-pressed={active}
                onclick={() => editor.setAspectPreset(preset.id)}
                class="flex flex-col items-start px-2 py-1.5 rounded-lg border text-left transition-[background-color,border-color,color] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {active
                  ? 'bg-white/[0.12] border-white/[0.24] text-white'
                  : 'bg-black/20 border-white/[0.06] text-[#d1d1d6] hover:bg-white/[0.06] hover:border-white/[0.12]'}"
              >
                <span class="text-[11.5px] font-semibold font-mono tabular-nums leading-tight">
                  {preset.label}
                </span>
                <span class="text-[9.5px] mt-0.5 truncate w-full {active ? 'text-[#d1d1d6]' : 'text-[#8e8e93]'}">
                  {preset.tag}
                </span>
              </button>
            {/each}
          </div>

          <!-- Custom Frame Aspect Ratio Inputs (W : H) -->
          {#if photo.edits.frame.aspectPreset === 'custom'}
            <div class="flex items-center gap-2 pt-1">
              <span class="text-[11px] text-[#8e8e93] shrink-0">Custom</span>
              <div class="flex-1 flex items-center gap-1.5">
                <input
                  type="number"
                  name="custom-frame-width"
                  aria-label="Custom frame aspect ratio width"
                  min="0.1"
                  max="100"
                  step="any"
                  value={photo.edits.frame.customAspectW}
                  oninput={(e) => {
                    const v = parseFloat((e.currentTarget as HTMLInputElement).value);
                    if (v > 0) editor.setCustomFrameAspect(v, photo.edits.frame.customAspectH);
                  }}
                  class="w-full px-2 py-1 rounded-md bg-black/35 border border-white/[0.1] text-center font-mono text-[11.5px] tabular-nums text-white focus-visible:outline-none focus-visible:border-[#0a84ff] focus-visible:ring-2 focus-visible:ring-[#0a84ff]/30"
                />
                <span class="text-[12px] font-mono text-[#8e8e93]" aria-hidden="true">:</span>
                <input
                  type="number"
                  name="custom-frame-height"
                  aria-label="Custom frame aspect ratio height"
                  min="0.1"
                  max="100"
                  step="any"
                  value={photo.edits.frame.customAspectH}
                  oninput={(e) => {
                    const v = parseFloat((e.currentTarget as HTMLInputElement).value);
                    if (v > 0) editor.setCustomFrameAspect(photo.edits.frame.customAspectW, v);
                  }}
                  class="w-full px-2 py-1 rounded-md bg-black/35 border border-white/[0.1] text-center font-mono text-[11.5px] tabular-nums text-white focus-visible:outline-none focus-visible:border-[#0a84ff] focus-visible:ring-2 focus-visible:ring-[#0a84ff]/30"
                />
              </div>
            </div>
          {/if}
        </section>

        <!-- Card 2: Padding & Backdrop (Plain, Intuitive Color Selection) -->
        {#if isPadEnabled}
          <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3.5">
            <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
              Padding &amp; Background
            </h3>

            <StudioSlider
              label="Margin"
              value={photo.edits.frame.paddingPercent}
              min={0}
              max={30}
              step={0.5}
              defaultValue={6}
              unit="%"
              snapPoints={[0, 3, 6, 10, 15, 20, 25, 30]}
              coarseStep={2}
              onchange={(v) => editor.updateFrame('paddingPercent', v)}
            />

            <!-- Fill Type Segmented Control -->
            <div class="grid grid-cols-3 gap-0.5 p-[3px] rounded-[9px] bg-black/35 ring-1 ring-inset ring-white/[0.06]">
              {#each fillTypes as f}
                <button
                  type="button"
                  aria-pressed={photo.edits.frame.fillType === f.id}
                  onclick={() => editor.updateFrame('fillType', f.id)}
                  class="py-1.5 rounded-[7px] text-[11.5px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {photo.edits
                    .frame.fillType === f.id
                    ? 'bg-[#2c2c2e] text-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
                    : 'text-[#98989d] hover:text-white'}"
                >
                  {f.label}
                </button>
              {/each}
            </div>

            {#if photo.edits.frame.fillType === 'solid'}
              <!-- Plain, Intuitive Solid Color Selection -->
              <div class="space-y-3">
                <!-- 6 Plain Neutral Swatches -->
                <div class="flex items-center justify-between gap-2">
                  {#each CURATED_SWATCHES as sw}
                    {@const selected =
                      photo.edits.frame.solidColor.toLowerCase() ===
                      sw.hex.toLowerCase()}
                    {@const light = isLightHex(sw.hex)}
                    <button
                      type="button"
                      aria-label="Set background color to {sw.name}"
                      aria-pressed={selected}
                      onclick={() => editor.updateFrame('solidColor', sw.hex)}
                      class="w-8 h-8 rounded-full border flex items-center justify-center transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#18181a] {selected
                        ? 'ring-2 ring-[#0a84ff] ring-offset-2 ring-offset-[#1c1c1e] border-white/40 scale-105'
                        : 'border-white/20 hover:scale-105'}"
                      style="background-color: {sw.hex};"
                      title={sw.name}
                    >
                      {#if selected}
                        <Check
                          class="w-3.5 h-3.5 {light ? 'text-black/80' : 'text-white'}"
                          strokeWidth={2.5}
                          aria-hidden="true"
                        />
                      {/if}
                    </button>
                  {/each}
                </div>

                <!-- Plain Custom Color Picker Row -->
                <label
                  class="relative flex items-center justify-between px-2.5 py-2 rounded-lg bg-black/25 hover:bg-black/35 border border-white/[0.07] hover:border-white/[0.15] focus-within:border-[#0a84ff] focus-within:ring-2 focus-within:ring-[#0a84ff]/30 transition-colors cursor-pointer"
                  title="Pick custom background color"
                >
                  <span class="flex items-center gap-2.5">
                    <span
                      class="w-5 h-5 rounded-full border border-white/25 shrink-0"
                      aria-hidden="true"
                      style="background-color: {photo.edits.frame.solidColor};"
                    ></span>
                    <span class="text-[12px] text-[#e5e5ea]">Custom Color</span>
                  </span>
                  <span class="text-[11px] font-mono uppercase tabular-nums text-[#98989d]">
                    {photo.edits.frame.solidColor}
                  </span>
                  <input
                    type="color"
                    name="backdrop-color"
                    aria-label="Custom background color"
                    value={photo.edits.frame.solidColor}
                    oninput={(e) =>
                      editor.updateFrame(
                        'solidColor',
                        (e.currentTarget as HTMLInputElement).value
                      )}
                    class="sr-only"
                  />
                </label>

                <!-- Extracted From Photo Colors -->
                {#if photo.palette.swatches.length > 0}
                  <div class="flex items-center justify-between gap-2 pt-0.5">
                    <span class="text-[11px] text-[#8e8e93] shrink-0">
                      From Photo
                    </span>
                    <div class="flex items-center gap-1.5">
                      {#each photo.palette.swatches as hex}
                        {@const selected =
                          photo.edits.frame.solidColor.toLowerCase() ===
                          hex.toLowerCase()}
                        {@const light = isLightHex(hex)}
                        <button
                          type="button"
                          aria-label="Use color {hex} from photo"
                          aria-pressed={selected}
                          onclick={() => editor.updateFrame('solidColor', hex)}
                          class="w-6 h-6 rounded-full border flex items-center justify-center transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] focus-visible:ring-offset-1 focus-visible:ring-offset-[#18181a] {selected
                            ? 'ring-2 ring-[#0a84ff] ring-offset-1 ring-offset-[#1c1c1e] border-white/50 scale-105'
                            : 'border-white/20 hover:scale-110'}"
                          style="background-color: {hex};"
                          title="Use {hex}"
                        >
                          {#if selected}
                            <Check
                              class="w-3 h-3 {light ? 'text-black/80' : 'text-white'}"
                              strokeWidth={2.5}
                              aria-hidden="true"
                            />
                          {/if}
                        </button>
                      {/each}
                    </div>
                  </div>
                {/if}
              </div>
            {:else if photo.edits.frame.fillType === 'auto'}
              <div class="grid grid-cols-2 gap-1.5">
                {#each autoColorModes as am}
                  {@const previewHex = photo.palette[am.id]}
                  {@const active = photo.edits.frame.autoColorMode === am.id}
                  <button
                    type="button"
                    aria-pressed={active}
                    onclick={() => editor.updateFrame('autoColorMode', am.id)}
                    class="flex items-center gap-2 px-2.5 py-2 rounded-lg border text-[12px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {active
                      ? 'bg-white/[0.12] border-white/[0.24] text-white font-medium'
                      : 'bg-black/20 border-white/[0.06] text-[#aeaeb2] hover:bg-white/[0.06] hover:text-white'}"
                  >
                    <span
                      class="w-4 h-4 rounded-full border border-white/25 shrink-0"
                      aria-hidden="true"
                      style="background-color: {previewHex};"
                    ></span>
                    <span class="truncate">{am.label}</span>
                  </button>
                {/each}
              </div>
            {:else}
              <!-- Blurred Backdrop Controls -->
              <div class="space-y-3 pt-1">
                <StudioSlider
                  label="Blur"
                  value={photo.edits.frame.blurRadius}
                  min={4}
                  max={60}
                  step={1}
                  defaultValue={28}
                  unit="px"
                  snapPoints={[8, 16, 28, 40, 52]}
                  onchange={(v) => editor.updateFrame('blurRadius', v)}
                />
                <StudioSlider
                  label="Brightness"
                  value={photo.edits.frame.blurBrightness}
                  min={-60}
                  max={40}
                  step={1}
                  defaultValue={-14}
                  snapPoints={[-40, -14, 0, 20]}
                  onchange={(v) => editor.updateFrame('blurBrightness', v)}
                />
                <StudioSlider
                  label="Saturation"
                  value={photo.edits.frame.blurSaturation}
                  min={-80}
                  max={40}
                  step={1}
                  defaultValue={-10}
                  snapPoints={[-50, -10, 0, 20]}
                  onchange={(v) => editor.updateFrame('blurSaturation', v)}
                />
              </div>
            {/if}

            <!-- Frame Finish Sliders -->
            <div class="space-y-3 pt-2.5 border-t border-white/[0.06]">
              <StudioSlider
                label="Corner Radius"
                value={photo.edits.frame.cornerRadius}
                min={0}
                max={12}
                step={0.5}
                defaultValue={0}
                unit="%"
                snapPoints={[0, 2, 4, 6, 8, 12]}
                coarseStep={1}
                onchange={(v) => editor.updateFrame('cornerRadius', v)}
              />
              <StudioSlider
                label="Shadow"
                value={photo.edits.frame.shadowOpacity}
                min={0}
                max={100}
                step={1}
                defaultValue={0}
                unit="%"
                snapPoints={[0, 25, 50, 75, 100]}
                onchange={(v) => editor.updateFrame('shadowOpacity', v)}
              />
              <StudioSlider
                label="Inner Border"
                value={photo.edits.frame.innerBorderWidth}
                min={0}
                max={12}
                step={1}
                defaultValue={0}
                unit="px"
                snapPoints={[0, 2, 4, 6, 8, 12]}
                coarseStep={1}
                onchange={(v) => editor.updateFrame('innerBorderWidth', v)}
              />
            </div>
          </section>
        {/if}

        <!-- Card 3: Crop & Transform -->
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
              Crop &amp; Straighten
            </h3>
            <button
              type="button"
              aria-pressed={editor.editingCrop}
              onclick={() => (editor.editingCrop = !editor.editingCrop)}
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor.editingCrop
                ? 'bg-[#0a84ff] text-white'
                : 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.14]'}"
            >
              <Crop class="w-3 h-3" aria-hidden="true" />
              <span>{editor.editingCrop ? 'Done' : 'Edit Crop'}</span>
            </button>
          </div>

          <!-- Crop Aspect Ratio Presets (Fixed Lock or Freeform) -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-medium text-[#8e8e93]">
                Crop Ratio
                {#if photo.edits.geometry.cropAspect !== 'free'}
                  <span class="text-[#64b5ff] ml-1 font-mono tabular-nums">
                    {formatRatioLabel(
                      photo.edits.geometry.cropAspect,
                      photo.edits.geometry.cropAspectInverted,
                      photo.edits.geometry.customCropW,
                      photo.edits.geometry.customCropH
                    )}
                  </span>
                {/if}
              </span>
              <button
                type="button"
                onclick={() => editor.toggleCropAspectOrientation()}
                disabled={photo.edits.geometry.cropAspect === 'free' ||
                  photo.edits.geometry.cropAspect === '1:1'}
                class="inline-flex items-center gap-1 text-[11px] text-[#98989d] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
                title="Swap crop portrait / landscape orientation"
              >
                <ArrowLeftRight class="w-3 h-3" aria-hidden="true" />
                <span>Flip</span>
              </button>
            </div>
            <div class="grid grid-cols-4 gap-1">
              {#each CROP_ASPECT_PRESETS as cp}
                {@const active = photo.edits.geometry.cropAspect === cp.id}
                <button
                  type="button"
                  aria-pressed={active}
                  onclick={() => editor.setCropAspect(cp.id)}
                  class="py-1.5 rounded-lg border text-[11px] font-medium font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {active
                    ? 'bg-white/[0.12] border-white/[0.24] text-white'
                    : 'bg-black/20 border-white/[0.06] text-[#aeaeb2] hover:bg-white/[0.06] hover:text-white'}"
                >
                  {cp.label}
                </button>
              {/each}
            </div>

            <!-- Custom Crop Ratio Inputs (W : H) -->
            {#if photo.edits.geometry.cropAspect === 'custom'}
              <div class="flex items-center gap-2 pt-1">
                <span class="text-[11px] text-[#8e8e93] shrink-0">Custom</span>
                <div class="flex-1 flex items-center gap-1.5">
                  <input
                    type="number"
                    name="custom-crop-width"
                    aria-label="Custom crop aspect ratio width"
                    min="0.1"
                    max="100"
                    step="any"
                    value={photo.edits.geometry.customCropW}
                    oninput={(e) => {
                      const v = parseFloat((e.currentTarget as HTMLInputElement).value);
                      if (v > 0) editor.setCustomCropAspect(v, photo.edits.geometry.customCropH);
                    }}
                    class="w-full px-2 py-1 rounded-md bg-black/35 border border-white/[0.1] text-center font-mono text-[11.5px] tabular-nums text-white focus-visible:outline-none focus-visible:border-[#0a84ff] focus-visible:ring-2 focus-visible:ring-[#0a84ff]/30"
                  />
                  <span class="text-[12px] font-mono text-[#8e8e93]" aria-hidden="true">:</span>
                  <input
                    type="number"
                    name="custom-crop-height"
                    aria-label="Custom crop aspect ratio height"
                    min="0.1"
                    max="100"
                    step="any"
                    value={photo.edits.geometry.customCropH}
                    oninput={(e) => {
                      const v = parseFloat((e.currentTarget as HTMLInputElement).value);
                      if (v > 0) editor.setCustomCropAspect(photo.edits.geometry.customCropW, v);
                    }}
                    class="w-full px-2 py-1 rounded-md bg-black/35 border border-white/[0.1] text-center font-mono text-[11.5px] tabular-nums text-white focus-visible:outline-none focus-visible:border-[#0a84ff] focus-visible:ring-2 focus-visible:ring-[#0a84ff]/30"
                  />
                </div>
              </div>
            {/if}
          </div>

          <div class="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              aria-label="Rotate 90° counterclockwise"
              onclick={() => editor.rotate90(-90)}
              class="flex flex-col items-center justify-center gap-1 py-2 rounded-lg bg-black/20 hover:bg-white/[0.08] border border-white/[0.06] text-[#d1d1d6] hover:text-white text-[10.5px] tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              title="Rotate 90° CCW"
            >
              <RotateCcw class="w-3.5 h-3.5" aria-hidden="true" />
              <span>-90°</span>
            </button>
            <button
              type="button"
              aria-label="Rotate 90° clockwise"
              onclick={() => editor.rotate90(90)}
              class="flex flex-col items-center justify-center gap-1 py-2 rounded-lg bg-black/20 hover:bg-white/[0.08] border border-white/[0.06] text-[#d1d1d6] hover:text-white text-[10.5px] tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              title="Rotate 90° CW"
            >
              <RotateCw class="w-3.5 h-3.5" aria-hidden="true" />
              <span>+90°</span>
            </button>
            <button
              type="button"
              aria-label="Flip horizontal"
              aria-pressed={photo.edits.geometry.flipH}
              onclick={() => editor.toggleFlip('h')}
              class="flex flex-col items-center justify-center gap-1 py-2 rounded-lg border text-[10.5px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {photo.edits
                .geometry.flipH
                ? 'bg-[#0a84ff]/20 border-[#0a84ff]/50 text-[#64b5ff]'
                : 'bg-black/20 hover:bg-white/[0.08] border-white/[0.06] text-[#d1d1d6] hover:text-white'}"
              title="Flip Horizontal"
            >
              <FlipHorizontal2 class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Flip H</span>
            </button>
            <button
              type="button"
              aria-label="Flip vertical"
              aria-pressed={photo.edits.geometry.flipV}
              onclick={() => editor.toggleFlip('v')}
              class="flex flex-col items-center justify-center gap-1 py-2 rounded-lg border text-[10.5px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {photo.edits
                .geometry.flipV
                ? 'bg-[#0a84ff]/20 border-[#0a84ff]/50 text-[#64b5ff]'
                : 'bg-black/20 hover:bg-white/[0.08] border-white/[0.06] text-[#d1d1d6] hover:text-white'}"
              title="Flip Vertical"
            >
              <FlipVertical2 class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Flip V</span>
            </button>
          </div>

          <StudioSlider
            label="Straighten"
            value={photo.edits.geometry.straighten}
            min={-45}
            max={45}
            step={0.5}
            defaultValue={0}
            unit="°"
            snapPoints={[-30, -15, 0, 15, 30]}
            coarseStep={5}
            onchange={(v) => editor.setStraighten(v)}
          />
        </section>

        {#if editor.photos.length > 1}
          <button
            type="button"
            onclick={() => editor.applyFrameToAll()}
            class="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] font-medium text-[#f5f5f7] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
          >
            <Layers class="w-3.5 h-3.5 text-[#98989d]" aria-hidden="true" />
            <span>Apply Frame to All {editor.photos.length} Photos</span>
          </button>
        {/if}

      <!-- ==================== TAB 2: ADJUST ==================== -->
      {:else if editor.activeTab === 'adjust'}
        <!-- Looks Card -->
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
              Looks
            </h3>
            <button
              type="button"
              onclick={() => editor.resetAdjustments()}
              class="text-[11.5px] text-[#8e8e93] hover:text-[#0a84ff] transition-colors cursor-pointer rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
            >
              Reset
            </button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            {#each COLOR_STYLE_PRESETS as preset}
              <button
                type="button"
                onclick={() => editor.applyColorPreset(preset.id)}
                class="px-2.5 py-1.5 rounded-lg bg-black/25 hover:bg-white/[0.1] border border-white/[0.07] text-[11.5px] font-medium text-[#e5e5ea] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
              >
                {preset.name}
              </button>
            {/each}
          </div>
        </section>

        <!-- Light Card -->
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3">
          <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
            Light
          </h3>
          <StudioSlider
            label="Exposure"
            value={photo.edits.adjustments.exposure}
            min={-2}
            max={2}
            step={0.05}
            defaultValue={0}
            unit="EV"
            snapPoints={[-1, -0.5, 0, 0.5, 1]}
            coarseStep={0.25}
            onchange={(v) => editor.updateAdjustment('exposure', v)}
          />
          <StudioSlider
            label="Contrast"
            value={photo.edits.adjustments.contrast}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('contrast', v)}
          />
          <StudioSlider
            label="Highlights"
            value={photo.edits.adjustments.highlights}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('highlights', v)}
          />
          <StudioSlider
            label="Shadows"
            value={photo.edits.adjustments.shadows}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('shadows', v)}
          />
        </section>

        <!-- Color Card -->
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3">
          <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
            Color
          </h3>
          <StudioSlider
            label="Warmth"
            value={photo.edits.adjustments.warmth}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('warmth', v)}
          />
          <StudioSlider
            label="Tint"
            value={photo.edits.adjustments.tint}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('tint', v)}
          />
          <StudioSlider
            label="Vibrance"
            value={photo.edits.adjustments.vibrance}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('vibrance', v)}
          />
          <StudioSlider
            label="Saturation"
            value={photo.edits.adjustments.saturation}
            min={-100}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('saturation', v)}
          />
        </section>

        <!-- Detail Card -->
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3">
          <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
            Detail
          </h3>
          <StudioSlider
            label="Sharpen"
            value={photo.edits.adjustments.sharpen}
            min={0}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('sharpen', v)}
          />
          <StudioSlider
            label="Vignette"
            value={photo.edits.adjustments.vignette}
            min={0}
            max={100}
            defaultValue={0}
            onchange={(v) => editor.updateAdjustment('vignette', v)}
          />
        </section>

        {#if editor.photos.length > 1}
          <button
            type="button"
            onclick={() => editor.applyAllEditsToAll()}
            class="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] font-medium text-[#f5f5f7] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
          >
            <Layers class="w-3.5 h-3.5 text-[#98989d]" aria-hidden="true" />
            <span>Sync Edits to All {editor.photos.length} Photos</span>
          </button>
        {/if}

      <!-- ==================== TAB 3: EXPORT ==================== -->
      {:else}
        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3.5">
          <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
            Format &amp; Quality
          </h3>

          <div class="grid grid-cols-3 gap-0.5 p-[3px] rounded-[9px] bg-black/35 ring-1 ring-inset ring-white/[0.06]">
            {#each exportFormats as fmt}
              <button
                type="button"
                aria-pressed={editor.exportSettings.format === fmt.id}
                onclick={() => (editor.exportSettings.format = fmt.id)}
                class="py-1.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {editor
                  .exportSettings.format === fmt.id
                  ? 'bg-[#2c2c2e] text-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-[#98989d] hover:text-white'}"
              >
                <span translate="no">{fmt.label}</span>
              </button>
            {/each}
          </div>

          {#if editor.exportSettings.format !== 'png'}
            <StudioSlider
              label="Quality"
              value={editor.exportSettings.quality}
              min={50}
              max={100}
              step={1}
              defaultValue={92}
              unit="%"
              snapPoints={[75, 85, 92, 100]}
              onchange={(v) => (editor.exportSettings.quality = v)}
            />
          {/if}
        </section>

        <section class="rounded-xl bg-white/[0.035] border border-white/[0.06] p-3 space-y-3">
          <h3 class="text-[12px] font-semibold tracking-[-0.01em] text-[#e5e5ea]">
            Resolution
          </h3>
          <div class="grid grid-cols-2 gap-1.5">
            {#each resolutionOptions as opt}
              {@const active = editor.exportSettings.resolutionPreset === opt.id}
              <button
                type="button"
                aria-pressed={active}
                onclick={() => (editor.exportSettings.resolutionPreset = opt.id)}
                class="flex flex-col items-start px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] {active
                  ? 'bg-white/[0.12] border-white/[0.24] text-white'
                  : 'bg-black/20 border-white/[0.06] text-[#d1d1d6] hover:bg-white/[0.06]'}"
              >
                <span class="text-[12px] font-medium">{opt.label}</span>
                <span class="text-[10.5px] tabular-nums {active ? 'text-[#d1d1d6]' : 'text-[#8e8e93]'}">{opt.desc}</span>
              </button>
            {/each}
          </div>

          <label class="block pt-1">
            <span class="text-[11px] font-medium text-[#8e8e93]">Filename Suffix</span>
            <input
              type="text"
              name="export-suffix"
              autocomplete="off"
              spellcheck={false}
              bind:value={editor.exportSettings.suffix}
              class="mt-1.5 w-full px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/[0.08] text-[12.5px] font-mono text-[#f5f5f7] focus-visible:outline-none focus-visible:border-[#0a84ff] focus-visible:ring-2 focus-visible:ring-[#0a84ff]/30"
              placeholder="_ig…"
            />
          </label>
        </section>

        <!-- Export Summary Card -->
        {#if layout}
          <div class="p-3 rounded-xl bg-black/25 border border-white/[0.06] space-y-2 text-[12px]">
            <div class="flex justify-between text-[#98989d]">
              <span>Dimensions</span>
              <span class="font-mono tabular-nums text-[#f5f5f7]">
                {layout.canvasWidth} × {layout.canvasHeight}&nbsp;px
              </span>
            </div>
            <div class="flex justify-between text-[#98989d]">
              <span>Color Profile</span>
              <span class="font-mono text-[#f5f5f7]">
                <span translate="no">sRGB</span>
              </span>
            </div>
            <div class="flex justify-between text-[#98989d]">
              <span>Format</span>
              <span class="font-mono tabular-nums uppercase text-[#f5f5f7]">
                <span translate="no">{editor.exportSettings.format}</span>{editor.exportSettings.format !== 'png'
                  ? ` · ${editor.exportSettings.quality}%`
                  : ''}
              </span>
            </div>
          </div>
        {/if}

        <div class="space-y-2 pt-0.5">
          <button
            type="button"
            disabled={editor.isExporting}
            onclick={() => editor.exportCurrent()}
            class="w-full py-2.5 rounded-xl bg-[#0a84ff] hover:bg-[#2997ff] text-white font-medium text-[13px] transition-colors disabled:opacity-35 cursor-pointer flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {#if editor.isExporting}
              <Loader2 class="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Exporting…</span>
            {:else}
              <Download class="w-4 h-4" aria-hidden="true" />
              <span>Export Photo</span>
            {/if}
          </button>

          {#if editor.photos.length > 1}
            <button
              type="button"
              disabled={editor.isExporting}
              onclick={() => editor.exportAll()}
              class="w-full py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[#f5f5f7] font-medium text-[12.5px] transition-colors disabled:opacity-35 cursor-pointer flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]"
            >
              {#if editor.exportProgress}
                <Loader2 class="w-4 h-4 animate-spin text-[#0a84ff]" aria-hidden="true" />
                <span class="tabular-nums">
                  Exporting {editor.exportProgress.current} / {editor.exportProgress.total}…
                </span>
              {:else}
                <Layers class="w-4 h-4 text-[#98989d]" aria-hidden="true" />
                <span>Export All {editor.photos.length} Photos</span>
              {/if}
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</aside>
