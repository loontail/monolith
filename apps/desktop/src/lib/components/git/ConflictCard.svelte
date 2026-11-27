<script lang="ts">
  // One block of a conflict as a card in the text (docs/design/redesign/git.md 2.10): the current side and
  // the incoming one, each with its name and a Take, the base folded, and at the foot Take both and Edit.
  import type { EditorView } from '@codemirror/view';
  import { Button, Pressable } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { editBlock, takeBlock, type PlacedBlock } from '$lib/git/conflict/editor';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../cards/VisibleText.svelte';

  interface Props {
    placed: PlacedBlock;
    index: number;
    view: EditorView;
    /** Whose sides these are: from the core, as the operation names them. */
    current: string;
    incoming: string;
  }

  let { placed, index, view, current, incoming }: Props = $props();
  const t = i18n.t;

  let base = $state(false);
  const tint = (lane: number) => `background-color: color-mix(in srgb, var(--lane-${lane}) 12%, transparent)`;
</script>

{#snippet lines(text: readonly string[], lane: number | null)}
  <div class="overflow-x-auto py-0.5 font-mono text-code" style={lane === null ? undefined : tint(lane)}>
    {#each text as line, i (i)}
      <div class="flex h-(--lh-code) items-center px-[18px] whitespace-pre"><VisibleText text={line} /></div>
    {:else}
      <div class="h-(--lh-code)"></div>
    {/each}
  </div>
{/snippet}

{#snippet head(label: string, onclick: () => void)}
  <div class="flex h-[30px] items-center gap-2 pr-1 pl-3.5 font-sans text-label">
    <span class="min-w-0 flex-1 truncate text-muted">{label}</span>
    <Button variant="ghost" size="sm" {onclick}>{t('git.conflict.take')}</Button>
  </div>
{/snippet}

<!-- The space around the card is padding: a margin would collapse out of the widget, and the editor
     would place the lines under it 12 px too high. It stays in what is seen of the text, as wide as
     that, while a long line scrolls the text sideways; a side's long lines scroll inside the card. -->
<div
  class="sticky left-(--conflict-numbers,0px) w-(--conflict-width,100%) px-[18px] py-1.5"
  data-git-conflict-card-box
>
  <div
    class="overflow-hidden rounded-md border border-line surface-ground font-sans text-base whitespace-normal text-fg"
    data-git-conflict-block={index}
  >
    {@render head(t('git.conflict.current', { name: visibleText(current) }), () =>
      takeBlock(view, index, 'current'),
    )}
    {@render lines(placed.lines.current, 0)}
    {#if placed.lines.base}
      <Pressable
        inset
        aria-expanded={base}
        class="flex h-[30px] w-full items-center gap-1.5 border-y border-line px-3.5 text-left text-label text-faint over:bg-hover"
        onclick={() => (base = !base)}
      >
        {#if base}<ChevronDown size={13} />{:else}<ChevronRight size={13} />{/if}
        {t('git.conflict.base')}
      </Pressable>
      {#if base}{@render lines(placed.lines.base, null)}{/if}
    {/if}
    {@render head(t('git.conflict.incoming', { name: visibleText(incoming) }), () =>
      takeBlock(view, index, 'incoming'),
    )}
    {@render lines(placed.lines.incoming, 1)}
    <div class="flex h-[30px] items-center gap-1 border-t border-line px-1">
      <Button variant="ghost" size="sm" onclick={() => takeBlock(view, index, 'both')}>
        {t('git.conflict.takeBoth')}
      </Button>
      <Button variant="ghost" size="sm" onclick={() => editBlock(view, index)}>
        {t('git.conflict.edit')}
      </Button>
    </div>
  </div>
</div>
