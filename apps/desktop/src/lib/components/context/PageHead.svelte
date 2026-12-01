<script lang="ts">
  // The top of a page of the Context panel: "‹ Context" back to the home, then the page's title and
  // a muted line of what it holds.
  import { Button } from '$lib/components/ui';
  import { ChevronLeft } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    /** The name of the page "‹" goes back to. */
    back: string;
    onback: () => void;
    title: string;
    /** "5 servers · 6 skills · 2 files · 3 hooks". */
    share?: string | null;
  }

  let { back, onback, title, share = null }: Props = $props();
  const t = i18n.t;
</script>

<div class="grid min-w-0 gap-0.5" data-page-head>
  <Button
    variant="ghost"
    size="sm"
    class="-mt-1 mb-1.5 -ml-2 justify-self-start"
    aria-label={t('ctx.back', { page: back })}
    onclick={onback}
    data-context-back
  >
    {#snippet leading()}<ChevronLeft size={14} class="shrink-0" />{/snippet}
    {back}
  </Button>
  <div class="flex min-h-[26px] min-w-0 items-baseline gap-2">
    <h3 class="min-w-0 flex-1 truncate text-title" data-page-title>{title}</h3>
  </div>
  {#if share}<p class="min-w-0 text-label wrap-anywhere text-muted" data-page-share>{share}</p>{/if}
</div>
