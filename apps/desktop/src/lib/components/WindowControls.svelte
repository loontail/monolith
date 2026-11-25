<script lang="ts">
  // Minimize, maximize/restore and close for the frameless window: 46×44 each, thin
  // Windows-style glyphs, the close button turns red on hover (docs/design/ui-v2.md 2.1).
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { win } from '$lib/stores';

  const t = i18n.t;
  let maximized = $derived(win.maximized);
</script>

{#snippet control(label: string, onclick: () => void, kind: 'min' | 'max' | 'restore' | 'close')}
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          aria-label={label}
          class="grid h-11 w-[46px] place-items-center text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:-outline-offset-2"
          class:close={kind === 'close'}
          {onclick}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
          >
            {#if kind === 'min'}
              <path d="M0 5.5h10" />
            {:else if kind === 'max'}
              <rect x="0.5" y="0.5" width="9" height="9" />
            {:else if kind === 'restore'}
              <path d="M2.5 2.5V0.5h7v7h-2" />
              <rect x="0.5" y="2.5" width="7" height="7" />
            {:else}
              <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
            {/if}
          </svg>
        </button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content side="bottom">{label}</Tooltip.Content>
  </Tooltip.Root>
{/snippet}

<div class="flex h-full items-stretch">
  {@render control(t('window.minimize'), () => win.minimize(), 'min')}
  {#if maximized}
    {@render control(t('window.restore'), () => win.toggleMaximize(), 'restore')}
  {:else}
    {@render control(t('window.maximize'), () => win.toggleMaximize(), 'max')}
  {/if}
  {@render control(t('window.close'), () => win.close(), 'close')}
</div>

<style>
  svg {
    shape-rendering: crispEdges;
    stroke-width: 1px;
  }
  .close:hover,
  .close:focus-visible {
    background: var(--window-close);
    color: var(--on-window-close);
  }
  .close:active {
    background: color-mix(in srgb, var(--window-close) 80%, transparent);
  }
</style>
