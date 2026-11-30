<script lang="ts">
  // The strip over the graph while branches are in Solo or hidden: what is, each as a chip of its
  // line's colour that takes it out, HEAD's branch as a dashed chip that adds it to Solo, the arrows
  // to the previous and the next commit of the branches in Solo, and Show all, which ends it.
  import { Button, IconButton, Tip } from '$lib/components/ui';
  import {
    Branch,
    ChevronDown,
    ChevronUp,
    Cloud,
    EyeOff,
    Focus,
    FolderGit2,
    Plus,
    X,
  } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { laneColor, laneSoft } from '$lib/git/graph/paths';
  import { localKey } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { soloOf, withoutOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    repo: RepoState;
    /** The branches that are in it now, by their keys. */
    names: readonly string[];
    /** The colour of a branch's line, where its tip was read. */
    hueOf: (name: string) => number | null;
    /** To the previous (-1) or the next (1) commit of the branches in Solo. */
    onstep: (step: 1 | -1) => void;
  }

  let { repo, names, hueOf, onstep }: Props = $props();
  const t = i18n.t;

  let solo = $derived(repo.focus?.mode === 'solo');
  let head = $derived(repo.detail?.brief.head ?? null);
  /** HEAD's branch, where it is not in Solo: a dashed chip adds it. */
  let current = $derived.by(() => {
    const branch = head?.kind === 'branch' ? (head.branch ?? null) : null;
    return solo && branch !== null && !names.includes(localKey(branch)) ? branch : null;
  });

  const label = (name: string) => name.replace(/^(?:local|remote) /u, '');
  function iconOf(name: string) {
    if (name.startsWith('remote ')) return Cloud;
    const branch = repo.refs?.locals.find((b) => localKey(b.name) === name);
    return branch?.worktree ? FolderGit2 : Branch;
  }
</script>

<div
  class="flex h-9 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-2.5 text-label whitespace-nowrap text-muted"
  role="group"
  aria-label={t(solo ? 'git.solo.label' : 'git.solo.hiddenLabel')}
  data-git-focus={repo.focus?.mode}
>
  {#if solo}<Focus size={14} class="shrink-0 text-fg" />{:else}<EyeOff
      size={14}
      class="shrink-0 text-fg"
    />{/if}
  <span class="mr-1 font-semibold text-fg">{t(solo ? 'git.solo.solo' : 'git.solo.hidden')}</span>
  <div class="flex min-w-0 items-center gap-1 overflow-hidden">
    {#each names as name (name)}
      {@const hue = hueOf(name)}
      {@const Icon = iconOf(name)}
      <span
        class="chip"
        style:--chip-line={hue === null ? undefined : laneColor(hue)}
        style:--chip-soft={hue === null ? undefined : laneSoft(hue)}
        data-git-focus-chip={name}
      >
        <Icon size={12} class="shrink-0" />
        <span class="min-w-0 truncate text-fg">{visibleText(label(name))}</span>
        <IconButton
          label={t('git.solo.drop', { name: visibleText(label(name)) })}
          icon={X}
          size="xs"
          onclick={() => (repo.focus = withoutOf(repo.focus, name))}
        />
      </span>
    {/each}
    {#if current !== null}
      {@const name = current}
      <Tip text={t('git.solo.addHead', { name: visibleText(name) })}>
        {#snippet children({ props })}
          <Button
            {...props}
            variant="outline"
            size="sm"
            icon={Plus}
            onclick={() => (repo.focus = soloOf(repo.focus, localKey(name), true))}
            data-git-focus-add
          >
            {visibleText(name)}
          </Button>
        {/snippet}
      </Tip>
    {/if}
  </div>
  <span class="flex-1"></span>
  {#if solo}
    <IconButton label={t('git.solo.previous')} icon={ChevronUp} size="sm" onclick={() => onstep(-1)} />
    <IconButton label={t('git.solo.next')} icon={ChevronDown} size="sm" onclick={() => onstep(1)} />
  {/if}
  <Button variant="ghost" size="sm" onclick={() => (repo.focus = null)} data-git-focus-all>
    {t('git.solo.showAll')}
  </Button>
</div>

<style>
  /* A branch's chip: its line's edge and soft ground under the text's colour; neutral before its tip
     was read. */
  .chip {
    /* Its line's colour and soft ground, set by its tip once read; unset (so each use's fallback)
       before. */
    --chip-line: initial;
    --chip-soft: initial;
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    max-width: 180px;
    height: 24px;
    padding: 0 2px 0 6px;
    border: 1px solid var(--chip-line, var(--line-strong));
    border-radius: var(--radius-sm);
    background: var(--chip-soft, transparent);
    color: var(--chip-line, var(--fg-muted));
  }
  @media (forced-colors: active) {
    .chip {
      border-color: CanvasText;
    }
  }
</style>
