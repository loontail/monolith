<script module lang="ts">
  // ChipButton: a small button with words among chips (a file's Edit, Blame), with an optional icon
  // after its words.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChipButton from '../../../src/ChipButton.svelte';
  import { ChevronDown, ExternalLink } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/ChipButton',
    component: ChipButton,
    args: { label: 'Edit' },
    argTypes: { trailing: { control: false } },
  });
</script>

<Story name="Playground" />

<Story name="With an icon after" args={{ label: 'Open on the host', trailing: ExternalLink }} />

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
    <Row name="long">
      <span class="w-32"><ChipButton label="Compare with the branch it came from" /></span>
    </Row>
  </Rows>
</Story>
