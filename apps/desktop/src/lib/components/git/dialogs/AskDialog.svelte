<script lang="ts">
  // A question of the core about an operation: nothing has changed yet,
  // and the user's answer sends the same operation again.
  import { Button, CardList, ConfirmDialog, Dialog, ItemRow, MonoText, RadioGroup } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitOps } from '$lib/git';
  import type { OpAnswer } from '$lib/git/api';
  import { split } from '$lib/git/changes';
  import type { Ask } from '$lib/git/ops.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import ChooseRemote from './ChooseRemote.svelte';
  import NameList from './NameList.svelte';
  import PublishDialog from './PublishDialog.svelte';

  let { ask, open }: { ask: Ask; open: boolean } = $props();
  const t = i18n.t;
  /** How long a button that runs something, or that loses something, must be on screen, ms. */
  const SETTLE = 700;

  let need = $derived(ask.need);
  let repo = $derived(ask.target as RepoState);
  let name = $derived(visibleText(repo.view.name));
  const answer = (value: OpAnswer) => gitOps.answer(value);
  const dismiss = () => gitOps.dismiss();
  const yes = () => answer({ kind: 'yes' });

  /** The choice of a dialog that has some. */
  let target = $state<string | null>(null);
  let parent = $state<string | null>('1');

  const names = (files: readonly string[]) => files.map(visibleText).join(', ');
  const fileName = (path: string) => visibleText(split(path).name);
</script>

