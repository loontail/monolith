<script module lang="ts">
  // CutParts: a line of text in parts that look apart (the words a search found, marked; a faint
  // lead), cut at its end as CutText cuts one text, each part keeping its look on both sides of the
  // cut. A part may have its own colour, ground, corners or weight, never its own size. `pre` keeps
  // its spaces; `tip` makes the whole its tooltip while it is cut.
  import { defineMeta } from '@storybook/svelte-vite';
  import CutParts from '../../../src/CutParts.svelte';
  import type { CutPartsProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = CutPartsProps & { width: number };

  /** A file's name as Find in files gives it, the letters typed in bold. */
  const FOUND: CutPartsProps['parts'] = [
    { text: 'Chat', class: 'font-semibold text-fg' },
    { text: 'View', class: 'text-muted' },
    { text: 'Dock', class: 'font-semibold text-fg' },
    { text: 'Harness.svelte', class: 'text-muted' },
  ];
  /** A line of code with what a search found marked, after a faint lead. */
  const LINE: CutPartsProps['parts'] = [
    { text: '…', class: 'text-faint' },
    { text: '    const ' },
    { text: 'session', mark: true, class: 'rounded-xs bg-find text-fg' },
    { text: ' = await openSession(project, { resume: true, account: work });' },
  ];
  /** The same line as a replace shows it: what goes struck through, what comes after it. */
  const REPLACED: CutPartsProps['parts'] = [
    { text: '    const ' },
    { text: 'session', class: 'rounded-xs bg-diff-del text-fg line-through' },
    { text: 'chat', class: 'rounded-xs bg-diff-add text-fg' },
    { text: ' = await openSession(project, { resume: true, account: work });' },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/CutParts',
    component: CutParts,
    render: template,
    args: { parts: LINE, pre: true, tip: true, width: 260 },
    argTypes: {
      parts: { control: 'object' },
      width: {
        control: { type: 'range', min: 24, max: 600, step: 4 },
        description: 'The room it has (the story’s).',
      },
      cut: { control: false },
    },
  });
</script>

{#snippet template({ width, ...args }: Args)}
  <div class="flex border border-dashed border-line font-mono text-code" style:width="{width}px">
    <CutParts {...args} class="flex-1" />
  </div>
{/snippet}

<Story name="Playground" />

<!-- A name whose letters a search found, in less and less room. -->
<Story name="Found letters" asChild>
  <Rows>
    {#each [360, 180, 120, 60] as width (width)}
      <Row name="{width} px">
        <div class="flex border border-dashed border-line text-label" style:width="{width}px">
          <CutParts parts={FOUND} tip class="flex-1" />
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- A line of code, its spaces kept and the found word marked; cut before, inside and after it. -->
<Story name="A marked line" asChild>
  <Rows>
    {#each [560, 200, 120, 80] as width (width)}
      <Row name="{width} px">
        <div class="flex border border-dashed border-line font-mono text-code" style:width="{width}px">
          <CutParts parts={LINE} pre tip class="flex-1" />
        </div>
      </Row>
    {/each}
    <Row name="the one shown">
      <div class="flex w-[300px] border border-dashed border-line font-mono text-code">
        <CutParts
          parts={LINE.map((part) =>
            part.mark ? { ...part, class: 'rounded-xs bg-find-current text-fg' } : part,
          )}
          pre
          tip
          class="flex-1"
        />
      </div>
    </Row>
    <Row name="replaced">
      <div class="flex w-[300px] border border-dashed border-line font-mono text-code">
        <CutParts parts={REPLACED} pre tip class="flex-1" />
      </div>
    </Row>
    <Row name="not pre">
      <div class="flex w-[200px] border border-dashed border-line font-mono text-code">
        <CutParts parts={LINE} tip class="flex-1" />
      </div>
    </Row>
  </Rows>
</Story>
