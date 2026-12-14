<script module lang="ts">
  // FilePick: opens the system's file picker from a button of its children and hands over what is
  // picked; the same file picked again counts again. One file or several, of given kinds; any button
  // opens it. Here the names picked are written beside it.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import FilePick from '../../../src/FilePick.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { Image, Paperclip, Upload } from '../../../src/icons';
  import type { FilePickProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  /** The story's own args: the props, and the button's words. */
  type Args = Omit<FilePickProps, 'children' | 'onpick'> & { label: string };

  /** The names of what was picked last. */
  const shown = $state({ picked: 'Nothing picked' });
  const show = (files: File[]): void => {
    shown.picked = files.map((file) => file.name).join(', ');
  };

  const { Story } = defineMeta({
    title: 'Kit/Fields/FilePick',
    component: FilePick,
    render: template,
    args: { label: 'Choose files…', multiple: true, accept: '' },
    argTypes: {
      label: { control: 'text', description: "The button's words (the `children` snippet)." },
      multiple: { control: 'boolean' },
      accept: { control: 'text' },
    },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <span class="flex items-center gap-3">
    <FilePick {...args} onpick={show}>
      {#snippet children({ open })}<Button icon={Upload} onclick={open}>{label}</Button>{/snippet}
    </FilePick>
    <span class="text-label text-muted" data-picked>{shown.picked}</span>
  </span>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="One picture" args={{ label: 'Choose a picture…', multiple: false, accept: 'image/*' }} />

<!-- Any button opens it: words, an icon alone, a quiet one; and one that cannot open now. -->
<Story name="Its buttons" asChild>
  <Rows>
    <Row name="buttons">
      <FilePick multiple onpick={show}>
        {#snippet children({ open })}
          <Button variant="primary" icon={Upload} onclick={open}>Upload</Button>
        {/snippet}
      </FilePick>
      <FilePick accept="image/*" onpick={show}>
        {#snippet children({ open })}
          <IconButton label="Attach a picture" icon={Image} onclick={open} />
        {/snippet}
      </FilePick>
      <FilePick multiple onpick={show}>
        {#snippet children({ open })}
          <Button variant="ghost" icon={Paperclip} onclick={open}>Attach</Button>
        {/snippet}
      </FilePick>
      <FilePick onpick={show}>
        {#snippet children({ open })}
          <Button icon={Upload} why="Nothing can be attached to this chat" onclick={open}>Attach</Button>
        {/snippet}
      </FilePick>
    </Row>
    <Row name="picked">
      <span class="text-label text-muted">{shown.picked}</span>
    </Row>
  </Rows>
</Story>
