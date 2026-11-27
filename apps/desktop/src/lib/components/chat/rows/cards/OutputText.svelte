<script lang="ts">
  // Tool output with its links (W3-06b): web addresses open through the confirm dialog, paths
  // (`src/a.rs`, a grep hit's `src/a.rs:12`) become links once the core found them in the chat's
  // roots. The text is never rewritten; past the first 200 KB or 300 candidates it stays plain.
  import { Pressable, Tip } from '$lib/components/ui';
  import { links as linkDialog } from '$lib/stores';
  import { textLinks } from '$lib/workspace/links';
  import PathLink from '../../PathLink.svelte';

  let { text }: { text: string } = $props();
  let parts = $derived(textLinks(text));
</script>

<!-- prettier-ignore -->
{#each parts as part, i (i)}{#if part.t === 'text'}{part.text}{:else if part.t === 'url'}<Tip text={part.href} off={part.href === part.text}>{#snippet children({ props })}<Pressable {...props} class="inline p-0 text-left wrap-anywhere underline decoration-muted underline-offset-3" data-output-url onclick={() => linkDialog.request(part.href)}>{part.text}</Pressable>{/snippet}</Tip>{:else}<PathLink path={part.path} line={part.line} text={part.text} />{/if}{/each}
