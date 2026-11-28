<script lang="ts">
  // One tab of the strip: a mark or an icon, the name, and for what can be closed a
  // close mark on the active tab and under the pointer. Unsaved edits show a dot in its place. It is
  // `role="tab"`, so it never drags the window; the strip hears its clicks and keys.
  import { StateMark, TabClose, Tip } from '$lib/components/ui';
  import { FileTypeIcon } from '$lib/components/ui/icons';
  import { markName, MARK_NAME } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { files } from '$lib/workspace/files';
  import { TABS, tabTip, tabTitle } from './registry';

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
        'group/tab relative flex h-[30px] max-w-[230px] shrink items-center gap-2 rounded-sm px-[11px] whitespace-nowrap focus-inset select-none',
        tab.kind === 'chat' ? 'min-w-[120px]' : 'min-w-24',
        active ? 'bg-selected text-fg' : 'text-muted hover:text-fg',
        // The close mark's room, and the unsaved dot's that stands in its place.
        (active || dirty) && closable && 'pr-[29px]',
      )}
      data-measure="tab"
      data-tab-id={tab.id}
      data-tab-kind={tab.kind}
      data-tab-mark={mark ?? undefined}
      data-tab-dirty={dirty || undefined}
    >
      <!-- A mark stands in the icon's place and takes its room, so the name stays where it is; an
           idle chat shows its icon, a file its type's icon. -->
      {#if mark}
        <StateMark state={mark} class="w-4" />
      {:else if file !== null}
        <FileTypeIcon name={file} />
      {:else}
        <Icon size={16} class="shrink-0" />
      {/if}
      <span class={cn('min-w-0 truncate', tab.preview && 'italic')}>{title}</span>
      {#if hint}<span class="min-w-0 shrink-[999] truncate text-faint">{hint}</span>{/if}
      {#if closable}
        {#if dirty}
          <span
            class="pointer-events-none absolute top-[11px] right-[11px] size-2 rounded-xs bg-fg group-hover/tab:hidden"
            aria-hidden="true"
          ></span>
        {/if}
        <!-- On the ground of an active tab, so the name does not show through. -->
        <span
          class={cn(
            'absolute top-[5px] right-[5px] rounded-sm bg-selected',
            (!active || dirty) && 'hidden group-hover/tab:block',
          )}
        >
          <TabClose onclose={() => layout.close(tab.id)} data-tab-close />
        </span>
      {/if}
    </div>
  {/snippet}
</Tip>
