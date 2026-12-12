<script lang="ts">
  // A chip of Find (FindToken) in the graph's head for a story, its menu open under the head's line as
  // Find's row has it: the menu a story puts in it (the authors, the days, the branches).
  import type { Snippet } from 'svelte';
  import FindToken from '$lib/components/git/find/FindToken.svelte';
  import { Bar, type IconComponent } from '../../../src';

  let {
    id,
    label,
    icon,
    value = '',
    tip = '',
    width,
    children,
  }: {
    id: string;
    label: string;
    icon: IconComponent;
    value?: string;
    tip?: string;
    width?: number | 'content';
    children: Snippet;
  } = $props();

  let head = $state<HTMLElement | null>(null);
</script>

<div class="flex h-[620px] flex-col">
  <div bind:this={head}>
    <Bar inset="tools">
      {#if head}
        <FindToken {id} {label} {icon} {value} {tip} {width} {head} open onclear={() => {}}>
          {@render children()}
        </FindToken>
      {/if}
    </Bar>
  </div>
</div>
