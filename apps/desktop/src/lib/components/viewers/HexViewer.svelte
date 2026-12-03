<script lang="ts">
  // Bytes: 16-byte rows with offset and ASCII columns, read in 64 KiB
  // pages (`fs_read_range`) as rows come into view, and a data inspector for the selected byte. The
  // bar: Little / Big endian, the inspector, an offset to go to. A click or the arrow keys select a
  // byte. View only; executables and unknown binaries open here, never with their app. A new version
  // on disk is read again at the same place.
  import { untrack } from 'svelte';
  import { Button, IconButton, Input } from '$lib/components/ui';
  import { PanelRight } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { asciiOf, hex, inspect, keepPage, offsetWidth, PAGE_BYTES, ROW_BYTES } from '$lib/workspace/hex';
  import { keepsLine } from '../file/pane';
  import PaneEdge, { paneWidth } from '../shell/PaneEdge.svelte';
  import BarGap from './BarGap.svelte';
  import CannotShow from './CannotShow.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';

  let { root, target, stat }: ViewerProps = $props();
  const t = i18n.t;
  /** The row the facts stand in, and what it leaves the view at least. */
  let across = $state(0);
  const VIEW = 320;
  let most = $derived(across > 0 ? across - VIEW : Infinity);

  const ROW = 20;
  /** Pages kept at once (64 KiB each). */
  const KEEP = 48;
  /** Room under the last row for the bar. */
  const ROOM = 72;

  let pages = $state.raw<Record<number, Uint8Array>>({});
  let failed = $state(false);
  let scrollTop = $state(0);
  let height = $state(400);
  let selected = $state<number | null>(null);
  let little = $state(true);
  let inspector = $state(true);
  let goTo = $state('');
  let scroller = $state<HTMLElement | undefined>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which pages were asked for, not state
  let asked = new Set<number>();
  const order: number[] = [];

  let size = $derived(stat.size);
  let rows = $derived(Math.ceil(size / ROW_BYTES));
  let width = $derived(offsetWidth(size));

  async function page(n: number): Promise<void> {
    if (asked.has(n) || n * PAGE_BYTES >= size) return;
    asked.add(n);
    try {
      const r = await workspace.fsReadRange(root.id, target.path, n * PAGE_BYTES, PAGE_BYTES);
      if (r.status !== 'ok') {
        if (n === 0) failed = true;
        asked.delete(n);
        return;
      }
      const dropped = keepPage(order, n, KEEP);
      for (const old of dropped) asked.delete(old);
      const next = Object.entries({ ...pages, [n]: new Uint8Array(r.data) }).filter(
        ([k]) => !dropped.includes(Number(k)),
      );
      pages = Object.fromEntries(next);
    } catch {
      asked.delete(n);
    }
  }

  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 20));
  let to = $derived(Math.min(rows, Math.ceil((scrollTop + height) / ROW) + 20));

  /** The pages the rows in view are on. */
  function span(): [first: number, last: number] {
    return [
      Math.floor((from * ROW_BYTES) / PAGE_BYTES),
      Math.floor((Math.max(from, to - 1) * ROW_BYTES) / PAGE_BYTES),
    ];
  }

  function want(): void {
    const [first, last] = span();
    for (let p = first; p <= last; p++) void page(p);
  }

  $effect(want);

  // A new version: the pages in view are read again where the view is; the others are of the old
  // version, so they go and are read when they come into view.
  $effect(() => {
    void stat.version.tag;
    untrack(() => {
      const [first, last] = span();
      const kept = (p: number) => p >= first && p <= last;
      pages = Object.fromEntries(Object.entries(pages).filter(([k]) => kept(Number(k))));
      order.splice(0, order.length, ...order.filter(kept));
      asked = new Set();
      failed = false;
      want();
    });
  });

  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k));

  function byteAt(offset: number): number | null {
    const p = pages[Math.floor(offset / PAGE_BYTES)];
    const v = p?.[offset % PAGE_BYTES];
    return v === undefined ? null : v;
  }

  function bytesFrom(offset: number, count: number): Uint8Array {
    const out: number[] = [];
    for (let i = 0; i < count && offset + i < size; i++) {
      const b = byteAt(offset + i);
      if (b === null) break;
      out.push(b);
    }
    return new Uint8Array(out);
  }

  let readings = $derived(selected === null ? [] : inspect(bytesFrom(selected, 8), little));

  /** Selects a byte and brings it into view. */
  function select(offset: number): void {
    if (size === 0) return;
    selected = Math.min(size - 1, Math.max(0, offset));
    const top = Math.floor(selected / ROW_BYTES) * ROW;
    if (scroller && (top < scroller.scrollTop || top + ROW > scroller.scrollTop + height - ROOM))
      scroller.scrollTop = Math.max(0, top - height / 3);
  }

  function pick(event: MouseEvent): void {
    const at = (event.target as HTMLElement).closest<HTMLElement>('[data-byte]')?.dataset.byte;
    if (at !== undefined) selected = Number(at);
  }

  function keys(event: KeyboardEvent): void {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -ROW_BYTES,
      ArrowDown: ROW_BYTES,
      PageUp: -ROW_BYTES * Math.floor(height / ROW),
      PageDown: ROW_BYTES * Math.floor(height / ROW),
    };
    const by = step[event.key];
    if (by === undefined) return;
    event.preventDefault();
    select((selected ?? 0) + (selected === null ? 0 : by));
  }

  function jump(): void {
    const text = goTo.trim().toLowerCase();
    const n = text.startsWith('0x') ? Number.parseInt(text.slice(2), 16) : Number.parseInt(text, 10);
    if (Number.isFinite(n) && n >= 0) select(n);
  }
