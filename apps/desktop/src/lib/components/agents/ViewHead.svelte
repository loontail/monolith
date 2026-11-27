<script lang="ts">
  // The top of one agent's, command's or schedule's view (docs/design/redesign/agents-inbox.md 2.2):
  // "All agents", then its title, which wraps, and how it stands. As drawn, the mark's ring stands at
  // the title's left edge and the words 8 px after it: its 16 px box sits 2 px further left, 6 px
  // before them.
  import type { Snippet } from 'svelte';
  import { Button, Tip } from '$lib/components/ui';
  import { ChevronLeft } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    title: string;
    /** The title's tooltip (an agent's type). */
    tip?: string | null;
    /** Its mark or icon, before the words of how it stands. */
    mark: Snippet;
    standing: string;
    onback: () => void;
  }

  let { title, tip = null, mark, standing, onback }: Props = $props();
  const t = i18n.t;
</script>

<Button variant="ghost" size="sm" class="-ml-2 self-start" onclick={onback} data-agents-back>
  {#snippet leading()}<ChevronLeft size={13} class="shrink-0" />{/snippet}
  {t('agents.back')}
</Button>
<div class="grid min-w-0">
  <Tip text={tip ?? ''} off={!tip}>
    {#snippet children({ props })}
      <h3 {...props} class="mb-1 text-title wrap-anywhere select-text" data-agent-title>{title}</h3>
    {/snippet}
  </Tip>
  <p class="flex min-w-0 items-center gap-1.5 text-muted" data-agent-state>
    <span class="-ml-0.5 flex shrink-0">{@render mark()}</span>
    <span class="min-w-0 wrap-anywhere">{standing}</span>
  </p>
</div>
