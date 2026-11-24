<script lang="ts">
  // The `preview` tab (W3-06b; docs/design/ide-layout.md §2.1): one file of a root in the
  // viewer its kind wants: images and SVG (as <img>, never inline), video and audio with
  // Range, Markdown, a JSON tree, a CSV grid, large texts and logs, bytes in hex, tables,
  // documents, books, notebooks, archives and fonts parsed in Rust (W5-05), or the facts of a
  // file only its own app shows. PDF, static HTML and 3D models show in viewer frames (W4-01,
  // W5-04).
  // The file is asked for again each time the tab comes on screen. Every viewer is its own
  // chunk, loaded the first time one shows.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileText from '@lucide/svelte/icons/file-text';
  import Globe from '@lucide/svelte/icons/globe';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import type { FsStat, RootInfo } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { copyText, openWith } from '$lib/workspace/external';
  import { openTarget } from '$lib/workspace/open';
  import { hasSource, hasTree, isExecutable, viewerOf, type ViewerKind } from '$lib/workspace/preview';
  import { rootOf } from '$lib/workspace/roots';
  import type { TabViewProps } from '../layout/tab-kinds';
  import { VIEWERS, type ViewerModule } from './viewers/types';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  type View =
    | { status: 'loading' }
    | { status: 'failed'; message: string }
    | { status: 'ok'; root: RootInfo; stat: FsStat; viewer: ViewerKind };

  let view = $state<View>({ status: 'loading' });
  let name = $derived(tab.target?.path.split('/').pop() || tab.title);
  let crumbs = $derived(
    tab.target
      ? [tab.target.base.split('\\').pop() ?? '', ...tab.target.path.split('/').filter(Boolean)]
      : [],
  );

  async function load(): Promise<void> {
    const target = tab.target;
    if (!target) return;
    const root = await rootOf(target);
    if (!root) {
      view = { status: 'failed', message: t('layout.viewer.gone') };
      return;
    }
    try {
      const r = await workspace.fsStat(root.id, [target.path]);
      const item = r.status === 'ok' ? r.data[0] : null;
      if (!item?.stat) {
        const code = item?.error ?? (r.status === 'ok' ? null : r.error.code);
        view = {
          status: 'failed',
          message: code === 'notFound' ? t('layout.viewer.gone') : t('layout.viewer.failed'),
        };
        return;
      }
      if (item.stat.isDir) {
        view = { status: 'failed', message: t('preview.folder') };
        return;
      }
      // A text opened here: its tree when it has one ("Open as tree"), else the line viewer (a
      // restored tab, a large file).
      const viewer = viewerOf(name, item.stat) ?? (hasTree(name, item.stat.size) ? 'tree' : 'lines');
      view = { status: 'ok', root, stat: item.stat, viewer };
    } catch {
      view = { status: 'failed', message: t('layout.viewer.failed') };
    }
  }

  $effect(() => {
    if (visible && tab.target) void load();
  });

  let module = $state<ViewerModule | null>(null);
  let failedChunk = $state(false);
  $effect(() => {
    if (view.status !== 'ok') return;
    const kind = view.viewer;
    let alive = true;
    failedChunk = false;
    VIEWERS[kind]()
      .then((m) => {
        if (alive) module = m;
      })
      .catch(() => {
        if (alive) failedChunk = true;
      });
    return () => {
      alive = false;
    };
  });

  let ok = $derived(view.status === 'ok' ? view : null);
  // W4-08b: an HTML file also opens in the browser pane, with its scripts. A look at the
  // pane's status; nothing starts.
  $effect(() => {
    if (ok?.viewer === 'html') void browser.ensure();
  });
  let relative = $derived(tab.target?.path ?? '');
  let absolute = $derived.by(() => {
    const target = tab.target;
    if (!target) return '';
    if (!target.path) return target.base;
    const sep = target.base.endsWith('\\') ? '' : '\\';
    return `${target.base}${sep}${target.path.replaceAll('/', '\\')}`;
  });
</script>

<div class="flex h-full min-h-0 flex-col bg-background" data-preview-view={ok?.viewer ?? view.status}>
  <div class="flex h-8 shrink-0 items-center gap-1 border-b border-border px-4 text-[12px] text-faint">
    {#each crumbs as crumb, i (i)}
      {#if i > 0}<span aria-hidden="true">›</span>{/if}
      <span class={cn('truncate', i === crumbs.length - 1 && 'text-muted-foreground')}>{crumb}</span>
    {/each}
    <span class="flex-1"></span>
    {#if ok?.viewer === 'html' && tab.target && browser.available}
      <button
        type="button"
        class="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
        title={t('browser.openFileHint')}
        data-open-in-browser
        onclick={() => tab.target && browser.openFile(tab.target, name)}
      >
        <Globe class="size-3.5" />{t('browser.openFile')}
      </button>
    {/if}
    {#if ok && tab.target && hasSource(ok.viewer, name)}
      <button
        type="button"
        class="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
        data-open-as-text
        onclick={() => tab.target && openTarget(tab.target, ok?.stat, { asText: true, keep: true })}
      >
        <FileText class="size-3.5" />{t('preview.openAsText')}
      </button>
    {/if}
    {#if ok}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
              data-open-with
            >
              {t('preview.openWith')}<ChevronDown class="size-3" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-60">
          {#if !isExecutable(name)}
            <DropdownMenu.Item onSelect={() => void openWith(ok.root, relative, 'default')}>
              {t('paths.menu.defaultApp')}
            </DropdownMenu.Item>
          {/if}
          <DropdownMenu.Item onSelect={() => void openWith(ok.root, relative, 'vscode', tab.line ?? null)}>
            {t('paths.menu.vscode')}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => void openWith(ok.root, relative, 'cursor', tab.line ?? null)}>
            {t('paths.menu.cursor')}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => void openWith(ok.root, relative, 'zed', tab.line ?? null)}>
            {t('paths.menu.zed')}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => void openWith(ok.root, relative, 'explorer')}>
            {t('paths.menu.explorer')}
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={() => void copyText(absolute)}>
            {t('paths.menu.copyPath')}
          </DropdownMenu.Item>
          {#if relative}
            <DropdownMenu.Item onSelect={() => void copyText(relative)}>
              {t('paths.menu.copyRelative')}
            </DropdownMenu.Item>
          {/if}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
    <span class="ml-1 shrink-0 rounded-[4px] px-1.5 text-[11px] ring-1 ring-border">
      {t('layout.viewer.readOnly')}
    </span>
  </div>

  {#if view.status === 'loading'}
    <p class="p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
  {:else if view.status === 'failed'}
    <p class="p-6 text-[13px] text-muted-foreground" role="status">{view.message}</p>
  {:else if failedChunk}
    <p class="p-6 text-[13px] text-muted-foreground" role="status">{t('preview.viewerFailed')}</p>
  {:else if module && tab.target}
    {@const Viewer = module.default}
    {#key `${view.stat.version.tag}|${view.viewer}`}
      <div class="min-h-0 flex-1">
        <Viewer
          root={view.root}
          target={tab.target}
          stat={view.stat}
          viewer={view.viewer}
          {visible}
          line={tab.line ?? null}
        />
      </div>
    {/key}
  {/if}
</div>
