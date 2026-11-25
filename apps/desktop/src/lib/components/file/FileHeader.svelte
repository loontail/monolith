<script lang="ts">
  // The header of a file's tab (files-editor.md 2.5): the name, which opens what there is to know of
  // the file, its folder, what its saving waits for, its problems, and the chips of what the tab
  // shows. A narrow header leaves out the folder, then all chips but the one that is on.
  import { Button, Chips, Menu, Pressable, Tip } from '$lib/components/ui';
  import { CircleX, TriangleAlert } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FileMode, TabRef } from '$lib/layout/strip';
  import { plainTitle } from '$lib/layout/title';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { folderOf } from '$lib/workspace/fileFacts';
  import { problems } from '$lib/workspace/lsp/problems.svelte';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import HeaderBar from '../shell/HeaderBar.svelte';
  import FilePopover from './FilePopover.svelte';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    /** The chips. */
    modes: readonly FileMode[];
    mode: FileMode;
    /** The id of what they switch. */
    controls: string;
    onmode: (mode: FileMode) => void;
  }

  let { tab, doc, modes, mode, controls, onmode }: Props = $props();
  const t = i18n.t;

  /** Px of the header under which the folder goes, and the chips become one. */
  const NO_FOLDER = 520;
  const ONE_CHIP = 400;
  /** A save that is shorter than this says nothing. */
  const SAVING_MS = 400;

  let width = $state(NO_FOLDER);
  let name = $derived(plainTitle(doc.name));
  let folder = $derived(tab.target ? folderOf(tab.target, doc.root) : '');
  /** A file in conflict is merged where its diff would show (git.md 2.10). */
  let merge = $derived(git.diffSource(tab.id).kind === 'conflict' || git.conflictAt(doc.path));
  const label = (mode: FileMode) =>
    mode === 'diff' && merge ? t('file.mode.merge') : t(`file.mode.${mode}`);
  /** What is not text has its preview, and nothing to choose. */
  let items = $derived(
    modes.length > 1 || modes[0] === 'edit' ? modes.map((value) => ({ value, label: label(value) })) : [],
  );
  let found = $derived(problems.inFile(doc.path));
  let Problem = $derived(found.errors > 0 ? CircleX : TriangleAlert);
  let waiting = $derived(doc.isDirty && doc.blocker() === 'agent');

  let long = $state(false);
  $effect(() => {
    if (!doc.saving) return;
    const timer = setTimeout(() => (long = true), SAVING_MS);
    return () => {
      clearTimeout(timer);
      long = false;
    };
  });
</script>

<div bind:clientWidth={width} class="shrink-0">
  <HeaderBar pad={18}>
    <FilePopover {tab} {doc} {mode} {name} />
    {#if folder && width >= NO_FOLDER}
      <!-- Cut on the left, where it says least; its text keeps its own order. -->
      <span
        class="min-w-0 shrink-[999] truncate text-left text-muted [direction:rtl]"
        data-measure="file-folder"
      >
        <bdi dir="ltr">{plainTitle(folder)}</bdi>
      </span>
    {/if}
    {#if waiting}
      <span class="shrink-0 text-label text-faint" role="status" data-file-waiting>{t('file.waiting')}</span>
    {:else if long}
      <span class="shrink-0 text-label text-faint" role="status">{t('file.saving')}</span>
    {/if}
    {#snippet end()}
      {#if found.errors + found.warnings > 0}
        <Tip text={t('file.problems')}>
          {#snippet children({ props })}
            <Pressable
              {...props}
              aria-label={t('file.problems')}
              class={cn(
                'grid size-[26px] shrink-0 place-items-center rounded-sm over:bg-hover',
                found.errors > 0 ? 'text-error' : 'text-attention',
              )}
              onclick={() => layout.openPanel('files', { list: 'problems' })}
              data-file-problems
            >
              <Problem size={15} />
            </Pressable>
          {/snippet}
        </Tip>
      {/if}
      {#if items.length > 0 && width >= ONE_CHIP}
        <Chips
          role="tabs"
          label={t('file.mode.label')}
          value={mode}
          {items}
          {controls}
          onchange={onmode}
          data-measure="chips"
        />
      {:else if items.length > 1}
        <Menu.Root kind="pick">
          <Menu.Trigger>
            {#snippet child({ props })}
              <Button {...props} size="sm" variant="quiet" chevron data-file-modes>
                {label(mode)}
              </Button>
            {/snippet}
          </Menu.Trigger>
          <Menu.Content align="end" label={t('file.mode.label')}>
            <Menu.Picks value={mode} onchange={(next) => onmode(next as FileMode)}>
              {#each items as item (item.value)}
                <Menu.Pick value={item.value}>{item.label}</Menu.Pick>
              {/each}
            </Menu.Picks>
          </Menu.Content>
        </Menu.Root>
      {/if}
    {/snippet}
  </HeaderBar>
</div>
