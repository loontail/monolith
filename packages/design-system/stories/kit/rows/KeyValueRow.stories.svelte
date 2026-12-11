<script module lang="ts">
  // KeyValueRow: a name and what it is, in a panel's card or a card of Settings (`density`). Its value
  // in each tone, mono, with controls after it, none at all, and both sides cut when they do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import CopyButton from '../../../src/CopyButton.svelte';
  import KeyValueRow from '../../../src/KeyValueRow.svelte';
  import type { KeyValueRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const TONES = ['fg', 'muted', 'attention', 'ok', 'error', 'info'] as const;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/KeyValueRow',
    component: KeyValueRow,
    render: template,
    args: { name: 'Branch', value: 'task/clamp-the-width', mono: true },
    argTypes: {
      tone: { control: 'select', options: TONES },
      density: { control: 'inline-radio', options: ['panel', 'settings'] },
    },
  });
</script>

{#snippet template(args: KeyValueRowProps)}
  <Card><KeyValueRow {...args} /></Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A panel's card, and the same rows in Settings. -->
<Story name="Densities" asChild>
  <Rows>
    {#each ['panel', 'settings'] as const as density (density)}
      <Row name={density}>
        <Card>
          <KeyValueRow {density} name="Model" value="Opus" />
          <KeyValueRow {density} name="Branch" value="task/clamp" mono />
          <KeyValueRow {density} name="Session" value="7f3a9c2e" mono>
            <CopyButton text="7f3a9c2e" label="Copy the session" />
          </KeyValueRow>
          <KeyValueRow {density} name="Nothing" />
        </Card>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- The value in each tone. -->
<Story name="Tones" asChild>
  <Card>
    {#each TONES as tone (tone)}
      <KeyValueRow name="Tone" value={tone} {tone} />
    {/each}
  </Card>
</Story>

<!-- Both sides cut with their ellipsis, whole in their tooltips; the name takes at most 60%. -->
<Story name="Long words" asChild>
  <Rows>
    <Row name="380 px">
      <Card>
        <KeyValueRow
          name="Working directory"
          value="C:\Users\<user>\code\projects\atlas\crates\runtime"
          mono
        />
        <KeyValueRow
          name="A name far longer than the room it has in the row"
          value="And a value that is long as well"
        />
      </Card>
    </Row>
    <Row name="220 px">
      <Card width={220}>
        <KeyValueRow name="Branch" value="task/clamp-the-width-of-the-panel" mono />
      </Card>
    </Row>
  </Rows>
</Story>
