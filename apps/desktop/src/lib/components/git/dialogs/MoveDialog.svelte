<script lang="ts">
  // Moving a branch to a commit (docs/design/redesign/git.md 2.9): what becomes of the changes. Discarding
  // them lists the files that lose theirs.
  import { Button, Dialog, Segmented } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import type { OpNeed, ResetMode } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import NameList from './NameList.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    commit: string;
    onclose: () => void;
  }

  let { open, repo, commit, onclose }: Props = $props();
  const t = i18n.t;

  let mode = $state<ResetMode>('mixed');
  let lost = $derived([
    ...new Set((repo.detail?.files ?? []).filter((e) => !e.untracked).map((e) => e.path)),
  ]);
  let more = $derived(repo.detail?.truncated ?? false);

  /** The question names nothing but what stood here. */
  const seen = (need: OpNeed) =>
    need.kind === 'resetHard' && !more && need.files.every((f) => lost.includes(f))
      ? ({ kind: 'yes' } as const)
      : null;

  function move() {
    onclose();
    void repo.act({ op: 'reset', commit, mode }, seen);
  }
</script>

<Dialog
  {open}
  title={t('git.dialog.move', { branch: visibleText(repo.head?.label ?? ''), hash: commit.slice(0, 7) })}
  kind="alert"
  initialFocus="safe"
  {onclose}
>
  <Segmented
    value={mode}
    label={t('git.dialog.moveMode')}
    items={[
      { value: 'soft', label: t('git.dialog.moveSoft') },
      { value: 'mixed', label: t('git.dialog.moveMixed') },
      { value: 'hard', label: t('git.dialog.moveHard') },
    ]}
    onchange={(next) => (mode = next)}
  />
  {#if mode === 'hard'}
    <p class="text-muted">{t(lost.length > 0 ? 'git.dialog.moveLost' : 'git.dialog.moveNothing')}</p>
    {#if lost.length > 0}<NameList names={lost} most={8} {more} danger />{/if}
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button variant={mode === 'hard' && lost.length > 0 ? 'danger' : 'primary'} onclick={move}>
      {t('git.dialog.moveDo')}
    </Button>
  {/snippet}
</Dialog>
