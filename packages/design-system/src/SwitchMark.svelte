<script lang="ts">
  // A switch drawn at the end of a menu's row, whose row is the control: on or off as `Switch` looks.
  // `held`: picked on but it cannot be on here, so off, with a dot in its thumb.
  import { cn } from './base/utils';
  import { switchThumb, switchTrack } from './switch';

  let { on, held = false }: { on: boolean; held?: boolean } = $props();
</script>

<span class={switchTrack(on)} aria-hidden="true" data-switch-mark={held ? 'held' : on ? 'on' : 'off'}>
  <span class={cn(switchThumb(on), held && 'held')} data-knob></span>
</span>

<style>
  .held {
    background-image: radial-gradient(circle, var(--control) 0 2px, transparent 2.5px);
  }
  @media (forced-colors: active) {
    .held {
      background-image: radial-gradient(circle, Canvas 0 2px, transparent 2.5px);
    }
  }
</style>
