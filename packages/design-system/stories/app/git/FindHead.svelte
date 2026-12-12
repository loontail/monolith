<script lang="ts">
  // Find's row for a story, where the Git tab has it: the graph's head become Find (FindBar, over the
  // tools it puts out of sight), the graph under it, what Find keeps lit or alone. `width`: the
  // island's; `narrow`: as the head decides under its least width, given.
  import FindBar from '$lib/components/git/find/FindBar.svelte';
  import GraphView from '$lib/components/git/GraphView.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { Bar } from '../../../src';
  import { ATLAS } from './atlas';
  import Sheet from './Sheet.svelte';

  let { repo, width, narrow }: { repo: RepoState; width?: number; narrow?: boolean } = $props();
</script>

<Sheet {width}>
  <Bar inset="tools" class="relative" data-git-toolbar data-git-finding>
    <div class="absolute inset-0 flex px-1.5">
      <FindBar projectId={ATLAS} {repo} {narrow} />
    </div>
  </Bar>
  <GraphView projectId={ATLAS} {repo} visible />
</Sheet>
