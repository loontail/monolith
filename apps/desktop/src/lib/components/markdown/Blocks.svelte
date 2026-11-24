<script lang="ts">
  // Block markdown nodes as plain elements and text; the look lives in app.css (.md).
  // `caret` puts the streaming caret right after the last character of the last block.
  import type { Block } from '$lib/markdown';
  import Blocks from './Blocks.svelte';
  import CodeFence from './CodeFence.svelte';
  import Inlines from './Inlines.svelte';
  import Formula from './Formula.svelte';

  let { blocks, caret = false }: { blocks: Block[]; caret?: boolean } = $props();
  let last = $derived(blocks.length - 1);
</script>

{#snippet mark(show: boolean)}{#if show}<span class="md-caret" aria-hidden="true"></span>{/if}{/snippet}

{#each blocks as block, i (i)}
  {@const end = caret && i === last}
  {#if block.t === 'heading'}
    {#if block.level === 1}
      <h1><Inlines nodes={block.children} />{@render mark(end)}</h1>
    {:else if block.level === 2}
      <h2><Inlines nodes={block.children} />{@render mark(end)}</h2>
    {:else if block.level === 3}
      <h3><Inlines nodes={block.children} />{@render mark(end)}</h3>
    {:else}
      <h4><Inlines nodes={block.children} />{@render mark(end)}</h4>
    {/if}
  {:else if block.t === 'p'}
    <p><Inlines nodes={block.children} />{@render mark(end)}</p>
  {:else if block.t === 'list'}
    {#if block.ordered}
      <ol start={block.start}>
        {#each block.items as item, j (j)}
          <li><Blocks blocks={item.blocks} caret={end && j === block.items.length - 1} /></li>
        {/each}
      </ol>
    {:else if block.items.some((it) => it.checked !== null)}
      <ul class="md-tasks">
        {#each block.items as item, j (j)}
          <li class="flex items-start gap-2">
            {#if item.checked !== null}
              <span
                class={[
                  'mt-[0.3em] grid size-[1em] shrink-0 place-items-center rounded-[5px] border',
                  item.checked
                    ? 'border-transparent bg-foreground/85 text-background'
                    : 'border-border-strong',
                ]}
                role="img"
                aria-label={item.checked ? 'done' : 'open'}
              >
                {#if item.checked}
                  <svg viewBox="0 0 12 12" class="size-[0.68em]" aria-hidden="true">
                    <path
                      d="M2.5 6.2 5 8.6l4.5-5"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.9"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                {/if}
              </span>
            {/if}
            <span
              class={[
                'min-w-0 flex-1',
                item.checked && 'text-muted-foreground line-through decoration-faint',
              ]}
            >
              <Blocks blocks={item.blocks} caret={end && j === block.items.length - 1} />
            </span>
          </li>
        {/each}
      </ul>
    {:else}
      <ul>
        {#each block.items as item, j (j)}
          <li><Blocks blocks={item.blocks} caret={end && j === block.items.length - 1} /></li>
        {/each}
      </ul>
    {/if}
  {:else if block.t === 'code'}
    <CodeFence lang={block.lang} text={block.text} partial={block.partial === true} caret={end} />
  {:else if block.t === 'quote'}
    <blockquote><Blocks blocks={block.blocks} caret={end} /></blockquote>
  {:else if block.t === 'hr'}
    <hr />
  {:else if block.t === 'math'}
    <Formula tex={block.tex} block />
  {:else if block.t === 'table'}
    <div class="md-table">
      <table>
        <thead>
          <tr>
            {#each block.header as cell, c (c)}
              <th><Inlines nodes={cell} /></th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each block.rows as row, r (r)}
            <tr>
              {#each row as cell, c (c)}
                <td>
                  <Inlines nodes={cell} />{@render mark(
                    end && r === block.rows.length - 1 && c === row.length - 1,
                  )}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <!-- prettier-ignore -->
    <p class="font-mono text-[0.86em] whitespace-pre-wrap text-muted-foreground">{block.text}{@render mark(end)}</p>
  {/if}
{/each}
