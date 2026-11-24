<script lang="ts">
  // Inline markdown nodes. The markup is kept on few lines on purpose: whitespace inside
  // inline elements would show as extra spaces.
  import type { Inline } from '$lib/markdown';
  import { links } from '$lib/stores';
  import CodeSpan from './CodeSpan.svelte';
  import Inlines from './Inlines.svelte';
  import Formula from './Formula.svelte';
  import MdImage from './MdImage.svelte';

  let { nodes }: { nodes: Inline[] } = $props();
</script>

<!-- prettier-ignore -->
{#each nodes as node, i (i)}{#if node.t === 'text'}{node.text}{:else if node.t === 'code'}<CodeSpan text={node.text} />{:else if node.t === 'strong'}<strong><Inlines nodes={node.children} /></strong>{:else if node.t === 'em'}<em><Inlines nodes={node.children} /></em>{:else if node.t === 'del'}<del class="text-muted-foreground"><Inlines nodes={node.children} /></del>{:else if node.t === 'link'}<button type="button" class="cursor-pointer text-foreground underline decoration-foreground/30 underline-offset-[3px] transition-colors hover:decoration-foreground" title={node.href} onclick={() => links.request(node.href)}><Inlines nodes={node.children} /></button>{:else if node.t === 'image'}<MdImage href={node.href} alt={node.alt} />{:else if node.t === 'math'}<Formula tex={node.tex} display={node.display} />{:else if node.t === 'br'}<br />{/if}{/each}
