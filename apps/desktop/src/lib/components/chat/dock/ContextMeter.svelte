<script lang="ts">
  // How full the chat's context is, at the right end of the rail under the composer's card, once a
  // turn or a context report told it: a small pie and "38k / 200k", the figures ending under Send's
  // edge, the button's 8 px after them out over the rail's end (pressed, its plate ends on the
  // card's edge). From a fifth or less left of
  // where the CLI compacts on its own (else of the window) both take the attention tone; not while
  // it compacts. A click opens the Context panel at its home, as the panel always opens, which says
  // how full it is and what holds it; a second click while the home shows closes it. Its tooltip
  // says the figures: how full it is (what is left, while it is low), where it compacts once a
  // report said it, and the chat's tokens and what they are made of. In a narrow composer the figure is the share used only. The figures are the
  // ones that came; it asks the CLI nothing.
  import { Button, PieMeter, Tip } from '@monolith/design-system';
  import { contextUse, meterCard, meterParts, meterTip, meterWords, usageOf } from '$lib/context/usage';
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
  /** The panel shows its home now: the figure stands pressed. */
  let shown = $derived(layout.panelShown === 'context' && layout.context.page === 'home');

  function toggle(): void {
    if (shown) layout.closePanel();
    else layout.openPanel('context', { page: 'home' });
  }
</script>

{#if use}
  {@const now = use}
  {@const parts = meterParts(now, short, t)}
  {@const card = meterCard(now, low, { total: tokens.total, usage: usageOf(tokens.models) }, t)}
  {#snippet pie()}
    <PieMeter value={now.percent ?? 0} tone={low ? 'attention' : 'muted'} />
  {/snippet}
  <!-- Beside it, over the card's foot between Attach and Send: over it, it would hide Send. -->
  <Tip text={meterTip(card, t)} side="left" lines>
    {#snippet children({ props })}
      <Button
        {...props}
        variant="ghost"
        size="sm"
        tight
        class="-mr-2 shrink-0 tabular-nums"
        leading={now.percent === null ? undefined : pie}
        aria-label={t('composer.context.label', { figure: meterWords(now, short, t) })}
        aria-pressed={shown}
        onclick={toggle}
        data-context-meter={low ? 'low' : ''}
      >
        <span class={low ? 'text-attention' : undefined}>
          {parts.lead}{#if parts.rest}<span class={['font-normal', !low && 'text-muted']}>
              {` ${parts.rest}`}
            </span>{/if}
        </span>
      </Button>
    {/snippet}
  </Tip>
{/if}
