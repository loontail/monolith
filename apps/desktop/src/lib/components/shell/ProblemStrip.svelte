<script lang="ts">
  // What keeps the app from working as it should and needs the user now, over the content
  // (shell.md 2.16; `stores/problems`): the core or its database does not answer, or a setting is
  // not kept. Each is a fact with one action, and closed for this run. The rest of the problems are
  // listed in Settings › About.
  import { Strip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { problems } from '$lib/stores';
  import ProblemAction from './ProblemAction.svelte';

  const t = i18n.t;
</script>

{#each problems.strip as problem (problem.id)}
  <Strip
    icon={TriangleAlert}
    tone="attention"
    onclose={() => problems.close(problem.id)}
    data-problem={problem.id}
  >
    {t(problem.key, problem.params)}
    {#snippet actions()}<ProblemAction action={problem.action} size="strip" variant="quiet" />{/snippet}
  </Strip>
{/each}
