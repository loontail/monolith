<script lang="ts">
  // How full the chat's context is, at the right end of the row under the composer's field, once a
  // turn or a context report told it: a small pie and "38k / 200k". From a fifth or less left of
  // where the CLI compacts on its own (else of the window) both take the attention tone, and the
  // first line of the tooltip says what is left; not while it compacts. The tooltip has the figures
  // and the chat's tokens; a click opens the Context panel's Usage, which says the same. In a narrow
  // composer it is the share used only. The figures are the ones that came; it asks the CLI nothing.
  import { Button, PieMeter, Tip } from '$lib/components/ui';
  import { contextUse, meterParts, meterTip, meterWords, usageOf } from '$lib/context/usage';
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
  {@const parts = meterParts(now, short, t)}
  {#snippet pie()}
    <PieMeter value={now.percent ?? 0} tone={low ? 'attention' : 'muted'} />
  {/snippet}
  <Tip text={meterTip(now, low, { total: tokens.total, usage: usageOf(tokens.models) }, t)} side="top" lines>
    {#snippet children({ props })}
      <Button
        {...props}
        variant="ghost"
        size="sm"
        class="shrink-0 tabular-nums"
        leading={now.percent === null ? undefined : pie}
        aria-label={t('composer.context.label', { figure: meterWords(now, short, t) })}
        data-context-meter={low ? 'low' : ''}
        onclick={() => layout.openPanel('context', { tab: 'usage' })}
      >
        <span class={low ? 'text-attention' : undefined}>
          {parts.lead}{#if parts.rest}<span class={['font-normal', !low && 'text-faint']}>
              {` ${parts.rest}`}
            </span>{/if}
        </span>
      </Button>
    {/snippet}
  </Tip>
{/if}
