<script lang="ts">
  // The dialogs of Git, mounted once over the window: what SSH asks for a
  // running operation stands over everything, then the core's question, then the dialog a click asked for.
  // One that closes stays for the end of its motion.
  import { ConfirmDialog } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitDialogs, gitOps } from '$lib/git';
  import type { GitDialog } from '$lib/git/dialogs.svelte';
  import { validName } from '$lib/git/names';
  import type { Ask, Prompt } from '$lib/git/ops.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import NewWorktreeDialog from '../worktrees/NewWorktreeDialog.svelte';
  import RemoveWorktreeDialog from '../worktrees/RemoveWorktreeDialog.svelte';
  import AddRemoteDialog from './add-remote/AddRemoteDialog.svelte';
  import AskDialog from './AskDialog.svelte';
  import CloneDialog from './CloneDialog.svelte';
  import OutputDialog from './OutputDialog.svelte';
  import PromptDialog from './PromptDialog.svelte';
  import RemoteDialog from './RemoteDialog.svelte';
  import SquashDialog from './SquashDialog.svelte';
  import TagDialog from './TagDialog.svelte';
  import TextDialog from './TextDialog.svelte';
  import UpstreamDialog from './UpstreamDialog.svelte';

  const t = i18n.t;

  let prompt = $derived(gitOps.prompt);
  let ask = $derived(gitOps.ask);
  let shown = $derived(gitDialogs.shown);
  let lastPrompt = $state.raw<Prompt | null>(null);
  let lastAsk = $state.raw<Ask | null>(null);
  let last = $state.raw<GitDialog | null>(null);
  $effect.pre(() => {
    if (prompt) lastPrompt = prompt;
    if (ask) lastAsk = ask;
    if (shown) last = shown;
  });

  const close = () => gitDialogs.close();

  function badBranch(dialog: Extract<GitDialog, { kind: 'renameBranch' | 'stashBranch' }>, text: string) {
    if (!validName(text)) return t('git.dialog.badName');
    return dialog.repo.refs?.locals.some((b) => b.name === text) ? t('git.dialog.takenBranch') : null;
  }
  function badRemote(dialog: Extract<GitDialog, { kind: 'renameRemote' }>, text: string) {
    if (!validName(text)) return t('git.dialog.badName');
    return dialog.repo.detail?.remotes.some((r) => r.name === text) ? t('git.dialog.takenRemote') : null;
  }
</script>

{#if lastAsk}
  {#key lastAsk}<AskDialog ask={lastAsk} open={ask === lastAsk && prompt === null} />{/key}
{/if}

{#if lastPrompt}
  {#key lastPrompt}<PromptDialog prompt={lastPrompt} open={prompt === lastPrompt} />{/key}
{/if}

{#if last}
  {#key last}{@render dialog(
      last,
      shown === last && ask === null && (prompt === null || last.kind === 'clone'),
    )}{/key}
{/if}

<NewWorktreeDialog />
<RemoveWorktreeDialog />

{#snippet dialog(d: GitDialog, open: boolean)}
  {#if d.kind === 'addRemote'}
    <AddRemoteDialog {open} repo={d.repo} publish={d.publish ?? false} onclose={close} />
  {:else if d.kind === 'editAddress'}
    <RemoteDialog {open} repo={d.repo} remote={{ name: d.remote, address: d.address }} onclose={close} />
  {:else if d.kind === 'renameRemote'}
    <TextDialog
      {open}
      title={t('git.dialog.renameRemote', { name: visibleText(d.remote) })}
      label={t('git.dialog.name')}
      value={d.remote}
      problem={(text) => badRemote(d, text)}
      action={t('git.dialog.rename')}
      waits={t('git.dialog.typeNewName')}
      onsubmit={(to) => {
        close();
        void d.repo.act({ op: 'remoteRename', from: d.remote, to });
      }}
      onclose={close}
    />
  {:else if d.kind === 'removeRemote'}
    <ConfirmDialog
      {open}
      title={t('git.dialog.removeRemote', { remote: visibleText(d.remote) })}
      text={t('git.dialog.removeRemoteText')}
      confirm={{ label: t('git.dialog.remove'), danger: true }}
      onconfirm={() => {
        close();
        void d.repo.act({ op: 'remoteRemove', name: d.remote });
      }}
      oncancel={close}
    />
  {:else if d.kind === 'renameBranch'}
    <TextDialog
      {open}
      title={t('git.dialog.renameBranch', { name: visibleText(d.name) })}
      label={t('git.dialog.branchName')}
      value={d.name}
      problem={(text) => badBranch(d, text)}
      action={t('git.dialog.rename')}
      waits={t('git.dialog.typeNewName')}
      onsubmit={(to) => {
        close();
        void d.repo.act({ op: 'branchRename', from: d.name, to });
      }}
      onclose={close}
    />
  {:else if d.kind === 'upstream'}
    <UpstreamDialog {open} repo={d.repo} name={d.name} current={d.current} onclose={close} />
  {:else if d.kind === 'deleteTag'}
    <ConfirmDialog
      {open}
      title={t('git.dialog.deleteTag', { name: visibleText(d.name) })}
      confirm={{ label: t('git.dialog.delete'), danger: true }}
      onconfirm={() => {
        close();
        void d.repo.act({ op: 'tagDelete', name: d.name });
      }}
      oncancel={close}
    />
  {:else if d.kind === 'renameStash'}
    <TextDialog
      {open}
      title={t('git.dialog.renameStash')}
      label={t('git.dialog.stashMessage')}
      value={d.stash.message}
      action={t('git.dialog.rename')}
      waits={t('git.dialog.typeNewMessage')}
      onsubmit={(message) => {
        close();
        void d.repo.act({ op: 'stashRename', oid: d.stash.oid, message });
      }}
      onclose={close}
    />
  {:else if d.kind === 'dropStash'}
    <ConfirmDialog
      {open}
      title={t('git.dialog.dropStash', { stash: visibleText(d.stash.message) })}
      confirm={{ label: t('git.dialog.drop'), danger: true }}
      onconfirm={() => {
        close();
        void d.repo.act({ op: 'stashDrop', oid: d.stash.oid });
      }}
      oncancel={close}
    />
  {:else if d.kind === 'stashBranch'}
    <TextDialog
      {open}
      title={t('git.dialog.newBranch')}
      label={t('git.dialog.branchName')}
      value=""
      problem={(text) => badBranch(d, text)}
      action={t('git.dialog.create')}
      waits={t('git.dialog.typeName')}
      onsubmit={(name) => {
        close();
        void d.repo.act({ op: 'stashBranch', oid: d.stash.oid, name });
      }}
      onclose={close}
    />
  {:else if d.kind === 'stash'}
    <TextDialog
      {open}
      title={t('git.dialog.stash')}
      label={t('git.dialog.stashMessage')}
      value=""
      action={t('git.dialog.stashDo')}
      waits={t('git.dialog.typeMessage')}
      onsubmit={(message) => {
        close();
        d.repo.stash(message);
      }}
      onclose={close}
    />
  {:else if d.kind === 'tag'}
    <TagDialog {open} repo={d.repo} commit={d.commit} onclose={close} />
  {:else if d.kind === 'squash'}
    <SquashDialog {open} repo={d.repo} commits={d.commits} onclose={close} />
  {:else if d.kind === 'clone'}
    <CloneDialog {open} projectId={d.projectId} onclose={close} />
  {:else if d.kind === 'output'}
    <OutputDialog {open} repo={d.repo} op={d.op} of={d.of} hook={d.hook} onclose={close} />
  {/if}
{/snippet}
