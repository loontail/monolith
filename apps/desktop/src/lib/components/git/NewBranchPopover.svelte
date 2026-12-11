<script lang="ts">
  // A new branch: its name, where it starts ("From": where you are, the selected commit, a branch,
  // a tag), and whether HEAD goes to it, said before the click with what becomes of the uncommitted
  // changes: they come along, as git carries them, or stay where they are.
  import { Button, Checkbox, CutText, Input, Popover } from '@monolith/design-system';
  import {
    Branch,
    ChevronDown,
    Cloud,
    GitBranchPlus,
    GitCommitHorizontal,
    Tag,
  } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { dashed, validName } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { cn } from '@monolith/design-system/utils';
  import NewBranchStart, { type BranchStart } from './NewBranchStart.svelte';

  interface Props {
    repo: RepoState;
    open?: boolean;
    /** The commit it starts at; null: HEAD. */
    start?: string | null;
    /** What that is called: a branch's or a tag's name, a commit's first digits. */
    from: string;
    anchor: HTMLElement | null;
    align?: 'start' | 'center' | 'end';
    offset?: number;
  }

  let {
    repo,
    open = $bindable(false),
    start = null,
    from,
    anchor,
    align = 'start',
    offset = 6,
  }: Props = $props();
  const t = i18n.t;
  const id = $props.id();

  /** What names a start the popover was opened with. */
  function kindOf(oid: string, label: string): BranchStart['kind'] {
    const refs = repo.refs;
    if (refs?.locals.some((b) => b.name === label && b.oid === oid)) return 'local';
    if (refs?.tags.some((tag) => tag.name === label && tag.oid === oid)) return 'tag';
    const remote = refs?.remotes.some((r) => r.branches.some((b) => `${r.name}/${b.name}` === label));
    return remote ? 'remote' : 'commit';
  }

  let name = $state('');
  let switchTo = $state(true);
  let picking = $state(false);
  let chosen = $state.raw<{ oid: string | null; label: string; kind?: BranchStart['kind'] }>({
    oid: null,
    label: '',
  });
  $effect(() => {
    if (!open) return;
    name = '';
    switchTo = true;
    picking = false;
    chosen = { oid: start, label: from };
    void repo.knownRefs();
  });
  /** The kind is read from the refs once they are there, unless the list chose it. */
  let fromNow = $derived<BranchStart>({
    oid: chosen.oid,
    label: chosen.oid === null ? (repo.head?.label ?? chosen.label) : chosen.label,
    kind: chosen.oid === null ? 'head' : (chosen.kind ?? kindOf(chosen.oid, chosen.label)),
  });
  let fromButton = $state<HTMLButtonElement | null>(null);
  const ICONS = { local: Branch, remote: Cloud, tag: Tag, commit: GitCommitHorizontal } as const;
  let FromIcon = $derived(
    fromNow.kind === 'head'
      ? repo.head?.kind === 'branch'
        ? Branch
        : GitCommitHorizontal
      : ICONS[fromNow.kind],
  );

  let error = $derived.by(() => {
    if (name === '') return null;
    if (!validName(name)) return t('git.dialog.badName');
    return repo.refs?.locals.some((b) => b.name === name) ? t('git.dialog.takenBranch') : null;
  });

  /** Files with uncommitted changes: they come along with HEAD, or stay. */
  let changed = $derived(new Set(repo.files.map((f) => f.path)).size);
  let fate = $derived.by(() => {
    if (changed === 0) return null;
    if (switchTo)
      return changed === 1 ? t('git.newBranch.comesOne') : t('git.newBranch.comeMany', { n: changed });
    return changed === 1 ? t('git.newBranch.staysOne') : t('git.newBranch.stayMany', { n: changed });
  });

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (name === '' || error !== null) return;
    // Closing ends what asked for it, and its props with it.
    const [target, at, branch, go] = [repo, fromNow.oid, name, switchTo];
    open = false;
    await target.branch(branch, at, go);
  }
</script>

{#snippet branchMark()}<GitBranchPlus size={16} class="shrink-0 text-muted" />{/snippet}

<Popover.Root bind:open>
  <Popover.Content
    width={POP_WIDTH.md}
    pad="info"
    {anchor}
    {align}
    {offset}
    label={t('git.dialog.newBranch')}
    data-git-new-branch
  >
    <form class="grid gap-2.5" onsubmit={create}>
      <div class="font-semibold caps-top">{t('git.dialog.newBranch')}</div>
      <div class="grid gap-1">
        <Input
          bind:value={() => name, (text) => (name = dashed(text))}
          size="sm"
          leading={branchMark}
          placeholder={t('git.dialog.branchName')}
          aria-label={t('git.dialog.branchName')}
          aria-describedby={error === null ? undefined : id}
          invalid={error !== null}
          maxlength={255}
        />
        {#if error !== null}
          <CutText {id} text={error} tip class="text-label text-error" aria-live="polite" />
        {/if}
      </div>
      <div class="flex items-center gap-2.5">
        <span class="w-9 shrink-0 text-label text-muted" aria-hidden="true">
          {t('git.newBranch.from')}
        </span>
        <Button
          bind:ref={fromButton}
          variant="select"
          size="sm"
          class="min-w-0 flex-1 justify-start"
          aria-haspopup="dialog"
          aria-expanded={picking}
          aria-label={t('git.dialog.from', { from: visibleText(fromNow.label) })}
          onclick={() => (picking = !picking)}
          data-git-new-branch-from
        >
          {#snippet leading()}<FromIcon size={14} class="shrink-0 text-muted" />{/snippet}
          <CutText
            text={visibleText(fromNow.label)}
            class={cn(fromNow.kind === 'commit' && 'font-mono text-code')}
          />
          {#if fromNow.kind === 'head'}<span class="shrink-0 text-muted">HEAD</span>{/if}
          <span class="flex-1"></span>
          <ChevronDown size={12} class="shrink-0" />
        </Button>
      </div>
      <div class="flex items-start gap-2.5 border-t border-line pt-2.5">
        <Checkbox size="sm" bind:checked={switchTo} class="flex-1" data-git-new-branch-switch>
          {t('git.newBranch.switch')}
          {#if fate}<span class="block text-caption text-muted">{fate}</span>{/if}
        </Checkbox>
        <Button type="submit" variant="primary" size="sm" disabled={name === '' || error !== null}>
          {t('git.dialog.create')}
        </Button>
      </div>
    </form>
    <NewBranchStart
      {repo}
      bind:open={picking}
      anchor={fromButton}
      chosen={fromNow}
      onpick={(next) => (chosen = { oid: next.oid, label: next.label, kind: next.kind })}
    />
  </Popover.Content>
</Popover.Root>
