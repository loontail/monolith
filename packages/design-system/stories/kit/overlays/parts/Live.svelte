<script lang="ts" generics="T extends object">
  // A story's own state, as a parent of the component holds it: `<Live value={{ at: 100 }}>{#snippet
  // children(s)}… s.at …{/snippet}</Live>`. What the snippet changes in it is drawn anew.
  import { untrack, type Snippet } from 'svelte';

  let { value, children }: { value: T; children: Snippet<[T]> } = $props();

  const live = $state(untrack(() => value));
</script>

{@render children(live)}
