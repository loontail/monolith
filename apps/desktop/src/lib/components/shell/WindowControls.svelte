<script lang="ts">
  // Minimize, maximize or restore, and close of the frameless window, as Windows 11 draws its caption
  // buttons: cells 46 px wide over the whole height of the title bar, each with its 10 px glyph in the
  // system's 1 px line, in the colour of the text while the window is the active one and dimmed while
  // it is not. Under the pointer a cell takes the hover tint; close turns red with a white glyph.
  import { Pressable, Tip, type IconComponent } from '$lib/components/ui';
  import { WindowClose, WindowMax, WindowMin, WindowRestore } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { win } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;
</script>

{#snippet control(label: string, Icon: IconComponent, onclick: () => void, close = false)}
  <Tip text={label}>
    {#snippet children({ props })}
      <!-- The tooltip is the name, so it describes nothing more. -->
      <span class={['flex', close && 'close']}>
        <Pressable
          {...props}
          inset
          {...{ 'aria-description': undefined }}
          aria-label={label}
          class={cn(
            'grid w-[46px] place-items-center transition-colors over:bg-hover over:text-fg down:veil-pressed',
            win.focused ? 'text-fg' : 'text-muted',
          )}
          data-measure="window-control"
          {onclick}
        >
          <Icon size={10} />
        </Pressable>
      </span>
    {/snippet}
  </Tip>
{/snippet}

<div class="flex shrink-0 items-stretch self-stretch">
  {@render control(t('window.minimize'), WindowMin, () => win.minimize())}
  {#if win.maximized}
    {@render control(t('window.restore'), WindowRestore, () => win.toggleMaximize())}
  {:else}
    {@render control(t('window.maximize'), WindowMax, () => win.toggleMaximize())}
  {/if}
  {@render control(t('window.close'), WindowClose, () => win.close(), true)}
</div>

<style>
  .close :global(button:hover),
  :global(:root[data-keys]) .close :global(button:focus-visible) {
    background: var(--window-close);
    color: var(--on-window-close);
  }
  .close :global(button:active) {
    background: color-mix(in srgb, var(--window-close) 90%, transparent);
    color: color-mix(in srgb, var(--on-window-close) 70%, transparent);
  }
</style>
