<script lang="ts">
  // Tool output with its links (W3-06b; ide §8.1 "paths and URLs in the output become
  // links"): web addresses open through the confirm dialog, paths (`src/a.rs`, a grep hit's
  // `src/a.rs:12`) become links once the core found them in the chat's roots. The text is
  // never rewritten; past the first 200 KB or 300 candidates it stays plain.
  import { links as linkDialog } from '$lib/stores';
  import { textLinks } from '$lib/workspace/links';
  import PathLink from '../../PathLink.svelte';

  let { text }: { text: string } = $props();
  let parts = $derived(textLinks(text));
</script>

<!-- prettier-ignore -->
{#each parts as part, i (i)}{#if part.t === 'text'}{part.text}{:else if part.t === 'url'}<button type="button" class="inline p-0 text-left font-[inherit] text-body underline decoration-foreground/30 underline-offset-[3px] [overflow-wrap:anywhere] hover:decoration-foreground" title={part.href} data-output-url onclick={() => linkDialog.request(part.href)}>{part.text}</button>{:else}<PathLink path={part.path} line={part.line} text={part.text} />{/if}{/each}
