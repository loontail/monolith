<script lang="ts">
  // The remote's branch a local branch follows: the remotes' branches by remote in a card, found by
  // what is typed, the one it follows now marked. A pick (a click, or Enter on the highlighted row) is
  // what sets it, so the foot has only Cancel: a button there would set the row the pointer last
  // crossed on its way down.
  import { Button, Dialog, PickList } from '@monolith/design-system';
  import { Branch, Check } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    /** The local branch. */
    name: string;
    /** What it follows now (`origin/main`). */
    current: string | null;
    onclose: () => void;
  }

  let { open, repo, name, current, onclose }: Props = $props();
  const t = i18n.t;

  let typed = $state('');
  $effect(() => {
    if (!open) return;
    typed = '';
    void repo.needRefs();
  });

  let text = $derived(typed.trim().toLocaleLowerCase());
  let groups = $derived(
    (repo.refs?.remotes ?? [])
      .map((group) => ({
        remote: group.name,
        branches: group.branches
          .map((b) => ({ name: b.name, full: `${group.name}/${b.name}` }))
          .filter((b) => b.full.toLocaleLowerCase().includes(text)),
      }))
      .filter((g) => g.branches.length > 0),
  );
  let none = $derived(repo.refs !== null && repo.refs.remotes.every((g) => g.branches.length === 0));
  let listPx = $derived(PickList.listPx({ rows: 9, labels: 1 }));

  function pick(remote: string, branch: string) {
    onclose();
    void repo.act({ op: 'branchUpstream', name, upstream: { remote, branch } });
  }
</script>

<Dialog {open} title={t('git.dialog.upstream', { branch: visibleText(name) })} size="lg" {onclose}>
  <PickList.Root bind:value={typed} label={t('git.dialog.upstream', { branch: visibleText(name) })}>
    <PickList.Field placeholder={t('git.dialog.upstreamField')} maxlength={255} class="mb-2.5 shrink-0" />
    <div class="flex min-h-0 flex-col rounded-lg border border-line p-inset">
      <PickList.List max={listPx}>
        {#if repo.refs === null && repo.refsError}
          <PickList.Failed text={repo.refsError.message} onretry={() => void repo.needRefs()} />
        {:else if repo.refs === null}
          <PickList.Loading />
        {/if}
        {#each groups as g (g.remote)}
          <PickList.Group label={visibleText(g.remote)}>
            {#each g.branches as b (b.full)}
              <PickList.Item
                value={b.full}
                label={b.full}
                icon={Branch}
                onselect={() => pick(g.remote, b.name)}
              >
                {#snippet right()}
                  {#if b.full === current}<Check size={16} class="text-fg" />{/if}
                {/snippet}
              </PickList.Item>
            {/each}
          </PickList.Group>
        {/each}
        <PickList.Empty text={none ? t('git.dialog.upstreamNone') : undefined} />
      </PickList.List>
    </div>
  </PickList.Root>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
  {/snippet}
</Dialog>
