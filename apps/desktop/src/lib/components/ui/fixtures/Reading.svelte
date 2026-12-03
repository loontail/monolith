<script lang="ts">
  // A view that reads its key once as it comes, and waits meanwhile (HandedOver.svelte); it says
  // where it stands (`data-place`).
  import { untrack } from 'svelte';
  import { handoverPlace } from '../handover';
  import LoadingState from '../LoadingState.svelte';

  let {
    key,
    value,
    row,
    read,
  }: { key: string; value: string; row: boolean; read: (key: string) => Promise<string> } = $props();

  let text = $state<string | null>(null);
  const here = handoverPlace();
  $effect(() => {
    const k = untrack(() => key);
    void untrack(() => read(k)).then((got) => (text = got));
  });
</script>

{#if text === null}
  <LoadingState scale={row ? 'row' : 'page'} data-place={here.state} />
{:else}
  <p data-read={key} data-place={here.state}>{text} {value}</p>
{/if}
