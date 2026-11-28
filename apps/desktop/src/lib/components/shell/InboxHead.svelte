<script lang="ts">
  // The head of the side bar's Inbox: its name, how many chats it lists in how many projects, and
  // the button that opens the whole Inbox in the centre (what runs, Stop all); over the window the
  // button that unfolds the side bar stands beside it. Under the column's Inbox row (`quiet`) the
  // name is that row's, said to a screen reader only, and the head is one line.
  import type { Snippet } from 'svelte';
  import { IconButton } from '$lib/components/ui';
  import { ArrowUpRight } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';

  let {
    id,
    chats,
    projects,
    quiet = false,
    onopen,
    end,
  }: {
    id: string;
    /** How many chats it lists, in how many projects; null: the chats are not read. */
    chats: number | null;
    projects: number;
    /** Under the Inbox row that names it. */
    quiet?: boolean;
    /** After the whole Inbox opened (a list over the window closes). */
    onopen?: () => void;
    end?: Snippet;
  } = $props();
  const t = i18n.t;

  let sub = $derived(
    chats === null || chats === 0
      ? ''
      : [
          chats === 1 ? t('shell.side.chatsOne') : t('shell.side.chatsCount', { count: chats }),
          projects === 1 ? t('shell.side.inProjectsOne') : t('shell.side.inProjects', { count: projects }),
        ].join(' '),
  );
</script>

<div
  class={cn(
    'flex shrink-0 items-center gap-1',
    quiet ? 'mt-0.5 h-[30px] pr-2 pl-4.5' : 'mb-1 h-12 pr-1.5 pl-2.5',
  )}
  data-inbox-head
>
  <div class="mr-1.5 grid min-w-0 flex-1">
    <h2 {id} class={cn('truncate text-base font-semibold', quiet && 'sr-only')}>{t('shell.side.inbox')}</h2>
    {#if sub}<span class="truncate text-caption text-faint" data-inbox-sub>{sub}</span>{/if}
  </div>
  <IconButton
    icon={ArrowUpRight}
    size={quiet ? 'sm' : 'md'}
    label={t('shell.side.openInbox')}
    tip="bottom"
    onclick={() => {
      ui.openInbox();
      onopen?.();
    }}
    data-side-inbox-open
  />
  {@render end?.()}
</div>
