<script module lang="ts">
  // The keys of an action, where others are recorded (the app's KeyRecorder), at the end of a
  // Settings row: its keys, no keys, recording, under the pointer and focused by the keys.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import KeyRecorder from '$lib/components/settings/KeyRecorder.svelte';
  import Row from '../../parts/Row.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/KeyRecorder',
    component: KeyRecorder,
    parameters: { mocks: 'ref', start: false },
    args: {
      name: 'Search',
      caps: ['Ctrl', 'K'],
      recording: false,
      onbegin: fn(),
      onend: fn(),
      onchord: fn(),
    },
  });

  const none = () => {};
</script>

<Story name="Playground" />

<Story name="States" asChild>
  <div class="grid gap-3">
    <Row name="Keys">
      <KeyRecorder
        name="Search"
        caps={['Ctrl', 'K']}
        recording={false}
        onbegin={none}
        onend={none}
        onchord={none}
      />
    </Row>
    <Row name="Many keys">
      <KeyRecorder
        name="Right side"
        caps={['Ctrl', 'Alt', 'Shift', 'B']}
        recording={false}
        onbegin={none}
        onend={none}
        onchord={none}
      />
    </Row>
    <Row name="No keys">
      <KeyRecorder name="Browser" caps={[]} recording={false} onbegin={none} onend={none} onchord={none} />
    </Row>
    <Row name="Hover">
      <span data-force="hover" data-force-on="[data-key-recorder]">
        <KeyRecorder
          name="Search"
          caps={['Ctrl', 'K']}
          recording={false}
          onbegin={none}
          onend={none}
          onchord={none}
        />
      </span>
    </Row>
    <Row name="Focus">
      <span data-force="focus-visible" data-force-on="[data-key-recorder]">
        <KeyRecorder
          name="Search"
          caps={['Ctrl', 'K']}
          recording={false}
          onbegin={none}
          onend={none}
          onchord={none}
        />
      </span>
    </Row>
  </div>
</Story>

<Story name="Recording" args={{ recording: true }} />
