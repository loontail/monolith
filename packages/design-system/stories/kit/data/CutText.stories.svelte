<script module lang="ts">
  // CutText: a line of text that may not fit its room, cut with the ellipsis flush against what stays
  // ("browser…", never "browser …"). At its end, or at its start (a path's tail, "…/docs/ai"), then
  // standing at its box's end or, with `align="start"`, at its start. `tip` makes the whole its
  // tooltip while it is cut; `pre` keeps its spaces. A text in a right-to-left script runs that way.
  import { defineMeta } from '@storybook/svelte-vite';
  import CutText from '../../../src/CutText.svelte';
  import type { CutTextProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const WIDTHS = [360, 200, 120, 48] as const;
  const NAME = 'Open the browser beside the chat and keep it there';
  /** A line of code, its indentation and its runs of spaces as typed. */
  const CODE_LINE = '    let   name = "atlas";  // the project';
  const PATH = 'C:/Users/<user>/workspace/atlas/apps/desktop/src/lib/components/chat/dock';

  type Args = CutTextProps & { width: number };

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/CutText',
    component: CutText,
    render: template,
    args: { text: NAME, at: 'end', tip: true, pre: false, width: 200 },
    argTypes: {
      text: { control: 'text' },
      at: { control: 'inline-radio', options: ['end', 'start'] },
      align: { control: 'inline-radio', options: [undefined, 'start'] },
      width: {
        control: { type: 'range', min: 24, max: 600, step: 4 },
        description: 'The room it has (the story’s).',
      },
      cut: { control: false },
    },
  });
</script>

{#snippet template({ width, ...args }: Args)}
  <div class="flex border border-dashed border-line text-label" style:width="{width}px">
    <CutText {...args} class="flex-1" />
  </div>
{/snippet}

<Story name="Playground" />

<!-- The same text in less and less room, cut at its end. -->
<Story name="At its end" asChild>
  <Rows>
    {#each WIDTHS as width (width)}
      <Row name="{width} px">
        <div class="flex border border-dashed border-line text-label" style:width="{width}px">
          <CutText text={NAME} tip class="flex-1" />
        </div>
      </Row>
    {/each}
    <Row name="fits">
      <div class="flex w-[360px] border border-dashed border-line text-label">
        <CutText text="Browser" tip />
      </div>
    </Row>
  </Rows>
</Story>

<!-- A path cut at its start, at the box's end; with `align="start"` it stands right after a name. -->
<Story name="At its start" asChild>
  <Rows>
    {#each WIDTHS as width (width)}
      <Row name="{width} px">
        <div class="flex border border-dashed border-line text-label" style:width="{width}px">
          <CutText text={PATH} at="start" tip class="mono flex-1" />
        </div>
      </Row>
    {/each}
    {#each [360, 200] as width (width)}
      <Row name="after a name, {width}">
        <div
          class="flex items-baseline gap-2 border border-dashed border-line text-label"
          style:width="{width}px"
        >
          <span class="shrink-0">Dock.svelte</span>
          <CutText text={PATH} at="start" align="start" tip class="flex-[1_1_0%] text-muted" />
        </div>
      </Row>
    {/each}
    <!-- With `room`: the box as wide as what it shows, cut to the room its owner measured, so what
         follows it stands right after its words (a worktree's folder after its parent's path). -->
    {#each [160, 90] as room (room)}
      <Row name="room {room}, then more">
        <div class="flex w-[360px] items-baseline gap-2 border border-dashed border-line text-label">
          <span class="shrink-0">Dock.svelte</span>
          <CutText text={PATH} at="start" align="start" {room} tip class="shrink text-muted" />
          <span class="shrink-0 text-faint">after it</span>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Its spaces kept (a line of code), a right-to-left script, emoji, fonts of other sizes. -->
<Story name="Spaces, scripts and fonts" asChild>
  <Rows>
    <Row name="pre">
      <div class="flex w-[200px] border border-dashed border-line">
        <CutText text={CODE_LINE} pre tip class="flex-1 font-mono text-code" />
      </div>
    </Row>
    <Row name="collapsed">
      <div class="flex w-[200px] border border-dashed border-line">
        <CutText text={CODE_LINE} tip class="flex-1 font-mono text-code" />
      </div>
    </Row>
    <Row name="right to left">
      <div class="flex w-[160px] border border-dashed border-line text-label">
        <CutText text="مرحبا بك في المشروع الجديد على الحاسوب" tip class="flex-1" />
      </div>
    </Row>
    <Row name="Cyrillic, CJK">
      <div class="flex w-[160px] border border-dashed border-line text-label">
        <CutText text="Открыть браузер рядом с чатом" tip class="flex-1" />
      </div>
      <div class="flex w-[120px] border border-dashed border-line text-label">
        <CutText text="在聊天旁边打开浏览器并保持" tip class="flex-1" />
      </div>
    </Row>
    <Row name="emoji">
      <div class="flex w-[140px] border border-dashed border-line text-label">
        <CutText text="Release 🚀 the winter one ❄️ and more" tip class="flex-1" />
      </div>
    </Row>
    <Row name="title, caption">
      <div class="flex w-[200px] border border-dashed border-line text-title">
        <CutText text={NAME} tip class="flex-1" />
      </div>
      <div class="flex w-[160px] border border-dashed border-line text-caption text-muted">
        <CutText text={NAME} tip class="flex-1" />
      </div>
    </Row>
  </Rows>
</Story>
