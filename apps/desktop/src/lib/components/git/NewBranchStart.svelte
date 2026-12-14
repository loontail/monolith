<script lang="ts" module>
  /** Where a new branch starts: HEAD as it is when it is made, or a commit by what names it. */
  export interface BranchStart {
    readonly kind: 'head' | 'commit' | 'local' | 'remote' | 'tag';
    /** null: HEAD. */
    readonly oid: string | null;
    /** A branch's or a tag's name, a commit's first digits. */
    readonly label: string;
  }
</script>

<script lang="ts">
  // The list "From" opens in New branch: where you are (HEAD, the commit selected in the graph), the
  // branches here and on the remotes, the tags, and a commit whose digits are typed. Each group draws
  // its first rows; typing finds the others.
  import { PickList, Popover } from '@monolith/design-system';
  import { Branch, Check, Cloud, GitCommitHorizontal, Tag } from '@monolith/design-system/icons';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';

  interface Props {
    repo: RepoState;
    open?: boolean;
    anchor: HTMLElement | null;
    /** The start chosen now. */
    chosen: BranchStart;
    onpick: (start: BranchStart) => void;
  }

  let { repo, open = $bindable(false), anchor, chosen, onpick }: Props = $props();
  const t = i18n.t;
  /** Rows of a group drawn at most. */
  const MOST = 50;
  /** Digits of a commit typed before the commits read are looked through. */
  const DIGITS = 4;

  let typed = $state('');
  $effect(() => {
    if (open) typed = '';
  });

  let text = $derived(typed.trim().toLocaleLowerCase());
  const has = (name: string) => name.toLocaleLowerCase().includes(text);
  const short = (oid: string) => oid.slice(0, 7);

  let head = $derived(repo.head);
  let picked = $derived(repo.selection.kind === 'commit' ? repo.selection.id : null);
  let selected = $derived.by(() => {
    if (picked === null || picked === head?.oid) return null;
    const commit = repo.graph.commits[repo.graph.indexOf(picked)];
    return commit && !commit.stash ? commit : null;
  });
  let locals = $derived((repo.refs?.locals ?? []).filter((b) => !b.current && has(b.name)).slice(0, MOST));
  let remotes = $derived(
    (repo.refs?.remotes ?? [])
      .flatMap((r) => r.branches.map((b) => ({ full: `${r.name}/${b.name}`, oid: b.oid })))
      .filter((b) => has(b.full))
      .slice(0, MOST),
  );
  let tags = $derived((repo.refs?.tags ?? []).filter((tag) => has(tag.name)).slice(0, MOST));
  let showHead = $derived(head !== null && head.oid !== null && has(head.label));
  let showSelected = $derived(selected !== null && (has(selected.subject) || selected.id.startsWith(text)));
  let commits = $derived(
    /^[0-9a-f]+$/u.test(text) && text.length >= DIGITS
      ? repo.graph.commits
          .filter((c) => !c.stash && c.id.startsWith(text) && !(showSelected && c.id === selected?.id))
          .slice(0, 5)
      : [],
  );

  const valueOf = (start: BranchStart) =>
    start.kind === 'head' ? 'head' : `${start.kind} ${start.kind === 'commit' ? start.oid : start.label}`;
  let current = $derived(valueOf(chosen));

  function pick(start: BranchStart) {
    // Before it closes: closing ends what opened it.
    onpick(start);
    open = false;
  }
</script>

{#snippet mark(value: string, word?: string)}
  {#if word}<span>{word}</span>{/if}
  {#if value === current}<Check size={14} class="text-fg" />{/if}
{/snippet}

<Popover.Root bind:open>
  <Popover.Content
    width={POP_WIDTH.md}
    {anchor}
    align="start"
    label={t('git.newBranch.startFrom')}
    data-git-new-branch-start
  >
    <PickList.Root bind:value={typed} label={t('git.newBranch.startFrom')} {current}>
      <PickList.Field placeholder={t('git.newBranch.find')} maxlength={255} />
      <PickList.List max={PickList.listPx({ rows: 9, labels: 2 })}>
        {#if repo.refs === null && repo.refsError}
          <PickList.Failed text={repo.refsError.message} onretry={() => void repo.needRefs()} />
        {:else if repo.refs === null}
          <PickList.Loading />
        {/if}
        {#if (showHead && head) || (showSelected && selected)}
          <PickList.Group label={t('git.newBranch.here')}>
            {#if showHead && head}
              <PickList.Item
                value="head"
                label={head.label}
                icon={head.kind === 'branch' ? Branch : GitCommitHorizontal}
                onselect={() => pick({ kind: 'head', oid: null, label: head.label })}
              >
                {#snippet right()}{@render mark('head', 'HEAD')}{/snippet}
              </PickList.Item>
            {/if}
            {#if showSelected && selected}
              {@const commit = selected}
              <PickList.Item
                value="commit {commit.id}"
                label={short(commit.id)}
                mono
                detail={commit.subject}
                icon={GitCommitHorizontal}
                onselect={() => pick({ kind: 'commit', oid: commit.id, label: short(commit.id) })}
              >
                {#snippet right()}{@render mark(`commit ${commit.id}`, t('git.newBranch.selected'))}{/snippet}
              </PickList.Item>
            {/if}
          </PickList.Group>
        {/if}
        {#if locals.length + remotes.length > 0}
          <PickList.Group label={t('git.newBranch.branches')}>
            {#each locals as b (b.name)}
              <PickList.Item
                value="local {b.name}"
                label={b.name}
                icon={Branch}
                onselect={() => pick({ kind: 'local', oid: b.oid, label: b.name })}
              >
                {#snippet right()}{@render mark(`local ${b.name}`)}{/snippet}
              </PickList.Item>
            {/each}
            {#each remotes as b (b.full)}
              <PickList.Item
                value="remote {b.full}"
                label={b.full}
                icon={Cloud}
                onselect={() => pick({ kind: 'remote', oid: b.oid, label: b.full })}
              >
                {#snippet right()}{@render mark(`remote ${b.full}`)}{/snippet}
              </PickList.Item>
            {/each}
          </PickList.Group>
        {/if}
        {#if tags.length > 0}
          <PickList.Group label={t('git.newBranch.tags')}>
            {#each tags as tag (tag.name)}
              <PickList.Item
                value="tag {tag.name}"
                label={tag.name}
                icon={Tag}
                onselect={() => pick({ kind: 'tag', oid: tag.oid, label: tag.name })}
              >
                {#snippet right()}{@render mark(`tag ${tag.name}`)}{/snippet}
              </PickList.Item>
            {/each}
          </PickList.Group>
        {/if}
        {#if commits.length > 0}
          <PickList.Group label={t('git.newBranch.commits')}>
            {#each commits as commit (commit.id)}
              <PickList.Item
                value="commit {commit.id}"
                label={short(commit.id)}
                mono
                detail={commit.subject}
                icon={GitCommitHorizontal}
                onselect={() => pick({ kind: 'commit', oid: commit.id, label: short(commit.id) })}
              >
                {#snippet right()}{@render mark(`commit ${commit.id}`)}{/snippet}
              </PickList.Item>
            {/each}
          </PickList.Group>
        {/if}
        <PickList.Empty />
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
