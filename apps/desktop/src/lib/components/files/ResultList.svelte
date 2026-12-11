<script lang="ts">
  // Problems and References in the Files panel, in place of the tree; a back row
  // returns to it. Problems: what the language servers report for the open files of the project, by
  // file, the active file first. References: where the symbol is used, by file, with each line read
  // when its file comes into view. A row opens its file at the place; diagnostics and lines are data,
  // shown as text and never acted on by themselves.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { mention, mentionPath } from '$lib/chat/mentions';
  import {
    ContextMenu,
    CutParts,
    CutText,
    EmptyState,
    ErrorState,
    Held,
    Pressable,
    scrollEdge,
    Steady,
    StatusLetter,
    Tip,
  } from '@monolith/design-system';
  import {
    ArrowUpRight,
    ChevronLeft,
    ChevronRight,
    CircleX,
    Copy,
    FileTypeIcon,
    Info,
    Lightbulb,
    Paperclip,
    TriangleAlert,
  } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TabTarget } from '$lib/layout/strip';
  import { app, layout, notices, sessions, ui } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import { workspace } from '$lib/workspace';
  import { joinPath } from '$lib/workspace/agents';
  import { copyText } from '$lib/workspace/external';
  import { files } from '$lib/workspace/files';
  import { filesPanel, type ReferenceItem, type References } from '$lib/workspace/filesPanel.svelte';
  import { numberWidth } from '$lib/workspace/find/rows';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import { servedLanguage } from '$lib/workspace/lsp/languages';
  import {
    type ProblemFile,
    type ProblemItem,
    problems,
    type Severity,
  } from '$lib/workspace/lsp/problems.svelte';
  import { uriPath } from '$lib/workspace/lsp/uri';
  import { openFile } from '$lib/workspace/open';
  import { splitPath } from '$lib/workspace/quickOpen';
  import type { Marks } from '$lib/workspace/treeMarks';

  interface Props {
    list: 'problems' | 'references';
    projectId: string;
    /** Git's letters of the panel's folder, as the tree and the results show them. */
    marks: Marks;
    /** The back row: the tree again, with the focus. */
    onback: () => void;
  }

  let { list, projectId, marks, onback }: Props = $props();
  const t = i18n.t;

  const LABEL: Readonly<Record<Severity, MessageKey>> = {
    1: 'problems.error',
    2: 'problems.warning',
    3: 'problems.info',
    4: 'problems.hint',
  };

  /** Folded groups, by their key. */
  let folded = $state<Record<string, boolean>>({});

  // ---- Problems ----

  /** The active file's group first, then the store's order (errors first, then by path). */
  let groups = $derived.by(() => {
    const all = problems.forProject(projectId);
    const tab = layout.active;
    const active =
      tab.kind === 'file' && tab.target ? joinPath(tab.target.base, tab.target.path).toLowerCase() : null;
    if (!active) return all;
    const own = all.filter((f) => uriPath(f.uri)?.toLowerCase() === active);
    return [...own, ...all.filter((f) => !own.includes(f))];
  });

  /** A server of the project runs (only then can it have problems to say). */
  let serving = $derived.by(() => {
    const clients = activeLsp.clients;
    if (!clients) return false;
    for (const state of clients.states.values())
      if (state.kind === 'server' && state.server.folder.projectId === projectId) return true;
    return false;
  });

  /** Settings, Editor and terminal: at the row of the active file's language when it has one. */
  function openLanguages(): void {
    const tab = layout.active;
    const row = tab.kind === 'file' && tab.target ? servedLanguage(tab.target.path)?.language : undefined;
    ui.openSettings('editor', row ? { row } : null);
  }

  async function openProblem(file: ProblemFile, item: ProblemItem, quickFix = false): Promise<void> {
    const target = await file.source.resolve(file.uri);
    if (!target) {
      notices.push('info', t('problems.outside'));
      return;
    }
    const id = openFile(target, null, {
      mode: 'edit',
      line: item.line,
      columns: [item.col - 1, item.col - 1],
    });
    if (!quickFix || !id) return;
    // The editor of the file, once it shows the place: its quick fixes there.
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const buffer = files.get(id)?.buffer;
      if (buffer?.command?.('quickFix')) return;
    }
  }

  function severityOf(item: ProblemItem) {
    if (item.severity === 1) return { Icon: CircleX, tone: 'text-error' };
    if (item.severity === 2) return { Icon: TriangleAlert, tone: 'text-attention' };
    return { Icon: Info, tone: 'text-muted' };
  }

  function sourceOf(item: ProblemItem): string {
    const from = [item.source, item.code].filter(Boolean).join(' ');
    return from ? `${t(LABEL[item.severity])}: ${from}` : t(LABEL[item.severity]);
  }

  /** The open chat, while one is: Add to message writes into its draft, unless it is archived. */
  let chat = $derived(layout.chatId ? app.chat(layout.chatId) : undefined);
  let session = $derived(layout.chatId ? sessions.get(layout.chatId) : undefined);

  function addToMessage(file: ProblemFile, item: ProblemItem): void {
    if (!chat || !session || chat.session.archived) return;
    const cwd = session.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null;
    const what = `${mention(mentionPath(uriPath(file.uri) ?? file.display, cwd))} line ${item.line}: ${item.message}`;
    const draft = session.draft;
    sessions.editDraft(chat.session.id, `${draft.trim() ? draft.replace(/\s*$/u, '\n') : ''}${what}\n`);
    notices.push('info', t('file.added', { text: visibleText(what) }));
  }

  let menuFor = $state.raw<{ file: ProblemFile; item: ProblemItem } | null>(null);

  // ---- References ----

  /** The references that show: the last answer, while the next symbol's are looked for. */
  const answered = new Held<References>(() => {
    const now = filesPanel.refs;
    return now && now.status !== 'looking' ? now : null;
  });
  let refs = $derived(answered.value ?? null);
  /** The references that showed gave way to the wait for the next symbol's. */
  let refsAway = $state(false);
  /** The references by file, in their order. */
  let refGroups = $derived.by(() => {
    const out: { key: string; target: TabTarget; items: ReferenceItem[] }[] = [];
    for (const item of refs?.items ?? []) {
      const key = joinPath(item.target.base, item.target.path).toLowerCase();
      const group = out.find((g) => g.key === key);
      if (group) group.items.push(item);
      else out.push({ key, target: item.target, items: [item] });
    }
    return out;
  });

  let numbers = $derived(numberWidth((refs?.items ?? []).reduce((n, item) => Math.max(n, item.line), 0)));

  /** The lines of the files read so far, by group key; null: could not be read. */
  let texts = $state<Record<string, string[] | null>>({});

  async function readLines(key: string, target: TabTarget): Promise<void> {
    if (key in texts) return;
    texts[key] = null;
    const open = files.docAt(target)?.buffer?.text?.();
    if (open !== undefined) {
      texts[key] = open.split('\n');
      return;
    }
    const root = await files.rootOf(target);
    if (!root) return;
    const r = await workspace.fsReadText(root.id, target.path, null).catch(() => null);
    if (r?.status === 'ok') texts[key] = r.data.text.split(/\r\n|\n/u);
  }

  /** Reads a file's lines once its group comes into view. */
  function lazily(node: HTMLElement, read: () => void) {
    const seen = new IntersectionObserver((all) => {
      if (all.some((e) => e.isIntersecting)) {
        read();
        seen.disconnect();
      }
    });
    seen.observe(node);
    return { destroy: () => seen.disconnect() };
  }

  /** The line as the file has it: the columns count in it, so its parts are cut before they are shown. */
  function lineText(key: string, item: ReferenceItem): string | null {
    if (item.text !== undefined) return item.text;
    return texts[key]?.[item.line - 1] ?? null;
  }

  /** `go`: the keys go to the file's text; else they stay in the list. */
  function openReference(item: ReferenceItem, go: boolean): void {
    openFile(item.target, null, {
      mode: 'edit',
      line: item.line,
      columns: item.columns,
      focus: go ? 'editor' : 'none',
    });
  }
