<script lang="ts">
  // What keeps the app from working as it should and needs the user now, over the content
  // (`stores/problems`): the core or its database does not answer, or a setting is
  // not kept. Each is a fact with one action, closed for this run until it goes and comes back. The
  // rest of the problems are listed in Settings › About. A core that never answered at all is the
  // centre's own state (`noCore`), not a strip over it. It is a band of the sheet, on its tone with its
  // line at its foot: the tab on screen grows out of the sheet's top edge into it.
  import { Strip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { problems } from '$lib/stores';
  import ProblemAction from './ProblemAction.svelte';
  import { noCore } from './start';

  const t = i18n.t;

  let shown = $derived(problems.strip.filter((problem) => problem.id !== 'unreachable' || !noCore()));

  $effect(() => problems.follow());
</script>

{#each shown as problem (problem.id)}
  <Strip
    icon={TriangleAlert}
    tone="attention"
    class="surface-ground"
    onclose={() => problems.close(problem.id)}
    data-problem={problem.id}
    data-measure="problem-strip"
  >
    {t(problem.key, problem.params)}
    {#snippet actions()}<ProblemAction action={problem.action} size="strip" variant="quiet" />{/snippet}
  </Strip>
{/each}
