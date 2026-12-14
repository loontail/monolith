<script module lang="ts">
  // TooltipProvider: tooltips for everything inside (`Tooltip.Provider` of the kit's index): what it
  // holds, then the page's one tooltip (TipLayer). The window has one round all it draws. This story
  // stands without the frame's own, so the provider here is the page's only one.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { Copy, Settings } from '../../../src/icons';
  import TooltipProvider from '../../../src/TooltipProvider.svelte';
  import ShowTip from './parts/ShowTip.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Overlays/TooltipProvider',
    component: TooltipProvider,
    parameters: { tips: false },
  });
</script>

<!-- Inside it the tooltips work: the second button's is open, as Tab opened it. -->
<Story name="Round a page" asChild>
  <TooltipProvider>
    <div class="flex h-[240px] items-center justify-center gap-2">
      <IconButton label="Copy path" icon={Copy} />
      <ShowTip>
        <IconButton label="Settings" icon={Settings} keys={['Ctrl', ',']} data-show-tip />
      </ShowTip>
      <Button why="Nothing to push yet">Push</Button>
    </div>
  </TooltipProvider>
</Story>
