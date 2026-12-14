<script module lang="ts">
  // SettingRow: a label and its control, as Settings has them. Its controls at its end (a switch, a
  // button, a value), a second line where the control needs it or to say why it was not saved, a
  // tooltip of more, its tones (an error that wraps, struck), a path that gives way at its start,
  // an icon or a snippet before it, a row that opens (under the pointer, pressed, the keys' focus),
  // off and off with a reason, and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { ChevronRight, Folder, Moon } from '../../../src/icons';
  import SettingRow from '../../../src/SettingRow.svelte';
  import Switch from '../../../src/Switch.svelte';
  import type { SettingRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const TONES = ['fg', 'muted', 'faint', 'attention', 'ok', 'error', 'info'] as const;
  const keep = () => undefined;
  /** A tooltip of two lines. */
  const TWO_LINES = 'It says more here.\nOn two lines.';

  /** The story's own args: the props, and whether a switch ends the row. */
  type Args = Omit<SettingRowProps, 'children'> & { control: 'switch' | 'button' | 'none' };

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/SettingRow',
    component: SettingRow,
    render: template,
    args: { label: 'Open links in the browser pane', control: 'switch' },
    argTypes: {
      control: { control: 'inline-radio', options: ['switch', 'button', 'none'] },
      tone: { control: 'select', options: TONES },
      detailTone: { control: 'select', options: TONES.filter((t) => t !== 'faint') },
      detail: { control: 'text' },
      tip: { control: 'text' },
      value: { control: 'text' },
      why: { control: 'text' },
      icon: { control: false },
      leading: { control: false },
      onclick: { control: false },
    },
  });
</script>

{#snippet template({ control, ...args }: Args)}
  <Card width={460}>
    <SettingRow {...args}>
      {#if control === 'switch'}<Switch checked onchange={keep} />{:else if control === 'button'}<Button
          size="sm"
        >
          Change
        </Button>{/if}
    </SettingRow>
  </Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A card of Settings: switches, a button, a value, a second line, a row that opens a page. -->
<Story name="A card" asChild>
  <Card width={460}>
    <SettingRow label="Open links in the browser pane"><Switch checked onchange={keep} /></SettingRow>
    <SettingRow label="Restore tabs at start" detail="The tabs of every project, as you left them">
      <Switch checked={false} onchange={keep} />
    </SettingRow>
    <SettingRow label="Shell" value="PowerShell 7"><Button size="sm">Change</Button></SettingRow>
    <SettingRow label="Theme" icon={Moon} value="Dusk" onclick={keep} />
    <SettingRow label="Keyboard" onclick={keep}><ChevronRight size={14} class="text-faint" /></SettingRow>
  </Card>
</Story>

<!-- A row that opens: each state. A row with controls is not pressed. -->
<Story name="States" asChild>
  <Card width={460}>
    <SettingRow label="Rest" value="Dusk" onclick={keep} />
    <SettingRow label="Hover" value="Dusk" onclick={keep} data-force="hover" />
    <SettingRow label="Pressed" value="Dusk" onclick={keep} data-force="hover active" />
    <SettingRow label="Keys' focus" value="Dusk" onclick={keep} data-force="focus-visible" />
    <SettingRow label="Off with a reason" value="Dusk" why="Set by your organization" onclick={keep} />
    <SettingRow label="Off, with its control" disabled>
      <Switch checked disabled onchange={keep} />
    </SettingRow>
  </Card>
</Story>

<!-- The second line in each tone; one that says why it was not saved is read out (`alert`). -->
<Story name="Second line" asChild>
  <Card width={460}>
    {#each TONES.filter((t) => t !== 'faint') as tone (tone)}
      <SettingRow label="Detail in {tone}" detail="What the control does, said in {tone}" detailTone={tone}>
        <Switch checked onchange={keep} />
      </SettingRow>
    {/each}
    <SettingRow label="Tight lines" detail="git@github.com · ~/.ssh/id_ed25519" tight />
  </Card>
</Story>

<!-- Its name: in each tone, an error that wraps, struck, mono, a path, a tooltip of more; before it an
     icon or a snippet. -->
<Story name="Names" asChild>
  <Rows>
    <Row name="tones">
      <Card width={460}>
        {#each TONES.filter((t) => t !== 'error') as tone (tone)}
          <SettingRow label="Name in {tone}" {tone} />
        {/each}
        <SettingRow
          tone="error"
          label="C:\Users\<user>\code\a-folder-that-was-removed-while-the-app-was-closed could not be read"
        />
      </Card>
    </Row>
    <Row name="struck, mono, path">
      <Card width={460}>
        <SettingRow label="OLD_TOKEN_NAME" struck mono />
        <SettingRow label="RUST_LOG" mono value="debug" />
        <SettingRow label="C:\Users\<user>\code\projects\atlas\docs\ai\notes" path icon={Folder} />
      </Card>
    </Row>
    <Row name="tip, leading">
      <Card width={460}>
        <SettingRow label="Hover for more" tip={TWO_LINES} />
        <SettingRow label="Own leading">
          {#snippet leading()}<span class="size-4 rounded-full bg-ok-fill"></span>{/snippet}
        </SettingRow>
      </Card>
    </Row>
  </Rows>
</Story>

<!-- Narrow: the name cut at its end (a path at its start), the value giving way. -->
<Story name="Narrow" asChild>
  <Card width={260}>
    <SettingRow label="Open links in the browser pane of the window">
      <Switch checked onchange={keep} />
    </SettingRow>
    <SettingRow label="C:\Users\<user>\code\projects\atlas" path value="Worktree" />
    <SettingRow label="Shell" value="PowerShell 7.5.1 (x64)"><Button size="sm">Change</Button></SettingRow>
  </Card>
</Story>
