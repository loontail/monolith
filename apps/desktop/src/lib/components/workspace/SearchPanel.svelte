<script lang="ts">
  // The context panel's Search view (W4-05; ide §4.3; Ctrl+Shift+F): find and replace in the
  // project's folder (the one Files starts on, with the same switcher when there are several).
  // The core searches (`ws_search`: ripgrep's crates, `.gitignore` respected unless asked,
  // protected files never searched) and streams the results; typing searches again after a
  // pause and cancels the run in flight.
  //
  // A result opens its file at the line (a click: a preview tab; a double click keeps it).
  // Replace writes only on the user's click: one line or one file at once, or everything
  // shown after a confirm. The core writes each file only while it is the version the search
  // showed (`conflict` otherwise), through the editor's write path; files with unsaved edits,
  // view-only files and lossy ones are left out. Nothing is written to a chat (C4).
  import CaseSensitive from '@lucide/svelte/icons/case-sensitive';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronsDownUp from '@lucide/svelte/icons/chevrons-down-up';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Eye from '@lucide/svelte/icons/eye';
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import ListX from '@lucide/svelte/icons/list-x';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Regex from '@lucide/svelte/icons/regex';
  import Replace from '@lucide/svelte/icons/replace';
  import ReplaceAll from '@lucide/svelte/icons/replace-all';
  import WholeWord from '@lucide/svelte/icons/whole-word';
  import X from '@lucide/svelte/icons/x';
  import { untrack } from 'svelte';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { RootInfo, SearchLine, SearchOptions } from '$lib/ipc/bindings';
  import { shortcutFor } from '$lib/keys';
  import type { TabTarget } from '$lib/layout/tabs';
  import { notices, worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { files } from '$lib/workspace/files';
  import { defaultRoot, openAt } from '$lib/workspace/goto';
  import { splitPath } from '$lib/workspace/quickOpen';
  import { refusals } from '$lib/workspace/refused.svelte';
  import {
    lineKey,
    lineParts,
    type ReplacePlan,
    replacePlan,
    replacer,
    type SearchFile,
  } from '$lib/workspace/search';
  import { searchSession, takeFocusRequest } from '$lib/workspace/searchSession.svelte';
  import IconButton from '../IconButton.svelte';
  import type { ProjectViewProps } from '../layout/project-views';
  import RefusedFolder from './RefusedFolder.svelte';

  let { projectId, chat }: ProjectViewProps = $props();
  const t = i18n.t;
  const ROW = 22;
  /** Typing searches again after this pause. */
  const PAUSE_MS = 300;

  let s = $derived(searchSession(projectId));
  let roots = $state.raw<RootInfo[] | null>(null);
  let chatWorktree = $derived(
    chat?.session.worktreeId ? worktrees.get(chat.session.worktreeId)?.path : undefined,
  );
  let root = $derived(roots ? defaultRoot(roots, chatWorktree, s.rootPath) : null);
  let input: HTMLInputElement | undefined = $state();

  $effect(() => {
    const id = projectId;
    untrack(() => {
      roots = null;
      void Promise.all([files.roots({ kind: 'project', id }), refusals.check(id)]).then(([list]) => {
        if (projectId === id) roots = list.filter((r) => !r.isFile);
      });
    });
  });

  const same = (a: SearchOptions, b: SearchOptions) => JSON.stringify(a) === JSON.stringify(b);

  // Search as the boxes change (after a pause), and when the folder changes. A view shown
  // again keeps the results it had.
  $effect(() => {
    const r = root;
    const options = s.options();
    const ran = s.ran;
    if (!r) return;
    if (ran && ran.root.id === r.id && same(ran.options, options)) return;
    if (!options.pattern) {
      untrack(() => s.clear());
      return;
    }
    const timer = setTimeout(() => void s.run(r), PAUSE_MS);
    return () => clearTimeout(timer);
  });

  function runNow(): void {
    if (root) void s.run(root);
  }

  // The view opens focused when the user opened it (Ctrl+Shift+F, or a click on its tab),
  // not when a project's stored layout shows it; Ctrl+Shift+F focuses it again while shown.
  $effect(() => {
    const el = input;
    if (!el) return;
    untrack(() => {
      const panel = el.closest('[data-context-panel]');
      if (takeFocusRequest() || (panel && panel.contains(document.activeElement))) {
        el.focus();
        el.select();
      }
    });
  });
  function onwindowkey(event: KeyboardEvent): void {
    if (shortcutFor(event, false) !== 'search') return;
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }

  /** "1 result" / "12 results", "1 file" / "4 files". */
  const results = (n: number) =>
    n === 1 ? t('search.oneResult') : t('search.manyResults', { count: n.toLocaleString() });
  const fileCount = (n: number) =>
    n === 1 ? t('search.oneFile') : t('search.manyFiles', { count: n.toLocaleString() });

  // ---- Results ----

  type Row =
    | { kind: 'file'; key: string; file: SearchFile; lines: SearchLine[] }
    | { kind: 'line'; key: string; file: SearchFile; line: SearchLine };

  let rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    for (const file of s.files) {
      if (s.dismissed.has(file.path)) continue;
      const lines = file.lines.filter((l) => !s.dismissed.has(lineKey(file.path, l.line)));
      if (lines.length === 0) continue;
      out.push({ kind: 'file', key: file.path, file, lines });
      if (s.collapsed.has(file.path)) continue;
      for (const line of lines) out.push({ kind: 'line', key: lineKey(file.path, line.line), file, line });
    }
    return out;
  });
  let shownMatches = $derived(
    rows.reduce((n, r) => n + (r.kind === 'line' ? r.line.matches.length : 0), 0) +
      rows
        .filter((r) => r.kind === 'file' && s.collapsed.has(r.file.path))
        .reduce((n, r) => n + (r.kind === 'file' ? r.lines.reduce((m, l) => m + l.matches.length, 0) : 0), 0),
  );
  let shownFiles = $derived(rows.filter((r) => r.kind === 'file').length);

  let scroller: HTMLElement | undefined = $state();
  let scrollTop = $state(0);
  let viewHeight = $state(400);
  let first = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 10));
  let last = $derived(Math.min(rows.length, Math.ceil((scrollTop + viewHeight) / ROW) + 10));
  let shown = $derived(rows.slice(first, last));
  let focused = $state<string | null>(null);

  /** Unsaved edits in an editor, for files of the searched folder (a replace leaves them out). */
  let unsaved = $derived.by(() => {
    const base = s.ran?.root.path.toLowerCase();
    return [...files.docs.values()]
      .filter((doc) => doc.isDirty && doc.target.base.toLowerCase() === base)
      .map((doc) => doc.target.path.toLowerCase());
  });
  const isUnsaved = (path: string) => unsaved.includes(path.toLowerCase());

  let preview = $derived(s.showReplace && s.ran ? replacer(s.ran.options, s.replacement) : null);

  function targetOf(path: string): TabTarget | null {
    const ran = s.ran;
    return ran ? { scope: { kind: 'project', id: projectId }, base: ran.root.path, path } : null;
  }

  function openLine(file: SearchFile, line: SearchLine, keep: boolean): void {
    const target = targetOf(file.path);
    if (target) void openAt(target, line.line, keep);
  }

  function toggle(path: string): void {
    if (s.collapsed.has(path)) s.collapsed.delete(path);
    else s.collapsed.add(path);
  }

  let allCollapsed = $derived(s.files.length > 0 && s.files.every((f) => s.collapsed.has(f.path)));
  function collapseAll(): void {
    if (allCollapsed) s.collapsed.clear();
    else for (const f of s.files) s.collapsed.add(f.path);
  }

  function onlistkey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
    const at = rows.findIndex((r) => r.key === focused);
    if (event.key === 'Enter') {
      const row = rows[at];
      if (row?.kind === 'line') openLine(row.file, row.line, false);
      else if (row?.kind === 'file') toggle(row.file.path);
      event.preventDefault();
      return;
    }
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (!next || !scroller) return;
    event.preventDefault();
    focused = next.key;
    const i = rows.indexOf(next);
    if (i * ROW < scroller.scrollTop) scroller.scrollTop = i * ROW;
    else if ((i + 1) * ROW > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = (i + 1) * ROW - scroller.clientHeight;
    queueMicrotask(() =>
      scroller?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(next.key)}"]`)?.focus(),
    );
  }

  // ---- Replace ----

  let confirming = $state.raw<ReplacePlan | null>(null);
  let replacing = $state(false);

  function askReplaceAll(): void {
    const plan = replacePlan(s.files, s.dismissed, isUnsaved);
    if (plan.files.length > 0) confirming = plan;
  }

  async function replace(plan: ReplacePlan): Promise<void> {
    // The view may show another project when the core answers: this one's search stays meant.
    const session = s;
    const ran = session.ran;
    confirming = null;
    if (!ran || plan.files.length === 0 || replacing) return;
    replacing = true;
    try {
      const r = await workspace.wsReplace(ran.root.id, ran.options, session.replacement, plan.files);
      if (r.status !== 'ok') {
        notices.push('error', t('search.failed'));
        return;
      }
      const done = r.data.filter((o) => !o.error && o.replaced > 0);
      const conflicts = r.data.filter((o) => o.error === 'conflict').length;
      const failed = r.data.filter((o) => o.error && o.error !== 'conflict').length;
      if (done.length > 0)
        notices.push(
          'info',
          t('search.replaced', {
            results: results(done.reduce((n, o) => n + o.replaced, 0)),
            files: fileCount(done.length),
          }),
        );
      if (conflicts > 0) notices.push('error', t('search.conflicts', { files: fileCount(conflicts) }));
      if (failed > 0) notices.push('error', t('search.writeFailed', { files: fileCount(failed) }));
    } catch {
      notices.push('error', t('search.failed'));
    } finally {
      replacing = false;
    }
    // The results were of the old text: search again.
    void session.run(ran.root);
  }

  function replaceOnly(path: string, line?: number): void {
    void replace(replacePlan(s.files, s.dismissed, isUnsaved, { path, line }));
  }

  /** Why a file cannot be replaced here, or null. */
  function blocked(file: SearchFile): string | null {
    if (file.viewOnly) return t('search.viewOnly');
    if (file.lossy) return t('search.lossy');
    if (isUnsaved(file.path)) return t('search.unsaved');
    return null;
  }

  let status = $derived.by((): string | null => {
    if (!s.query) return null;
    if (s.error === 'invalidPattern') return t('search.invalid');
    if (s.error) return t('search.failed');
    if (s.running && s.files.length === 0) return t('search.searching');
    if (!s.summary && !s.running) return null;
    if (shownFiles === 0 && !s.running) return t('search.none');
    return t('search.results', { results: results(shownMatches), files: fileCount(shownFiles) });
  });

  const box =
    'h-6 w-full min-w-0 rounded-[5px] border border-border bg-input px-2 text-[12.5px] text-foreground outline-none placeholder:text-faint focus:border-ring';
  const toggleClass = 'size-5 rounded-[4px] [&_svg]:size-3.5';
