<script lang="ts">
  // Inline markdown nodes. The markup is kept on few lines on purpose: whitespace inside
  // inline elements would show as extra spaces.
  import type { Inline } from '$lib/markdown';
  import { Pressable, Tip } from '$lib/components/ui';
  import { links } from '$lib/stores';
  import CodeSpan from './CodeSpan.svelte';
  import Inlines from './Inlines.svelte';
  import Formula from './Formula.svelte';
  import MdImage from './MdImage.svelte';

  let { nodes }: { nodes: Inline[] } = $props();

  /** The words of a link that are plain. */
  const says = (children: readonly Inline[]): string | null =>
    children.length === 1 && children[0]?.t === 'text' ? children[0].text : null;
</script>

<!-- prettier-ignore -->
{#each nodes as node, i (i)}{#if node.t === 'text'}{node.text}{:else if node.t === 'code'}<CodeSpan text={node.text} />{:else if node.t === 'strong'}<strong><Inlines nodes={node.children} /></strong>{:else if node.t === 'em'}<em><Inlines nodes={node.children} /></em>{:else if node.t === 'del'}<del class="text-muted"><Inlines nodes={node.children} /></del>{:else if node.t === 'link'}<Tip text={node.href} off={says(node.children) === node.href}>{#snippet children({ props })}<Pressable {...props} class="inline p-0 text-left wrap-anywhere underline decoration-muted underline-offset-3 over:decoration-fg" onclick={() => links.request(node.href)}><Inlines nodes={node.children} /></Pressable>{/snippet}</Tip>{:else if node.t === 'image'}<MdImage href={node.href} alt={node.alt} />{:else if node.t === 'math'}<Formula tex={node.tex} display={node.display} />{:else if node.t === 'br'}<br />{/if}{/each}
