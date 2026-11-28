<script lang="ts">
  // How full the chat's context is, left of Stop and Send, once a turn or a context report told
  // it: a small bar and "38k / 200k". From a fifth or less left of where the CLI compacts on its
  // own (else of the window) it takes the attention tone and its words say what is left, not while
  // it compacts. Its tooltip has the figures and the chat's tokens; a click opens the Context
  // panel's Usage, which says the same. In a narrow composer it is the share used only: Send and
  // Stop never leave the box. The figures are the ones that came; it asks the CLI nothing.
  import { Button, ProgressBar, Tip } from '$lib/components/ui';
  import { contextUse, meterTip, meterWords, usageOf } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { composerWidth, NARROW } from '../../composer/width';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;
  const width = composerWidth();

  let use = $derived(contextUse(session.timeline.usage, session.timeline.contextReport));
  let low = $derived(use?.low === true && !session.timeline.compacting);
  let short = $derived(width() < NARROW.context);
  let tokens = $derived(session.timeline.tokens);
</script>

{#if use}
  {@const now = use}
  {#snippet bar()}
    <ProgressBar
      value={now.percent ?? 0}
      tone={low ? 'attention' : 'muted'}
      width={46}
      label={t('ctx.usage.context')}
    />
  {/snippet}
  <Tip text={meterTip(now, low, { total: tokens.total, usage: usageOf(tokens.models) }, t)} side="top" lines>
    {#snippet children({ props })}
      <Button
        {...props}
        variant="ghost"
        size="sm"
        class="tabular-nums"
        leading={short || now.percent === null ? undefined : bar}
        data-context-meter={low ? 'low' : ''}
        onclick={() => layout.openPanel('context', { tab: 'usage' })}
      >
        <span class={low ? 'text-attention' : undefined}>{meterWords(now, low, short, t)}</span>
      </Button>
    {/snippet}
  </Tip>
{/if}
