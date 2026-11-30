<script lang="ts">
  // The header of a file's tab: the name, which opens what there is to know of
  // the file, the folders it is in (each one shows itself in the Files panel), what its saving waits
  // for, its problems, Unified or Split while a diff shows, and the pills of what the tab shows. A
  // narrow header leaves out the folders and the layout, then all pills but the one that is on. An
  // HTML file has a button that opens its page in the browser. What the preview's viewer puts here
  // (an archive's format and sizes, Read-only, Extract all with its menu) stands before the pills.
  import { Button, Chips, IconButton, Menu, Pressable, Segmented, Tag, Tip } from '$lib/components/ui';
  import {
    ChevronDown,
    ChevronRight,
    CircleX,
    Download,
    Globe,
    TriangleAlert,
  } from '$lib/components/ui/icons';
  import { setSplit } from '$lib/git';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FileMode, TabRef } from '$lib/layout/strip';
  import { plainTitle } from '$lib/layout/title';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { crumbsOf, folderOf } from '$lib/workspace/fileFacts';
  import { filesPanel } from '$lib/workspace/filesPanel.svelte';
  import { problems } from '$lib/workspace/lsp/problems.svelte';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import HeaderBar from '../shell/HeaderBar.svelte';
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

  /** Px of the header under which the folders go, and the pills become one. */
  const NO_FOLDER = 520;
  const ONE_CHIP = 400;
  /** Px under which a diff is unified, without the choice (as the Git tab's). */
  const NARROW = 480;
  /** A save that is shorter than this says nothing. */
  const SAVING_MS = 400;

  let width = $state(NO_FOLDER);
  let name = $derived(plainTitle(doc.name));
  let folder = $derived(tab.target ? folderOf(tab.target, doc.root) : '');
  /** The folders, each a step of the Files panel's tree; none for a file that is its own root. */
  let crumbs = $derived(tab.target ? crumbsOf(tab.target, doc.root) : []);
  /** What is not text has its preview, and nothing to choose. */
  let items = $derived(
    modes.length > 1 || modes[0] === 'edit' ? modes.map((value) => ({ value, label: labels[value] })) : [],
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
  <HeaderBar pad={18}>
    <FilePopover {tab} {doc} {mode} {name} />
    {#if folder && width >= NO_FOLDER}
      <!-- Cut on the left, where it says least; its text keeps its own order. -->
      <span
        class="min-w-0 shrink-[999] truncate text-left text-muted [direction:rtl]"
        data-measure="file-folder"
      >
        <bdi dir="ltr">
          {#if crumbs.length === 0}
            {plainTitle(folder)}
          {:else}
            {#each crumbs as crumb, i (crumb.path)}
              {#if i > 0}<ChevronRight
                  size={12}
                  class="mx-px inline-block align-[-1px] text-faint"
                  aria-hidden="true"
                />{/if}<Pressable
                class="rounded-xs px-0.5 text-muted over:text-fg over:underline"
                aria-label={t('file.crumb.show', { folder: crumb.name })}
                onclick={() => reveal(crumb.path)}
                data-file-crumb={crumb.path}
              >
                {plainTitle(crumb.name)}
              </Pressable>
            {/each}
          {/if}
        </bdi>
      </span>
    {/if}
    {#if doc.head?.text && width >= NO_FOLDER}
      <span class="min-w-0 shrink-[998] truncate text-label text-faint" data-file-head>{doc.head.text}</span>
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
        <IconButton size="sm" icon={Globe} label={t('browser.openFile')} onclick={onpage} data-file-page />
      {/if}
      {#if doc.head?.badge}
        <Tag text={doc.head.badge} data-file-head-badge />
      {/if}
      {#if doc.head?.action}
        {@const action = doc.head.action}
        <span class="flex shrink-0 items-center" data-file-head-action>
          <Button size="sm" variant="outline" icon={Download} busy={action.busy} onclick={action.onclick}>
            {action.label}
          </Button>
          {#if action.more.length > 0}
            <Menu.Root kind="action">
              <Menu.Trigger>
                {#snippet child({ props })}
                  <IconButton {...props} size="sm" icon={ChevronDown} label={action.moreLabel} />
                {/snippet}
              </Menu.Trigger>
              <Menu.Content width={200} align="end" label={action.moreLabel}>
                {#each action.more as item (item.label)}
                  <Menu.Item onselect={item.onclick}>{item.label}</Menu.Item>
                {/each}
              </Menu.Content>
            </Menu.Root>
          {/if}
        </span>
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
