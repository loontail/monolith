<script lang="ts">
  // Choosing a repository (docs/design/redesign/git.md 2.2): a menu that only picks. A worktree that
  // shows stands first, then the project's repositories. Opening it reads their brief states again.
  import type { Snippet } from 'svelte';
  import { Menu } from '$lib/components/ui';
  import { Folder, Git } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import type { RepoView } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';

  interface Props {
    projectId: string;
    where: 'tab' | 'panel';
    /** The chat of the first tab (panel). */
    chat?: SessionListItem | null;
    offset: number;
    alignOffset: number;
    trigger: Snippet<[{ props: Record<string, unknown> }]>;
  }

  let { projectId, where, chat = null, offset, alignOffset, trigger }: Props = $props();
  const t = i18n.t;

  let open = $state(false);
  let current = $derived(git.view(projectId, where, chat));
  /** The worktree the panel follows or the tab shows. */
  let worktree = $derived.by((): RepoView | null => {
    if (where === 'panel') return git.worktreeOf(projectId, chat);
    return current?.kind === 'worktree' ? current : null;
  });
  let rows = $derived([...(worktree ? [worktree] : []), ...git.repositories(projectId)]);

  function onopen(next: boolean) {
    open = next;
    if (next) void git.refreshBriefs(projectId);
  }

  /** The branch, the tag a detached HEAD is at, or its first digits. */
  const label = (view: RepoView): string => (git.repo(view.id)?.head ?? view.brief?.head)?.label ?? '';

  function problem(view: RepoView): string | undefined {
    const host = git.signIn(view);
    if (view.problem) return t('git.panel.unreadable');
    return host ? t('git.panel.signIn', { host }) : undefined;
  }
</script>

<Menu.Root kind="pick" bind:open={() => open, onopen}>
  <Menu.Trigger>
    {#snippet child({ props })}{@render trigger({ props })}{/snippet}
  </Menu.Trigger>
  <Menu.Content width={340} maxPicks={10} {offset} {alignOffset} label={t('git.repository')}>
    <Menu.Picks
      value={current?.id ?? null}
      label={t('git.repository')}
      onchange={(id) => git.pick(projectId, id, where === 'panel' ? chat : null)}
    >
      {#each rows as view (view.id)}
        {@const wrong = problem(view)}
        <Menu.Pick
          value={view.id}
          icon={view.kind === 'worktree' ? Folder : Git}
          iconSize={18}
          mark={git.todo(view) ? 'needsYou' : undefined}
          markLabel={t('git.panel.dot')}
          detail={wrong}
          tone="error"
        >
          {git.nameOf(projectId, view)} <span class="text-muted">{label(view)}</span>
        </Menu.Pick>
      {/each}
    </Menu.Picks>
    {#if git.project(projectId).partial}
      <!-- The look through the folder stopped at its cap. -->
      <Menu.Empty text={t('git.state.partial')} />
    {/if}
  </Menu.Content>
</Menu.Root>
