<script lang="ts">
  // Why a folder or a repository shows no changes, and what can be done: the same states fill the panel
  // and the tab (where a folder without a repository is `GitCreate`). None of them hides itself.
  import { isMac } from '$lib/platform';
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import type { FolderState, RepoProblem, RepoView } from '$lib/git/api';
  import { failureCode, failureText, refusedText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, links } from '$lib/stores';
  import GitCreate from './GitCreate.svelte';

  interface Props {
    projectId: string;
    where: 'panel' | 'tab';
    /** The repository that cannot be opened; without it the folder is what is told. */
    view?: RepoView | null;
  }

  let { projectId, where, view = null }: Props = $props();
  const t = i18n.t;
  // Git for Windows, or on macOS the page that names the Command Line Tools and Homebrew.
  const INSTALL = isMac() ? 'https://git-scm.com/downloads/mac' : 'https://git-scm.com/downloads/win';

  let project = $derived(git.project(projectId));
  let path = $derived(visibleText(view?.path ?? app.project(projectId)?.path ?? ''));
  let scale = $derived(where === 'tab' ? ('page' as const) : ('panel' as const));

  type State =
    | Exclude<FolderState, { state: 'ok' }>
    | { state: 'looking' }
    | { state: 'error'; code: string; text: string };

  function ofProblem(problem: RepoProblem): State {
    switch (problem.kind) {
      case 'notTrusted':
        return { state: 'notTrusted', path: problem.path };
      case 'refused':
        return { state: 'refused', reason: problem.reason };
      case 'missing':
        return { state: 'missing' };
      case 'bare':
        return { state: 'bare' };
      case 'broken':
        return { state: 'broken', code: problem.code, detail: problem.detail };
    }
  }

  let state = $derived.by((): State => {
    if (view?.problem) return ofProblem(view.problem);
    if (project.error) return { state: 'error', code: project.error.code ?? '', text: project.error.message };
    const { folder } = project;
    // Repositories in its subfolders may still be found.
    if (folder === null || (project.scanning && (folder.state === 'none' || folder.state === 'ok')))
      return { state: 'looking' };
    return folder.state === 'ok' ? { state: 'none' } : folder;
  });

  const again = $derived({ label: t('git.tryAgain'), onclick: () => void git.retry(projectId) });
  /** What git said, in one sentence. */
  const reason = (code: string, line: string) =>
    visibleText(failureText({ code, subject: null, files: [], line, output: false, op: 0 }, null, null));
</script>

{#if state.state === 'looking'}
  <LoadingState
    {scale}
    text={where === 'tab' ? t('git.state.lookingIn', { path }) : t('git.state.looking')}
    data-git-state="looking"
  />
{:else if state.state === 'none' && where === 'tab'}
  <GitCreate {projectId} />
{:else if state.state === 'none'}
  <EmptyState
    {scale}
    title={t('git.state.none')}
    actions={[
      {
        label: t('git.state.create'),
        busy: project.busy === 'create',
        onclick: () => void git.createRepository(projectId),
      },
    ]}
    data-git-state="none"
  />
{:else if state.state === 'notTrusted'}
  {@const foreign = state.path}
  <EmptyState
    {scale}
    title={t('git.state.unreadable')}
    text={where === 'tab'
      ? t('git.state.foreignFull', { path: visibleText(foreign) })
      : t('git.state.foreign')}
    actions={[
      {
        label: t('git.state.trust'),
        busy: project.busy === 'trust',
        onclick: () => void git.trust(projectId, foreign),
      },
      again,
    ]}
    data-git-state="notTrusted"
  />
{:else if state.state === 'bare'}
  <EmptyState
    {scale}
    title={t('git.state.unreadable')}
    text={t('git.state.bare')}
    actions={[again]}
    data-git-state="bare"
  />
{:else if state.state === 'broken'}
  <ErrorState
    {scale}
    title={t('git.state.unreadable')}
    text={reason(state.code, state.detail)}
    details={state.detail.trim() === '' ? undefined : visibleText(state.detail)}
    actions={[again]}
    data-git-state="broken"
  />
{:else if state.state === 'gitMissing'}
  <EmptyState
    {scale}
    title={t('git.state.gitMissing')}
    actions={[{ label: t('git.state.install'), onclick: () => links.request(INSTALL) }, again]}
    data-git-state="gitMissing"
  />
{:else if state.state === 'gitTooOld'}
  <EmptyState
    {scale}
    title={t('git.state.gitTooOld', { found: visibleText(state.found) })}
    text={t('git.state.needs')}
    actions={[{ label: t('git.state.update'), onclick: () => links.request(INSTALL) }, again]}
    data-git-state="gitTooOld"
  />
{:else if state.state === 'missing'}
  <EmptyState {scale} title={t('git.state.missing')} text={path} actions={[again]} data-git-state="missing" />
{:else if state.state === 'refused'}
  <EmptyState
    {scale}
    title={t('git.state.refused')}
    text={refusedText(state.reason)}
    data-git-state="refused"
  />
{:else}
  <!-- The reason when Git's failure is a known one; what was said is folded away. -->
  <ErrorState
    {scale}
    title={t('git.state.unreadable')}
    text={failureCode(state.code) === 'failed' ? undefined : reason(state.code, state.text)}
    details={state.text.trim() === '' ? undefined : visibleText(state.text)}
    actions={[again]}
    data-git-state="error"
  />
{/if}
