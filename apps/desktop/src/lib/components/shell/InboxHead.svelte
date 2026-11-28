<script lang="ts">
  // The head of the side bar's Inbox: its name, how many chats it lists in how many projects, and
  // the button that opens the whole Inbox in the centre (what runs, Stop all); over the window the
  // button that unfolds the side bar stands beside it.
  import type { Snippet } from 'svelte';
  import { IconButton } from '$lib/components/ui';
  import { ArrowUpRight } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';

  let {
    id,
    chats,
    projects,
    onopen,
    end,
  }: {
    id: string;
    /** How many chats it lists, in how many projects; null: the chats are not read. */
    chats: number | null;
    projects: number;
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
  class="mb-1 flex h-12 shrink-0 items-center gap-1 pr-1.5 pl-2.5"
  data-inbox-head
  data-measure="side-head"
>
  <div class="mr-1.5 grid min-w-0 flex-1">
    <h2 {id} class="truncate text-base font-semibold">{t('shell.side.inbox')}</h2>
    {#if sub}<span class="truncate text-caption text-faint" data-inbox-sub>{sub}</span>{/if}
  </div>
  <IconButton
    icon={ArrowUpRight}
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
