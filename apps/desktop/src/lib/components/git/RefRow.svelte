<script lang="ts">
  // One row of the refs (docs/design/redesign/git.md 2.5): its name, and at the right what there is to
  // push or pull, where it is checked out, or how a pull request stands.
  import { fullText, Spinner, Tip } from '$lib/components/ui';
  import { Folder, Lock, Plus } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { RefRow } from '$lib/git/refs';
  import { PR_STATES } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Props {
    id: string | undefined;
    row: RefRow;
    selected: boolean;
    /** The keys are at it. */
    cursor: boolean;
    onclick: () => void;
    ondblclick: () => void;
    /** The host says merge requests (GitLab). */
    merges?: boolean;
  }

  let { id, row, selected, cursor, onclick, ondblclick, merges = false }: Props = $props();
  const t = i18n.t;

  let current = $derived(row.kind === 'local' && row.branch.current);
  /** It says why the pull requests are not there. */
  let warns = $derived(row.kind === 'prsFailed' || row.kind === 'prsSignIn');
  let state = $derived(row.kind === 'pr' ? PR_STATES[row.pr.state] : null);
  const TONES = { attention: 'text-attention', ok: 'text-ok', error: 'text-error', faint: 'text-faint' };
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (its list has the keys) -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected={selected || current}
  class={cn(
    'row flex min-h-7 min-w-0 items-center gap-2 rounded-sm pr-2 pl-2.5 text-row',
    selected || current
      ? 'bg-selected text-fg'
      : warns
        ? 'text-error over:bg-hover'
        : 'text-nav over:bg-hover over:text-fg',
    row.kind === 'addRemote' && 'text-muted',
    (row.kind === 'more' || row.kind === 'prsLoading') && 'text-faint',
  )}
  {onclick}
  {ondblclick}
  data-ref-row={row.key}
  data-cursor={cursor ? '' : undefined}
  data-measure="git-ref"
>
  {#if row.kind === 'addRemote'}
    <Plus size={13} class="shrink-0" />
    <span class="min-w-0 flex-1 truncate">{t('git.ref.addRemote')}</span>
  {:else if row.kind === 'more'}
    <span class="min-w-0 flex-1 truncate">{t('git.ref.showAll')}</span>
  {:else if row.kind === 'prsLoading'}
    <Spinner />
    <span class="min-w-0 flex-1 truncate">{t('git.pr.loading')}</span>
  {:else if row.kind === 'prsSignIn'}
    {@const words = t('git.pr.signIn', { host: visibleText(row.host) })}
    {#if row.scope}
      <Tip text={t(merges ? 'git.pr.scopeMerges' : 'git.pr.scopePulls')}>
        {#snippet children({ props })}
          <span {...props} class="min-w-0 flex-1 truncate">{words}</span>
        {/snippet}
      </Tip>
    {:else}
      <span class="min-w-0 flex-1 truncate">{words}</span>
    {/if}
  {:else if row.kind === 'prsFailed'}
    <Tip text={visibleText(row.message)}>
      {#snippet children({ props })}
        <span {...props} class="min-w-0 flex-1 truncate">{t('git.pr.unreadable')}</span>
      {/snippet}
    </Tip>
  {:else}
    <span class="min-w-0 flex-1 truncate" use:fullText>{visibleText(row.label)}</span>
  {/if}
  {#if row.kind === 'local'}
    {#if row.branch.gone}
      {@render note('git.ref.goneTip', 'git.ref.gone')}
    {/if}
    {#if row.push}{@render mark('↑', t('git.ref.ahead'), 'text-ok')}{/if}
    {#if row.branch.behind}{@render mark('↓', t('git.ref.behind'), 'text-attention')}{/if}
    {#if row.branch.worktree !== null}
      <Tip text={t('git.ref.inWorktree', { path: visibleText(row.branch.worktree) })}>
        {#snippet children({ props })}
          <span {...props} role="img" aria-label={t('git.worktree')} class="shrink-0 text-faint">
            <Folder size={13} />
          </span>
        {/snippet}
      </Tip>
    {/if}
  {:else if row.kind === 'pr' && state}
    {#if row.upstream}<span class="shrink-0 text-label text-faint">{t('git.pr.upstream')}</span>{/if}
    <span class={cn('shrink-0 text-label', TONES[state.tone])}>{t(state.text)}</span>
  {:else if row.kind === 'worktree'}
    {#if row.worktree.missing}
      <span class="shrink-0 text-label text-faint">{t('git.ref.missing')}</span>
    {:else if row.worktree.locked}
      <Tip text={t('git.ref.locked')}>
        {#snippet children({ props })}
          <span {...props} role="img" aria-label={t('git.ref.locked')} class="shrink-0 text-faint">
            <Lock size={13} />
          </span>
        {/snippet}
      </Tip>
    {/if}
  {/if}
</div>

{#snippet mark(sign: string, label: string, color: string)}
  <Tip text={label}>
    {#snippet children({ props })}
      <span {...props} role="img" aria-label={label} class={cn('shrink-0 text-label', color)}>{sign}</span>
    {/snippet}
  </Tip>
{/snippet}

{#snippet note(tip: 'git.ref.goneTip', text: 'git.ref.gone')}
  <Tip text={t(tip)}>
    {#snippet children({ props })}
      <span {...props} class="shrink-0 text-label text-faint">{t(text)}</span>
    {/snippet}
  </Tip>
{/snippet}

<style>
  /* The list has the focus, the row the ring. */
  :global([role='listbox']:focus-visible) .row[data-cursor] {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
  }
</style>
