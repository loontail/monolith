<script lang="ts">
  // Finds a file of a project (shell.md 2.4): a field, the rows that match, and "New file". With
  // nothing typed it lists the open files, earlier picks, or the folder's own. `name:42` opens at a
  // line; `:42` and `@name` go to a line and to a definition of the file on screen.
  import { PickList } from '$lib/components/ui';
  import { File, Hash } from '$lib/components/ui/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { RootRefusal } from '$lib/ipc/bindings';
  import type { ProjectId } from '$lib/ipc/client';
  import type { TabTarget } from '$lib/layout/strip';
  import { FileFinder } from '$lib/search/finder.svelte';
  import type { FileRow } from '$lib/search/files';
  import { layout } from '$lib/stores';
  import { files } from '$lib/workspace/files';
  import { filterOutline, type OutlineItem } from '$lib/workspace/outline';

  interface Props {
    projectId: ProjectId;
    /** The folder to look in, by its path: the chat's worktree. */
    rootPath?: string | null;
    /** What the field starts with. */
    query?: string;
    /** `background`: the list stays (Ctrl+Enter). */
    onpick: (target: TabTarget, line: number | null, background: boolean) => void;
    /** "New file", with the name that is typed when no file has it; in the folder that is looked in. */
    onnew?: (name: string, root: { id: string; base: string }) => void;
    /** Left in an empty field. */
    onback: () => void;
  }

  let { projectId, rootPath = null, query = '', onpick, onnew, onback }: Props = $props();
  const t = i18n.t;

  /** Eight rows, and the last one under its line. */
  const LIST_PX = 8 * 36 + 47;
  const MAX_SYMBOLS = 300;
  const REFUSED: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'layout.files.refused.dataRoot',
    denied: 'layout.files.refused.denied',
    unavailable: 'layout.files.refused.unavailable',
  };

  /** What is typed; asked again while it is open, what it is asked with. */
  let text = $derived(query);

  const finder = new FileFinder(() => ({ projectId, rootPath, text }));

  let screen = $derived(layout.active.kind === 'file' && layout.active.target ? layout.active : null);
  let asked = $derived(finder.query);
  let symbols = $derived.by((): OutlineItem[] => {
    if (asked.kind !== 'symbols' || !screen) return [];
    const outline = files.get(screen.id)?.buffer?.outline?.() ?? [];
    return filterOutline(outline, asked.text).slice(0, MAX_SYMBOLS);
  });
  /** What the list says when it has no rows. */
  let nothing = $derived.by(() => {
    if (asked.kind === 'line') return t(screen ? 'shell.plus.typeLine' : 'shell.plus.noScreen');
    if (asked.kind === 'symbols') return t(screen ? 'shell.plus.noSymbols' : 'shell.plus.noScreen');
    return t('shell.plus.noMatch');
  });
  let background = false;

  function pick(row: FileRow): void {
    const target: TabTarget = { scope: { kind: 'project', id: projectId }, base: row.base, path: row.path };
    onpick(target, asked.kind === 'files' ? asked.line : null, background);
  }

  function goTo(line: number): void {
    if (screen?.target) onpick(screen.target, line, background);
  }

  function create(): void {
    const root = finder.root;
    if (!root) return;
    const named = asked.kind === 'files' && finder.rows.length === 0 ? asked.text : '';
    onnew?.(named, { id: root.id, base: root.path });
  }

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLElement }): void {
    if (event.altKey || event.shiftKey || event.metaKey) return;
    if (event.key === 'Enter' && event.ctrlKey) {
      const row = event.currentTarget.querySelector<HTMLElement>('[data-pick-row][aria-selected="true"]');
      background = true;
      row?.click();
      background = false;
    } else if ((event.key === 'Backspace' || event.key === 'ArrowLeft') && text === '') onback();
    else return;
    event.preventDefault();
  }
</script>

<PickList.Root bind:value={text} label={t('shell.plus.file')} {onkeydown}>
  <PickList.Field
    placeholder={t('shell.plus.find')}
    class="mx-0.5 mb-1.5 w-auto shrink-0"
    spellcheck={false}
    data-measure="plus-field"
  />
  <PickList.List max={LIST_PX}>
    {#if finder.refusal}
      <PickList.Failed text={t(REFUSED[finder.refusal])} onretry={() => finder.retry()} />
    {:else if finder.failed}
      <PickList.Failed text={t('shell.plus.failed')} onretry={() => finder.retry()} />
    {:else}
      {#if asked.kind === 'line'}
        {@const line = asked.line}
        {#if screen && line}
          <PickList.Item
            value="line"
            icon={Hash}
            label={t('shell.plus.goToLine', { line })}
            path={screen.title}
            onselect={() => goTo(line)}
          />
        {/if}
      {:else if asked.kind === 'symbols'}
        {#each symbols as symbol, i (`${symbol.line}:${i}`)}
          <PickList.Item
            value={`${symbol.line}:${i}`}
            icon={Hash}
            label={symbol.name}
            path={String(symbol.line)}
            onselect={() => goTo(symbol.line)}
          />
        {/each}
      {:else}
        {#each finder.rows as row (`${row.base}|${row.path}`)}
          <PickList.Item
            value={`${row.base}|${row.path}`}
            icon={File}
            label={row.name}
            match={row.match}
            path={row.folder || undefined}
            onselect={() => pick(row)}
          />
        {/each}
        {#if finder.looking}<PickList.Loading text={t('shell.plus.looking')} />{/if}
      {/if}
      {#if text !== ''}<PickList.Empty text={nothing} />{/if}
      {#if onnew && asked.kind === 'files' && finder.root}
        <PickList.Add label={t('shell.plus.newFile')} onselect={create} />
      {/if}
    {/if}
  </PickList.List>
</PickList.Root>
