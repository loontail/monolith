<script lang="ts">
  // The title bar of the frameless window, right of the side bar: the one tab strip, a gap that
  // always drags the window, the terminal's toggle and the window's own controls. Nothing else lives
  // here: the brand stands over the side bar's column, the side bar's toggle is the column's or the
  // rail's. The whole bar drags the window (Tauri's `deep`): buttons and tabs opt out by
  // themselves, a double click on free space maximizes.
  import { IconButton } from '$lib/components/ui';
  import { BottomPanel } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keymap, layout } from '$lib/stores';
  import { ready } from './start';
  import TabStrip from './TabStrip.svelte';
  import WindowControls from './WindowControls.svelte';

  const t = i18n.t;
</script>

<header
  data-tauri-drag-region="deep"
  class="relative z-bar flex h-11 shrink-0 items-stretch surface-ground"
  data-measure="title-bar"
>
  {#if ready()}<TabStrip />{/if}
  <!-- Always free for dragging the window, however many tabs are open. -->
  <div class="min-w-14 flex-1" aria-hidden="true" data-drag-gap></div>

  <div class="flex shrink-0 items-center">
    <IconButton
      label={t('shell.window.terminal')}
      keys={keymap.caps('terminal')}
      icon={BottomPanel}
      active={layout.terminalOpen}
      onclick={() => layout.toggleTerminal()}
      data-measure="title-terminal"
    />
    <WindowControls />
  </div>
</header>
