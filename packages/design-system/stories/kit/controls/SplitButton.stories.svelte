<script module lang="ts">
  // SplitButton: one action and its menu of options beside it (Git's Commit). Ready, running, done
  // for a moment, off with what to do in its words, an option marked on for the next run.
  import { defineMeta } from '@storybook/svelte-vite';
  import { GitCommitHorizontal, Pencil } from '../../../src/icons';
  import { Menu } from '../../../src';
  import SplitButton from '../../../src/SplitButton.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/SplitButton',
    component: SplitButton,
    render: template,
    args: {
      icon: GitCommitHorizontal,
      label: 'Commit',
      more: 'Commit options',
      tip: { text: 'Commit the staged changes' },
      keys: ['Ctrl', 'Enter'],
    },
    argTypes: {
      icon: { control: false },
      offIcon: { control: false },
      off: { control: 'text' },
      note: { control: 'text' },
    },
  });
</script>

{#snippet options()}
  <Menu.Content side="top" align="end" width={240} label="Commit options">
    <Menu.Item onselect={() => undefined}>Amend the last commit</Menu.Item>
    <Menu.Item onselect={() => undefined}>Commit without hooks</Menu.Item>
  </Menu.Content>
{/snippet}

{#snippet template(args: Omit<import('../../../src/types').SplitButtonProps, 'menu'>)}
  <div class="w-72"><SplitButton {...args} menu={options} /></div>
{/snippet}

<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    <Row name="ready">
      <div class="w-72">
        <SplitButton icon={GitCommitHorizontal} label="Commit" more="Commit options" menu={options} />
      </div>
    </Row>
    <Row name="with a note">
      <div class="w-72">
        <SplitButton
          icon={GitCommitHorizontal}
          label="Commit"
          note="· no hooks"
          marked
          more="Commit options"
          menu={options}
        />
      </div>
    </Row>
    <Row name="running">
      <div class="w-72">
        <SplitButton
          icon={GitCommitHorizontal}
          label="Committing…"
          busy
          more="Commit options"
          menu={options}
        />
      </div>
    </Row>
    <Row name="done">
      <div class="w-72">
        <SplitButton icon={GitCommitHorizontal} label="Committed" done more="Commit options" menu={options} />
      </div>
    </Row>
    <Row name="off">
      <div class="w-72">
        <SplitButton
          icon={GitCommitHorizontal}
          label="Commit"
          off="Write a message"
          offIcon={Pencil}
          more="Commit options"
          menu={options}
        />
      </div>
    </Row>
    <Row name="focus, hover">
      <div class="w-72" data-force="focus-visible" data-force-on="button">
        <SplitButton icon={GitCommitHorizontal} label="Commit" more="Commit options" menu={options} />
      </div>
      <div class="w-72" data-force="hover" data-force-on="button">
        <SplitButton icon={GitCommitHorizontal} label="Commit" more="Commit options" menu={options} />
      </div>
    </Row>
    <Row name="narrow">
      <div class="w-40">
        <SplitButton
          icon={GitCommitHorizontal}
          label="Commit and push to origin"
          more="Commit options"
          menu={options}
        />
      </div>
    </Row>
  </Rows>
</Story>