</script>

<svelte:window onkeydown={onwindowkey} />

{#snippet partsOf(line: SearchLine)}
  {#if line.cutBefore}<span class="text-faint">…</span>{/if}
  {#each lineParts(line.preview, line.previewStart, line.matches, preview) as part, i (i)}
    {#if part.kind === 'match'}
      <span
        class={cn(
          'rounded-[2px] bg-[var(--editor-find)] text-foreground',
          preview && 'bg-[color-mix(in_srgb,var(--state-error)_18%,transparent)] line-through',
        )}
      >
        {part.text}
      </span>
    {:else if part.kind === 'insert'}
      <span class="rounded-[2px] bg-[color-mix(in_srgb,var(--state-done)_24%,transparent)] text-foreground">
        {part.text}
      </span>
    {:else}{part.text}{/if}
  {/each}
{/snippet}

{#snippet rowView(row: Row)}
  {#if row.kind === 'file'}
    {@const parts = splitPath(row.file.path)}
    {@const why = blocked(row.file)}
    <div class="group relative" data-search-file={row.file.path}>
      <button
        type="button"
        class={cn(
          'flex h-[22px] w-full items-center gap-1 rounded-md pr-12 pl-1 text-left text-[12.5px] text-body hover:bg-hover focus-visible:bg-hover focus-visible:outline-none',
          focused === row.key && 'bg-hover',
        )}
        tabindex={focused === row.key || (!focused && row === rows[0]) ? 0 : -1}
        aria-expanded={!s.collapsed.has(row.file.path)}
        title={why ?? row.file.path}
        data-row-key={row.key}
        onfocus={() => (focused = row.key)}
        onclick={() => toggle(row.file.path)}
      >
        {#if s.collapsed.has(row.file.path)}
          <ChevronRight class="size-3.5 shrink-0 text-faint" />
        {:else}
          <ChevronDown class="size-3.5 shrink-0 text-faint" />
        {/if}
        <FileText class="size-3.5 shrink-0 text-faint" />
        <span class={cn('shrink-0 truncate text-foreground', why && 'opacity-70')}>{parts.name}</span>
        {#if parts.dir}
          <span class="min-w-0 truncate text-[11.5px] text-faint [direction:rtl]">
            <bdi>{parts.dir.replace(/\/$/u, '')}</bdi>
          </span>
        {/if}
        <span
          class="ml-auto shrink-0 rounded-full bg-hover px-1.5 text-[10.5px] leading-4 text-muted-foreground group-hover:invisible"
        >
          {row.lines.reduce((n, l) => n + l.matches.length, 0)}
        </span>
      </button>
      <span class="absolute top-0.5 right-1 hidden items-center group-hover:flex">
        {#if s.showReplace && !why}
          <IconButton
            label={t('search.replaceFile')}
            size="icon-xs"
            class="size-[18px]"
            disabled={replacing || s.running}
            onclick={() => replaceOnly(row.file.path)}
          >
            <ReplaceAll />
          </IconButton>
        {/if}
        <IconButton
          label={t('search.dismiss')}
          size="icon-xs"
          class="size-[18px]"
          onclick={() => s.dismissed.add(row.file.path)}
        >
          <X />
        </IconButton>
      </span>
    </div>
  {:else}
    <div class="group relative" data-search-line={row.key}>
      <button
        type="button"
        class={cn(
          'flex h-[22px] w-full items-center gap-1.5 rounded-md pr-11 pl-[34px] text-left text-[12.5px] whitespace-pre text-body hover:bg-hover focus-visible:bg-hover focus-visible:outline-none',
          focused === row.key && 'bg-hover',
        )}
        tabindex={focused === row.key ? 0 : -1}
        title={t('quickOpen.atLine', { line: row.line.line })}
        data-row-key={row.key}
        onfocus={() => (focused = row.key)}
        onclick={() => openLine(row.file, row.line, false)}
        ondblclick={() => openLine(row.file, row.line, true)}
      >
        <span class="min-w-0 flex-1 truncate">{@render partsOf(row.line)}</span>
        <span class="shrink-0 text-[10.5px] text-faint tabular-nums group-hover:invisible">
          {row.line.line}
        </span>
      </button>
      <span class="absolute top-0.5 right-1 hidden items-center group-hover:flex">
        {#if s.showReplace && !blocked(row.file)}
          <IconButton
            label={t('search.replaceLine')}
            size="icon-xs"
            class="size-[18px]"
            disabled={replacing || s.running}
            onclick={() => replaceOnly(row.file.path, row.line.line)}
          >
            <Replace />
          </IconButton>
        {/if}
        <IconButton
          label={t('search.dismiss')}
          size="icon-xs"
          class="size-[18px]"
          onclick={() => s.dismissed.add(row.key)}
        >
          <X />
        </IconButton>
      </span>
    </div>
  {/if}
{/snippet}

<div class="flex min-h-0 flex-1 flex-col" data-search-view>
  <div class="flex h-8 shrink-0 items-center gap-1 pr-1.5 pl-3 text-[12px]">
    {#if root && roots && roots.length > 1}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class="flex min-w-0 items-center gap-1 text-muted-foreground hover:text-foreground"
              aria-label={t('search.folder')}
            >
              <span class="truncate">{root.path}</span>
              <ChevronDown class="size-3 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="w-72">
          {#each roots as option (option.id)}
            <DropdownMenu.Item onSelect={() => (s.rootPath = option.path)}>
              <FolderGit2 /><span class="truncate">{option.path}</span>
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else if root}
      <span class="min-w-0 truncate text-muted-foreground" title={root.path}>{root.path}</span>
    {/if}
    <span class="ml-auto flex shrink-0 items-center">
      <IconButton label={t('search.refresh')} size="icon-xs" disabled={!root || !s.query} onclick={runNow}>
        <RefreshCw />
      </IconButton>
      <IconButton
        label={allCollapsed ? t('search.expand') : t('search.collapse')}
        size="icon-xs"
        disabled={s.files.length === 0}
        onclick={collapseAll}
      >
        <ChevronsDownUp />
      </IconButton>
      <IconButton
        label={t('search.clear')}
        size="icon-xs"
        disabled={!s.query && s.files.length === 0}
        onclick={() => {
          s.query = '';
          s.clear();
          input?.focus();
        }}
      >
        <ListX />
      </IconButton>
    </span>
  </div>

  <RefusedFolder reason={refusals.of(projectId)} />
  {#if roots && !root}
    {#if !refusals.of(projectId)}
      <p class="px-3 py-2 text-[12.5px] text-muted-foreground">{t('search.noFolder')}</p>
    {/if}
  {:else}
    <div class="flex shrink-0 items-start gap-0.5 pr-2 pl-1">
      <IconButton
        label={t('search.toggleReplace')}
        size="icon-xs"
        class="mt-0.5 size-5 shrink-0"
        aria-expanded={s.showReplace}
        onclick={() => (s.showReplace = !s.showReplace)}
      >
        {#if s.showReplace}<ChevronDown />{:else}<ChevronRight />{/if}
      </IconButton>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="relative flex items-center">
          <input
            bind:this={input}
            bind:value={s.query}
            class={cn(box, 'pr-[68px]', s.error === 'invalidPattern' && 'border-[var(--state-error)]')}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            aria-invalid={s.error === 'invalidPattern'}
            spellcheck="false"
            autocomplete="off"
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                runNow();
              } else if (e.key === 'ArrowDown' && rows[0]) {
                e.preventDefault();
                focused = rows[0].key;
                scroller?.querySelector<HTMLElement>('[data-row-key]')?.focus();
              }
            }}
            data-search-input
          />
          <span class="absolute right-0.5 flex items-center">
            <IconButton
              label={t('search.matchCase')}
              size="icon-xs"
              class={toggleClass}
              aria-pressed={s.caseSensitive}
              onclick={() => (s.caseSensitive = !s.caseSensitive)}
            >
              <CaseSensitive />
            </IconButton>
            <IconButton
              label={t('search.wholeWord')}
              size="icon-xs"
              class={toggleClass}
              aria-pressed={s.wholeWord}
              onclick={() => (s.wholeWord = !s.wholeWord)}
            >
              <WholeWord />
            </IconButton>
            <IconButton
              label={t('search.regex')}
              size="icon-xs"
              class={toggleClass}
              aria-pressed={s.regex}
              onclick={() => (s.regex = !s.regex)}
            >
              <Regex />
            </IconButton>
          </span>
        </div>
        {#if s.showReplace}
          <div class="flex items-center gap-0.5">
            <input
              bind:value={s.replacement}
              class={box}
              placeholder={t('search.replacePlaceholder')}
              aria-label={t('search.replacePlaceholder')}
              spellcheck="false"
              autocomplete="off"
              data-replace-input
            />
            <IconButton
              label={t('search.replaceAll')}
              size="icon-xs"
              class="size-6 shrink-0"
              disabled={replacing || s.running || shownFiles === 0}
              onclick={askReplaceAll}
              data-replace-all
            >
              <ReplaceAll />
            </IconButton>
          </div>
        {/if}
        {#if s.showDetails}
          <div class="relative flex items-center">
            <input
              bind:value={s.include}
              class={cn(box, 'pr-6')}
              placeholder={t('search.include')}
              aria-label={t('search.include')}
              title={t('search.globsHint')}
              spellcheck="false"
              autocomplete="off"
            />
            <span class="absolute right-0.5 flex items-center">
              <IconButton
                label={t('search.ignored')}
                size="icon-xs"
                class={toggleClass}
                aria-pressed={s.includeIgnored}
                onclick={() => (s.includeIgnored = !s.includeIgnored)}
              >
                <Eye />
              </IconButton>
            </span>
          </div>
          <input
            bind:value={s.exclude}
            class={box}
            placeholder={t('search.exclude')}
            aria-label={t('search.exclude')}
            title={t('search.globsHint')}
            spellcheck="false"
            autocomplete="off"
          />
        {/if}
      </div>
    </div>
    <div class="flex h-6 shrink-0 items-center gap-1 pr-1.5 pl-[26px] text-[11.5px] text-muted-foreground">
      <span class="min-w-0 flex-1 truncate" role="status" data-search-status>{status ?? ''}</span>
      <IconButton
        label={t('search.toggleDetails')}
        size="icon-xs"
        class="size-5 shrink-0"
        aria-pressed={s.showDetails || s.include !== '' || s.exclude !== '' || s.includeIgnored}
        onclick={() => (s.showDetails = !s.showDetails)}
      >
        <Ellipsis />
      </IconButton>
    </div>
    {#if s.summary?.limitHit || (s.summary?.skippedLarge ?? 0) > 0}
      <p class="shrink-0 px-[26px] pb-1 text-[11.5px] text-faint">
        {#if s.summary?.limitHit}{t('search.limit', { count: (20000).toLocaleString() })}{/if}
        {#if (s.summary?.skippedLarge ?? 0) > 0}{t('search.skipped', {
            files: fileCount(s.summary?.skippedLarge ?? 0),
          })}{/if}
      </p>
    {/if}
    <div
      bind:this={scroller}
      bind:clientHeight={viewHeight}
      class="min-h-0 flex-1 overflow-auto px-1.5 pb-3 outline-none"
      role="tree"
      tabindex="-1"
      aria-label={t('layout.search')}
      onscroll={() => (scrollTop = scroller?.scrollTop ?? 0)}
      onkeydown={onlistkey}
      data-search-results
    >
      <div class="relative" style:height="{rows.length * ROW}px">
        <div class="absolute inset-x-0" style:top="{first * ROW}px">
          {#each shown as row (row.key)}
            {@render rowView(row)}
          {/each}
        </div>
      </div>
    </div>
  {/if}
</div>

<AlertDialog.Root
  open={confirming !== null}
  onOpenChange={(next) => {
    if (!next) confirming = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('search.confirmTitle')}</AlertDialog.Title>
      <AlertDialog.Description>
        {#if confirming}
          {s.replacement === ''
            ? t('search.confirmEmpty', {
                results: results(confirming.matches),
                files: fileCount(confirming.files.length),
              })
            : t('search.confirmText', {
                results: results(confirming.matches),
                files: fileCount(confirming.files.length),
                text: s.replacement,
              })}
          {#if confirming.unsaved + confirming.viewOnly + confirming.lossy > 0}
            <span class="mt-2 block">
              {t('search.confirmLeftOut', {
                files: fileCount(confirming.unsaved + confirming.viewOnly + confirming.lossy),
              })}
            </span>
          {/if}
        {/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => confirming && void replace(confirming)} data-replace-confirm>
        {t('search.confirmAction')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
