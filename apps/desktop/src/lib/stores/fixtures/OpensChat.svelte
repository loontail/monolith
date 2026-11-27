<script lang="ts">
  // A view that shows a chat as the chat view does: it gives its rows a context of its own and asks
  // for the chat's events in an effect (kept.dom.test.ts).
  import { setContext } from 'svelte';
  import type { SessionsStore } from '../sessions.svelte';

  let { store, id, view }: { store: SessionsStore; id: string; view: object } = $props();

  setContext('kept.view', { read: () => view });

  $effect(() => {
    void store.open(id);
  });
</script>

<p>{id}</p>
