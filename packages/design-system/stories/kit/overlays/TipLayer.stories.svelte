<script module lang="ts">
  // TipLayer: the page's one tooltip, which every element's `Tip` (tip.ts) shows. It opens once the
  // pointer rests on an element for half a second (three quarters on a row of a list), at once when
  // Tab moves the focus there, and at once where an element flashes what a click did (`flashTip`:
  // "Copied", the reason a control that is off was clicked). It keeps clear of the window's edges and
  // says whole what an element shows cut. Every story here stands on the frame's own layer
  // (TooltipProvider), as the window's does.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import CopyButton from '../../../src/CopyButton.svelte';
  import CutText from '../../../src/CutText.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { Copy, Settings } from '../../../src/icons';
  import Tip from '../../../src/Tip.svelte';
  import TipLayer from '../../../src/TipLayer.svelte';
  import ShowTip from './parts/ShowTip.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';

  const { Story } = defineMeta({ title: 'Kit/Overlays/TipLayer', component: TipLayer });
</script>

<!-- Tab moved the focus to the button: its tooltip opens at once, with its keys. -->
<Story name="By the keys" asChild>
  <div class="grid h-[240px] place-items-center">
    <ShowTip>
      <IconButton label="Settings" icon={Settings} keys={['Ctrl', ',']} data-show-tip />
    </ShowTip>
  </div>
</Story>

<!-- What a click did, at once, wherever the pointer is. -->
<Story name="Flashed" asChild>
  <div class="grid h-[240px] place-items-center">
    <ShowTip flash="Copied">
      <span class="inline-flex" data-show-tip><CopyButton text="C:/work/atlas" label="Copy path" /></span>
    </ShowTip>
  </div>
</Story>

<!-- The reason a control that is off was clicked. -->
<Story name="A reason, flashed" asChild>
  <div class="grid h-[240px] place-items-center">
    <ShowTip flash="Nothing to push yet">
      <Button variant="primary" why="Nothing to push yet" data-show-tip>Push</Button>
    </ShowTip>
  </div>
</Story>

<!-- Words cut on screen: the tooltip says them whole, wrapped at its widest. -->
<Story name="Says the cut words whole" asChild>
  <div class="grid h-[240px] place-items-center">
    <ShowTip>
      <span class="w-[220px]"><CutText text={LONG} tip tabindex={0} data-show-tip /></span>
    </ShowTip>
  </div>
</Story>

<!-- At the window's corner it moves in to stay clear of the edges. -->
<Story name="At the window's edge" asChild>
  <div class="flex h-[660px] items-end justify-end">
    <ShowTip>
      <Tip
        text="Opens the settings of this project and of every chat in it"
        keys={['Ctrl', ',']}
        side="right"
      >
        {#snippet children({ props })}
          <IconButton {...props} label="Project settings" icon={Settings} tip={false} data-show-tip />
        {/snippet}
      </Tip>
    </ShowTip>
  </div>
</Story>

<!-- Rest the pointer on one, then move to the next: once one is open, the next opens at once. -->
<Story name="Rest the pointer" asChild>
  <div class="flex gap-2">
    <IconButton label="Copy" icon={Copy} />
    <IconButton label="Settings" icon={Settings} keys={['Ctrl', ',']} />
    <Button why="Nothing to push yet">Push</Button>
    <span class="w-[200px]"><CutText text={LONG} tip /></span>
  </div>
</Story>
