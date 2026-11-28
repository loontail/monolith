<script lang="ts">
  // Minimize, maximize or restore, and close of the frameless window: three cells of
  // 44 x 44. Close turns red under the pointer, as everywhere in Windows.
  import { Pressable, Tip, type IconComponent } from '$lib/components/ui';
  import { WindowMax, WindowMin, WindowRestore, X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { win } from '$lib/stores';

  const t = i18n.t;
</script>

{#snippet control(label: string, Icon: IconComponent, size: number, onclick: () => void, close = false)}
  <Tip text={label}>
    {#snippet children({ props })}
      <!-- The tooltip is the name, so it describes nothing more. -->
      <span class={['flex', close && 'close']}>
        <Pressable
          {...props}
          inset
          {...{ 'aria-description': undefined }}
          aria-label={label}
          class="grid size-11 place-items-center text-muted transition-colors over:bg-hover over:text-fg"
          data-measure="window-control"
          {onclick}
        >
          <Icon {size} />
        </Pressable>
      </span>
    {/snippet}
  </Tip>
{/snippet}

<div class="flex shrink-0 items-stretch">
  {@render control(t('window.minimize'), WindowMin, 14, () => win.minimize())}
  {#if win.maximized}
    {@render control(t('window.restore'), WindowRestore, 13, () => win.toggleMaximize())}
  {:else}
    {@render control(t('window.maximize'), WindowMax, 13, () => win.toggleMaximize())}
  {/if}
  {@render control(t('window.close'), X, 14, () => win.close(), true)}
</div>

<style>
  .close :global(button:hover),
  :global(:root[data-keys]) .close :global(button:focus-visible) {
    background: var(--window-close);
    color: var(--on-window-close);
  }
  .close :global(button:active) {
    background: color-mix(in srgb, var(--window-close) 80%, transparent);
  }
</style>
