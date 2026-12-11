<script module lang="ts">
  // The name of a new file or folder, or a new name, in place of a tree row's (the app's NameBox):
  // the name selected and taking the caret, and what is wrong with it under it.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import NameBox from '$lib/components/files/NameBox.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/NameBox',
    component: NameBox,
    render: template,
    args: { value: 'session.rs', problem: null, oncommit: fn(), oncancel: fn(), oninput: fn() },
    parameters: { mocks: 'ref', start: false },
  });
</script>

<!-- As wide as a tree row of the Files panel. -->
{#snippet template(args: {
  value: string;
  problem: string | null;
  oncommit: () => void;
  oncancel: () => void;
  oninput: () => void;
})}
  <div class="flex h-control-md items-center" style:width="320px"><NameBox {...args} /></div>
{/snippet}

<Story name="A new name" />

<Story name="Something wrong" args={{ value: 'what?', problem: 'A name cannot have ? in it.' }} />

<Story
  name="Taken"
  args={{ value: 'Cargo.toml', problem: 'A file or folder of this name is already there.' }}
/>

<Story name="Long" asChild>
  <Rows>
    <Row name="Long name">
      <div class="flex h-control-md items-center" style:width="200px">
        <NameBox
          value="a-file-with-a-name-far-longer-than-the-row.txt"
          problem={null}
          oncommit={() => {}}
          oncancel={() => {}}
          oninput={() => {}}
        />
      </div>
    </Row>
  </Rows>
</Story>
