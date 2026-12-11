<script module lang="ts">
  // MasterRow: a thing of a list whose page stands beside it (accounts, Git profiles, projects), the
  // row that adds another, and the same rows in the menu that opens where the page is too narrow for
  // both (`menu`). What stands before its words (an icon, a snippet), its second line, its mark, its
  // tones, its states (under the pointer, pressed, the keys' focus, chosen, off with a reason,
  // running), and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import { Folder, GitBranch, User } from '../../../src/icons';
  import MasterRow from '../../../src/MasterRow.svelte';
  import type { MarkState, MasterRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const TONES = ['fg', 'muted', 'faint', 'error'] as const;
  const keep = () => undefined;
  const ACCOUNTS = [
    { label: 'Work', detail: 'Team · you@work', color: AVATAR_COLORS[1], mark: 'none' as MarkState },
    { label: 'Personal', detail: 'Pro · you@home', color: AVATAR_COLORS[2], mark: 'needsYou' as MarkState },
    { label: 'Old', detail: 'Signed out', color: AVATAR_COLORS[4], mark: 'off' as MarkState },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/MasterRow',
    component: MasterRow,
    render: template,
    args: { label: 'Work', detail: 'Team · you@work', icon: User, selected: false, onclick: keep },
    argTypes: {
      tone: { control: 'inline-radio', options: TONES },
      mark: { control: 'select', options: [undefined, 'working', 'needsYou', 'failed', 'off', 'none'] },
      selected: { control: 'select', options: [undefined, false, true] },
      why: { control: 'text' },
      icon: { control: false },
      leading: { control: false },
      trailing: { control: false },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: MasterRowProps)}
  <div class="w-64"><MasterRow {...args} /></div>
{/snippet}

{#snippet avatar(letter: string, color: string, size: 16 | 20 | 24)}
  <AccountAvatar {letter} {color} {size} />
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A list of accounts beside its page, the row that adds at its foot. -->
<Story name="List" asChild>
  <div class="grid w-64 gap-px">
    {#each ACCOUNTS as account, i (account.label)}
      <MasterRow
        label={account.label}
        detail={account.detail}
        mark={account.mark}
        selected={i === 0}
        onclick={keep}
      >
        {#snippet leading()}{@render avatar(account.label[0] ?? '', account.color, 20)}{/snippet}
      </MasterRow>
    {/each}
    <MasterRow add label="Add an account" onclick={keep} />
  </div>
</Story>

<!-- The same list in the menu that opens over a page too narrow for both. -->
<Story name="Menu" asChild>
  <div class="grid w-64 rounded-lg p-1 shadow-pop frost" role="menu" aria-label="Accounts">
    {#each ACCOUNTS as account, i (account.label)}
      <MasterRow menu label={account.label} detail={account.detail} selected={i === 0} onclick={keep}>
        {#snippet leading()}{@render avatar(account.label[0] ?? '', account.color, 16)}{/snippet}
      </MasterRow>
    {/each}
    <MasterRow menu add line label="Add an account" onclick={keep} />
  </div>
</Story>

<!-- Each state, in the list and in the menu. -->
<Story name="States" asChild>
  <Rows>
    <Row name="list">
      <div class="grid w-64 gap-px">
        <MasterRow icon={Folder} label="Rest" detail="~/code/atlas" selected={false} onclick={keep} />
        <MasterRow
          icon={Folder}
          label="Hover"
          detail="~/code/atlas"
          selected={false}
          onclick={keep}
          data-force="hover"
        />
        <MasterRow
          icon={Folder}
          label="Pressed"
          detail="~/code/atlas"
          selected={false}
          onclick={keep}
          data-force="hover active"
        />
        <MasterRow
          icon={Folder}
          label="Keys' focus"
          detail="~/code/atlas"
          selected={false}
          onclick={keep}
          data-force="focus-visible"
        />
        <MasterRow icon={Folder} label="Chosen" detail="~/code/atlas" selected onclick={keep} />
        <MasterRow icon={Folder} label="Off with a reason" detail="Moved" why="Not found" onclick={keep} />
        <MasterRow icon={Folder} label="Running" detail="Signing in" busy onclick={keep} />
        <MasterRow add label="Adding" busy onclick={keep} />
        <MasterRow add label="Add, hover" onclick={keep} data-force="hover" />
      </div>
    </Row>
    <Row name="menu">
      <div class="grid w-64 rounded-lg p-1 shadow-pop frost" role="menu" aria-label="States">
        <MasterRow menu icon={GitBranch} label="Rest" onclick={keep} />
        <MasterRow menu icon={GitBranch} label="Hover" onclick={keep} data-force="hover" />
        <MasterRow menu icon={GitBranch} label="Keys" onclick={keep} data-force="focus-visible" />
        <MasterRow menu icon={GitBranch} label="Chosen" selected onclick={keep} />
        <MasterRow menu icon={GitBranch} label="Quiet" tone="faint" onclick={keep} />
        <MasterRow menu add label="Add, hover" onclick={keep} data-force="hover" />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Its tones, its marks, an icon's size and the room before the plus (`lead`). -->
<Story name="Tones and marks" asChild>
  <Rows>
    <Row name="tones">
      <div class="grid w-64 gap-px">
        {#each TONES as tone (tone)}
          <MasterRow icon={User} label="Tone {tone}" detail="Second line" {tone} onclick={keep} />
        {/each}
      </div>
    </Row>
    <Row name="marks">
      <div class="grid w-64 gap-px">
        {#each ['working', 'needsYou', 'result', 'failed', 'stopped', 'off'] as const as mark (mark)}
          <MasterRow icon={User} label="Mark {mark}" {mark} onclick={keep} />
        {/each}
      </div>
    </Row>
    <Row name="lead 24">
      <div class="grid w-64 gap-px">
        <MasterRow label="Avatar of 24" onclick={keep}>
          {#snippet leading()}{@render avatar('A', AVATAR_COLORS[3] ?? '', 24)}{/snippet}
        </MasterRow>
        <MasterRow add lead={24} label="Add a profile" onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Words that do not fit, each line cut at its end. -->
<Story name="Long words" asChild>
  <div class="grid w-48 gap-px">
    <MasterRow
      icon={Folder}
      label="A project with a very long name indeed"
      detail="~/code/a/deep/folder/of/projects/atlas"
      selected
      mark="needsYou"
      onclick={keep}
    />
    <MasterRow add label="Add another project to the list" onclick={keep} />
  </div>
</Story>
