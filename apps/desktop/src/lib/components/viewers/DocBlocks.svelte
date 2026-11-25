<script lang="ts">
  // A document's blocks as elements and text only (W5-05): no HTML string, nothing remote. A
  // link opens the app's link dialog on a click, which shows its address. `ids` names the blocks the
  // viewer's contents go to.
  import { Pressable } from '$lib/components/ui';
  import { ImageOff } from '$lib/components/ui/icons';
  import type { DocBlock, DocRun, RootInfo } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import DocBlocks from './DocBlocks.svelte';
  import DocImage from './DocImage.svelte';

  let {
    blocks,
    root,
    path,
    ids = [],
  }: {
    blocks: readonly DocBlock[];
    root: RootInfo;
    path: string;
    ids?: readonly (string | undefined)[];
  } = $props();
  const t = i18n.t;

  const HEADINGS = [
    'text-hero mt-6 mb-3',
    'text-page mt-5 mb-2.5',
    'text-title mt-4 mb-2',
    'text-title font-normal mt-4 mb-2',
    'text-base font-semibold mt-3 mb-1.5',
    'text-base font-semibold mt-3 mb-1.5 text-muted',
  ];
  const ALIGN = { start: '', center: 'text-center', end: 'text-right' } as const;
</script>

{#snippet runs(list: readonly DocRun[])}
  {#each list as run, i (i)}
    {@const look = [
      'whitespace-pre-wrap',
      run.bold && 'font-semibold',
      run.italic && 'italic',
      run.underline && 'underline',
      run.strike && 'line-through',
      run.mono && 'mono',
    ]}
    {#if run.href}
      {@const href = run.href}
      <Pressable
        class={[
          ...look,
          'inline cursor-pointer text-left text-fg underline decoration-fg/30 underline-offset-[3px] over:decoration-fg',
        ]}
        data-tip={href}
        data-tip-side="top"
        data-document-link
        onclick={() => {
          if (!links.pending) links.request(href);
        }}
      >
        {run.text}
      </Pressable>
    {:else}<span class={look}>{run.text}</span>{/if}
  {/each}
{/snippet}

{#each blocks as block, i (i)}
  {#if block.t === 'heading'}
    <svelte:element
      this={`h${block.level}`}
      id={ids[i]}
      class={['scroll-mt-4 text-fg', HEADINGS[block.level - 1]]}
    >
      {@render runs(block.runs)}
    </svelte:element>
  {:else if block.t === 'paragraph'}
    {#if block.runs.length > 0}
      <p class={['my-2 break-words', ALIGN[block.align]]}>{@render runs(block.runs)}</p>
    {/if}
  {:else if block.t === 'listItem'}
    <div class="my-1 flex gap-2 break-words" style:padding-left="{block.level * 22 + 6}px" role="listitem">
      <span class="shrink-0 text-faint tabular-nums" style:min-width="16px">{block.marker || '•'}</span>
      <span class="min-w-0">{@render runs(block.runs)}</span>
    </div>
  {:else if block.t === 'table'}
    <div class="my-3 overflow-x-auto">
      <table class="border-collapse text-base">
        <tbody>
          {#each block.rows as row, r (r)}
            <tr>
              {#each row as cell, c (c)}
                <td
                  class="border border-line px-2.5 py-1 align-top"
                  colspan={cell.colspan > 1 ? cell.colspan : undefined}
                  rowspan={cell.rowspan > 1 ? cell.rowspan : undefined}
                >
                  <DocBlocks blocks={cell.blocks} {root} {path} />
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if block.t === 'image'}
    <DocImage {root} {path} part={block.part} alt={block.alt} width={block.width} height={block.height} />
  {:else if block.t === 'remoteImage'}
    <div
      class="my-2 inline-flex max-w-full items-center gap-2 rounded-sm border border-line px-2.5 py-1 text-label text-faint"
      title={block.address}
      data-remote-image
    >
      <ImageOff size={14} class="shrink-0" />
      <span class="shrink-0">{t('preview.document.remoteImage')}</span>
      <span class="truncate">{block.address}</span>
    </div>
  {:else if block.t === 'pageBreak'}
    <hr class="my-6 border-dashed border-line" />
  {/if}
{/each}
