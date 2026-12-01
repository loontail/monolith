<script lang="ts">
  // A chip of Find's strip: one filter, and the small menu that sets it. Empty it is its name and a
  // chevron ("Author ⌄"); set, its name and value and a × that takes it out ("Author: Kim ×"); open,
  // its edge in the colour of the focus. Without a name it is its mark alone (⋯).
  import type { Snippet } from 'svelte';
  import { IconButton, Popover, Pressable, Tip, type IconComponent } from '$lib/components/ui';
  import { ChevronDown, X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    /** Its name: "Author"; '' with `icon` alone. */
    label: string;
    icon?: IconComponent;
    /** What it is set to; '' while it is not. */
    value?: string;
    /** What it filters by, and the word that can be typed for it. */
    tip: string;
    /** Its menu's name and width. */
    title: string;
    width?: number;
    open?: boolean;
    /** The ×: the filter goes. */
    onclear?: () => void;
    id: string;
    children: Snippet;
  }

  let {
    label,
    icon: Icon,
    value = '',
    tip,
    title,
    width = 264,
    open = $bindable(false),
    onclear,
    id,
    children,
  }: Props = $props();
  const t = i18n.t;

  let set = $derived(value !== '');
  let name = $derived(label === '' ? title : label);
</script>

<Popover.Root bind:open>
  <span
    class={[
      'chip inline-flex h-[26px] shrink-0 items-center rounded-sm border text-label whitespace-nowrap transition-colors',
      set ? 'is-set border-line-strong bg-selected pr-[3px] text-fg' : 'border-line text-muted',
      open && 'is-open',
    ]}
    data-find-chip={id}
    data-find-set={set || undefined}
  >
    <Popover.Trigger>
      {#snippet child({ props })}
        <Tip text={tip}>
          {#snippet children({ props: hint })}
            <Pressable
              {...props}
              {...hint}
              class={[
                'inline-flex h-full min-w-0 items-center gap-[5px] rounded-sm',
                label === '' ? 'px-1.5' : set ? 'pl-2' : 'pr-1.5 pl-2',
              ]}
              aria-label={set ? `${name}: ${value}` : name}
            >
              {#if Icon}<Icon size={14} class="shrink-0" />{/if}
              {#if label !== ''}
                <span class="min-w-0 truncate">
                  {label}{#if set}: <span class="font-semibold">{value}</span>{/if}
                </span>
                {#if !set}<ChevronDown size={12} class="shrink-0" />{/if}
              {/if}
            </Pressable>
          {/snippet}
        </Tip>
      {/snippet}
    </Popover.Trigger>
    {#if set && onclear}
      <!-- 3 px into the chip's 6: 3 round. -->
      <IconButton
        label={t('git.find.drop', { what: name })}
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
  <Popover.Content label={title} {width} data-find-menu={id}>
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
  @media (forced-colors: active) {
    .chip.is-set {
      border-color: Highlight;
    }
  }
</style>
