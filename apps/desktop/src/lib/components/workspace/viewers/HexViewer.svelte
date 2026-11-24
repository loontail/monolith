<script lang="ts">
  // Bytes (W3-06b; ide-program §2.11): 16-byte rows with offset and ASCII columns, read in
  // 64 KiB pages (`fs_read_range`) as rows come into view, and a data inspector for the byte
  // the user clicks. View only; executables and unknown binaries open here, never with
  // their app.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { asciiOf, hex, inspect, offsetWidth, PAGE_BYTES, ROW_BYTES } from '$lib/workspace/hex';
  import type { ViewerProps } from './types';

  let { root, target, stat }: ViewerProps = $props();
  const t = i18n.t;

  const ROW = 20;
  /** Pages kept at once (64 KiB each). */
  const KEEP = 48;

  let pages = $state.raw<Record<number, Uint8Array>>({});
  let failed = $state<string | null>(null);
  let scrollTop = $state(0);
  let height = $state(400);
  let selected = $state<number | null>(null);
  let little = $state(true);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which pages were asked for, not state
  const asked = new Set<number>();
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
        if (n === 0) failed = t('layout.viewer.failed');
        asked.delete(n);
        return;
      }
      order.push(n);
      const dropped = order.length > KEEP ? order.splice(0, order.length - KEEP) : [];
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
  $effect(() => {
    const first = Math.floor((from * ROW_BYTES) / PAGE_BYTES);
    const last = Math.floor((Math.max(from, to - 1) * ROW_BYTES) / PAGE_BYTES);
    for (let p = first; p <= last; p++) void page(p);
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
</script>

<div class="flex h-full min-h-0" data-hex-viewer>
  {#if failed}
    <p class="p-6 text-[13px] text-muted-foreground" role="status">{failed}</p>
  {:else}
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        class="relative min-h-0 flex-1 overflow-auto font-mono text-[12.5px]"
        bind:clientHeight={height}
        onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
      >
        <div class="relative" style:height="{rows * ROW}px">
          {#each shown as r (r)}
            {@const offset = r * ROW_BYTES}
            {@const count = Math.min(ROW_BYTES, size - offset)}
            <div
              class="absolute left-0 flex gap-4 px-4 whitespace-pre"
              style:top="{r * ROW}px"
              style:height="{ROW}px"
            >
              <span class="leading-5 text-faint tabular-nums select-none">{hex(offset, width)}</span>
              <span class="flex leading-5">
                {#each Array.from({ length: ROW_BYTES }, (_, k) => k) as k (k)}
                  {@const b = k < count ? byteAt(offset + k) : null}
                  <button
                    type="button"
                    tabindex="-1"
                    class={cn(
                      'w-[2.4ch] text-center',
                      k === 8 && 'ml-[1ch]',
                      b === null ? 'text-faint' : b === 0 ? 'text-faint' : 'text-body',
                      selected === offset + k && 'rounded-sm bg-foreground/20 text-foreground',
                    )}
                    disabled={k >= count}
                    onclick={() => (selected = offset + k)}
                  >
                    {k < count ? (b === null ? '··' : hex(b, 2)) : '  '}
                  </button>
                {/each}
              </span>
              <span class="leading-5 text-muted-foreground">
                {#each Array.from({ length: count }, (_, k) => k) as k (k)}{@const b = byteAt(
                    offset + k,
                  )}<span
                    class={selected === offset + k
                      ? 'rounded-sm bg-foreground/20 text-foreground'
                      : undefined}
                  >
                    {b === null ? ' ' : asciiOf(b)}
                  </span>{/each}
              </span>
            </div>
          {/each}
        </div>
      </div>
      <footer
        class="flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-3 text-[11.5px] text-faint tabular-nums"
      >
        {#if selected !== null}<span>{t('preview.hex.offset', { offset: hex(selected, width) })}</span>{/if}
        <span class="flex-1"></span>
        <span>{formatBytes(size)}</span>
      </footer>
    </div>
    <aside class="flex w-56 shrink-0 flex-col border-l border-border text-[12px]" data-hex-inspector>
      <div class="flex h-8 items-center justify-between border-b border-border px-3 text-faint">
        <span>{t('preview.hex.inspector')}</span>
        <button
          type="button"
          class="rounded px-1.5 py-0.5 text-[11px] hover:bg-hover hover:text-foreground"
          onclick={() => (little = !little)}
        >
          {little ? t('preview.hex.little') : t('preview.hex.big')}
        </button>
      </div>
      {#if selected === null}
        <p class="px-3 py-2 text-faint">{t('preview.hex.pick')}</p>
      {:else}
        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3 py-2 font-mono text-[11.5px]">
          {#each readings as r (r.label)}
            <dt class="text-faint">{r.label}</dt>
            <dd class="truncate text-body select-text" title={r.value}>{r.value}</dd>
          {/each}
        </dl>
      {/if}
    </aside>
  {/if}
</div>
