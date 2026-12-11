<script module lang="ts">
  // Steady: what a view shows of something that comes later. What showed stays for a moment while
  // the next is on its way, then gives way to a spinner (`page`, `panel` in its middle, `row` a line in
  // its place); where nothing showed yet, the wait alone. Each story holds one of its moments still
  // (a `SteadyOf` that does not change); "Asked again" plays it on a press.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import Steady from '../../../src/Steady.svelte';
  import type { SteadyOf } from '../../../src/hold.svelte';

  const { Story } = defineMeta({ title: 'Kit/Controls/Steady', component: Steady });

  const ready: SteadyOf<string> = { value: 'The commit 9f3c2a1, read', pending: false };
  const waiting: SteadyOf<string> = { value: undefined, pending: true };
  const stale: SteadyOf<string> = { value: 'The commit 9f3c2a1, the one before', pending: true };

  /** One that is asked again on a press and answers after `ms`. */
  class Asked implements SteadyOf<string> {
    value = $state<string | undefined>('The first answer');
    pending = $state(false);
    #n = 1;
    ask(ms: number) {
      this.pending = true;
      setTimeout(() => {
        this.value = `Answer ${++this.#n}, after ${ms} ms`;
        this.pending = false;
      }, ms);
    }
  }
  const asked = new Asked();
</script>

{#snippet shown(value: string)}
  <div class="grid h-40 place-items-center rounded-md border border-line text-base">{value}</div>
{/snippet}

<Story name="Ready" asChild>
  <div class="flex h-48 w-96 flex-col"><Steady of={ready} children={shown} /></div>
</Story>

<Story name="Nothing yet" asChild>
  <div class="flex h-48 w-96 flex-col"><Steady of={waiting} scale="panel" children={shown} /></div>
</Story>

<!-- Past its moment, what showed gives way to the spinner, still laid out under it. -->
<Story name="The next on its way" asChild>
  <div class="flex h-48 w-96 flex-col"><Steady of={stale} scale="panel" children={shown} /></div>
</Story>

<Story name="A row" asChild>
  <div class="w-96">
    <Steady of={stale} scale="row">
      {#snippet children(value)}<span class="text-base">{value}</span>{/snippet}
    </Steady>
  </div>
</Story>

<Story name="Asked again" asChild>
  <div class="grid w-96 gap-3">
    <span class="flex gap-2">
      <Button size="sm" onclick={() => asked.ask(50)}>At once</Button>
      <Button size="sm" onclick={() => asked.ask(1200)}>Late</Button>
    </span>
    <div class="flex h-48 flex-col"><Steady of={asked} scale="panel" children={shown} /></div>
  </div>
</Story>
