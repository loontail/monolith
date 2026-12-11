<script module lang="ts">
  // The field of signs under New chat's page (the app's GlyphField): a canvas over its parent's box,
  // following the parent's pointer, keeping clear the hole where the page's words stand. With reduced
  // motion it stands still.
  import { defineMeta } from '@storybook/svelte-vite';
  import GlyphField from '$lib/components/home/GlyphField.svelte';

  const { Story } = defineMeta({
    title: 'App/Shell/GlyphField',
    component: GlyphField,
    args: { hole: null },
    parameters: { mocks: 'ref', start: false },
  });
</script>

{#snippet field(args: { hole?: { x: number; y: number; rx: number; ry: number } | null })}
  <div class="relative h-[560px] overflow-hidden rounded-lg"><GlyphField {...args} /></div>
{/snippet}

<Story name="The whole field" template={field} />

<Story name="A hole for the words" args={{ hole: { x: 480, y: 220, rx: 300, ry: 90 } }} template={field} />

<Story name="Small" args={{ hole: { x: 160, y: 100, rx: 90, ry: 30 } }}>
  {#snippet template(args)}
    <div class="relative h-[220px] w-[320px] overflow-hidden rounded-lg"><GlyphField {...args} /></div>
  {/snippet}
</Story>
