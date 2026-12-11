<script module lang="ts">
  // MonoText: a path, a command or a hash inside text, in the mono face. A path (`path`) that does
  // not fit is cut on its left, where it says least, and has the whole as its tooltip; anything
  // else breaks where it must.
  import { defineMeta } from '@storybook/svelte-vite';
  import MonoText from '../../../src/MonoText.svelte';
  import type { MonoTextProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const PATH = 'C:/Users/<user>/workspace/atlas/apps/desktop/src/lib/components/chat/dock/Dock.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/MonoText',
    component: MonoText,
    render: template,
    args: { text: PATH, path: true },
    argTypes: { text: { control: 'text' }, path: { control: 'boolean' } },
  });
</script>

{#snippet template(args: MonoTextProps)}
  <span class="block w-[360px] text-label"><MonoText {...args} /></span>
{/snippet}

<Story name="Playground" />

<Story name="Kinds" asChild>
  <Rows>
    <Row name="hash"><span class="text-label">Commit <MonoText text="9f3c2a1" /></span></Row>
    <Row name="command">
      <span class="text-label">Ran <MonoText text="git status --porcelain=v2" /></span>
    </Row>
    <Row name="path, fits">
      <span class="block w-[360px] text-label"><MonoText text="src/main.rs" path /></span>
    </Row>
  </Rows>
</Story>

<!-- A path cut on its left at narrower rooms; anything else breaks onto the next line. -->
<Story name="Long" asChild>
  <Rows>
    {#each [480, 300, 160] as width (width)}
      <Row name="path, {width} px">
        <span class="block text-label" style:width="{width}px"><MonoText text={PATH} path /></span>
      </Row>
    {/each}
    <Row name="command, 300 px">
      <span class="block w-[300px] text-label">
        <MonoText text="pnpm -C packages/design-system shoot -- --build kit-data-identity-*" />
      </span>
    </Row>
  </Rows>
</Story>
