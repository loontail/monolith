<script lang="ts">
  // What a `Handover` shows of views that read for themselves (handover.svelte.dom.test.ts): each
  // key's view asks `read` once and waits with LoadingState meanwhile; `row` waits for a row only.
  import Handover from '../Handover.svelte';
  import Reading from './Reading.svelte';

  let {
    at,
    read,
  }: {
    at: { key: string; value: string; row?: boolean };
    read: (key: string) => Promise<string>;
  } = $props();
</script>

<Handover key={at.key} value={{ key: at.key, value: at.value, row: at.row ?? false }} data-handed>
  {#snippet children(view)}<Reading {...view} {read} />{/snippet}
</Handover>
