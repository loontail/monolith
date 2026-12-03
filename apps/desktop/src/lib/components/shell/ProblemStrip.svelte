<script lang="ts">
  // What keeps the app from working as it should and needs the user now, over the content
  // (`stores/problems`): the core or its database does not answer, or a setting is
  // not kept. Each is a fact with one action, closed for this run until it goes and comes back. The
  // rest of the problems are listed in Settings › About. A core that never answered at all is the
  // centre's own state (`noCore`), not a strip over it.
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
  <!-- The sheet's top band: on the sheet's own tone, which the tab on screen has too (in Dusk the
       card's is too near the frame's to tell the sheet's edge); its foot line parts it from the
       panes. -->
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
