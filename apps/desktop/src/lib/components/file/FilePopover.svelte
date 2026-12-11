<script lang="ts">
  // What a file is, under its name: where it lies, and what can be done with its place (its path to
  // copy, Explorer, a reload). A preview adds what its viewer knows of the file; the facts of a text
  // are the status line's under it.
  import { CardList, CutText, KeyValueRow, Popover, Pressable } from '@monolith/design-system';
  import { Copy, FileTypeIcon, FolderOpen, RotateCw } from '@monolith/design-system/icons';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FileMode, TabRef } from '$lib/layout/strip';
  import { plainPlace } from '$lib/layout/title';
  import { copyText, reveal, revealLabel } from '$lib/workspace/external';
  import { chosenEncoding, kindText, relativeOf } from '$lib/workspace/fileFacts';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { reopenDoc } from '$lib/workspace/files';
  import { editorMode } from '$lib/workspace/modes';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import { filePath } from '../shell/paths';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    mode: FileMode;
    name: string;
  }

  let { tab, doc, mode, name }: Props = $props();
  const t = i18n.t;

  let open = $state(false);

  let path = $derived(plainPlace(filePath(tab) ?? ''));
  let relative = $derived(tab.target ? relativeOf(tab.target) : null);
  /** A text in the editor has its facts in the status line; a preview's are here. */
  let viewed = $derived(doc.stat !== null && !(editorMode(mode) && doc.status === 'ready' && doc.buffer));
  /** An unsaved new file has no place yet: no path, and nothing to do with one. */
  let unsaved = $derived(doc.untitled !== null);

  function showInExplorer(): void {
    open = false;
    if (doc.root && tab.target) void reveal(doc.root, tab.target.path);
  }

  function copy(text: string): void {
    open = false;
    void copyText(text);
  }

  function reload(): void {
    open = false;
    if (mode === 'edit' || doc.buffer) void reopenDoc(doc, chosenEncoding(doc.meta));
    else doc.touched += 1;
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Pressable
        {...props}
        aria-label={t('file.pop.open', { name })}
        class="flex min-w-0 rounded-xs font-semibold text-fg underline-offset-3 over:underline"
        data-file-name
      >
        <CutText text={name} tip />
      </Pressable>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={POP_WIDTH.lg} pad="info" label={name} data-measure="file-popover" data-file-popover>
    <!-- Its icon and name stand where the actions' under it do: 4 px in from the panel's 14, as the
         actions' rows stand 6 px out of it and their icons 10 into them. The name's capitals and the
         icon start at the panel's padding, 14 under its top; the icon is centred on the name's line. -->
    <div class={['flex gap-2.5 px-1', viewed ? 'pb-3.5' : 'pb-1']}>
      <FileTypeIcon {name} size={16} />
      <div class="min-w-0 flex-1">
        <div class="font-semibold wrap-anywhere caps-top">{name}</div>
        {#if !unsaved}
          <div class="text-label wrap-anywhere text-muted select-text" data-file-path>{path}</div>
        {/if}
      </div>
    </div>

    {#if viewed && doc.stat}
      <!-- What the viewer knows of the file; rows without a value are absent. -->
      <CardList>
        <KeyValueRow name={t('file.pop.type')} value={kindText(doc.stat.kind)} />
        {#each doc.facts as fact (fact.key)}
          <KeyValueRow name={t(fact.key)} value={fact.value} data-fact={fact.key} />
        {/each}
        <KeyValueRow name={t('file.pop.size')} value={formatBytes(doc.stat.size)} />
      </CardList>
    {/if}

    {#if !unsaved}
      <!-- 8 px into the panel, as a menu's rows: its 14 round less those 8. -->
      <div class="-mx-1.5 -mb-1.5 grid pt-2 [&>*]:rounded-sm" role="group" aria-label={t('file.pop.actions')}>
        <Popover.Action
          icon={Copy}
          label={t('file.pop.copyPath')}
          onclick={() => copy(path)}
          data-do="path"
        />
        {#if relative !== null}
          {@const text = relative}
          <Popover.Action
            icon={Copy}
            label={t('file.pop.copyRelative')}
            onclick={() => copy(text)}
            data-do="relative"
          />
        {/if}
        {#if doc.root}
          <Popover.Action
            icon={FolderOpen}
            label={revealLabel()}
            onclick={showInExplorer}
            data-do="explorer"
          />
          {#if !doc.isDirty}
            <Popover.Action icon={RotateCw} label={t('file.pop.reload')} onclick={reload} data-do="reload" />
          {/if}
        {/if}
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>
