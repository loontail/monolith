<script module lang="ts">
  // RadioGroup and Radio: one of a few choices, all in view. A group of `items` draws its own
  // radios; one with its own words takes `Radio` children. A choice may have a second line, an icon,
  // or be off with its reason; nothing may be chosen yet (the arrows choose). RadioItem is the
  // choice without a look that Radio, Segmented, Chips and the tiles are made of; RadioMark its ring.
  import { defineMeta } from '@storybook/svelte-vite';
  import { Bot, Eye } from '../../../src/icons';
  import Radio from '../../../src/Radio.svelte';
  import RadioGroup from '../../../src/RadioGroup.svelte';
  import RadioItem from '../../../src/RadioItem.svelte';
  import RadioMark from '../../../src/RadioMark.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/Radio',
    component: RadioGroup,
    args: {
      label: 'How to sign in',
      value: 'token',
      items: [
        { value: 'token', label: 'A token', detail: 'Pasted once, kept by the host' },
        { value: 'session', label: 'The session of the browser' },
        { value: 'basic', label: 'User and password', why: 'The host refuses it' },
      ],
    },
    argTypes: { items: { control: 'object' } },
  });
</script>

<Story name="Playground" />

<Story name="Nothing chosen yet" args={{ value: null }} />

<Story name="Own words" asChild>
  <RadioGroup label="Own words" value="b" onchange={() => undefined}>
    <Radio value="a">One</Radio>
    <Radio value="b" detail="The one most people take">Two</Radio>
    <Radio value="c" why="Not on this plan">Three</Radio>
  </RadioGroup>
</Story>

<Story name="States" asChild>
  <Rows>
    <Row name="focus">
      <RadioGroup
        label="Focus"
        value="a"
        onchange={() => undefined}
        items={[
          { value: 'a', label: 'Chosen' },
          { value: 'b', label: 'Focus', detail: 'A second line', icon: Eye },
        ]}
        data-force="focus-visible"
        data-force-on="[role='radio']:nth-child(2)"
      />
    </Row>
    <Row name="hover">
      <RadioGroup
        label="Hover"
        value="a"
        onchange={() => undefined}
        items={[
          { value: 'a', label: 'Chosen' },
          { value: 'b', label: 'Hover', icon: Bot },
        ]}
        data-force="hover"
        data-force-on="[role='radio']:nth-child(2)"
      />
    </Row>
    <Row name="disabled">
      <RadioGroup
        label="Off"
        disabled
        value="a"
        items={[
          { value: 'a', label: 'Chosen, off' },
          { value: 'b', label: 'Off' },
        ]}
      />
    </Row>
    <Row name="long">
      <div class="w-64">
        <RadioGroup
          label="Long"
          value="a"
          onchange={() => undefined}
          items={[
            {
              value: 'a',
              label: 'Plain words that are too long for one line of it',
              detail: 'And a second line that is long as well, so it wraps',
              icon: Eye,
            },
            { value: 'b', label: 'Short', icon: Bot },
          ]}
        />
      </div>
    </Row>
  </Rows>
</Story>

<!-- The parts: a choice without a look (here drawn with the ring), and the ring alone. -->
<Story name="RadioItem and RadioMark" asChild>
  <Rows>
    <Row name="RadioMark">
      <RadioMark checked />
      <RadioMark checked={false} />
    </Row>
    <Row name="RadioItem">
      <RadioGroup label="Parts" value="x" onchange={() => undefined} class="flex gap-4">
        {#each ['x', 'y'] as value (value)}
          <RadioItem {value} class="flex items-center gap-2 text-label">
            {#snippet children({ checked })}<RadioMark {checked} /> Choice {value}{/snippet}
          </RadioItem>
        {/each}
      </RadioGroup>
    </Row>
  </Rows>
</Story>
