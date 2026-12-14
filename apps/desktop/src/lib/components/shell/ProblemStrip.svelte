<script lang="ts">
  // What keeps the app from working as it should and needs the user now, over the content
  // (`stores/problems`): the core or its database does not answer, or a setting is
  // not kept. Each is a fact with one action, closed for this run until it goes and comes back. The
  // rest of the problems are listed in Settings › About. A core that never answered at all is the
  // centre's own state (`noCore`), not a strip over it.
  import { Island, Strip } from '@monolith/design-system';
  import { TriangleAlert } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { problems } from '$lib/stores';
  import ProblemAction from './ProblemAction.svelte';
  import { noCore } from './start';

  const t = i18n.t;

  let shown = $derived(problems.strip.filter((problem) => problem.id !== 'unreachable' || !noCore()));

  $effect(() => problems.follow());
</script>

{#if shown.length > 0}
  <!-- An island of its own over the row of islands, as wide as the row, 8 px of the frame under it:
       on the islands' tone (in Dusk the card's is too near the frame's to tell its edge); a line
       between two problems. -->
  <Island class="mb-frame-gap shrink-0" data-problems>
    {#each shown as problem (problem.id)}
      <Strip
        icon={TriangleAlert}
        tone="attention"
        band
        onclose={() => problems.close(problem.id)}
        data-problem={problem.id}
        data-measure="problem-strip"
      >
        {t(problem.key, problem.params)}
        {#snippet actions()}<ProblemAction action={problem.action} size="strip" variant="quiet" />{/snippet}
      </Strip>
    {/each}
  </Island>
{/if}
