<script lang="ts">
  // The top of a page of the Context panel: "‹ Context" (or "‹ Usage") back to the page that opened
  // it, then its title with its tokens large at the right (or its own action there), a muted line
  // of its share, and a line of what the page counts.
  import type { Snippet } from 'svelte';
  import { Button } from '$lib/components/ui';
  import { ChevronLeft } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    /** The name of the page "‹" goes back to. */
    back: string;
    onback: () => void;
    title: string;
    /** Large at the right of the title: the page's tokens. */
    value?: string | null;
    /** At the right of the title in place of a value. */
    action?: Snippet;
    /** "21% of 200k · compacts at 167k". */
    share?: string | null;
    /** What the page counts, in a line or two. */
    about?: string | null;
  }

  let { back, onback, title, value = null, action, share = null, about = null }: Props = $props();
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
    {#if action}
      <span class="flex shrink-0 items-center self-center">{@render action()}</span>
    {:else if value}
      <span class="shrink-0 text-title tabular-nums" data-page-value>{value}</span>
    {/if}
  </div>
  {#if share}<p class="min-w-0 text-label wrap-anywhere text-muted" data-page-share>{share}</p>{/if}
  {#if about}<p class="mt-2 min-w-0 text-label leading-normal text-muted" data-page-about>{about}</p>{/if}
</div>
