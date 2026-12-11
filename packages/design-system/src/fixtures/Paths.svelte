<script lang="ts">
  // Heads' paths in each of their steps (crumbs.dom.test.ts): a view's name and a picker, a name and
  // plain words, a path of links that ends on the step it is at.
  import CutText from '../CutText.svelte';
  import Crumb from '../Crumb.svelte';
  import Crumbs from '../Crumbs.svelte';
  import { FolderGit2 } from '../icons';

  let { log }: { log: (what: string) => void } = $props();
</script>

<Crumbs data-path="picker">
  <CutText text="Changes" class="font-semibold" />
  <Crumb
    sep="/"
    text="atlas"
    icon={FolderGit2}
    chevron
    aria-label="Repository: atlas"
    onclick={() => log('picker')}
  />
</Crumbs>
<Crumbs data-path="words">
  <CutText text="Changes" class="font-semibold" />
  <Crumb sep="/" text="atlas" data-words />
</Crumbs>
<Crumbs data-path="folders">
  <Crumb text="…" />
  <Crumb sep="›" text="runtime" onclick={() => log('runtime')} />
  <Crumb sep="›" text="src" current />
</Crumbs>