</script>

<div class="flex h-full min-h-0" bind:clientWidth={across} data-hex-viewer>
  {#if failed}
    <CannotShow {root} path={target.path} {stat} text={t('layout.viewer.failed')} failed />
  {:else}
    <div class="relative min-h-0 min-w-0 flex-1">
      <div
        bind:this={scroller}
        class="absolute inset-0 overflow-auto font-mono text-code focus-inset"
        bind:clientHeight={height}
        onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
        onclick={pick}
        onkeydown={keys}
        tabindex="0"
        role="grid"
        aria-label={t('viewer.bar.bytes')}
        aria-activedescendant={selected === null ? undefined : `byte-${selected}`}
      >
        <div class="relative" style:height="{rows * ROW + ROOM}px">
          {#each shown as r (r)}
            {@const offset = r * ROW_BYTES}
            {@const count = Math.min(ROW_BYTES, size - offset)}
            <div
              class="absolute left-0 flex gap-4 px-4 whitespace-pre"
              style:top="{r * ROW}px"
              style:height="{ROW}px"
              role="row"
            >
              <span class="text-faint tabular-nums select-none">{hex(offset, width)}</span>
              <span class="flex">
                {#each Array.from({ length: ROW_BYTES }, (_, k) => k) as k (k)}
                  {@const b = k < count ? byteAt(offset + k) : null}
                  <span
                    id={k < count ? `byte-${offset + k}` : undefined}
                    role={k < count ? 'gridcell' : undefined}
                    aria-selected={k < count ? selected === offset + k : undefined}
                    data-byte={k < count ? offset + k : undefined}
                    class={cn(
                      'w-[2.4ch] rounded-xs text-center',
                      k === 8 && 'ml-[1ch]',
                      b === null || b === 0 ? 'text-faint' : 'text-nav',
                      selected === offset + k && 'bg-selected text-fg',
                    )}
                  >
                    {k < count ? (b === null ? '··' : hex(b, 2)) : '  '}
                  </span>
                {/each}
              </span>
              <span class="text-muted">
                {#each Array.from({ length: count }, (_, k) => k) as k (k)}{@const b = byteAt(
                    offset + k,
                  )}<span
                    class={selected === offset + k ? 'bg-selected text-fg' : undefined}
                    data-byte={offset + k}
                  >
                    {b === null ? ' ' : asciiOf(b)}
                  </span>{/each}
              </span>
            </div>
          {/each}
        </div>
      </div>
      <ViewerBar label={t('viewer.bar.bytes')}>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => (little = !little)}
          data-hex-order={little ? 'little' : 'big'}
        >
          {little ? t('preview.hex.little') : t('preview.hex.big')}
        </Button>
        <IconButton
          size="sm"
          icon={PanelRight}
          label={t('preview.hex.inspector')}
          active={inspector}
          onclick={() => (inspector = !inspector)}
        />
        <BarGap />
        <Input
          size="xs"
          class="w-32"
          bind:value={goTo}
          placeholder={t('viewer.bar.goToOffset')}
          aria-label={t('viewer.bar.goToOffset')}
          onkeydown={(e) => {
            if (e.key === 'Enter') jump();
          }}
          data-go-to-offset
        />
      </ViewerBar>
    </div>
    {#if inspector}
      <PaneEdge id="hexSide" label={t('viewer.sideWidth')} pane="after" max={most} />
      <!-- Wide enough for a 64-bit number, 20 digits and their label, in the large text too. -->
      <aside
        class="flex shrink-0 flex-col surface-side border-l border-line text-label"
        style:width="{paneWidth('hexSide', most)}px"
        data-hex-inspector
        {@attach keepsLine}
      >
        <p class="flex h-8 shrink-0 items-center px-3 text-muted">
          {selected === null
            ? t('preview.hex.inspector')
            : t('preview.hex.offset', { offset: hex(selected, width) })}
        </p>
        {#if selected === null}
          <p class="px-3 text-faint">{t('preview.hex.pick')}</p>
        {:else}
          <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 px-3 font-mono text-code">
            {#each readings as r (r.label)}
              <dt class="text-faint">{r.label}</dt>
              <dd class="wrap-anywhere text-nav select-text">{r.value}</dd>
            {/each}
          </dl>
        {/if}
      </aside>
    {/if}
  {/if}
</div>
