<script lang="ts">
  // A popover that hangs from a field it does not belong to, opened by a button in that field, as the
  // browser's site popover is (overlays.dom.test.ts).
  import Button from '../Button.svelte';
  import * as Popover from '../popover-parts';

  let open = $state(false);
  let box = $state<HTMLElement | null>(null);
  let opener = $state<HTMLButtonElement | null>(null);
</script>

<div bind:this={box} id="box">
  <Button bind:ref={opener} id="opener" onclick={() => (open = !open)}>Site</Button>
  <input id="field" aria-label="Address" />
</div>

<Popover.Root bind:open>
  <Popover.Content label="Site" anchor={box} keep={opener} width={200} pad="info">
    <Button id="in-site">Forget</Button>
  </Popover.Content>
</Popover.Root>
