<script module lang="ts">
  // MarkPen: the round pencil at a mark's corner that changes it, in a page's head. On each kind of
  // mark (an AI account's circle, a browser profile's and a project's square); at rest, under the
  // pointer, pressed, the keys' focus, what it opened open, off.
  import { defineMeta } from '@storybook/svelte-vite';
  import { IDENTITY_COLORS, type MarkLook } from '../../../src/base/identity';
  import MarkOf from '../../../src/icon-editor/MarkOf.svelte';
  import MarkPen from '../../../src/MarkPen.svelte';
  import type { MarkPenProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const colour = (i: number): string => IDENTITY_COLORS[i]?.value ?? '#677181';
  const PROJECT: MarkLook = { glyph: 'initial', emoji: null, letters: null, color: colour(8) };
  const ACCOUNT: MarkLook = { glyph: 'briefcase', emoji: null, letters: null, color: colour(14) };
  const BROWSER: MarkLook = { glyph: 'flask', emoji: null, letters: null, color: colour(3) };
  const STATES = [
    { name: 'rest', props: {} },
    { name: 'hover', props: { 'data-force': 'hover' } },
    { name: 'pressed', props: { 'data-force': 'hover active' } },
    { name: 'focus', props: { 'data-force': 'focus-visible' } },
    { name: 'open', props: { open: true } },
    { name: 'off', props: { disabled: true } },
  ] as const satisfies readonly { name: string; props: Partial<MarkPenProps> & Record<string, unknown> }[];

  const { Story } = defineMeta({
    title: 'Kit/Fields/MarkPen',
    component: MarkPen,
    render: template,
    args: { label: 'Change the icon of atlas', open: false, disabled: false },
    argTypes: { open: { control: 'boolean' }, disabled: { control: 'boolean' }, ref: { control: false } },
  });
</script>

{#snippet template(args: MarkPenProps)}
  <span class="relative inline-grid">
    <MarkOf kind="project" look={PROJECT} name="atlas" made="AT" size={44} />
    <MarkPen {...args} />
  </span>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Open" args={{ open: true }} />

<!-- Its states, on a project's mark. -->
<Story name="States" asChild>
  <Rows>
    <Row name="states">
      {#each STATES as state (state.name)}
        <span class="grid justify-items-center gap-2">
          <span class="relative inline-grid">
            <MarkOf kind="project" look={PROJECT} name="atlas" made="AT" size={44} />
            <MarkPen label="Change the icon of atlas" {...state.props} />
          </span>
          <span class="text-caption text-muted">{state.name}</span>
        </span>
      {/each}
    </Row>
  </Rows>
</Story>

<!-- At the corner of each mark it changes. -->
<Story name="On each mark" asChild>
  <Rows>
    <Row name="account">
      <span class="relative inline-grid">
        <MarkOf kind="account" look={ACCOUNT} name="Work" made="W" size={44} />
        <MarkPen label="Change the icon of Work" />
      </span>
    </Row>
    <Row name="browser profile">
      <span class="relative inline-grid">
        <MarkOf kind="browser" look={BROWSER} name="Testing" made="T" size={44} />
        <MarkPen label="Change the icon of Testing" />
      </span>
    </Row>
    <Row name="project">
      <span class="relative inline-grid">
        <MarkOf kind="project" look={PROJECT} name="atlas" made="AT" size={44} />
        <MarkPen label="Change the icon of atlas" />
      </span>
    </Row>
  </Rows>
</Story>
