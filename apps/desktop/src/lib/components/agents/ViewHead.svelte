<script lang="ts">
  // The top of one agent's, command's or schedule's view: "All agents", and at its right what the
  // view does to it (Stop); then its title, which wraps, and a faint line of its facts ("Explore ·
  // Sonnet 5.5 · 48.1k tokens · 0:48"). A workflow and a schedule also say how they stand, with
  // their mark, and their facts and more lines stand in line with the words: as drawn, the mark's
  // ring stands at the title's left edge and the words 8 px after it, its 16 px box 2 px further
  // left, 6 px before them.
  import type { Snippet } from 'svelte';
  import { Button, Tip } from '@monolith/design-system';
  import { ChevronLeft } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

  interface Props {
    title: string;
    /** A command line: in the terminal's letters. */
    mono?: boolean;
    /** The title's tooltip (what a command is for). */
    tip?: string | null;
    /** Its mark or icon, before the words of how it stands. */
    mark?: Snippet;
    standing?: string;
    /** A faint line of facts under the title ("Explore · Sonnet 5.5 · 48.1k tokens · 0:48"). */
    facts?: string | Snippet;
    /** At the right of "All agents": Stop. */
    action?: Snippet;
    /** More lines under it. */
    more?: Snippet;
    onback: () => void;
  }

  let { title, mono = false, tip = null, mark, standing, facts, action, more, onback }: Props = $props();
  const t = i18n.t;
  let marked = $derived(mark !== undefined && standing !== undefined);
</script>

<div class="-mb-2 flex min-w-0 items-center gap-2" data-agent-head>
  <!-- Its chevron in the icons' column, on the panel's line. -->
  <Button variant="ghost" size="sm" class="-ml-2.5" onclick={onback} data-agents-back>
    {#snippet leading()}<ChevronLeft size={14} class="shrink-0" />{/snippet}
    {t('agents.back')}
  </Button>
  <span class="min-w-2 flex-1"></span>
  {@render action?.()}
</div>
<div class="grid min-w-0">
  <Tip text={tip ?? ''} off={!tip}>
    {#snippet children({ props })}
      <h3
        {...props}
        class={cn('mb-1 text-title wrap-anywhere select-text', mono && 'font-mono')}
        data-agent-title
      >
        {title}
      </h3>
    {/snippet}
  </Tip>
  {#if marked}
    <!-- Words that wrap (a failure's reason) keep the mark on their first line, as the rows' marks. -->
    <p class="flex min-w-0 items-start gap-1.5 text-muted" data-agent-state>
      <span class="-ml-0.5 flex h-5 shrink-0 items-center">{@render mark?.()}</span>
      <span class="min-w-0 wrap-anywhere">{standing}</span>
    </p>
  {/if}
  {#if facts}
    <p
      class={cn('min-w-0 text-label wrap-anywhere text-faint tabular-nums', marked && 'mt-1 pl-5')}
      data-agent-numbers
    >
      {#if typeof facts === 'string'}{facts}{:else}{@render facts()}{/if}
    </p>
  {/if}
  {@render more?.()}
</div>
