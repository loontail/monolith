<script lang="ts">
  // One tab of the strip, a pill like every other, up to 200 px (the document on screen less where the
  // strip's room is narrower: `--tab-fit`, TabStrip). Each has its type's icon, or a mark in the
  // icon's place, and its name: the head (the chat on screen, or the project's New chat) the
  // chat's icon and title, its status as its tile in the side bar has it (`TILE_STATUS`: a spinner,
  // amber or red) where the icon is; New chat its icon and its name. A document (a file, Git, a
  // page, a chat's plan, Inbox) has its file type's icon or its kind's. Its tooltip names it, with
  // what its status says after it on the head. Filled while it shows and under the pointer. Every
  // tab that can be closed has its close mark at its end, at rest too, in a room of its own that the
  // name never runs into, so nothing moves under the pointer; one with unsaved edits has a dot in
  // its place until the pointer is over the tab; not while it stands under the strip's fade or past
  // its edge (`cut`), where a close mark would be all of the tab that shows. The head, the chat or New
  // chat, never closes and has none. It is `role="tab"`, so it never drags the window; the strip hears
  // its clicks and keys. The chat is renamed in its header (F2 on the head while the chat shows, which
  // the header hears) and on its tile.
  import { CutText, StateMark, TabClose, Tip } from '$lib/components/ui';
  import { FileTypeIcon } from '$lib/components/ui/icons';
  import { markText, MARK_NAME } from '$lib/attention/marks';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { files } from '$lib/workspace/files';
  import { TABS, tabLabel, tabTip, tabTitle } from './registry';
  import { TILE_STATUS } from './side';

  interface Props {
    tab: TabRef;
    active: boolean;
    /** The strip's one tab stop. */
    stop: boolean;
    /** The folder that tells it from another file of its name. */
    hint?: string;
    /** Its close mark is under the strip's fade or beyond its edge. */
    cut?: boolean;
  }

  let { tab, active, stop, hint, cut = false }: Props = $props();
  const t = i18n.t;

  let entry = $derived(TABS[tab.kind]);
  let head = $derived(tab.kind === 'chat' || tab.kind === 'new');
  let Icon = $derived(entry.icon(tab));
  let file = $derived(entry.file?.(tab) ?? null);
  let mark = $derived(entry.mark?.(tab) ?? null);
  let title = $derived(tabTitle(tab));
  let closable = $derived(layout.closable(tab.id));
  let dirty = $derived(files.isDirty(tab.id));
  let chat = $derived(tab.kind === 'chat' && tab.chatId ? app.chat(tab.chatId) : undefined);
  /** What its mark says (a limit's until when, by the clock). */
  let said = $derived(mark ? (chat ? markText(mark, chat, t, minute.now) : t(MARK_NAME[mark])) : '');
  $effect(() => {
    if (chat?.limitStop) return minute.follow();
  });
  /** The name with what its marks say. */
  let name = $derived(
    [hint ? `${tabLabel(tab)} ${hint}` : tabLabel(tab), said, dirty ? t('ui.unsaved') : '']
      .filter(Boolean)
      .join(', '),
  );
</script>

<!-- Its name, the hint after it giving way first; each cut with its ellipsis against its words. -->
{#snippet named()}
  <CutText text={title} />
  {#if hint}<CutText text={hint} class="shrink-[999] text-faint" />{/if}
{/snippet}

<Tip text={tabTip(tab) ?? ''} note={head ? said : undefined} names={head}>
  {#snippet children({ props })}
    <div
      {...props}
      role="tab"
      tabindex={stop ? 0 : -1}
      aria-selected={active}
      aria-label={name}
      aria-keyshortcuts={closable ? 'Delete' : undefined}
      class={cn(
        'group/tab relative flex h-[30px] min-w-[84px] items-center gap-2 self-center rounded-md pl-2 font-medium whitespace-nowrap focus-inset select-none',
        active ? 'bg-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg',
        // The document on screen keeps its width. The head gives way too, a quarter as readily as the
        // row of documents, so a narrow window still shows a good part of the chat's title.
        head ? 'shrink-[0.25]' : active ? 'shrink-0' : 'shrink',
        // Where even it does not fit, it takes the room there is (TabStrip).
        active && !head ? 'max-w-[var(--tab-fit,200px)]' : 'max-w-[200px]',
        // The close mark ends 5 px before the tab's edge; without one the name ends 11 px before it.
        // Its square stands 5 px into the tab's 8: 3 round (TabClose).
        closable ? 'pr-[5px]' : 'pr-[11px]',
      )}
      data-measure={head ? 'tab-head' : 'tab'}
      data-tab-id={tab.id}
      data-tab-kind={tab.kind}
      data-tab-head={head || undefined}
      data-tab-mark={mark ?? undefined}
      data-tab-dirty={dirty || undefined}
    >
      {#if mark}
        <!-- A mark stands in the icon's place and takes its room, so the name stays where it is; a
             chat's as its tile has it. -->
        <StateMark state={tab.kind === 'chat' ? TILE_STATUS[mark] : mark} class="w-4" />
      {:else if file !== null}
        <FileTypeIcon name={file} />
      {:else}
        <Icon size={16} class="shrink-0" />
      {/if}
      <span class="flex min-w-0 items-center gap-2" data-tab-name>{@render named()}</span>
      {#if closable}
        <!-- 6 px after the name. -->
        <TabClose
          {dirty}
          class={cn('-ml-0.5', cut && !active && 'invisible')}
          onclose={() => layout.close(tab.id)}
          data-tab-close
        />
      {/if}
    </div>
  {/snippet}
</Tip>
