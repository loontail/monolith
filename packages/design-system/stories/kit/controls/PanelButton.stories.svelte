<script module lang="ts">
  // PanelButton: a toggle of a panel of the right column, on the frame (Agents, Changes, Files,
  // Context); on while its panel shows; a mark says an agent works, needs you or failed.
  import { defineMeta } from '@storybook/svelte-vite';
  import { PanelAgents, PanelChanges, PanelContext, PanelFiles } from '../../../src/icons';
  import PanelButton from '../../../src/PanelButton.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/PanelButton',
    component: PanelButton,
    parameters: { frame: 'frame' },
    args: { label: 'Agents', icon: PanelAgents, on: false, mark: null, onclick: () => undefined },
    argTypes: {
      mark: { control: 'select', options: [null, 'working', 'needsYou', 'failed'] },
      icon: { control: false },
      onclick: { control: false },
    },
  });
</script>

<Story name="Playground" />

<Story name="Marks" asChild>
  <span class="flex items-center gap-0.5">
    <PanelButton label="Agents" icon={PanelAgents} mark="working" on={false} onclick={() => undefined} />
    <PanelButton label="Changes" icon={PanelChanges} on onclick={() => undefined} />
    <PanelButton label="Files" icon={PanelFiles} on={false} onclick={() => undefined} />
    <PanelButton label="Context" icon={PanelContext} mark="needsYou" on={false} onclick={() => undefined} />
    <PanelButton label="Context" icon={PanelContext} mark="failed" on onclick={() => undefined} />
  </span>
</Story>

<Story name="States" asChild>
  <Rows>
    {#each [false, true] as on (on)}
      <Row name={on ? 'on' : 'off'}>
        <PanelButton label="Files" icon={PanelFiles} {on} onclick={() => undefined} />
        {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
          <PanelButton label="Files" icon={PanelFiles} {on} onclick={() => undefined} data-force={force} />
        {/each}
        <PanelButton label="Files" icon={PanelFiles} {on} onclick={() => undefined} disabled />
      </Row>
    {/each}
  </Rows>
</Story>
