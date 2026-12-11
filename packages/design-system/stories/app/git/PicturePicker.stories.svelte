<script module lang="ts">
  // A Git profile's picture in its head and the pencil that chooses another (PicturePicker): the
  // account's picture of an integration (its logo at the corner, its login under it), or the picture
  // its e-mail makes in each colour of the rings; an integration without a picture says so. Closed,
  // and open as the keys open it.
  import { defineMeta } from '@storybook/svelte-vite';
  import PicturePicker from '$lib/components/git-profiles/PicturePicker.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { opens } from './atlas';
  import { profileAt } from './profiles';

  const { Story } = defineMeta({
    title: 'App/Git/PicturePicker',
    component: PicturePicker,
    render: template,
    parameters: { mocks: 'ref', setup: profileAt(0) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[520px]"><PicturePicker profile={loaded.profile as GitProfileView} /></div>
{/snippet}

<Story name="Closed" />
<Story name="Open" play={opens('[data-picture-edit]')} />
<Story name="Open, Work" parameters={{ setup: profileAt(1) }} play={opens('[data-picture-edit]')} />
