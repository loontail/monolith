<script lang="ts">
  // A submodule's change (docs/design/redesign/git.md 2.4): its path, the commits it moved between, and the
  // way to its own repository, which the Changes panel and the Git tab then show.
  import { Button } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import type { FileDiff } from '$lib/git/api';
  import { pathKey } from '$lib/git/marks';
  import { openRepo } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repoId, diff }: { repoId: string; diff: FileDiff } = $props();
  const t = i18n.t;

  const short = (oid: string | null | undefined) => (oid ? oid.slice(0, 7) : t('git.diff.noCommit'));

  let projectId = $derived(git.projectOf(repoId));
  /** The submodule's own repository, when the project lists it. */
  let own = $derived.by(() => {
    const parent = git.repo(repoId);
    if (!projectId || !parent) return null;
    const key = pathKey(`${parent.view.path}/${diff.path}`);
    return git.project(projectId).repos.find((r) => r.problem === null && pathKey(r.path) === key) ?? null;
  });

  function show(): void {
    // Picking it closes this view: what it showed is read before.
    const [project, target] = [projectId, own];
    if (!project || !target) return;
    git.pick(project, target.id);
    const repo = git.repo(target.id);
    if (repo) openRepo(project, repo);
  }
</script>

<div class="flex flex-col items-start gap-1 px-[18px] py-2.5" data-git-submodule>
  <span class="font-semibold wrap-anywhere">{visibleText(diff.path)}</span>
  <span class="text-muted">
    {t('git.diff.submodule', { from: short(diff.submodule?.from), to: short(diff.submodule?.to) })}
  </span>
  {#if own}
    <Button class="mt-2" variant="quiet" size="sm" onclick={show}>{t('git.diff.openRepository')}</Button>
  {/if}
</div>
