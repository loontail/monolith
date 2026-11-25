<script lang="ts">
  // The steps of the + menu in the old chrome (SH-2 draws the menu itself): find a file (Ctrl+P),
  // and the choice of a project for it or for Git. Files of the project's folder come from the
  // core's index (`ws_quick_open`: protected files never indexed, `.gitignore` respected, ranked
  // by frizbee), the file on screen's lines with `:line` and definitions with `@name` (its Lezer
  // tree), and `name:line` to open at a line.
  // With nothing typed it lists the open files and the ones picked here before. The folder is
  // the chat's worktree when its project is the one asked for, else the project's. Picking
  // opens a kept tab; nothing is written to a chat (C4).
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import FileText from '@lucide/svelte/icons/file-text';
  import Folder from '@lucide/svelte/icons/folder';
  import Hash from '@lucide/svelte/icons/hash';
  import Search from '@lucide/svelte/icons/search';
  import { Command, Dialog as DialogPrimitive } from 'bits-ui';
  import { untrack } from 'svelte';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import type { QuickOpenItem, QuickOpenResult, RootInfo } from '$lib/ipc/bindings';
  import type { TabTarget } from '$lib/layout/strip';
  import { app, layout, ui, worktrees } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { files } from '$lib/workspace/files';
  import { defaultRoot, openAt } from '$lib/workspace/goto';
  import { filterOutline, type OutlineItem } from '$lib/workspace/outline';
  import { parseQuickQuery, recentFiles, rememberFile, segments, splitPath } from '$lib/workspace/quickOpen';
  import Shortcut from '../Shortcut.svelte';

  const t = i18n.t;
  /** Answers listed at most. */
  const LIMIT = 50;
  /** While the index's first walk runs, ask again this often. */
  const POLL_MS = 150;

  let text = $state('');
  let roots = $state.raw<RootInfo[] | null>(null);
  let result = $state.raw<QuickOpenResult | null>(null);
  let failed = $state(false);

  let projectId = $derived(
    ui.plus.projectId ?? layout.projectId ?? (app.projects.length === 1 ? app.projects[0]?.id : null) ?? null,
  );
  /** A project is asked for first: for Git, or because none is in view. */
  let picking = $derived(ui.plus.step === 'git' || ui.plus.step === 'project' || projectId === null);
  let chat = $derived(layout.chatId ? app.chat(layout.chatId) : undefined);
  let chatWorktree = $derived(
    chat?.session.worktreeId && chat.session.projectId === projectId
      ? worktrees.get(chat.session.worktreeId)?.path
      : undefined,
  );
  let root = $derived(roots ? defaultRoot(roots, chatWorktree) : null);
  let parsed = $derived(parseQuickQuery(text, root?.path ?? null));
  let screen = $derived(layout.active.kind === 'file' ? layout.active : null);

  // Opening takes the requested text and the project's folders (asked again: ids last a run).
  $effect(() => {
    if (!ui.plus.open) return;
    const query = ui.plus.query;
    const id = picking ? null : projectId;
    untrack(() => {
      text = query;
      result = null;
      failed = false;
      roots = null;
      if (!id) return;
      void files.roots({ kind: 'project', id }).then((list) => {
        if (projectId === id) roots = list;
      });
    });
  });

  // Ask the index as the text changes (and again while its first walk is still running).
  $effect(() => {
    const q = parsed;
    const r = root;
    if (!ui.plus.open || !r || q.kind !== 'files' || !q.text) {
      result = null;
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const res = await workspace.wsQuickOpen(r.id, q.text, LIMIT, false);
        if (!alive) return;
        if (res.status === 'ok') {
          result = res.data;
          failed = false;
          if (!res.data.complete) timer = setTimeout(() => void ask(), POLL_MS);
        } else failed = true;
      } catch {
        if (alive) failed = true;
      }
    };
    timer = setTimeout(() => void ask(), 20);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  interface Row {
    value: string;
    path: string;
    base: string;
    positions: readonly number[];
  }

  /** With nothing typed: the open files, most recent first, then the earlier picks. */
  let recent = $derived.by((): Row[] => {
    if (!ui.plus.open || !projectId) return [];
    const seen: Record<string, true> = {};
    const out: Row[] = [];
    const add = (base: string, path: string) => {
      const key = `${base.toLowerCase()}|${path.toLowerCase()}`;
      if (seen[key] || out.length >= 20) return;
      seen[key] = true;
      out.push({ value: `r:${key}`, path, base, positions: [] });
    };
    const byId = new Map(layout.set.tabs.map((tab) => [tab.id, tab]));
    for (const id of layout.set.recent) {
      const tab = byId.get(id);
      if (tab?.kind === 'file' && tab.target && tab.id !== layout.active.id)
        add(tab.target.base, tab.target.path);
    }
    for (const f of recentFiles(projectId)) add(f.base, f.path);
    return out;
  });

  let found = $derived.by((): Row[] =>
    root && result
      ? result.items.map((item: QuickOpenItem) => ({
          value: `f:${item.path}`,
          path: item.path,
          base: root?.path ?? '',
          positions: item.positions,
        }))
      : [],
  );

  let rows = $derived(parsed.kind === 'files' && parsed.text ? found : parsed.kind === 'files' ? recent : []);
  let picks = $derived(
    app.projects.filter((p) => p.name.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase())),
  );

  // The file on screen's outline, read when `@` is typed.
  let outline = $derived.by((): OutlineItem[] => {
    if (parsed.kind !== 'symbols' || !screen) return [];
    return files.get(screen.id)?.buffer?.outline?.() ?? [];
  });
  let symbols = $derived(parsed.kind === 'symbols' ? filterOutline(outline, parsed.text).slice(0, 300) : []);
  const symbolValue = (item: OutlineItem, i: number) => `s:${item.line}:${i}`;

  // The first row is highlighted as the answers change (the arrow keys move it).
  let selected = $derived.by((): string => {
    if (picking) return picks[0]?.id ?? '';
    if (parsed.kind === 'line') return 'line';
    if (parsed.kind === 'symbols') return symbols[0] ? symbolValue(symbols[0], 0) : '';
    return rows[0]?.value ?? '';
  });

  function close(): void {
    ui.closePlus();
  }

  function pickProject(id: ProjectId): void {
    if (ui.plus.step !== 'git') {
      ui.openPlus('file', id);
      return;
    }
    close();
    layout.openGit(id);
  }

  function pick(row: Row): void {
    if (!projectId) return;
    const target: TabTarget = { scope: { kind: 'project', id: projectId }, base: row.base, path: row.path };
    const line = parsed.kind === 'files' ? parsed.line : null;
    close();
    rememberFile(projectId, { base: row.base, path: row.path });
    void openAt(target, line, true);
  }

  function goToSymbol(item: OutlineItem): void {
    const tab = screen;
    if (!tab?.target) return;
    close();
    void openAt(tab.target, item.line, true);
  }

  function goToLine(): void {
    const tab = screen;
    if (!tab?.target || parsed.kind !== 'line' || !parsed.line) return;
    close();
    void openAt(tab.target, parsed.line, true);
  }

  const item =
    "flex h-8 cursor-default items-center gap-2.5 rounded-sm px-2.5 text-base text-nav outline-none select-none data-[selected]:bg-hover data-[selected]:text-fg [&_svg:not([class*='size-'])]:size-3.5 [&_svg]:shrink-0";
  const heading = 'text-label px-2.5 pt-2.5 pb-1 text-faint';
