<script lang="ts">
  // Fonts: the facts come from Rust (names, licence, axes, character
  // ranges), the glyphs from the webview's own font loader, which sanitizes the file; the bytes come
  // through `monolith-fs`. The font is used inside this view only. The bar: the sample text, its size
  // and the characters. Family, style, version and glyphs go to the file popover. A new version on
  // disk is loaded again.
  import { Button, ErrorState, IconButton, Input, LoadingState, Menu, Slider, Tip } from '$lib/components/ui';
  import { Grid2x2 } from '$lib/components/ui/icons';
  import type { FontPreview } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { fileUrl, workspace } from '$lib/workspace';
  import { characters, covers, noteKey } from '$lib/workspace/previewData';
  import BarGap from './BarGap.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts } = $derived(props);
  const t = i18n.t;
  const SIZES = [14, 20, 28, 40, 64];
  const STEP = 480;

  let font = $state.raw<FontPreview | null>(null);
  let problem = $state<string | null>(null);
  let loaded = $state<'loading' | 'ok' | 'refused'>('loading');
  let face = $derived(font?.faces[0] ?? null);
  let sample = $state('');
  /** One size, or every one of SIZES ('all'). */
  let size = $state('all');
  let showChars = $state(true);
  let limit = $state(STEP);
  let values = $state<Record<string, number>>({});
  /** A family name of this view's own: nothing else in the page uses it. */
  const family = `monolith-preview-${crypto.randomUUID()}`;

  let ranges = $derived(face?.ranges ?? []);
  let chars = $derived(characters(ranges, limit));
  let variation = $derived(
    Object.entries(values)
      .map(([tag, v]) => `"${tag}" ${v}`)
      .join(', ') || undefined,
  );
  let sizes = $derived(size === 'all' ? SIZES : [Number(size)]);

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

  // The facts, again for each version.
  $effect(() => {
    const { id } = root;
    const { path } = target;
    void stat.version.tag;
    let alive = true;
    void workspace
      .previewFont(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          problem = r.error.code ?? 'other';
          return;
        }
        problem = null;
        const had = font !== null;
        font = r.data as FontPreview;
        const first = font.faces[0];
        if (!first || had) return;
        sample = covers(first.ranges, 'АБВабв')
          ? t('preview.font.sampleCyrillic')
          : covers(first.ranges, 'ABCabc')
            ? t('preview.font.sample')
            : characters(first.ranges, 24).join('');
        values = Object.fromEntries(axes.map((a) => [a.tag, a.value]));
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    return () => {
      alive = false;
    };
  });

  // The glyphs, again for each version (the address carries it, so the loader reads the file anew).
  $effect(() => {
    const url = fileUrl(root, target.path);
    const tag = stat.version.tag;
    if (!url) {
      loaded = 'refused';
      return;
    }
    let added: FontFace | null = null;
    let alive = true;
    const source = url.startsWith('http') ? `${url}?v=${encodeURIComponent(tag)}` : url;
    const ff = new FontFace(family, `url("${source}")`, { weight: '1 1000' });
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

  $effect(() => {
    if (!face) return onfacts?.([]);
    const style = [
      t('preview.font.weight', { n: face.weight }),
      ...(face.italic ? [t('preview.font.italic')] : []),
      ...(face.monospaced ? [t('preview.font.monospaced')] : []),
      ...(face.axes.length > 0 ? [t('preview.font.variable')] : []),
    ].join(', ');
    onfacts?.([
      ...(face.family ? [{ key: 'viewer.fact.family' as const, value: face.family }] : []),
      { key: 'viewer.fact.style', value: style },
      ...(face.version ? [{ key: 'viewer.fact.version' as const, value: face.version }] : []),
      { key: 'viewer.fact.glyphs', value: face.glyphs.toLocaleString() },
    ]);
  });

  let details = $derived.by(() => {
    if (!face) return [];
    const rows: [string, string | null | undefined][] = [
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

  const codePoint = (ch: string) =>
    `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else if font && !face}
  <!-- Read, and no face in it: not the font its name says. -->
  <PreviewProblem {...props} code="damaged" />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-font-viewer={font ? loaded : 'loading'}>
    {#if !face}
      <LoadingState scale="page" />
    {:else}
      <div class="relative min-h-0 flex-1">
        <div class="absolute inset-0 overflow-auto">
          <div class="mx-auto max-w-[920px] px-8 pt-6 pb-[72px]">
            <h2 class="text-page text-fg">{face.fullName ?? face.family ?? target.path.split('/').pop()}</h2>
            {#if loaded === 'refused'}
              <ErrorState text={t('preview.font.refused')} />
            {:else if loaded === 'loading'}
              <LoadingState text={t('preview.font.loading')} />
            {:else}
              {#each axes.filter((a) => a.tag in values) as axis (axis.tag)}
                <div class="mt-3 flex items-center gap-3 text-label text-muted">
                  <span class="w-12 font-mono">{axis.tag}</span>
                  <Slider
                    class="flex-1"
                    label={axis.tag}
                    min={axis.min}
                    max={axis.max}
                    step={(axis.max - axis.min) / 100 || 1}
                    bind:value={values[axis.tag]}
                  />
                  <span class="w-12 text-right tabular-nums">{Math.round(values[axis.tag] ?? 0)}</span>
                </div>
              {/each}
              <div class="mt-5 space-y-3 overflow-hidden" data-font-sample>
                {#each sizes as px (px)}
                  <div class="flex items-baseline gap-4">
                    <span class="w-8 shrink-0 text-right text-label text-faint tabular-nums">{px}</span>
                    <span
                      class="truncate text-fg"
                      style:font-family={`"${family}"`}
                      style:font-size="{px}px"
                      style:font-weight="400"
                      style:font-variation-settings={variation}
                      style:line-height="1.35"
                    >
                      {sample}
                    </span>
                  </div>
                {/each}
              </div>
              {#if showChars && chars.length > 0}
                <h3 class="mt-7 mb-2 text-base font-semibold text-muted">{t('preview.font.characterMap')}</h3>
                <div class="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-px" data-font-characters>
                  {#each chars as ch (ch)}
                    <Tip text={codePoint(ch)}>
                      {#snippet children({ props })}
                        <span
                          {...props}
                          class="grid h-11 place-items-center rounded-xs text-page text-nav over:bg-hover"
                          style:font-family={`"${family}"`}
                          style:font-variation-settings={variation}
                        >
                          {ch}
                        </span>
                      {/snippet}
                    </Tip>
                  {/each}
                </div>
                {#if chars.length >= limit}
                  <span class="mt-3 block">
                    <Button size="sm" variant="ghost" onclick={() => (limit += STEP)}>
                      {t('preview.font.more')}
                    </Button>
                  </span>
                {/if}
              {/if}
            {/if}
            {#if details.length > 0}
              <h3 class="mt-7 mb-2 text-base font-semibold text-muted">{t('preview.font.details')}</h3>
              <dl class="grid grid-cols-[150px_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-base">
                {#each details as [name, value] (name)}
                  <dt class="text-faint">{name}</dt>
                  <dd class="wrap-anywhere whitespace-pre-wrap text-nav select-text">{value}</dd>
                {/each}
              </dl>
            {/if}
          </div>
        </div>
        {#if loaded === 'ok'}
          <ViewerBar label={t('viewer.bar.font')}>
            <Input
              size="xs"
              class="w-64"
              maxlength={200}
              aria-label={t('preview.font.sampleLabel')}
              bind:value={sample}
            />
            <Menu.Root kind="pick">
              <Menu.Trigger>
                {#snippet child({ props: trigger })}
                  <Button
                    {...trigger}
                    size="sm"
                    variant="ghost"
                    aria-label={t('viewer.bar.size')}
                    data-font-size
                  >
                    {size === 'all' ? t('viewer.bar.allSizes') : `${size} px`}
                  </Button>
                {/snippet}
              </Menu.Trigger>
              <Menu.Content side="top" label={t('viewer.bar.size')}>
                <Menu.Picks value={size} onchange={(v) => (size = v)}>
                  <Menu.Pick value="all">{t('viewer.bar.allSizes')}</Menu.Pick>
                  {#each SIZES as px (px)}
                    <Menu.Pick value={String(px)}>{px} px</Menu.Pick>
                  {/each}
                </Menu.Picks>
              </Menu.Content>
            </Menu.Root>
            <BarGap />
            <IconButton
              size="sm"
              icon={Grid2x2}
              label={t('preview.font.characterMap')}
              active={showChars}
              onclick={() => (showChars = !showChars)}
            />
          </ViewerBar>
        {/if}
      </div>
    {/if}
    <ViewerNote
      notes={(font?.notes ?? []).map((n) => ({ id: n.code, text: t(noteKey(n), { count: n.count }) }))}
    />
  </div>
{/if}
