<script lang="ts">
  // The title bar of the frameless window, right of the side bar: while the side bar is folded its
  // toggle first (where the side bar's band has it, so a window whose system buttons stand at the
  // left only gives it more room), the one tab strip, a gap that always drags the window, the
  // terminal's toggle and the window's own controls. Both toggles draw 16 px glyphs in the caption
  // buttons' line. The brand stands over the side bar's column only. The whole bar drags the window
  // (Tauri's `deep`): buttons and tabs opt out by themselves, a double click on free space maximizes.
  // On macOS the system draws its own buttons at the window's left (the traffic lights), so there
  // are no controls at the right, and a folded side bar leaves their room before the toggle (not in
  // full screen, where they are gone). How far in the strip starts is `start`: the header under the
  // strip lines its first thing up with the first tab (HeaderBar).
  import { IconButton } from '$lib/components/ui';
  import { BottomPanel, SideBar as SideBarIcon } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { isMac } from '$lib/platform';
  import { keymap, layout, win } from '$lib/stores';
  import { toggleSideBar } from './actions';
  import { ready } from './start';
  import TabStrip from './TabStrip.svelte';
  import { TRAFFIC_LIGHTS_ROOM } from './trafficLights';
  import WindowControls from './WindowControls.svelte';

  let {
    start = $bindable(0),
  }: {
    /** Px from its left edge to the tab strip: the folded side bar's toggle and its room, else 0. */
    start?: number;
  } = $props();

  const t = i18n.t;

  /** The toggle's block, while the side bar is folded. */
  let toggle = $state(0);
  $effect(() => {
    start = layout.sideBar ? 0 : toggle;
  });
</script>

<header
  data-tauri-drag-region="deep"
  class="relative z-bar flex h-11 shrink-0 items-stretch surface-ground"
  data-measure="title-bar"
>
  {#if !layout.sideBar}
    <div
      class={['flex shrink-0 items-center pr-1.5', win.buttonsAtLeft ? TRAFFIC_LIGHTS_ROOM : 'pl-[11px]']}
      bind:offsetWidth={toggle}
    >
      <IconButton
        label={t('shell.window.side')}
        keys={keymap.caps('leftSide')}
        icon={SideBarIcon}
        iconSize={16}
        tip="bottom"
        onclick={toggleSideBar}
        data-measure="title-toggle"
        data-side-toggle
      />
    </div>
  {/if}
  {#if ready()}<TabStrip />{/if}
  <!-- Always free for dragging the window, however many tabs are open. -->
  <div class="min-w-14 flex-1" aria-hidden="true" data-drag-gap></div>

  <!-- No window controls on macOS: the last button keeps the band's own margin from the edge. -->
  <div class={['flex shrink-0 items-center', isMac() && 'pr-[11px]']}>
    <IconButton
      label={t('shell.window.terminal')}
      keys={keymap.caps('terminal')}
      icon={BottomPanel}
      iconSize={16}
      active={layout.terminalOpen}
      onclick={() => layout.toggleTerminal()}
      data-measure="title-terminal"
    />
    {#if !isMac()}<WindowControls />{/if}
  </div>
</header>
