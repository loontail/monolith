<script module lang="ts">
  // LogRow: one line of a log: when, what kind, and what happened, which alone takes the tone. Each
  // tone, a snippet for what happened, and long words that wrap where a kind is cut.
  import { defineMeta } from '@storybook/svelte-vite';
  import LogRow from '../../../src/LogRow.svelte';
  import type { LogRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const TONES = ['fg', 'muted', 'attention', 'ok', 'error', 'info'] as const;

  /** The story's own args: the props, what happened as words. */
  type Args = Omit<LogRowProps, 'text'> & { text: string };

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/LogRow',
    component: LogRow,
    render: template,
    args: { time: '14:02:11', kind: 'server', text: 'Connected to the language server', tone: 'fg' },
    argTypes: { tone: { control: 'select', options: TONES }, text: { control: 'text' } },
  });
</script>

{#snippet template(args: Args)}
  <Card width={460}><LogRow {...args} /></Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A log as a panel shows it. -->
<Story name="A log" asChild>
  <Card width={460}>
    <LogRow time="14:02:11" kind="server" text="Starting rust-analyzer" tone="muted" />
    <LogRow time="14:02:12" kind="server" text="Connected" tone="ok" />
    <LogRow time="14:02:40" kind="index" text="Indexing 1,204 files" />
    <LogRow time="14:03:02" kind="warn" text="Cargo.lock changed while indexing" tone="attention" />
    <LogRow time="14:03:05" kind="error" text="The server stopped (exit code 101)" tone="error" />
    <LogRow time="14:03:06" kind="info" text="Restarting in 5 s" tone="info" />
  </Card>
</Story>

<!-- What happened as a snippet: words and code together. -->
<Story name="Snippet" asChild>
  <Card width={460}>
    <LogRow time="14:05:00" kind="hook">
      {#snippet text()}Ran <span class="mono">pre-commit</span> in
        <span class="text-muted">0.8 s</span>{/snippet}
    </LogRow>
  </Card>
</Story>

<!-- What happened wraps anywhere; a long kind is cut. -->
<Story name="Long words" asChild>
  <Rows>
    <Row name="460 px">
      <Card width={460}>
        <LogRow
          time="14:03:05"
          kind="language-server"
          tone="error"
          text="C:\Users\<user>\code\projects\atlas\crates\runtime\src\session.rs:42:13: expected one of `,`, `.`, `?`, `}`, or an operator, found `let`"
        />
      </Card>
    </Row>
    <Row name="240 px">
      <Card width={240}>
        <LogRow time="14:03:05" kind="server" text="The server stopped and is restarting" />
      </Card>
    </Row>
  </Rows>
</Story>