</script>

{#snippet path(row: Row)}
  {@const parts = splitPath(row.path)}
  <FileText class="text-faint" />
  <span class="shrink-0 truncate" data-quick-name>
    {#each segments(parts.name, row.positions, parts.dir.length) as s, i (i)}<span
        class={s.hit ? 'font-semibold text-fg' : ''}
      >
        {s.text}
      </span>{/each}
  </span>
  {#if parts.dir}
    <span class="min-w-0 truncate text-caption text-faint [direction:rtl]">
      <bdi>
        {#each segments(parts.dir.replace(/\/$/u, ''), row.positions) as s, i (i)}<span
            class={s.hit ? 'text-muted' : ''}
          >
            {s.text}
          </span>{/each}
      </bdi>
    </span>
  {/if}
{/snippet}

<Dialog.Root bind:open={ui.plus.open}>
  <Dialog.Portal>
    <Dialog.Overlay />
    <DialogPrimitive.Content
      class="fixed top-[14vh] left-1/2 z-dialog flex max-h-[min(520px,70vh)] w-[min(600px,calc(100vw-48px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-line-strong surface-card text-fg shadow-window outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]"
      data-quick-open
      data-plus-step={picking ? (ui.plus.step === 'git' ? 'git' : 'project') : 'file'}
    >
      <DialogPrimitive.Title class="sr-only">
        {ui.plus.step === 'git' ? t('shell.key.git') : t('quickOpen.title')}
      </DialogPrimitive.Title>
      <Command.Root
        shouldFilter={false}
        loop
        vimBindings={false}
        bind:value={selected}
        class="flex min-h-0 flex-col"
      >
        <div class="flex h-11 shrink-0 items-center gap-2.5 border-b border-line px-3.5">
          <Search class="size-4 shrink-0 text-muted" />
          <Command.Input
            bind:value={text}
            placeholder={picking ? t('shell.plus.project') : t('quickOpen.placeholder')}
            spellcheck="false"
            autocomplete="off"
            class="h-full min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-faint focus-visible:outline-none"
          />
        </div>
        <Command.List class="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
          <Command.Viewport>
            {#if picking}
              {#if picks.length > 0}
                <Command.Group>
                  <Command.GroupHeading class={heading}>{t('shell.plus.project')}</Command.GroupHeading>
                  <Command.GroupItems>
                    {#each picks as project (project.id)}
                      <Command.Item
                        value={project.id}
                        class={item}
                        onSelect={() => pickProject(project.id)}
                        data-quick-project={project.id}
                      >
                        <Folder class="text-faint" />
                        <span class="min-w-0 flex-1 truncate">{project.name}</span>
                      </Command.Item>
                    {/each}
                  </Command.GroupItems>
                </Command.Group>
              {:else}
                <p class="px-3 py-6 text-center text-label text-muted" role="status">
                  {t('palette.empty')}
                </p>
              {/if}
            {:else if roots && !root}
              <p class="px-3 py-6 text-center text-label text-muted" role="status">
                {t('quickOpen.noFolder')}
              </p>
            {:else if parsed.kind === 'line'}
              {#if !screen}
                <p class="px-3 py-6 text-center text-label text-muted" role="status">
                  {t('quickOpen.noFile')}
                </p>
              {:else if parsed.line}
                <Command.Group>
                  <Command.GroupItems>
                    <Command.Item value="line" class={item} onSelect={goToLine}>
                      <ArrowRight class="text-faint" />
                      <span class="min-w-0 flex-1 truncate">
                        {t('quickOpen.goToLine', { line: parsed.line })}
                      </span>
                      <span class="truncate text-caption text-faint">{screen.title}</span>
                    </Command.Item>
                  </Command.GroupItems>
                </Command.Group>
              {:else}
                <p class="px-3 py-6 text-center text-label text-muted" role="status">
                  {t('quickOpen.typeLine')}
                </p>
              {/if}
            {:else if parsed.kind === 'symbols'}
              {#if symbols.length > 0}
                <Command.Group>
                  <Command.GroupHeading class={heading}>{t('quickOpen.symbols')}</Command.GroupHeading>
                  <Command.GroupItems>
                    {#each symbols as symbol, i (symbolValue(symbol, i))}
                      <Command.Item
                        value={symbolValue(symbol, i)}
                        class={item}
                        onSelect={() => goToSymbol(symbol)}
                        data-quick-symbol={symbol.name}
                      >
                        <Hash
                          class="text-faint"
                          style="margin-left: {parsed.text ? 0 : symbol.depth * 14}px"
                        />
                        <span class="min-w-0 flex-1 truncate">{symbol.name}</span>
                        <span class="shrink-0 text-caption text-faint tabular-nums">{symbol.line}</span>
                      </Command.Item>
                    {/each}
                  </Command.GroupItems>
                </Command.Group>
              {:else}
                <p class="px-3 py-6 text-center text-label text-muted" role="status">
                  {screen ? t('quickOpen.noSymbols') : t('quickOpen.noFileSymbols')}
                </p>
              {/if}
            {:else if failed}
              <p class="px-3 py-6 text-center text-label text-muted" role="status">
                {t('quickOpen.failed')}
              </p>
            {:else if rows.length > 0}
              <Command.Group>
                <Command.GroupHeading class={heading}>
                  {parsed.text ? t('quickOpen.files') : t('quickOpen.recent')}
                </Command.GroupHeading>
                <Command.GroupItems>
                  {#each rows as row (row.value)}
                    <Command.Item
                      value={row.value}
                      class={item}
                      onSelect={() => pick(row)}
                      data-quick-row={row.path}
                    >
                      {@render path(row)}
                      {#if parsed.line}
                        <span class="ml-auto shrink-0 text-caption text-faint">
                          {t('quickOpen.atLine', { line: parsed.line })}
                        </span>
                      {/if}
                    </Command.Item>
                  {/each}
                </Command.GroupItems>
              </Command.Group>
            {:else if parsed.text && result?.complete}
              <p class="px-3 py-6 text-center text-label text-muted" role="status">
                {t('quickOpen.empty')}
              </p>
            {/if}
          </Command.Viewport>
        </Command.List>
      </Command.Root>
      <footer
        class="flex h-8 shrink-0 items-center gap-4 border-t border-line px-3.5 text-caption text-faint"
      >
        <span class="flex items-center gap-1.5"><Shortcut keys={['Enter']} />{t('quickOpen.hintOpen')}</span>
        {#if !picking}
          <span class="flex items-center gap-1.5"><Shortcut keys={[':']} />{t('quickOpen.hintLine')}</span>
          <span class="flex items-center gap-1.5"><Shortcut keys={['@']} />{t('quickOpen.hintSymbol')}</span>
        {/if}
        <span class="ml-auto truncate" role="status" data-quick-status>
          {#if result && !result.complete}
            {t('quickOpen.indexing', { count: result.indexed.toLocaleString() })}
          {:else if result?.truncated}
            {t('quickOpen.truncated', { count: result.indexed.toLocaleString() })}
          {/if}
        </span>
      </footer>
    </DialogPrimitive.Content>
  </Dialog.Portal>
</Dialog.Root>
