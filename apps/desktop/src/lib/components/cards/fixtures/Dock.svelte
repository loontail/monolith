<script lang="ts" module>
  /** Whether the chat's tab is on screen, where a test does not pass `visible` itself. */
  export const screen = $state({ visible: true });
</script>

<script lang="ts">
  // Test-only: a chat's column with the card of `id` in its dock, a field of the column and one
  // outside it (cards.dom.test.ts).
  import { Textarea } from '@monolith/design-system';
  import { sessions } from '$lib/stores';
  import CardDock from '../CardDock.svelte';

  let { id, visible }: { id: string; visible?: boolean } = $props();
  let session = $derived(sessions.get(id));
  let entry = $derived(session?.parts.cards.current ?? null);
  let shown = $derived(visible ?? screen.visible);
  let inside = $state('');
  let outside = $state('');
</script>

<section data-chat-column>
  <Textarea id="inside" bind:value={inside} aria-label="inside" />
  {#if session && entry}<CardDock {session} {entry} visible={shown} />{/if}
</section>
<Textarea id="outside" bind:value={outside} aria-label="outside" />
