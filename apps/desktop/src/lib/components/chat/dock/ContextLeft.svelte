<script lang="ts">
  // What is left of the context (docs/design/redesign/chat.md 2.12): left of Stop and Send, only when
  // a fifth or less is left of where the CLI compacts on its own (else of the window), and not while
  // it compacts. A click opens the Context panel's Usage. Nothing else in the chat shows the figure.
  import { Button } from '$lib/components/ui';
  import { CONTEXT_LOW, contextFill, contextLeft } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let usage = $derived(session.timeline.usage);
  let left = $derived(
    usage ? contextLeft(contextFill(usage, session.timeline.contextReport?.report ?? null)) : null,
  );
  let shown = $derived(left !== null && left <= CONTEXT_LOW && !session.timeline.compacting);
</script>

{#if shown && left !== null}
  <Button
    variant="ghost"
    size="sm"
    data-context-left
    onclick={() => layout.openPanel('context', { tab: 'usage' })}
  >
    <span class="text-attention tabular-nums">
      {t('composer.contextLeft', { percent: Math.round(left * 100) })}
    </span>
  </Button>
{/if}
