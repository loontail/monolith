<script lang="ts">
  // Inline markdown nodes. The markup is kept on few lines on purpose: whitespace inside
  // inline elements would show as extra spaces.
  import type { Inline } from '$lib/markdown';
  import { links } from '$lib/stores';
  import Inlines from './Inlines.svelte';

  let { nodes }: { nodes: Inline[] } = $props();
</script>

<!-- prettier-ignore -->
{#each nodes as node, i (i)}{#if node.t === 'text'}{node.text}{:else if node.t === 'code'}<code class="rounded-[4px] bg-hover px-1 py-px font-mono text-[0.92em] text-foreground">{node.text}</code>{:else if node.t === 'strong'}<strong class="font-semibold text-foreground"><Inlines nodes={node.children} /></strong>{:else if node.t === 'em'}<em><Inlines nodes={node.children} /></em>{:else if node.t === 'del'}<del class="text-muted-foreground"><Inlines nodes={node.children} /></del>{:else if node.t === 'link'}<button type="button" class="cursor-pointer text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground" title={node.href} onclick={() => links.request(node.href)}><Inlines nodes={node.children} /></button>{:else if node.t === 'br'}<br />{/if}{/each}
