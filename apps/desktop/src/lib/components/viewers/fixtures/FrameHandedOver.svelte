<script lang="ts">
  // A file's bodies over the centre's viewer frames (frames.svelte.dom.test.ts): `text` shows words,
  // `frame` a viewer frame of `owner`; the one `waiting` names waits with LoadingState, as a viewer
  // does until its document shows.
  import { Handover, LoadingState } from '$lib/components/ui';
  import ViewerFrame from '../ViewerFrame.svelte';
  import ViewerFrames from '../ViewerFrames.svelte';

  type Kind = 'text' | 'frame';
  let { at }: { at: { key: Kind; owner: string; waiting: Kind | null } } = $props();
</script>

<main class="relative" data-center>
  <Handover key={at.key} value={at.key}>
    {#snippet children(kind)}
      {#if kind === 'frame'}
        <div class="relative min-h-0 flex-1">
          <ViewerFrame page="pdf" owner={at.owner} onmessage={() => {}} onlease={() => {}} />
          {#if at.waiting === 'frame'}<LoadingState scale="page" />{/if}
        </div>
      {:else if at.waiting === 'text'}
        <LoadingState scale="page" />
      {:else}
        <p data-text>words</p>
      {/if}
    {/snippet}
  </Handover>
  <ViewerFrames />
</main>
