<script lang="ts">
  // The references of a name (Shift+F12; files-editor.md 2.3), in the Files panel until FE-2 draws its
  // lists: "References" with the name, then what the language server answered, by file, each place
  // with its line. A click opens the file at the place in Edit (a jump: Alt+Left leads back). States:
  // Looking, No references., the failure with Try again (the same search once more).
  import { EmptyState, ErrorState, fullText, LoadingState, Pressable } from '$lib/components/ui';
  import { File } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabTarget } from '$lib/layout/strip';
  import { references, type ReferenceItem } from '$lib/workspace/lsp/references.svelte';
  import { openFile } from '$lib/workspace/open';

  const t = i18n.t;

  interface Group {
    key: string;
    target: TabTarget;
    items: ReferenceItem[];
  }

  let groups = $derived.by((): Group[] => {
    const out: Group[] = [];
    for (const item of references.items) {
      const key = `${item.target.base.toLowerCase()}|${item.target.path.toLowerCase()}`;
      const last = out.at(-1);
      if (last?.key === key) last.items.push(item);
      else out.push({ key, target: item.target, items: [item] });
    }
    return out;
  });

  const nameOf = (target: TabTarget) => target.path.split('/').pop() || target.base;
  /** As the file's header says it. */
  const folderOf = (target: TabTarget) => target.path.split('/').slice(0, -1).join('/');

  function go(item: ReferenceItem): void {
    openFile(item.target, null, {
      mode: 'edit',
      line: item.line,
      columns: item.columns,
      keep: true,
      focus: 'editor',
    });
  }
</script>

<div class="flex min-h-0 flex-1 flex-col" data-references={references.status}>
  <div class="flex min-w-0 shrink-0 items-baseline gap-2 px-4 pt-3 pb-1.5" data-references-title>
    <h2 class="shrink-0 text-title font-semibold text-fg">{t('references.panel')}</h2>
    {#if references.title}
      <span class="min-w-0 truncate font-mono text-code text-faint" use:fullText>{references.title}</span>
    {/if}
  </div>
  {#if references.status === 'looking'}
    <LoadingState text={t('references.looking')} />
  {:else if references.status === 'failed'}
    {@const again = references.again}
    <ErrorState
      text={t('references.failed', { reason: references.error ?? '' })}
      actions={again ? [{ label: t('ui.tryAgain'), onclick: again }] : []}
    />
  {:else if groups.length === 0}
    <EmptyState text={t('references.none')} />
  {:else}
    <ul class="min-h-0 flex-1 overflow-y-auto pb-3" aria-label={t('references.panel')}>
      {#each groups as group (group.key)}
        <li>
          <p class="flex h-7 min-w-0 items-center gap-2 px-4 text-label">
            <File size={15} class="shrink-0 text-muted" />
            <span class="min-w-0 truncate">{nameOf(group.target)}</span>
            <span class="min-w-0 truncate text-faint">{folderOf(group.target)}</span>
          </p>
          <ul>
            {#each group.items as item (`${item.line}:${item.columns[0]}:${item.columns[1]}`)}
              <li>
                <Pressable
                  class="flex h-7 w-full min-w-0 items-center gap-2.5 pr-4 pl-10 text-left text-label over:bg-hover focus-inset"
                  onclick={() => go(item)}
                  data-reference={item.line}
                >
                  <span class="w-8 shrink-0 text-right text-faint tabular-nums">{item.line}</span>
                  <span class="min-w-0 truncate font-mono text-code">{item.text?.trim() ?? ''}</span>
                </Pressable>
              </li>
            {/each}
          </ul>
        </li>
      {/each}
    </ul>
  {/if}
</div>
