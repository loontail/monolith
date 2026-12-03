<script lang="ts">
  // A view that reads its key once as it comes, and waits meanwhile (HandedOver.svelte).
  import { untrack } from 'svelte';
  import LoadingState from '../LoadingState.svelte';

  let {
    key,
    value,
    row,
    read,
  }: { key: string; value: string; row: boolean; read: (key: string) => Promise<string> } = $props();

  let text = $state<string | null>(null);
  $effect(() => {
    const k = untrack(() => key);
    void untrack(() => read(k)).then((got) => (text = got));
  });
</script>

{#if text === null}
  <LoadingState scale={row ? 'row' : 'page'} />
{:else}
  <p data-read={key}>{text} {value}</p>
{/if}
