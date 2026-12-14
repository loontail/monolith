<script lang="ts">
  // The header of a file's tab: the name, which opens what there is to know of
  // the file, the folders it is in (each one shows itself in the Files panel; they give way before
  // the name, FileCrumbs), what its saving waits for, its problems, Unified or Split while a diff
  // shows, and the pills of what the tab shows. A preview may add a control of its own after the
  // folders (a database's table). A narrow header leaves out the layout, then all pills but the one
  // that is on; the folders give way in FileCrumbs, as far as the room asks. An HTML file has a
  // button that opens its page in the browser.
  import { Chips, IconButton, Pressable, Segmented, Tip } from '@monolith/design-system';
  import { CircleX, Globe, TriangleAlert } from '@monolith/design-system/icons';
  import { setSplit } from '$lib/git';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FileMode, TabRef } from '$lib/layout/strip';
  import { plainTitle } from '$lib/layout/title';
  import { layout } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import { crumbsOf, folderOf } from '$lib/workspace/fileFacts';
  import { filesPanel } from '$lib/workspace/filesPanel.svelte';
  import { problems } from '$lib/workspace/lsp/problems.svelte';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import HeaderBar from '../shell/HeaderBar.svelte';
  import FileCrumbs from './FileCrumbs.svelte';
  import FilePopover from './FilePopover.svelte';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    /** The pills. */
    modes: readonly FileMode[];
    mode: FileMode;
    /** Their words: Diff reads Merge for a file in conflict. */
    labels: Readonly<Record<FileMode, string>>;
    /** A diff of text shows: Unified or Split. */
    layouts?: boolean;
    /** The id of what they switch. */
    controls: string;
    onmode: (mode: FileMode) => void;
    /** An HTML file: opens its page in the browser. */
    onpage?: () => void;
  }

  let { tab, doc, modes, mode, labels, layouts = false, controls, onmode, onpage }: Props = $props();
  const t = i18n.t;

  /** Px of the header under which the pills become one. */
  const ONE_CHIP = 400;
  /** Px under which a diff is unified, without the choice (as the Git tab's). */
  const NARROW = 480;
  /** A save that is shorter than this says nothing. */
  const SAVING_MS = 400;

  /** The header's width, px; until it is laid out, room for the layout and every pill. */
  let width = $state(NARROW);
  let name = $derived(plainTitle(doc.name));
  let folder = $derived(tab.target ? folderOf(tab.target, doc.root) : '');
  /** The folders, each a step of the Files panel's tree; none for a file that is its own root. */
  let crumbs = $derived(tab.target ? crumbsOf(tab.target, doc.root) : []);
  /**
   * What is not text has its preview, and nothing to choose; nor has a text too large to edit, which
   * shows line by line and read-only: a lone Edit there would say what it does not do.
   */
  let items = $derived(
    modes.length > 1 || (modes[0] === 'edit' && doc.status !== 'tooLarge')
      ? modes.map((value) => ({ value, label: labels[value] }))
      : [],
  );
  let one = $derived(width < ONE_CHIP);
  /**
   * The lone pill of a narrow header says what shows: a diff too (one of the Changes panel's), which
   * has no pill in the row, comes first in its menu.
   */
  let shown = $derived(
    !one || items.length === 0 || items.some((item) => item.value === mode)
      ? items
      : [{ value: mode, label: labels[mode] }, ...items],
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

  /** The folder in the Files panel: the panel opens on its tree, which opens it and shows it. */
  function reveal(path: string): void {
    if (tab.target) filesPanel.showFolder(tab.target.base, path);
  }
</script>

<div bind:clientWidth={width} class="shrink-0">
  <HeaderBar file>
    <FileCrumbs
      text={name}
      crumbs={crumbs.map((c) => ({ ...c, name: plainTitle(c.name) }))}
      folder={plainTitle(folder)}
      onreveal={reveal}
      data-measure="file-folder"
    >
      {#snippet title()}<FilePopover {tab} {doc} {mode} {name} />{/snippet}
    </FileCrumbs>
    {#if doc.header && mode === 'preview'}
      <!-- 12 px of space, not a line, between the file's name and the preview's own control (a short
           line there would begin and end in empty space): the bar's two gaps of 10, 8 less. -->
      <span class="-mx-1 shrink-0" aria-hidden="true" data-file-head-gap></span>
      {@render doc.header()}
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
                'grid size-control-sm shrink-0 place-items-center rounded-sm over:bg-hover',
                found.errors > 0 ? 'text-error' : 'text-attention',
              )}
              onclick={() => layout.openPanel('files', { list: 'problems' })}
              data-file-problems
            >
              <Problem size={16} />
            </Pressable>
          {/snippet}
        </Tip>
      {/if}
      {#if layouts && width >= NARROW}
        <Segmented
          size="sm"
          label={t('git.diff.layout')}
          value={gitUi.split ? 'split' : 'unified'}
          items={[
            { value: 'unified', label: t('git.diff.unified') },
            { value: 'split', label: t('git.diff.split') },
          ]}
          onchange={(value) => setSplit(value === 'split')}
          data-file-layout
        />
      {/if}
      {#if onpage}
        <!-- Where it ends the head it stands in the island's corner (`Bar` `ends`): 32 high, the
             island's 14 less 6 round. -->
        <IconButton
          size="lg"
          corner="nested"
          icon={Globe}
          label={t('browser.openFile')}
          onclick={onpage}
          data-file-page
        />
      {/if}
      {#if shown.length > (one ? 1 : 0)}
        <Chips
          role="tabs"
          label={t('file.mode.label')}
          value={mode}
          items={shown}
          {controls}
          {one}
          onchange={onmode}
          data-measure="chips"
        />
      {/if}
    {/snippet}
  </HeaderBar>
</div>
