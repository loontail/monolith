<script lang="ts">
  // The head over a conflict's hunk in A or B: its box takes the whole hunk into the output, or out
  // of it (a hunk part of which is picked shows a dash), then which conflict it is and its lines.
  import { Checkbox, CutText } from '@monolith/design-system';
  import { hunkState, sizeOf, type Side } from '$lib/git/merge/model';
  import type { MergeTool } from '$lib/git/merge/tool.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    tool: MergeTool;
    side: Side;
    index: number;
  }

  let { tool, side, index }: Props = $props();
  const t = i18n.t;

  let size = $derived(tool.model ? sizeOf(tool.model.conflicts[index]?.[side] ?? { from: 0, to: 0 }) : 0);
  let state = $derived(hunkState(tool.picksOf(index), side, size));
  let lines = $derived(
    size === 0
      ? t('git.merge.lines.none')
      : size === 1
        ? t('git.merge.lines.one')
        : t('git.merge.lines.many', { n: size }),
  );
</script>

<div
  class="flex h-7 min-w-0 items-center gap-2 pl-1"
  data-merge-hunk={index}
  data-merge-side={side}
  data-current={tool.current === index || undefined}
>
  <Checkbox
    size="sm"
    checked={state === 'all' ? true : state === 'some' ? 'mixed' : false}
    label={t(side === 'a' ? 'git.merge.hunkA' : 'git.merge.hunkB', { n: index + 1 })}
    onchange={() => tool.toggleHunk(side, index)}
  >
    <span class={['font-semibold', tool.current === index ? 'text-attention' : 'text-fg']}>
      {t('git.merge.conflict', { n: index + 1 })}
    </span>
  </Checkbox>
  <CutText text={lines} class="text-muted" />
</div>
