<script lang="ts">
  // One tab of the strip. The head (the chat on screen, or the project's New chat) is a pill: the
  // chat's account in the ring of its mark, and its name in bold; filled while it shows. A document
  // (a file, Git, a page, a chat's plan, Inbox) is an underlined tab: its type's icon, its name, and
  // for what can be closed a close mark. The active tab keeps the mark's room, and so does one with
  // unsaved edits, whose dot stands in the mark's place; another tab shows the mark only under the
  // pointer, over the end of its name, so nothing moves. It is `role="tab"`, so it never drags the
  // window; the strip hears its clicks and keys.
  import { StateMark, TabClose, Tip } from '$lib/components/ui';
  import { FileTypeIcon } from '$lib/components/ui/icons';
  import { markName, MARK_NAME } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { files } from '$lib/workspace/files';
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
  let chat = $derived(tab.kind === 'chat' && tab.chatId ? app.chat(tab.chatId) : undefined);
  /** The name with what its marks say. */
  let name = $derived.by(() => {
    const parts = [hint ? `${title} ${hint}` : title];
    if (mark) parts.push(t(chat ? markName(mark, chat) : MARK_NAME[mark]));
    if (dirty) parts.push(t('ui.unsaved'));
    return parts.join(', ');
  });
</script>

<Tip text={tabTip(tab) ?? ''}>
  {#snippet children({ props })}
    <div
      {...props}
      role="tab"
      tabindex={stop ? 0 : -1}
      aria-selected={active}
      aria-label={name}
      aria-keyshortcuts={closable ? 'Delete' : undefined}
      class={cn(
        'group/tab relative flex items-center whitespace-nowrap focus-inset select-none',
        head
          ? [
              'h-[30px] max-w-[240px] min-w-[120px] shrink gap-2 self-center rounded-sm pr-[11px] pl-1 font-semibold text-fg',
              active ? 'bg-selected' : 'hover:bg-hover',
              // The close mark's room.
              closable && active && 'pr-[29px]',
            ]
          : [
              // As high as the title bar: the line of the one on screen lies on its lower edge.
              'h-full max-w-[200px] min-w-[84px] gap-[7px] border-y-2 border-transparent px-2.5',
              active ? 'shrink-0 border-b-fg text-fg' : 'shrink text-muted hover:text-fg',
              // The close mark's room: on the tab on screen, and for the dot of unsaved edits.
              closable && (active || dirty) && 'pr-[30px]',
            ],
      )}
      data-measure={head ? 'tab' : 'tab-doc'}
      data-tab-id={tab.id}
      data-tab-kind={tab.kind}
      data-tab-head={head || undefined}
      data-tab-mark={mark ?? undefined}
      data-tab-dirty={dirty || undefined}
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
      <span class={cn('min-w-0 truncate', tab.preview && 'italic')}>{title}</span>
      {#if hint}<span class="min-w-0 shrink-[999] truncate text-faint">{hint}</span>{/if}
      {#if closable && head}
        <!-- On the ground of the head that shows, so the name does not show through. -->
        <span
          class={cn(
            'absolute top-[5px] right-[5px] rounded-sm bg-selected',
            !active && 'hidden group-hover/tab:block',
          )}
        >
          <TabClose onclose={() => layout.close(tab.id)} data-tab-close />
        </span>
      {:else if closable && (active || dirty)}
        <TabClose
          size="sm"
          {dirty}
          class="absolute top-1/2 right-[6px] -translate-y-1/2"
          onclose={() => layout.close(tab.id)}
          data-tab-close
        />
      {:else if closable}
        <!-- Under the pointer, over the end of the name on the strip's ground, which fades in. -->
        <span
          class="absolute inset-y-0 right-0 hidden items-center surface-ground pr-[6px] pl-1 group-hover/tab:flex"
        >
          <span class="absolute inset-y-0 right-full w-2.5 bg-linear-to-r from-transparent to-ground"></span>
          <TabClose size="sm" onclose={() => layout.close(tab.id)} data-tab-close />
        </span>
      {/if}
    </div>
  {/snippet}
</Tip>
