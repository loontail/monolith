<script lang="ts">
  // A chip of Find's window: one filter, and the small menu that sets it. Empty it is its name and a
  // chevron ("Author ⌄"); set, its name and value and a × that takes it out ("Author: Kim ×"); open,
  // its edge in the colour of the focus. Under glass a chip of the app's (theme.css `glass-chip`), on
  // while it is set; its border goes and the padding takes the pixel. 30 high and 8 round, as the
  // window's other controls 2 px into its 10.
  import type { Snippet } from 'svelte';
  import { CutParts, IconButton, Popover, Pressable, Tip } from '$lib/components/ui';
  import { ChevronDown, X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    /** Its name, which its menu has too: "Author". */
    label: string;
    /** What it is set to; '' while it is not. */
    value?: string;
    /** What it does not say itself (what it filters by, the names its value leaves out); '': none. */
    tip?: string;
    /** Its menu's width; `content`: as wide as what it holds. */
    width?: number | 'content';
    open?: boolean;
    /** The ×: the filter goes. */
    onclear?: () => void;
    id: string;
    children: Snippet;
  }

  let {
    label,
    value = '',
    tip = '',
    width = 264,
    open = $bindable(false),
    onclear,
    id,
    children,
  }: Props = $props();
  const t = i18n.t;

  let set = $derived(value !== '');
</script>

<Popover.Root bind:open>
  <span
    class={[
      'chip inline-flex h-[30px] shrink-0 items-center rounded-md border text-label whitespace-nowrap transition-colors glass-chip glass:pl-px',
      set
        ? 'is-set border-line-strong bg-selected pr-1 text-fg glass-chip-on glass:pr-[5px]'
        : 'border-line text-muted glass:pr-px',
      open && 'is-open',
    ]}
    data-find-chip={id}
    data-find-set={set || undefined}
  >
    <Popover.Trigger>
      {#snippet child({ props })}
        <Tip text={tip}>
          {#snippet children({ props: hint })}
            <!-- With the chip's pixel (its border, under glass its padding): the words 10 px in, the
                 chevron 8 from the end and 6 from the words. -->
            <Pressable
              {...props}
              {...hint}
              class={[
                'inline-flex h-full min-w-0 items-center gap-1.5 rounded-md',
                set ? 'pl-[9px]' : 'pr-[7px] pl-[9px]',
              ]}
              aria-label={set ? `${label}: ${value}` : label}
            >
              <CutParts
                parts={set
                  ? [{ text: `${label}: ` }, { text: value, class: 'font-semibold' }]
                  : [{ text: label }]}
              />
              {#if !set}<ChevronDown size={12} class="shrink-0" />{/if}
            </Pressable>
          {/snippet}
        </Tip>
      {/snippet}
    </Popover.Trigger>
    {#if set && onclear}
      <!-- 5 px into the chip's 8 at its end as at its top and foot: 3 round. -->
      <IconButton
        label={t('git.find.drop', { what: label })}
        icon={X}
        size="xs"
        iconSize={12}
        corner="2xs"
        class="ml-0.5"
        onclick={onclear}
        data-find-chip-clear
      />
    {/if}
  </span>
  <Popover.Content {label} width={width === 'content' ? undefined : width} data-find-menu={id}>
    {@render children()}
  </Popover.Content>
</Popover.Root>

<style>
  .chip {
    max-width: 260px;
  }
  .chip:not(.is-set):hover {
    border-color: var(--line-strong);
    color: var(--fg);
  }
  .chip.is-open {
    border-color: var(--edge-focus);
    color: var(--fg);
  }
  :global(:root[data-glass]) .chip.is-open {
    box-shadow: var(--edge-focus-ring), var(--glass-seat);
  }
  @media (forced-colors: active) {
    .chip.is-set {
      border-color: Highlight;
    }
  }
</style>
