<script lang="ts">
  // How full the chat's context is, at the right end of the row under the composer's field, once a
  // turn or a context report told it: a small pie and "38k / 200k". From a fifth or less left of
  // where the CLI compacts on its own (else of the window) both take the attention tone; not while
  // it compacts. A click opens its card: how full it is (what is left, while it is low) as a bar
  // with the point where it compacts once a report said it, the chat's tokens and what they are
  // made of, and the way to the Context panel's Usage, which says more. It opens over the field, as
  // the plates' menus do, at the figure's right. In a narrow composer the figure is the share used
  // only. The figures are the ones that came; it asks the CLI nothing.
  import { Button, Divider, PieMeter, Popover, ProgressBar } from '$lib/components/ui';
  import { ArrowRight } from '$lib/components/ui/icons';
  import { contextUse, meterCard, meterParts, meterWords, usageOf } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { besideField, composerWidth, NARROW } from '../../composer/width';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;
  const width = composerWidth();

  let use = $derived(contextUse(session.timeline.usage, session.timeline.contextReport));
  let low = $derived(use?.low === true && !session.timeline.compacting);
  let short = $derived(width() < NARROW.context);
  let tokens = $derived(session.timeline.tokens);
  let open = $state(false);
  /** The card opens over the composer's field, at the figure's right, as the plates' menus do. */
  const beside = besideField();
  let meter = $state<HTMLButtonElement | null>(null);
  let over = $derived(beside(meter));

  function usage(): void {
    open = false;
    layout.openPanel('context', { tab: 'usage' });
  }
</script>

{#if use}
  {@const now = use}
  {@const parts = meterParts(now, short, t)}
  {@const card = meterCard(now, low, { total: tokens.total, usage: usageOf(tokens.models) }, t)}
  {#snippet pie()}
    <PieMeter value={now.percent ?? 0} tone={low ? 'attention' : 'muted'} />
  {/snippet}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          bind:ref={meter}
          variant="ghost"
          size="sm"
          class="shrink-0 tabular-nums"
          leading={now.percent === null ? undefined : pie}
          aria-label={t('composer.context.label', { figure: meterWords(now, short, t) })}
          data-context-meter={low ? 'low' : ''}
        >
          <span class={low ? 'text-attention' : undefined}>
            {parts.lead}{#if parts.rest}<span class={['font-normal', !low && 'text-faint']}>
                {` ${parts.rest}`}
              </span>{/if}
          </span>
        </Button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      width={276}
      pad="info"
      side="top"
      align="end"
      offset={6}
      {over}
      label={t('composer.context.title')}
      data-context-card
    >
      <!-- 12 above and below, 14 at the sides, 9 between its lines. -->
      <div class="-my-0.5 grid gap-[9px]">
        <div class="flex items-baseline gap-2">
          <span class="font-semibold">{t('composer.context.title')}</span>
          {#if card.share}
            <span class={['ml-auto text-label', low ? 'text-attention' : 'text-muted']}>{card.share}</span>
          {/if}
        </div>
        {#if card.bar}
          <!-- The bar, and over it the point where the CLI compacts on its own. -->
          <span class="relative block">
            <ProgressBar
              value={card.bar.percent}
              tone={low ? 'attention' : 'muted'}
              width="full"
              label={t('composer.context.title')}
            />
            {#if card.bar.compactsAt !== null}
              <span
                class="absolute top-1/2 -ml-px block h-3 w-0.5 -translate-y-1/2 rounded-xs bg-fg forced-colors:bg-[CanvasText]"
                style:left="{card.bar.compactsAt}%"
                aria-hidden="true"
                data-compacts-at
              ></span>
            {/if}
          </span>
        {/if}
        <div class="flex items-baseline gap-2 text-caption tabular-nums">
          <span>{card.figure}</span>
          {#if card.compacts}<span class="ml-auto text-faint">{card.compacts}</span>{/if}
        </div>
        {#if card.tokens.length > 0}
          <Divider />
          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-label tabular-nums">
            {#each card.tokens as row (row.name)}
              <dt class="text-muted">{row.name}</dt>
              <dd class="text-right">{row.value}</dd>
            {/each}
          </dl>
        {/if}
        <Button variant="ghost" size="sm" class="-ml-2 justify-self-start" onclick={usage} data-context-usage>
          {t('composer.context.open')}<ArrowRight size={12} />
        </Button>
      </div>
    </Popover.Content>
  </Popover.Root>
{/if}
