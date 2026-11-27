<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    slots: { root: '', title: '', text: 'text-muted', actions: 'flex flex-wrap items-center gap-2' },
    variants: {
      scale: {
        page: {
          // Where it does not fit it scrolls from its title on.
          root: 'flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3.5 overflow-y-auto px-6 pb-[60px] text-center',
          title: 'max-w-full text-page leading-normal wrap-anywhere',
          text: 'max-w-[440px] wrap-anywhere',
          actions: 'justify-center',
        },
        panel: {
          root: 'flex flex-col items-start p-4 text-left',
          title: 'font-semibold wrap-anywhere',
          text: 'mt-1 mb-3 wrap-anywhere',
        },
        row: {
          // A row of a card, a plain line elsewhere.
          root: 'flex min-w-0 items-center gap-[11px] text-muted in-data-card:min-h-[38px] in-data-card:px-[13px]',
          text: 'min-w-0 truncate',
        },
      },
    },
  });
</script>

<script lang="ts">
  // What stands where there is nothing to show yet (design-system.md 2.10): the title says what is
  // the case, the text why, and a button does the one thing. The three states share it.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import { copied } from './copied.svelte';
  import { Check, ChevronDown, ChevronRight, Copy } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import { fullText } from './text';
  import type { StateViewProps } from './types';

  let {
    of,
    scale = 'panel',
    title,
    text,
    details,
    actions = [],
    live = true,
    class: className,
    ...rest
  }: StateViewProps & { of: 'empty' | 'error' | 'loading' } = $props();

  const t = i18n.t;
  const id = $props.id();
  const copy = copied();

  let s = $derived(look({ scale }));
  let unfolded = $state(false);
  let role = $derived(!live ? undefined : of === 'error' ? ('alert' as const) : ('status' as const));
  let words = $derived(text ?? (of === 'loading' ? t('ui.loading') : undefined));
  /** The first button does the one thing; a lone one on a page is quiet. */
  function variant(i: number): 'primary' | 'quiet' | 'ghost' {
    if (scale === 'page') return i === 0 && actions.length > 1 ? 'primary' : 'quiet';
    return i === 0 && scale === 'panel' ? 'quiet' : 'ghost';
  }
</script>

<div {...rest} {role} data-state-view={of} class={cn(s.root(), className)}>
  {#if of === 'loading'}
    {#if scale === 'panel'}
      <span class="flex max-w-full items-center gap-2 text-muted">
        <Spinner />
        <span class="min-w-0 wrap-anywhere">{@render say()}</span>
      </span>
    {:else}
      <Spinner size={scale === 'page' ? 22 : 12} />
      <span class={s.text()}>{@render say()}</span>
    {/if}
  {:else}
    {#if title}<div class={s.title()}>{title}</div>{/if}
    {#if words}
      <div class={cn(s.text(), of === 'error' && scale === 'row' && 'text-error')} use:fullText>
        {@render say()}
      </div>
    {/if}
    {#if details}
      <div class={cn('min-w-0', scale === 'page' ? 'w-full max-w-[640px]' : 'mb-3 w-full')}>
        <Pressable
          class="inline-flex h-[26px] items-center gap-1.5 rounded-sm px-1 text-label text-muted over:text-fg"
          aria-expanded={unfolded}
          aria-controls={unfolded ? `${id}-details` : undefined}
          onclick={() => (unfolded = !unfolded)}
        >
          {#if unfolded}<ChevronDown size={13} />{:else}<ChevronRight size={13} />{/if}
          {t('ui.details')}
        </Pressable>
        {#if unfolded}
          <div id="{id}-details" class="relative mt-1 rounded-md border border-line surface-card text-left">
            <pre
              class="max-h-60 overflow-auto px-[13px] py-2.5 pr-11 font-mono text-code wrap-anywhere whitespace-pre-wrap select-text">{details}</pre>
            <span class="absolute top-1 right-1">
              <Button
                size="sm"
                variant="ghost"
                icon={copy.on ? Check : Copy}
                onclick={() => copy.write(details)}
              >
                {copy.on ? t('ui.copied') : t('ui.copy')}
              </Button>
            </span>
          </div>
        {/if}
      </div>
    {/if}
    {#if actions.length > 0}
      <div
        class={cn(
          s.actions(),
          scale === 'row' && 'ml-auto shrink-0',
          scale === 'panel' && !words && !details && 'mt-3',
        )}
      >
        {#each actions as action, i (action.label)}
          <Button
            size={scale === 'page' ? 'md' : 'sm'}
            variant={variant(i)}
            busy={action.busy}
            why={action.why}
            onclick={action.onclick}
          >
            {action.label}
          </Button>
        {/each}
      </div>
    {/if}
  {/if}
</div>

{#snippet say()}{#if typeof words === 'string'}{words}{:else}{@render words?.()}{/if}{/snippet}
