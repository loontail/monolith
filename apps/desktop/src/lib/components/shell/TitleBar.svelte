<script lang="ts">
  // The title bar of the frameless window, the window's whole width over the side bar and the
  // islands, on the frame with no line and no ground of its own (the window's, AppShell's, shows
  // through, and with it in Fog the islands' ring along their top edges, under the row): the side
  // bar's toggle first, open or folded (on macOS after the traffic lights), the one tab strip right
  // after it, so the tabs start at one x whether the side bar shows or not, the tab on screen a plate
  // on the frame, a gap that always drags the window (at least 56 px), the layout group (the right
  // panel's buttons and the terminal's toggle, always in this one place, for every tab) and the
  // window's own controls. Nothing of a chat's own stands here: its account and menu are its head's
  // (chat/header/ChatHead). Where the row is short of room the documents' tabs scroll; the head tab
  // keeps 120 px (88 behind a document on screen, which keeps 112), the layout group never gives
  // way. What stands side by side here stands one gap apart (6 px, TabStrip's `GAP_PX`): the toggle
  // and the head tab, the tabs, "+N" and the +, the layout group's buttons. The whole bar drags the window (Tauri's `deep`): buttons and tabs opt out by themselves, a
  // double click on free space maximizes. On macOS the system draws its own buttons at the window's
  // left (the traffic lights), so there are no controls at the right and the layout group ends 11 px
  // from the edge, and the toggle leaves their room (not in full screen, where they are gone).
  import { IconButton } from '@monolith/design-system';
  import { BottomPanel, SideBar as SideBarIcon } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { isMac } from '$lib/platform';
  import { keymap, layout, win } from '$lib/stores';
  import { toggleSideBar } from './actions';
  import PanelButtons from './PanelButtons.svelte';
  import { ready } from './start';
  import TabStrip from './TabStrip.svelte';
  import { TRAFFIC_LIGHTS_ROOM } from './trafficLights';
  import WindowControls from './WindowControls.svelte';

  const t = i18n.t;
</script>

<header
  data-tauri-drag-region="deep"
  class="relative z-bar flex h-bar shrink-0 items-stretch"
  data-measure="title-bar"
  data-header
  data-on-frame
>
  <!-- One toggle, open or folded, so it stays under the pointer as the side bar folds. -->
  <div
    class={['flex shrink-0 items-center pr-1.5', win.buttonsAtLeft ? TRAFFIC_LIGHTS_ROOM : 'pl-title-x']}
    data-measure="title-left"
  >
    <IconButton
      label={t('shell.window.side')}
      keys={keymap.caps('leftSide')}
      icon={SideBarIcon}
      active={layout.sideBar}
      tip="bottom"
      onclick={toggleSideBar}
      data-measure="title-toggle"
      data-side-toggle
    />
  </div>
  {#if ready()}<TabStrip />{/if}
  <!-- Always free for dragging the window, however many tabs are open. -->
  <div class="min-w-drag flex-1" aria-hidden="true" data-drag-gap></div>

  <!-- No window controls on macOS: the last button keeps the band's own margin from the edge. -->
  <div
    class={['group-end flex shrink-0 items-center gap-1.5 pl-2', isMac() && 'pr-title-x']}
    data-layout-group
  >
    {#if ready()}<PanelButtons />{/if}
    <!-- Pressed as the panel buttons beside it are: a ground while the terminal is open. -->
    <IconButton
      label={t('shell.window.terminal')}
      keys={keymap.caps('terminal')}
      icon={BottomPanel}
      variant="toggle"
      active={layout.terminalOpen}
      onclick={() => layout.toggleTerminal()}
      data-measure="title-terminal"
    />
  </div>
  {#if !isMac()}<WindowControls />{/if}
</header>

<style>
  /* A button under the pointer takes a step of the way to a pressed one's tone, never away from it. */
  .group-end {
    --hover: var(--hover-frame);
  }
</style>
