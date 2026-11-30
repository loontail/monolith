<script lang="ts">
  // One tab of the strip, a pill like every other, up to 200 px. Each has its type's icon, or a mark
  // in the icon's place, and its name: the head (the chat on screen, or the project's New chat) the
  // chat's icon and title, its status as its tile in the side bar has it (`TILE_STATUS`: a spinner,
  // amber or red) where the icon is; New chat its icon and its name. A document (a file, Git, a
  // page, a chat's plan, Inbox) has its file type's icon or its kind's. Its tooltip names it, with
  // what its status says after it on the head. Filled while it shows and under the pointer. What
  // can be closed has a close mark at its end, on its own fill: the tab on screen keeps the mark's
  // room, and so does one with unsaved edits, whose dot stands in the mark's place, and New chat at
  // the head; another tab shows the mark only under the pointer, and its name then ends before it,
  // so nothing moves. It is `role="tab"`, so it never drags the window; the strip hears its clicks
  // and keys. The chat is renamed in its header (F2 on the head while the chat shows, which the
  // header hears) and on its tile.
  import { StateMark, TabClose, Tip } from '$lib/components/ui';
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
  }

  let { tab, active, stop, hint }: Props = $props();
  const t = i18n.t;

  let entry = $derived(TABS[tab.kind]);
  let head = $derived(tab.kind === 'chat' || tab.kind === 'new');
  let Icon = $derived(entry.icon(tab));
  let file = $derived(entry.file?.(tab) ?? null);
  let mark = $derived(entry.mark?.(tab) ?? null);
  let title = $derived(tabTitle(tab));
  let closable = $derived(layout.closable(tab.id));
  let dirty = $derived(files.isDirty(tab.id));
  /** The close mark has its room and shows; else it shows only under the pointer. */
  let room = $derived(closable && (active || dirty || head));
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

<!-- Its name, the hint after it giving way first. -->
{#snippet named()}
  <span class={cn('min-w-0 truncate', tab.preview && 'italic')}>{title}</span>
  {#if hint}<span class="min-w-0 shrink-[999] truncate text-faint">{hint}</span>{/if}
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
        'group/tab relative flex h-[30px] max-w-[200px] min-w-[84px] items-center gap-2 self-center rounded-sm pr-[11px] pl-2 font-medium whitespace-nowrap focus-inset select-none',
        active ? 'bg-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg',
        // The document on screen keeps its width. The head gives way too, a quarter as readily as the
        // row of documents, so a narrow window still shows a good part of the chat's title.
        head ? 'shrink-[0.25]' : active ? 'shrink-0' : 'shrink',
        room && 'pr-[29px]',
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
      <!-- The hidden copy keeps the tab as wide as its name; the one shown ends before the close
           mark when that shows under the pointer. -->
      <span class="relative flex min-w-0 items-center">
        <span class="invisible flex min-w-0 gap-2" aria-hidden="true">{@render named()}</span>
        <span
          class={cn(
            'absolute inset-0 flex items-center gap-2',
            closable && !room && 'group-hover/tab:right-[18px]',
          )}
          data-tab-name
        >
          {@render named()}
        </span>
      </span>
      {#if closable}
        <TabClose
          {dirty}
          class={cn('absolute top-[5px] right-[5px]', !room && 'hidden group-hover/tab:inline-grid')}
          onclose={() => layout.close(tab.id)}
          data-tab-close
        />
      {/if}
    </div>
  {/snippet}
</Tip>