</script>

<!-- The list's head in the Files panel's pane (FilesPanel): what scrolls under it ends on its line,
     which runs from the panel's edge to the window's. -->
{#snippet head(title: string, detail?: string)}
  <div class="-mx-1.5 flex shrink-0 flex-col px-1.5" data-pane-head>
    <Pressable
      class="flex min-h-row w-full shrink-0 items-center gap-icon rounded-sm pl-row-x text-row text-muted over:bg-hover"
      onclick={onback}
      data-list-back
    >
      <ChevronLeft size={14} />{t('list.all')}
    </Pressable>
    <h2 class="flex min-w-0 shrink-0 items-baseline gap-2 px-2.5 pt-1.5 pb-2 text-title">
      <span class="shrink-0">{title}</span>
      {#if detail}
        <CutText text={visibleText(detail)} tip class="font-mono text-code font-normal text-faint" />
      {/if}
    </h2>
  </div>
{/snippet}

{#snippet fileRow(key: string, path: string, open: boolean, absolute: string | null)}
  {@const parts = splitPath(path.replaceAll('\\', '/'))}
  {@const letter = absolute === null || marks.empty ? null : marks.letter(absolute)}
  <Pressable
    inset
    class="flex min-h-row-tree w-full items-center gap-icon rounded-sm pr-2.5 pl-row-x text-left text-row text-fg over:bg-hover"
    aria-expanded={open}
    onclick={() => (folded[key] = open)}
  >
    <ChevronRight size={14} class="shrink-0 text-muted chevron-turn" data-open={open || undefined} />
    <FileTypeIcon name={parts.name} />
    <CutText text={visibleText(parts.name)} tip class="text-fg" />
    {#if parts.dir}
      <CutText
        text={visibleText(parts.dir.replace(/\/$/u, ''))}
        at="start"
        align="start"
        tip
        class="flex-1 text-faint"
      />
    {:else}
      <span class="min-w-0 flex-1"></span>
    {/if}
    {#if letter}<StatusLetter status={letter} />{/if}
  </Pressable>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col" data-file-list={list}>
  {#if list === 'problems'}
    {@render head(t('list.problems'))}
    {#if groups.length === 0}
      {#if serving}
        <EmptyState text={t('list.noProblems')} />
      {:else}
        <EmptyState
          text={t('list.noServers')}
          actions={[{ label: t('list.languages'), onclick: openLanguages }]}
        />
      {/if}
    {:else}
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          {#snippet child({ props })}
            <div
              {...props}
              class="-mx-1.5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 pb-1.5"
              role="list"
              {@attach scrollEdge}
              data-problems
            >
              {#each groups as file (file.id)}
                {@const open = !folded[file.id]}
                <div role="listitem">
                  {@render fileRow(file.id, file.display, open, uriPath(file.uri))}
                  {#if open}
                    {#each file.items as item, i (i)}
                      {@const look = severityOf(item)}
                      <Tip text={visibleText(sourceOf(item))}>
                        {#snippet children({ props: tip })}
                          <Pressable
                            {...tip}
                            inset
                            class="flex min-h-row-tree w-full items-start gap-icon rounded-sm py-1 pr-2.5 pl-[calc(var(--space-row-x)+--spacing(3.5)+var(--space-icon))] text-left text-row text-fg over:bg-hover"
                            onclick={() => void openProblem(file, item)}
                            oncontextmenu={() => (menuFor = { file, item })}
                            data-problem={item.severity}
                          >
                            <look.Icon size={16} class={cn('mt-0.5 shrink-0', look.tone)} />
                            <span class="line-clamp-2 min-w-0 flex-1 wrap-anywhere">
                              {visibleText(item.message)}
                            </span>
                            <span class="mt-0.5 shrink-0 font-mono text-caption text-faint tabular-nums">
                              {item.line}
                            </span>
                          </Pressable>
                        {/snippet}
                      </Tip>
                    {/each}
                  {/if}
                </div>
              {/each}
            </div>
          {/snippet}
        </ContextMenu.Trigger>
        <ContextMenu.Content label={t('list.problems')}>
          {#if menuFor}
            {@const { file, item } = menuFor}
            <ContextMenu.Item icon={ArrowUpRight} onselect={() => void openProblem(file, item)}>
              {t('list.open')}
            </ContextMenu.Item>
            <ContextMenu.Item
              icon={Lightbulb}
              keys="Ctrl ."
              onselect={() => void openProblem(file, item, true)}
            >
              {t('list.quickFix')}
            </ContextMenu.Item>
            <ContextMenu.Item icon={Copy} onselect={() => void copyText(item.message)}>
              {t('list.copyText')}
            </ContextMenu.Item>
            {#if chat && session && !chat.session.archived}
              <ContextMenu.Item icon={Paperclip} onselect={() => addToMessage(file, item)}>
                {t('list.addToMessage')}
              </ContextMenu.Item>
            {/if}
          {/if}
        </ContextMenu.Content>
      </ContextMenu.Root>
    {/if}
  {:else}
    {@render head(t('list.references'), (refsAway ? filesPanel.refs : (refs ?? filesPanel.refs))?.symbol)}
    <!-- Another symbol's references: the list that shows, its symbol with it, stays for a moment, then
         a spinner under the next symbol until they come. -->
    <Steady of={answered} scale="panel" bind:late={refsAway} data-references-steady>
      {#snippet children(shown)}
        {@render references(shown)}
      {/snippet}
    </Steady>
  {/if}
</div>

{#snippet references(shown: References)}
  {#if shown.status === 'failed'}
    <ErrorState
      text={t('list.failed')}
      actions={shown.retry ? [{ label: t('ui.tryAgain'), onclick: () => shown.retry?.() }] : []}
    />
  {:else if refGroups.length === 0}
    <EmptyState text={t('list.noReferences')} />
  {:else}
    <div
      class="-mx-1.5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 pb-1.5"
      role="list"
      {@attach scrollEdge}
      data-references
    >
      {#each refGroups as group (group.key)}
        {@const open = !folded[group.key]}
        <div role="listitem" use:lazily={() => void readLines(group.key, group.target)}>
          {@render fileRow(
            group.key,
            group.target.path,
            open,
            joinPath(group.target.base, group.target.path),
          )}
          {#if open}
            {#each group.items as item, i (i)}
              {@const text = lineText(group.key, item)}
              <Pressable
                inset
                class="flex h-6 w-full items-center gap-2.5 rounded-sm pr-2.5 pl-2.5 text-left font-mono text-code whitespace-pre text-fg over:bg-hover"
                onclick={() => openReference(item, false)}
                ondblclick={() => openReference(item, true)}
                data-reference={item.line}
              >
                <span class="shrink-0 text-right text-faint tabular-nums" style:width={numbers}>
                  {item.line}
                </span>
                {#if text === null}
                  <CutText text={t('list.line', { n: item.line })} class="flex-1 text-faint" />
                {:else}
                  {@const from = Math.min(item.columns[0], text.length)}
                  {@const to = Math.min(Math.max(item.columns[1], from), text.length)}
                  {@const lead = text.length - text.trimStart().length}
                  <!-- The line as it is, its spaces kept, from its first word. -->
                  <CutParts
                    parts={[
                      { text: visibleText(text.slice(Math.min(lead, from), from)) },
                      { text: visibleText(text.slice(from, to)), class: 'rounded-xs bg-find text-fg' },
                      { text: visibleText(text.slice(to)) },
                    ]}
                    pre
                    class="flex-1"
                  />
                {/if}
              </Pressable>
            {/each}
          {/if}
        </div>
      {/each}
    </div>
  {/if}
{/snippet}
