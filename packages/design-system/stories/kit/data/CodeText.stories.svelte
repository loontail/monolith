<script module lang="ts">
  // CodeText: code inside a sentence, on a faint ground of its own; a long one breaks where it must
  // and its ground follows it onto the next line.
  import { defineMeta } from '@storybook/svelte-vite';
  import CodeText from '../../../src/CodeText.svelte';
  import type { CodeTextProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = Omit<CodeTextProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/CodeText',
    component: CodeText,
    render: template,
    args: { label: 'cargo test -p monolith-git' },
    argTypes: { label: { control: 'text', description: 'The code (the `children` snippet).' } },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <p class="max-w-[480px] text-base">Run <CodeText {...args}>{label}</CodeText> before you commit.</p>
{/snippet}

<Story name="Playground" />

<Story name="In a sentence" asChild>
  <Rows>
    <Row name="body">
      <p class="text-base">Set <CodeText>TERM_PROGRAM</CodeText> to see it.</p>
    </Row>
    <Row name="label">
      <p class="text-label text-muted">The hook in <CodeText>.claude/settings.json</CodeText> runs first.</p>
    </Row>
  </Rows>
</Story>

<!-- Code longer than its line: it breaks, and its ground is drawn on each line. -->
<Story name="Long code" asChild>
  <Rows>
    {#each [480, 260] as width (width)}
      <Row name="{width} px">
        <p class="text-base" style:width="{width}px">
          The command <CodeText>
            node scripts/clean-env.mjs --profile-id sandbox --working-directory
            scratch/a-very-long-folder-name
          </CodeText> starts it.
        </p>
      </Row>
    {/each}
  </Rows>
</Story>
