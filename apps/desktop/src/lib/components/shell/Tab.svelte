<script lang="ts">
  // One tab of the strip, a pill like every other: the head (the chat on screen, or the project's
  // New chat) starts with the chat's account in the ring of its mark, a document (a file, Git, a
  // page, a chat's plan, Inbox) with its type's icon or a mark in the icon's place. Filled while it
  // shows and under the pointer. What can be closed has a close mark at its end, on its own fill:
  // the tab on screen keeps the mark's room, and so does one with unsaved edits, whose dot stands
  // in the mark's place; another tab shows the mark only under the pointer, and its name then ends
  // before it, so nothing moves. It is `role="tab"`, so it never drags the window; the strip hears
  // its clicks and keys. The chat's title is renamed in place on its tab: a double click or F2 make
  // the title itself take the caret (ChatTitleField).
  import { tick } from 'svelte';
  import { inlinePlace, StateMark, TabClose, Tip } from '$lib/components/ui';
  import { FileTypeIcon } from '$lib/components/ui/icons';
  import { markName, MARK_NAME } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout, sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { files } from '$lib/workspace/files';
  import ChatTitleField from '../chat/ChatTitleField.svelte';
  import { TABS, tabTip, tabTitle } from './registry';
  import TabAvatar from './TabAvatar.svelte';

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
  let room = $derived(closable && (active || dirty));
  let chat = $derived(tab.kind === 'chat' && tab.chatId ? app.chat(tab.chatId) : undefined);
  /** The name with what its marks say. */
  let name = $derived.by(() => {
    const parts = [hint ? `${title} ${hint}` : title];
    if (mark) parts.push(t(chat ? markName(mark, chat) : MARK_NAME[mark]));
    if (dirty) parts.push(t('ui.unsaved'));
    return parts.join(', ');
  });

  // ---- The chat's title, renamed in place ----

  let el = $state<HTMLElement | null>(null);
  let renaming = $state(false);

  function rename(): void {
    if (chat && sessions.available) renaming = true;
  }

  /** The edit ended; after Enter or Esc the tab has the keys again. */
  async function renamed(by: 'keys' | 'leaving'): Promise<void> {
    renaming = false;
    if (by !== 'keys') return;
    await tick();
    el?.focus();
  }

  /** F2 on the chat's tab; the chat's header does not take it too. */
  function onkeydown(event: KeyboardEvent): void {
    if (!chat || event.key !== 'F2' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)
      return;
    event.preventDefault();
    rename();
  }
</script>

<!-- Its name, the hint after it giving way first. -->
{#snippet named()}
  <span class={cn('min-w-0 truncate', tab.preview && 'italic')}>{title}</span>
  {#if hint}<span class="min-w-0 shrink-[999] truncate text-faint">{hint}</span>{/if}
{/snippet}

<Tip text={tabTip(tab) ?? ''}>
  {#snippet children({ props })}
    <div
      {...props}
      bind:this={el}
      role="tab"
      tabindex={stop ? 0 : -1}
      aria-selected={active}
      aria-label={name}
      aria-keyshortcuts={closable ? 'Delete' : undefined}
      class={cn(
        'group/tab relative flex h-[30px] shrink items-center gap-2 self-center rounded-sm pr-[11px] font-medium whitespace-nowrap focus-inset select-none',
        // The ring's box is 24 px: the avatar in it starts 8 px in, as a document's icon.
        head ? 'max-w-[240px] min-w-[120px] pl-1' : 'max-w-[200px] min-w-[84px] pl-2',
        active ? 'bg-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg',
        // The document on screen keeps its width; the head gives way to the documents.
        active && !head && 'shrink-0',
        room && 'pr-[29px]',
      )}
      data-measure="tab"
      data-tab-id={tab.id}
      data-tab-kind={tab.kind}
      data-tab-head={head || undefined}
      data-tab-mark={mark ?? undefined}
      data-tab-dirty={dirty || undefined}
      ondblclick={chat ? rename : undefined}
      onkeydown={chat ? onkeydown : undefined}
    >
      {#if head}
        <TabAvatar {tab} {mark} />
      {:else if mark}
        <!-- A mark stands in the icon's place and takes its room, so the name stays where it is. -->
        <StateMark state={mark} class="w-4" />
      {:else if file !== null}
        <FileTypeIcon name={file} />
      {:else}
        <Icon size={16} class="shrink-0" />
      {/if}
      {#if renaming && chat}
        <span class="flex min-w-0 flex-1" {@attach inlinePlace}>
          <ChatTitleField
            chatId={chat.session.id}
            title={sessions.get(chat.session.id)?.title ?? chat.session.title}
            onend={renamed}
          />
        </span>
      {:else}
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
      {/if}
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
