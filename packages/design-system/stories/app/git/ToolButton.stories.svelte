<script module lang="ts">
  // A tool of the Git tab's head (ToolButton): its icon alone, 32 square, a ghost; its name, what it
  // will do and its keys in its tooltip, why it cannot run there while it is off; a spinner while
  // its operation runs, a click that stops it where it can be stopped; latched on while what it
  // opens shows. Every state, forced.
  import { defineMeta } from '@storybook/svelte-vite';
  import ToolButton from '$lib/components/git/ToolButton.svelte';
  import { ArrowDown, ArrowUp, Branch, RefreshCw, Search } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/ToolButton',
    component: ToolButton,
    args: {
      id: 'push',
      icon: ArrowUp,
      label: 'Push',
      tip: '2 commits to push to origin/main',
      keys: ['Ctrl', 'Shift', 'K'],
      onclick: () => {},
    },
    argTypes: {
      icon: { control: false },
      ref: { control: false },
      onclick: { control: false },
      oncancel: { control: false },
      why: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    <Row name="rest">
      <ToolButton id="fetch" icon={RefreshCw} label="Fetch" tip="Fetch from origin" onclick={() => {}} />
      <ToolButton id="pull" icon={ArrowDown} label="Pull" tip="3 commits to bring" onclick={() => {}} />
      <ToolButton id="push" icon={ArrowUp} label="Push" tip="2 commits to push" onclick={() => {}} />
      <ToolButton id="branch" icon={Branch} label="Branch" tip="Check out a branch" onclick={() => {}} />
      <ToolButton
        id="find"
        icon={Search}
        label="Find"
        tip="Find commits"
        keys={['Ctrl', 'F']}
        onclick={() => {}}
      />
    </Row>
    <Row name="hover">
      <ToolButton id="fetch" icon={RefreshCw} label="Fetch" tip="" onclick={() => {}} data-force="hover" />
    </Row>
    <Row name="pressed">
      <ToolButton
        id="fetch"
        icon={RefreshCw}
        label="Fetch"
        tip=""
        onclick={() => {}}
        data-force="hover active"
      />
    </Row>
    <Row name="focus">
      <ToolButton
        id="fetch"
        icon={RefreshCw}
        label="Fetch"
        tip=""
        onclick={() => {}}
        data-force="focus-visible"
      />
    </Row>
    <Row name="on">
      <ToolButton id="find" icon={Search} label="Find" tip="" on onclick={() => {}} />
      <ToolButton id="find" icon={Search} label="Find" tip="" on onclick={() => {}} data-force="hover" />
    </Row>
    <Row name="off">
      <ToolButton id="push" icon={ArrowUp} label="Push" tip="" disabled onclick={() => {}} />
    </Row>
    <Row name="off, why">
      <ToolButton id="push" icon={ArrowUp} label="Push" tip="" why="Nothing to push" onclick={() => {}} />
    </Row>
    <Row name="running">
      <ToolButton id="fetch" icon={RefreshCw} label="Fetch" tip="" running onclick={() => {}} />
    </Row>
    <Row name="running, stops">
      <ToolButton
        id="fetch"
        icon={RefreshCw}
        label="Fetch"
        tip=""
        running
        onclick={() => {}}
        oncancel={() => {}}
      />
    </Row>
  </Rows>
</Story>

<Story name="Off with a reason" args={{ why: 'Nothing to push: main is even with origin/main' }} />
<Story name="Running" args={{ running: true, oncancel: () => {} }} />
