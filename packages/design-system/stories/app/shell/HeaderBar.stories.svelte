<script module lang="ts">
  // The head of a tab's island (the app's HeaderBar): what the tab shows at the left, its actions at
  // the right; a file's head spaces its parts further apart. No mocks: it draws what it is given.
  import { defineMeta } from '@storybook/svelte-vite';
  import { IconButton } from '../../../src';
  import { Download, Ellipsis, File } from '../../../src/icons';
  import HeaderBar from '$lib/components/shell/HeaderBar.svelte';

  const { Story } = defineMeta({
    title: 'App/Shell/HeaderBar',
    component: HeaderBar,
    args: { file: false },
  });
</script>

{#snippet actions()}
  <IconButton label="Download" icon={Download} />
  <IconButton label="More" icon={Ellipsis} />
{/snippet}

{#snippet head(args: { file?: boolean })}
  <div class="w-[760px] rounded-lg border border-line">
    <HeaderBar file={args.file} end={actions}>
      <span class="font-semibold">Plan</span>
      <span class="text-muted">Review the bridge plugin’s hook responses</span>
    </HeaderBar>
  </div>
{/snippet}

<Story name="A document's head" template={head} />

<Story name="A file's head" args={{ file: true }}>
  {#snippet template(args)}
    <div class="w-[760px] rounded-lg border border-line">
      <HeaderBar file={args.file} end={actions}>
        <File size={16} />
        <span class="font-semibold">session.rs</span>
        <span class="text-muted">crates/runtime/src</span>
      </HeaderBar>
    </div>
  {/snippet}
</Story>

<Story name="Without actions">
  {#snippet template(args)}
    <div class="w-[760px] rounded-lg border border-line">
      <HeaderBar file={args.file}><span class="font-semibold">Inbox</span></HeaderBar>
    </div>
  {/snippet}
</Story>

<Story name="Narrow, long words">
  {#snippet template(args)}
    <div class="w-[320px] rounded-lg border border-line">
      <HeaderBar file={args.file} end={actions}>
        <span class="min-w-0 truncate font-semibold">
          Plan: terminal re-attach after a UI reload, with every case the ring buffer meets
        </span>
      </HeaderBar>
    </div>
  {/snippet}
</Story>
