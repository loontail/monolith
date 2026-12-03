<script lang="ts">
  // The title bar of the frameless window, right of the side bar, on the frame with no line and no
  // ground of its own (the window's, AppShell's, shows through, and with it in Fog the sheet's ring
  // along the sheet's top edge, which the tab on screen covers where it joins the sheet): while
  // the side bar is folded its toggle first (where the side bar's band has it, so a window whose
  // system buttons stand at the left only gives it more room), the one tab strip standing on the
  // sheet, a gap that always drags the window (at least 56 px), the head tab's end (ChatEnd: a chat's
  // worktree branch, account and menu, or New chat's account), the layout group (the right panel's
  // buttons and the terminal's toggle, always in this one place, for every tab) and the window's own
  // controls. Where the row is short of room the documents' tabs give way first, then the account's
  // words, then the branch's name (ChatEnd measures the free room: `data-header`, whose drag gap is
  // `data-header-room`); the head tab keeps 120 px, the layout group never gives way. The whole bar
  // drags the window (Tauri's `deep`): buttons and tabs opt out by themselves, a double click on
  // free space maximizes. On macOS the system draws its own buttons at the window's left (the
  // traffic lights), so there are no controls at the right and the layout group ends 11 px from the
  // edge, and a folded side bar leaves their room before the toggle (not in full screen, where they
  // are gone).
  import { IconButton } from '$lib/components/ui';
  import { BottomPanel, SideBar as SideBarIcon } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { isMac } from '$lib/platform';
  import { keymap, layout, win } from '$lib/stores';
  import ChatEnd from '../chat/header/ChatEnd.svelte';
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
  class="relative z-bar flex h-11 shrink-0 items-stretch"
  data-measure="title-bar"
  data-header
>
  {#if !layout.sideBar}
    <!-- Where the side bar's band has it, so it stays under the pointer as the side bar folds. -->
    <div class={['flex shrink-0 items-center pr-1.5', win.buttonsAtLeft ? TRAFFIC_LIGHTS_ROOM : 'pl-[11px]']}>
      <IconButton
        label={t('shell.window.side')}
        keys={keymap.caps('leftSide')}
        icon={SideBarIcon}
        tip="bottom"
        onclick={toggleSideBar}
        data-measure="title-toggle"
        data-side-toggle
      />
    </div>
  {/if}
  {#if ready()}<TabStrip />{/if}
  <!-- Always free for dragging the window, however many tabs are open; the room the row has to
       spare, which the account's words and the branch's name measure to come back. -->
  <div class="min-w-14 flex-1" aria-hidden="true" data-drag-gap data-header-room></div>
  {#if ready()}<ChatEnd />{/if}

  <!-- No window controls on macOS: the last button keeps the band's own margin from the edge. -->
  <div class={['flex shrink-0 items-center gap-0.5 pl-2', isMac() && 'pr-[11px]']} data-layout-group>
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