{#snippet cancel()}
  <Button variant="ghost" data-safe onclick={dismiss}>{t('ui.cancel')}</Button>
{/snippet}

{#if need.kind === 'programs'}
  {@const items = need.items}
  <Dialog
    {open}
    title={t('git.dialog.programs', { repo: name })}
    kind="alert"
    initialFocus="safe"
    settleMs={SETTLE}
    onclose={dismiss}
  >
    <CardList>
      {#each items as item (item.sha + item.name)}
        <ItemRow
          title={visibleText(item.name)}
          status={{ text: t(item.changed ? 'git.dialog.changed' : 'git.dialog.new'), tone: 'attention' }}
        >
          {#snippet detail()}<MonoText text={visibleText(item.detail)} path />{/snippet}
        </ItemRow>
      {/each}
    </CardList>
    {#snippet actions(gate)}
      {@render cancel()}
      <Button
        variant="primary"
        disabled={!gate.armed}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) answer({ kind: 'programs', shas: items.map((i) => i.sha) });
        }}
      >
        {t('git.dialog.allow')}
      </Button>
    {/snippet}
  </Dialog>
{:else if need.kind === 'overwritten'}
  <Dialog {open} title={t('git.dialog.overwritten')} kind="alert" initialFocus="primary" onclose={dismiss}>
    <NameList names={[...need.files, ...need.untracked]} most={8} />
    {#snippet actions()}
      {@render cancel()}
      <Button variant="quiet" onclick={() => answer({ kind: 'stash' })}>{t('git.dialog.stashThem')}</Button>
      <Button variant="primary" onclick={() => answer({ kind: 'carry' })}>{t('git.dialog.carry')}</Button>
    {/snippet}
  </Dialog>
{:else if need.kind === 'forcePush'}
  {@const expected = need.expected}
  {@const upstream = visibleText(need.upstream)}
  <Dialog
    {open}
    title={t('git.dialog.replace', { upstream })}
    kind="alert"
    initialFocus="safe"
    settleMs={SETTLE}
    class={need.isDefault ? 'replaces-default' : undefined}
    onclose={dismiss}
  >
    <p class="text-muted">{t('git.dialog.replaceText', { upstream })}</p>
    <NameList names={need.theirs} most={5} more={need.more} danger />
    {#snippet actions(gate)}
      {@render cancel()}
      <Button
        variant="danger"
        disabled={!gate.armed}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) answer({ kind: 'force', expected });
        }}
      >
        {t('git.dialog.replaceDo')}
      </Button>
    {/snippet}
  </Dialog>
{:else if need.kind === 'pushTarget'}
  {@const options = need.options}
  {@const picked = target ?? options[0] ?? ''}
  <Dialog {open} title={t('git.dialog.pushTo')} size="sm" onclose={dismiss}>
    <RadioGroup value={picked} label={t('git.dialog.pushTo')} onchange={(v) => (target = v)}>
      <CardList>
        {#each options as option, i (option)}
          <ItemRow
            {option}
            title={visibleText(option)}
            value={i === 0 ? t('git.dialog.pushToNew') : undefined}
          />
        {/each}
      </CardList>
    </RadioGroup>
    {#snippet actions()}
      {@render cancel()}
      <Button variant="primary" onclick={() => answer({ kind: 'target', name: picked })}>
        {t('git.dialog.push')}
      </Button>
    {/snippet}
  </Dialog>
{:else if need.kind === 'pushHost'}
  {@const host = need.host}
  <Dialog
    {open}
    title={t('git.dialog.pushHost', { host: visibleText(host) })}
    kind="alert"
    initialFocus="safe"
    settleMs={SETTLE}
    onclose={dismiss}
  >
    <p class="text-muted">{t(need.rewritten ? 'git.dialog.pushRewritten' : 'git.dialog.pushHostText')}</p>
    <MonoText text={visibleText(need.address)} />
    {#snippet actions(gate)}
      {@render cancel()}
      <Button
        variant="primary"
        disabled={!gate.armed}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) answer({ kind: 'host', host });
        }}
      >
        {t('git.dialog.push')}
      </Button>
    {/snippet}
  </Dialog>
{:else if need.kind === 'chooseRemote'}
  <ChooseRemote
    {open}
    remotes={need.remotes}
    onpick={(remote) => answer({ kind: 'remote', name: remote })}
    onclose={dismiss}
  />
{:else if need.kind === 'publish'}
  <PublishDialog
    {open}
    {repo}
    tried={ask.tried}
    onpublish={(to) => answer({ kind: 'publish', to })}
    onclose={dismiss}
  />
{:else if need.kind === 'unmerged'}
  <!-- Delete branch: the core always asks, and names the commits only this branch has. -->
  {@const lost = need.subjects.length > 0 || need.more}
  <ConfirmDialog
    {open}
    title={t('git.dialog.deleteBranch', { name: visibleText(need.branch) })}
    text={lost ? t('git.dialog.unmerged') : undefined}
    confirm={{ label: t('git.dialog.delete'), danger: true }}
    onconfirm={yes}
    oncancel={dismiss}
  >
    {#if lost}<NameList names={need.subjects} most={5} more={need.more} danger />{/if}
  </ConfirmDialog>
{:else if need.kind === 'discard'}
  {@const all = [...need.files, ...need.untracked]}
  <ConfirmDialog
    {open}
    title={all.length === 1
      ? t('git.dialog.discardOne', { file: fileName(all[0] ?? '') })
      : t('git.dialog.discardMany')}
    confirm={{ label: t('git.dialog.discard'), danger: true }}
    onconfirm={yes}
    oncancel={dismiss}
  >
    {#if all.length > 1}<NameList names={all} most={8} />{/if}
    {#if need.untracked.length > 0}<p class="text-muted">{t('git.dialog.discardNew')}</p>{/if}
    {#if need.snapshotMissing.length > 0}
      <p class="text-error">{t('git.dialog.discardGone', { files: names(need.snapshotMissing) })}</p>
    {/if}
  </ConfirmDialog>
{:else if need.kind === 'remoteDelete'}
  <ConfirmDialog
    {open}
    title={t('git.dialog.deleteFrom', { name: visibleText(need.name), remote: visibleText(need.remote) })}
    confirm={{ label: t('git.dialog.delete'), danger: true }}
    settleMs={SETTLE}
    onconfirm={yes}
    oncancel={dismiss}
  />
{:else if need.kind === 'mergeParent'}
  {@const parents = need.parents}
  <Dialog {open} title={t('git.dialog.side')} size="sm" onclose={dismiss}>
    <RadioGroup value={parent} label={t('git.dialog.side')} onchange={(v) => (parent = v)}>
      <CardList>
        {#each parents as side, i (side.id)}
          <ItemRow option={String(i + 1)} title={visibleText(side.subject)} value={side.id.slice(0, 7)} />
        {/each}
      </CardList>
    </RadioGroup>
    {#snippet actions()}
      {@render cancel()}
      <Button variant="primary" onclick={() => answer({ kind: 'mainline', parent: Number(parent) })}>
        {t(ask.op.op === 'revert' ? 'git.dialog.revert' : 'git.dialog.pick')}
      </Button>
    {/snippet}
  </Dialog>
{:else if need.kind === 'markers'}
  <ConfirmDialog
    {open}
    title={need.files.length === 1
      ? t('git.dialog.markers', { file: fileName(need.files[0] ?? '') })
      : t('git.dialog.markersMany')}
    confirm={{ label: t(ask.op.op === 'proceed' ? 'git.dialog.continue' : 'git.dialog.resolved') }}
    onconfirm={yes}
    oncancel={dismiss}
  >
    {#if need.files.length > 1}<NameList names={need.files} most={8} />{/if}
  </ConfirmDialog>
{:else if need.kind === 'resetHard'}
  <!-- Move the branch here, Discard changes: the files it writes over. -->
  {@const count = need.files.length}
  {@const to = ask.op.op === 'reset' ? ask.op.commit.slice(0, 7) : ''}
  <ConfirmDialog
    {open}
    title={count === 1
      ? t('git.dialog.discardOne', { file: fileName(need.files[0] ?? '') })
      : t('git.dialog.discardCount', { count })}
    text={t('git.dialog.moveLost', { branch: visibleText(repo.head?.label ?? ''), hash: to })}
    confirm={{ label: t('git.dialog.discard'), danger: true }}
    onconfirm={yes}
    oncancel={dismiss}
  >
    <NameList names={need.files} most={8} danger />
  </ConfirmDialog>
{:else if need.kind === 'worktreeChecks'}
  <!-- The dialog that removes a worktree shows its checks itself; a refusal from elsewhere ends here. -->
  <ConfirmDialog
    {open}
    title={visibleText(need.branch ?? need.path)}
    confirm={{
      label: t('git.dialog.remove'),
      danger: true,
      why: need.canRemove ? undefined : t('worktree.remove.refused'),
    }}
    onconfirm={yes}
    oncancel={dismiss}
  >
    <NameList names={need.checks.flatMap((c) => c.items)} most={8} danger />
  </ConfirmDialog>
{/if}

<style>
  :global(.replaces-default [data-dialog-title]) {
    color: var(--attention-text);
  }
</style>
