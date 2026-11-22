<script lang="ts">
  import type { Block } from '$lib/markdown';
  import Blocks from './Blocks.svelte';
  import Inlines from './Inlines.svelte';

  let { blocks }: { blocks: Block[] } = $props();
</script>

{#each blocks as block, i (i)}
  {#if block.t === 'heading'}
    {#if block.level === 1}
      <h3 class="mt-4 mb-2 text-[16px] font-semibold text-foreground first:mt-0">
        <Inlines nodes={block.children} />
      </h3>
    {:else if block.level === 2}
      <h4 class="mt-4 mb-1.5 text-[14.5px] font-semibold text-foreground first:mt-0">
        <Inlines nodes={block.children} />
      </h4>
    {:else}
      <h5 class="mt-3 mb-1 text-[13.5px] font-semibold text-foreground first:mt-0">
        <Inlines nodes={block.children} />
      </h5>
    {/if}
  {:else if block.t === 'p'}
    <p class="my-2 first:mt-0 last:mb-0"><Inlines nodes={block.children} /></p>
  {:else if block.t === 'list'}
    {#if block.ordered}
      <ol class="my-2 list-decimal pl-5 marker:text-faint" start={block.start}>
        {#each block.items as item, j (j)}
          <li class="my-0.5 pl-0.5"><Blocks blocks={item.blocks} /></li>
        {/each}
      </ol>
    {:else}
      <ul
        class="my-2 pl-5 {block.items.some((it) => it.checked !== null)
          ? 'list-none pl-0.5'
          : 'list-disc'} marker:text-faint"
      >
        {#each block.items as item, j (j)}
          <li class="my-0.5 pl-0.5">
            {#if item.checked !== null}
              <span class="flex items-start gap-2">
                <span
                  class="mt-[5px] grid size-3.5 shrink-0 place-items-center rounded-[4px] border border-border-strong text-[9px] leading-none text-foreground"
                  aria-label={item.checked ? 'done' : 'open'}
                  role="img"
                >
                  {item.checked ? '✓' : ''}
                </span>
                <span class="min-w-0 flex-1"><Blocks blocks={item.blocks} /></span>
              </span>
            {:else}
              <Blocks blocks={item.blocks} />
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {:else if block.t === 'code'}
    <pre
      class="my-2 overflow-x-auto rounded-lg border border-border bg-background px-3 py-2 font-mono text-[12px] leading-5 text-body"><code
        >{block.text}</code
      ></pre>
  {:else if block.t === 'quote'}
    <blockquote class="my-2 border-l-2 border-border-strong pl-3 text-muted-foreground">
      <Blocks blocks={block.blocks} />
    </blockquote>
  {:else if block.t === 'hr'}
    <hr class="my-3 border-border" />
  {:else if block.t === 'table'}
    <div class="my-2 overflow-x-auto">
      <table class="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            {#each block.header as cell, c (c)}
              <th class="border-b border-border-strong px-2 py-1 text-left font-semibold text-foreground">
                <Inlines nodes={cell} />
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each block.rows as row, r (r)}
            <tr>
              {#each row as cell, c (c)}
                <td class="border-b border-border px-2 py-1 align-top"><Inlines nodes={cell} /></td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <p class="my-2 font-mono text-[12px] whitespace-pre-wrap text-muted-foreground">{block.text}</p>
  {/if}
{/each}
