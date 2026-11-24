<script lang="ts">
  // Fonts (W5-05; ide-program §2.10): the facts come from Rust (names, licence, axes, character
  // ranges), the glyphs from the webview's own font loader, which sanitizes the file; the bytes
  // come through `dardanus-fs`. The font is used inside this view only.
  import { onMount } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { FontPreview } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { fileUrl, workspace } from '$lib/workspace';
  import { characters, covers } from '$lib/workspace/previewData';
  import PreviewNotes from './PreviewNotes.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;
  const SIZES = [14, 20, 28, 40, 64];
  const STEP = 480;

  let font = $state.raw<FontPreview | null>(null);
  let problem = $state<string | null>(null);
  let loaded = $state<'loading' | 'ok' | 'refused'>('loading');
  let face = $derived(font?.faces[0] ?? null);
  let sample = $state('');
  let limit = $state(STEP);
  let values = $state<Record<string, number>>({});
  /** A family name of this view's own: nothing else in the page uses it. */
  const family = `dardanus-preview-${crypto.randomUUID()}`;

  let ranges = $derived(face?.ranges ?? []);
  let chars = $derived(characters(ranges, limit));
  let variation = $derived(
    Object.entries(values)
      .map(([tag, v]) => `"${tag}" ${v}`)
      .join(', ') || undefined,
  );

  interface Axis {
    tag: string;
    min: number;
    value: number;
    max: number;
  }
  let axes = $derived(
    (face?.axes ?? []).flatMap((a): Axis[] =>
      a.min !== null && a.max !== null && a.default !== null && /^[A-Za-z0-9 ]{4}$/u.test(a.tag)
        ? [{ tag: a.tag, min: a.min, value: a.default, max: a.max }]
        : [],
    ),
  );

  async function facing(): Promise<void> {
    try {
      const r = await workspace.previewFont(root.id, target.path);
      if (r.status !== 'ok') {
        problem = r.error.code ?? 'other';
        return;
      }
      font = r.data as FontPreview;
      const first = font.faces[0];
      if (!first) return;
      sample = covers(first.ranges, 'АБВабв')
        ? t('preview.font.sampleCyrillic')
        : covers(first.ranges, 'ABCabc')
          ? t('preview.font.sample')
          : characters(first.ranges, 24).join('');
      values = Object.fromEntries(axes.map((a) => [a.tag, a.value]));
    } catch {
      problem = 'other';
    }
  }

  onMount(() => {
    void facing();
    const url = fileUrl(root, target.path);
    if (!url) {
      loaded = 'refused';
      return;
    }
    let added: FontFace | null = null;
    let alive = true;
    const ff = new FontFace(family, `url("${url}")`, { weight: '1 1000' });
    ff.load()
      .then((f) => {
        if (!alive) return;
        document.fonts.add(f);
        added = f;
        loaded = 'ok';
      })
      .catch(() => {
        if (alive) loaded = 'refused';
      });
    return () => {
      alive = false;
      if (added) document.fonts.delete(added);
    };
  });

  let facts = $derived.by(() => {
    if (!face) return [];
    const rows: [string, string | null | undefined][] = [
      [t('preview.font.version'), face.version],
      [t('preview.font.designer'), face.designer],
      [t('preview.font.manufacturer'), face.manufacturer],
      [t('preview.font.copyright'), face.copyright],
      [t('preview.font.trademark'), face.trademark],
      [t('preview.font.license'), face.license],
      [t('preview.font.licenseUrl'), face.licenseUrl],
      [t('preview.font.postscript'), face.postscriptName],
      [t('preview.font.unitsPerEm'), String(face.unitsPerEm)],
    ];
    return rows.filter((r): r is [string, string] => !!r[1]);
  });
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-font-viewer={font ? loaded : 'loading'}>
    <div class="min-h-0 flex-1 overflow-auto">
      {#if !font || !face}
        <p class="p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
      {:else}
        <div class="mx-auto max-w-[920px] px-8 py-6">
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 class="text-[20px] font-semibold text-foreground">
              {face.fullName ?? face.family ?? target.path.split('/').pop()}
            </h2>
            <p class="text-[12.5px] text-faint">
              {t('preview.font.weight', { n: face.weight })}
              {#if face.italic}· {t('preview.font.italic')}{/if}
              {#if face.monospaced}· {t('preview.font.monospaced')}{/if}
              {#if face.axes.length > 0}· {t('preview.font.variable')}{/if}
            </p>
          </div>
          {#if loaded === 'refused'}
            <p class="mt-3 text-[13px] text-state-attention" role="status">{t('preview.font.refused')}</p>
          {:else if loaded === 'loading'}
            <p class="mt-3 text-[13px] text-faint">{t('preview.font.loading')}</p>
          {:else}
            <input
              type="text"
              class="mt-4 h-8 w-full rounded-md border border-border bg-transparent px-2.5 text-[13px] text-foreground outline-none focus:border-ring"
              aria-label={t('preview.font.sampleLabel')}
              maxlength="200"
              bind:value={sample}
            />
            {#each axes.filter((a) => a.tag in values) as axis (axis.tag)}
              <label class="mt-2 flex items-center gap-3 text-[12px] text-faint">
                <span class="w-12 font-mono">{axis.tag}</span>
                <input
                  type="range"
                  class="flex-1"
                  min={axis.min}
                  max={axis.max}
                  step={(axis.max - axis.min) / 100 || 1}
                  bind:value={values[axis.tag]}
                />
                <span class="w-12 text-right tabular-nums">{Math.round(values[axis.tag])}</span>
              </label>
            {/each}
            <div class="mt-4 space-y-3 overflow-hidden" data-font-sample>
              {#each SIZES as size (size)}
                <div class="flex items-baseline gap-4">
                  <span class="w-8 shrink-0 text-right text-[11px] text-faint tabular-nums">{size}</span>
                  <span
                    class="truncate text-foreground"
                    style:font-family={`"${family}"`}
                    style:font-size="{size}px"
                    style:font-weight="400"
                    style:font-variation-settings={variation}
                    style:line-height="1.35"
                  >
                    {sample}
                  </span>
                </div>
              {/each}
            </div>
            {#if chars.length > 0}
              <h3 class="mt-7 mb-2 text-[13px] font-medium text-muted-foreground">
                {t('preview.font.characterMap')}
              </h3>
              <div class="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-px" data-font-characters>
                {#each chars as ch (ch)}
                  <span
                    class="grid h-11 place-items-center rounded text-[22px] text-body hover:bg-hover"
                    style:font-family={`"${family}"`}
                    style:font-variation-settings={variation}
                    title={`U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`}
                  >
                    {ch}
                  </span>
                {/each}
              </div>
              {#if chars.length >= limit}
                <button
                  type="button"
                  class="mt-3 text-[12.5px] text-muted-foreground hover:text-foreground"
                  onclick={() => (limit += STEP)}
                >
                  {t('preview.font.more')}
                </button>
              {/if}
            {/if}
          {/if}
          <h3 class="mt-7 mb-2 text-[13px] font-medium text-muted-foreground">{t('preview.font.details')}</h3>
          <dl class="grid grid-cols-[150px_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            {#each facts as [name, value] (name)}
              <dt class="text-faint">{name}</dt>
              <dd class="break-words whitespace-pre-wrap text-body select-text">{value}</dd>
            {/each}
          </dl>
        </div>
      {/if}
    </div>
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
    >
      {#if font && face}
        <span>{t('preview.font.glyphs', { count: face.glyphs.toLocaleString() })}</span>
        <span aria-hidden="true">·</span>
        <span>{t('preview.font.characters', { count: face.characters.toLocaleString() })}</span>
        <PreviewNotes notes={font.notes} />
      {/if}
      <span class="flex-1"></span>
      <span>{formatBytes(stat.size)}</span>
      {#if font}<span aria-hidden="true">·</span><span>{font.format}</span>{/if}
    </footer>
  </div>
{/if}
