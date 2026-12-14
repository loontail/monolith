<script module lang="ts">
  // NavRow: a place to go to, as the side bar and the settings menu have them. What stands before its
  // words (an icon, a mark, a snippet), what ends it (a count, a snippet), its keys in its tooltip,
  // its tones, an indent, and its states: under the pointer, pressed, the keys' focus, chosen, off
  // with a reason; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import { CircleAlert, Inbox, MessageSquarePlus, Plus, Search, Settings } from '../../../src/icons';
  import NavRow from '../../../src/NavRow.svelte';
  import type { NavRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const TONES = ['fg', 'muted', 'faint', 'error'] as const;
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/NavRow',
    component: NavRow,
    render: template,
    parameters: { frame: 'frame' },
    args: { label: 'Inbox', icon: Inbox, count: 3, keys: 'Ctrl I', selected: false, onclick: keep },
    argTypes: {
      tone: { control: 'inline-radio', options: TONES },
      corner: { control: 'select', options: [undefined, 'nested'] },
      selected: { control: 'select', options: [undefined, false, true] },
      why: { control: 'text' },
      keys: { control: 'text' },
      icon: { control: false },
      leading: { control: false },
      trailing: { control: false },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: NavRowProps)}
  <div class="w-60"><NavRow {...args} /></div>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- The side bar's places: one that can be chosen (it says so, false too), ones that only act. -->
<Story name="Side bar" asChild>
  <div class="grid w-60 gap-px">
    <NavRow icon={MessageSquarePlus} label="New chat" keys="Ctrl N" selected={false} onclick={keep} />
    <NavRow icon={Search} label="Search" keys="Ctrl K" onclick={keep} />
    <NavRow icon={Inbox} label="Inbox" count={12} selected onclick={keep} />
    <NavRow icon={Plus} label="Add project" onclick={keep} />
    <NavRow icon={Settings} label="Settings" onclick={keep} />
  </div>
</Story>

<!-- Each state, at rest and chosen. -->
<Story name="States" asChild>
  <Rows>
    {#each [false, true] as selected (selected)}
      <Row name={selected ? 'chosen' : 'not chosen'}>
        <div class="grid w-60 gap-px">
          <NavRow icon={Inbox} label="Rest" {selected} onclick={keep} />
          <NavRow icon={Inbox} label="Hover" {selected} onclick={keep} data-force="hover" />
          <NavRow icon={Inbox} label="Pressed" {selected} onclick={keep} data-force="hover active" />
          <NavRow icon={Inbox} label="Keys' focus" {selected} onclick={keep} data-force="focus-visible" />
          <NavRow icon={Inbox} label="Off with a reason" {selected} why="Not now" onclick={keep} />
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- What stands before the words, and after them. -->
<Story name="Marks, snippets, counts" asChild>
  <Rows>
    <Row name="marks">
      <div class="grid w-60 gap-px">
        <NavRow mark="working" label="Fix the clamp" onclick={keep} />
        <NavRow mark="needsYou" label="Rename the store" onclick={keep} />
        <NavRow mark="result" label="Read the logs" onclick={keep} />
        <NavRow mark="failed" label="Release notes" onclick={keep} />
      </div>
    </Row>
    <Row name="leading">
      <div class="grid w-60 gap-px">
        <NavRow label="Work" onclick={keep}>
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={16} />{/snippet}
        </NavRow>
      </div>
    </Row>
    <Row name="trailing">
      <div class="grid w-60 gap-px">
        <NavRow icon={Inbox} label="Inbox" onclick={keep}>
          {#snippet trailing()}<span class="text-label text-faint">new</span>{/snippet}
        </NavRow>
      </div>
    </Row>
    <Row name="counts">
      <div class="grid w-60 gap-px">
        <NavRow icon={Inbox} label="One" count={1} onclick={keep} />
        <NavRow icon={Inbox} label="Many" count={128} onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Its tones, an indent, a nested corner, the settings menu's 15 px icons. -->
<Story name="Tones and indent" asChild>
  <Rows>
    <Row name="tones">
      <div class="grid w-60 gap-px">
        {#each TONES as tone (tone)}
          <NavRow icon={tone === 'error' ? CircleAlert : Inbox} label="Tone {tone}" {tone} onclick={keep} />
        {/each}
      </div>
    </Row>
    <Row name="indent">
      <div class="grid w-60 gap-px">
        <NavRow icon={Settings} label="General" onclick={keep} />
        <NavRow label="Appearance" indent={34} onclick={keep} />
        <NavRow label="Keyboard" indent={34} selected onclick={keep} />
      </div>
    </Row>
    <Row name="nested, 15 px">
      <div class="grid w-60 gap-px">
        <NavRow icon={Settings} iconSize={15} label="Settings" corner="nested" selected onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Its words cut at their end; with keys the whole name and the keys are in its tooltip. -->
<Story name="Long words" asChild>
  <Rows>
    <Row name="160 px">
      <div class="grid w-40 gap-px">
        <NavRow icon={Inbox} label="An inbox with a very long name" count={42} onclick={keep} />
        <NavRow mark="working" label="Refactor the whole session store" keys="Ctrl 1" onclick={keep} />
      </div>
    </Row>
  </Rows>
</Story>
