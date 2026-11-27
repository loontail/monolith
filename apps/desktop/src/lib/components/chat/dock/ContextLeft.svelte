<script lang="ts">
  // What is left of the context (docs/design/redesign/chat.md 2.12): left of Stop and Send, only when
  // a fifth or less is left of where the CLI compacts on its own (else of the window), and not while
  // it compacts. A click opens the Context panel's Usage. Nothing else in the chat shows the figure.
  // In a narrow composer it is the percentage only, the sentence in its tooltip: Send and Stop never
  // leave the box (2.9).
  import { Button, Tip } from '$lib/components/ui';
  import { contextUse } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { composerWidth, NARROW } from '../../composer/width';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;
  const width = composerWidth();

  // The Context panel's own figure (its Usage bar), so both say the same.
  let use = $derived(contextUse(session.timeline.usage, session.timeline.contextReport));
  let shown = $derived(use?.low === true && !session.timeline.compacting);
  let percent = $derived(Math.round((use?.left ?? 0) * 100));
  let words = $derived(t('composer.contextLeft', { percent }));
  let short = $derived(width() < NARROW.context);
</script>

{#if shown}
  <Tip text={short ? words : ''} side="top">
    {#snippet children({ props })}
      <Button
        {...props}
        variant="ghost"
        size="sm"
        data-context-left
        onclick={() => layout.openPanel('context', { tab: 'usage' })}
      >
        <span class="text-attention tabular-nums">
          {short ? t('composer.contextLeft.short', { percent }) : words}
        </span>
      </Button>
    {/snippet}
  </Tip>
{/if}
