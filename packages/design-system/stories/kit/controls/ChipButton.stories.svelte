<script module lang="ts">
  // ChipButton: a small button with words among chips (a file's Edit, Blame), with an optional icon
  // after its words. A filter that is set (Find's "Kim", "7 days") is one `on`, its icon before its
  // words, and may end in a × that takes it out (`clear`): two presses in one pill, the pointer
  // lighting each alone.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChipButton from '../../../src/ChipButton.svelte';
  import { Calendar, ChevronDown, ExternalLink, ListFilter, User } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const clear = { label: 'Take it out', onclick: () => {} };

  const { Story } = defineMeta({
    title: 'Kit/Controls/ChipButton',
    component: ChipButton,
    args: { label: 'Edit', on: false },
    argTypes: {
      on: { control: 'boolean' },
      icon: { control: false },
      trailing: { control: false },
      clear: { control: false },
    },
  });
</script>

<Story name="Playground" />

<Story name="With an icon after" args={{ label: 'Open on the host', trailing: ExternalLink }} />

<Story name="A filter that is set" args={{ label: 'Kim', icon: User, on: true, clear }} />

<Story name="States" asChild>
  <Rows>
    <Row name="states">
      <ChipButton label="Rest" />
      <ChipButton label="Hover" data-force="hover" />
      <ChipButton label="Pressed" data-force="hover active" />
      <ChipButton label="Focus" data-force="focus-visible" />
      <ChipButton label="Open" aria-expanded="true" trailing={ChevronDown} />
      <ChipButton label="Disabled" disabled />
    </Row>
    <Row name="on">
      <ChipButton label="On" on />
      <ChipButton label="Hover" on data-force="hover" />
      <ChipButton label="3" icon={ListFilter} on />
      <ChipButton label="" icon={ListFilter} aria-label="Filters" />
    </Row>
    <Row name="icon">
      <ChipButton label="Author" icon={User} trailing={ChevronDown} />
      <ChipButton label="Date" icon={Calendar} trailing={ChevronDown} aria-expanded="true" />
    </Row>
    <Row name="clear">
      <ChipButton label="Kim" icon={User} on {clear} />
      <ChipButton label="7 days" icon={Calendar} on {clear} />
      <span data-force-on="[data-chip-frame] > button:first-child" data-force="hover">
        <ChipButton label="Words hovered" icon={User} on {clear} />
      </span>
      <span data-force-on="[data-chip-frame] > button:last-child" data-force="hover">
        <ChipButton label="× hovered" icon={User} on {clear} />
      </span>
      <span data-force-on="[data-chip-frame] > button:first-child" data-force="focus-visible">
        <ChipButton label="Focus" icon={User} on {clear} />
      </span>
      <ChipButton label="Its menu open" icon={User} on {clear} aria-expanded="true" />
    </Row>
    <Row name="long">
      <span class="w-32"><ChipButton label="Compare with the branch it came from" /></span>
    </Row>
    <Row name="long, set">
      <span class="flex w-40 min-w-0">
        <ChipButton label="Kim Lindqvist-Hernández, Sam +3" icon={User} on {clear} class="min-w-0" />
      </span>
    </Row>
  </Rows>
</Story>
