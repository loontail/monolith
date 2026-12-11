<script module lang="ts">
  // Switch: a setting that is on or off at once. Its states; off with a reason; saving (busy); a
  // parent that refuses the change keeps it where it was. SwitchMark is the same look drawn at the
  // end of a menu's row, whose row is the control (`held`: picked, but it cannot be on here).
  import { defineMeta } from '@storybook/svelte-vite';
  import Switch from '../../../src/Switch.svelte';
  import SwitchMark from '../../../src/SwitchMark.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/Switch',
    component: Switch,
    args: { label: 'Save automatically', checked: true },
    argTypes: { why: { control: 'text' }, ref: { control: false } },
  });
</script>

<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    {#each [true, false] as checked (checked)}
      <Row name={checked ? 'on' : 'off'}>
        <Switch label="Rest" {checked} />
        <Switch label="Hover" {checked} data-force="hover" />
        <Switch label="Focus" {checked} data-force="focus-visible" />
        <Switch label="Disabled" {checked} disabled />
        <Switch label="Reason" {checked} why="Set by your organization" />
        <Switch label="Saving" {checked} busy />
      </Row>
    {/each}
  </Rows>
</Story>

<Story
  name="Off with a reason"
  args={{ label: 'Bypass permissions', checked: false, why: 'Your organization does not allow it' }}
/>

<!-- The change is the parent's to take: this one refuses it, so the switch stays. -->
<Story name="Refused" args={{ label: 'Refused', checked: false, onchange: () => undefined }} />

<Story name="SwitchMark" asChild>
  <Rows>
    <Row name="on, off, held">
      <SwitchMark on />
      <SwitchMark on={false} />
      <SwitchMark on={false} held />
    </Row>
  </Rows>
</Story>
