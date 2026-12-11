<script module lang="ts">
  // Handover: a view that becomes another (a file's Edit its Preview): the one that showed stays
  // while the one that comes is made unseen behind it and reads, and goes once the one that comes
  // has something to show, in one step. Past a moment (`GRACE_MS`) the one that showed gives way to
  // a spinner; past `GIVE_MS` what comes shows whatever it shows yet. Each view here says where it
  // stands (HandoverPlace). The views: Edit at once, Preview after a second, Outline never.
  import { defineMeta } from '@storybook/svelte-vite';
  import Handover from '../../../src/Handover.svelte';
  import Segmented from '../../../src/Segmented.svelte';
  import Later from './parts/Later.svelte';
  import Live from './parts/Live.svelte';
  import View from './parts/View.svelte';

  type Key = 'Edit' | 'Preview' | 'Outline';
  const WAIT: Record<Key, number> = { Edit: 0, Preview: 1000, Outline: Number.POSITIVE_INFINITY };
  /** Preview reads for a moment only, so it is handed over before the picture is taken. */
  const QUICK: Record<Key, number> = { ...WAIT, Preview: 60 };
  const KEYS = (Object.keys(WAIT) as Key[]).map((value) => ({ value, label: value }));

  const { Story } = defineMeta({ title: 'Kit/Overlays/Handover', component: Handover });
</script>

{#snippet views(key: Key, wait: Record<Key, number> = WAIT)}
  <Handover {key} value={key} class="h-[320px] w-[560px]">
    {#snippet children(name)}<View {name} wait={wait[name as Key]} />{/snippet}
  </Handover>
{/snippet}

<!-- Switch the view: Preview reads for a second, behind Edit, then takes its place; Outline never
     has anything, so the spinner takes Edit's place, and past four seconds Outline's own wait shows. -->
<Story name="Switch views" asChild>
  <Live value={{ key: 'Edit' as Key }}>
    {#snippet children(s)}
      <div class="grid justify-items-start gap-3">
        <Segmented label="View" items={KEYS} value={s.key} onchange={(v) => (s.key = v)} />
        {@render views(s.key)}
      </div>
    {/snippet}
  </Live>
</Story>

<!-- One view, on screen. -->
<Story name="Shown" asChild>{@render views('Edit')}</Story>

<!-- Switched to a view that is still reading: past a moment the one that showed gives way to the
     spinner, unseen where it stands. -->
<Story name="Waiting for the next" asChild>
  <Live value={{ key: 'Edit' as Key }}>
    {#snippet children(s)}
      <Later ms={50} then={() => (s.key = 'Outline')} />
      {@render views(s.key)}
    {/snippet}
  </Live>
</Story>

<!-- Switched to a view that reads for a moment: it takes the place of the one that showed at once,
     in one step, once it has something to show (here Preview reads for a moment only). -->
<Story name="Handed over" asChild>
  <Live value={{ key: 'Edit' as Key }}>
    {#snippet children(s)}
      <Later ms={50} then={() => (s.key = 'Preview')} />
      {@render views(s.key, QUICK)}
    {/snippet}
  </Live>
</Story>
