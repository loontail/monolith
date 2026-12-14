<script module lang="ts">
  // PageRow: a row of a card that opens a page of its own (the Context panel's home): its icon in a
  // tile, its name over a muted line, a meter where the page is about how full something is, a figure
  // or a mark at its end, then a chevron. Each tone of figure and meter, its states (under the
  // pointer, pressed, the keys' focus, off with a reason, running) and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import { Blocks, Brain, FileText, Plug, Server } from '../../../src/icons';
  import PageRow from '../../../src/PageRow.svelte';
  import type { PageRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const TONES = ['muted', 'fg', 'attention', 'ok', 'error', 'info'] as const;
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/PageRow',
    component: PageRow,
    render: template,
    args: {
      icon: Brain,
      label: 'Context window',
      detail: '42.1k of 200k tokens',
      meter: { value: 21 },
      value: '21%',
      onclick: keep,
    },
    argTypes: {
      valueTone: { control: 'select', options: TONES },
      mark: { control: 'select', options: [undefined, 'working', 'needsYou', 'failed', 'done', 'none'] },
      meter: { control: 'object' },
      why: { control: 'text' },
      icon: { control: false },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: PageRowProps)}
  <Card><PageRow {...args} /></Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- The Context panel's home: pages with a meter, a figure, a mark, nothing at their end. -->
<Story name="Home" asChild>
  <Card>
    <PageRow
      icon={Brain}
      label="Context window"
      detail="42.1k of 200k tokens"
      meter={{ value: 21 }}
      value="21%"
      onclick={keep}
    />
    <PageRow
      icon={FileText}
      label="Memory files"
      detail="CLAUDE.md and 3 more"
      meter={{ value: 86, tone: 'attention' }}
      value="86%"
      valueTone="attention"
      onclick={keep}
    />
    <PageRow icon={Server} label="Servers" detail="4 connected, 1 failed" mark="failed" onclick={keep} />
    <PageRow icon={Plug} label="Plugins" detail="issue-kit, review" value="2" onclick={keep} />
    <PageRow icon={Blocks} label="Skills" onclick={keep} />
  </Card>
</Story>

<!-- The figure in each tone. -->
<Story name="Figures" asChild>
  <Card>
    {#each TONES as tone (tone)}
      <PageRow
        icon={Server}
        label="Figure in {tone}"
        detail="What the page holds"
        value="3 problems"
        valueTone={tone}
        onclick={keep}
      />
    {/each}
  </Card>
</Story>

<!-- Each state, the pointer's and the keys' forced. -->
<Story name="States" asChild>
  <Card>
    <PageRow icon={Brain} label="Rest" detail="Second line" value="21%" onclick={keep} />
    <PageRow icon={Brain} label="Hover" detail="Second line" value="21%" onclick={keep} data-force="hover" />
    <PageRow
      icon={Brain}
      label="Pressed"
      detail="Second line"
      value="21%"
      onclick={keep}
      data-force="hover active"
    />
    <PageRow
      icon={Brain}
      label="Keys' focus"
      detail="Second line"
      value="21%"
      onclick={keep}
      data-force="focus-visible"
    />
    <PageRow icon={Brain} label="Off" detail="Second line" disabled onclick={keep} />
    <PageRow
      icon={Brain}
      label="Off with a reason"
      detail="Second line"
      why="Not in this chat"
      onclick={keep}
    />
    <PageRow icon={Brain} label="Running" detail="Reading the files" busy mark="working" onclick={keep} />
  </Card>
</Story>

<!-- Words that do not fit; a narrow card. -->
<Story name="Long words" asChild>
  <Rows>
    <Row name="380 px">
      <Card>
        <PageRow
          icon={FileText}
          label="Memory files of this project and of every folder above it"
          detail="CLAUDE.md, docs/CLAUDE.md, crates/runtime/CLAUDE.md and 14 more"
          meter={{ value: 64 }}
          value="1,204,233 tokens"
          onclick={keep}
        />
      </Card>
    </Row>
    <Row name="240 px">
      <Card width={240}>
        <PageRow
          icon={Brain}
          label="Context window"
          detail="42.1k of 200k tokens"
          meter={{ value: 21 }}
          value="21%"
          onclick={keep}
        />
      </Card>
    </Row>
  </Rows>
</Story>
