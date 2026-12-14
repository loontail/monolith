<script module lang="ts">
  // CopyButton: puts text on the clipboard and says so (a check for a moment, "Copied"); when the
  // clipboard refuses, its tooltip says that. An icon alone in four sizes, words on a button, or the
  // value itself that copies when pressed (a hash, in a chip).
  import { defineMeta } from '@storybook/svelte-vite';
  import CopyButton from '../../../src/CopyButton.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/CopyButton',
    component: CopyButton,
    args: { text: 'cargo test -p monolith-git', label: 'Copy command', size: 'md' },
    argTypes: {
      size: { control: 'inline-radio', options: ['xs', 'sm', 'md', 'lg'] },
      words: { control: 'inline-radio', options: [undefined, 'ghost', 'outline', 'quiet'] },
      text: { control: 'text' },
      copy: { control: false },
    },
  });
</script>

<Story name="Playground" />

<Story name="Kinds and sizes" asChild>
  <Rows>
    <Row name="icon">
      {#each ['xs', 'sm', 'md', 'lg'] as const as size (size)}
        <CopyButton text="cargo test" label="Copy command" {size} />
      {/each}
    </Row>
    <Row name="words">
      <CopyButton text="all of the log" words="ghost" size="sm" />
      <CopyButton text="ssh-ed25519 AAAA" label="Copy public key" words="outline" size="sm" />
      <CopyButton text="ssh-ed25519 AAAA" label="Copy public key" words="quiet" size="md" />
    </Row>
    <Row name="the value">
      <CopyButton text="9f3c2a1d" label="Copy the hash"><span class="mono">9f3c2a1</span></CopyButton>
      <CopyButton text="9f3c2a1d" label="Copy the hash" chip mark>
        <span class="mono">9f3c2a1</span>
      </CopyButton>
    </Row>
    <Row name="states">
      <CopyButton text="x" label="Hover" data-force="hover" />
      <CopyButton text="x" label="Pressed" data-force="hover active" />
      <CopyButton text="x" label="Focus" data-force="focus-visible" />
      <CopyButton text="x" label="Disabled" disabled />
    </Row>
  </Rows>
</Story>

<!-- A press here copies; one whose text cannot be made copies nothing and its caller says why. -->
<Story name="Nothing to copy" args={{ text: () => null, label: 'Copy the path' }} />
