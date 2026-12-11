<script lang="ts">
  // A card of a Settings page, as its rows stand in it: a story of a row puts it in one.
  import type { Snippet } from 'svelte';
  import CardList from '../../../src/CardList.svelte';

  let { label, children }: { label?: string; children: Snippet } = $props();
</script>

<div class="max-w-doc">
  <CardList {label} density="settings" data-settings-group="story">{@render children()}</CardList>
</div>
