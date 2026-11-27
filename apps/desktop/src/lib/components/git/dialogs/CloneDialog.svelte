<script lang="ts">
  // "Clone into this folder" (docs/design/redesign/git.md 2.9, 6.12): the folder itself while it is empty,
  // else a new one in it, called as the repository.
  import { Button, Dialog, ProgressBar } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitOps } from '$lib/git';
  import { gitApi, type GitFailure } from '$lib/git/api';
  import { addressProblem, cloneName } from '$lib/git/names';
  import { Progress } from '$lib/git/ops.svelte';
  import { failureText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { rootOf } from '$lib/workspace/roots';
  import IdentityPicker from '../../git-profiles/IdentityPicker.svelte';
  import AddressField from './AddressField.svelte';

  let { open, projectId, onclose }: { open: boolean; projectId: string; onclose: () => void } = $props();
  const t = i18n.t;
  const form = $props.id();

  let address = $state('');
  /** The profile the user picked; until then the one the core gives a new repository of the host. */
  let picked = $state<string | null>(null);
  /** What the core gives the address it was asked for: it shows only while that is the address. */
  let suggested = $state.raw<{ url: string; profile: string | null } | null>(null);
  let progress = $state.raw<Progress | null>(null);
  let failure = $state.raw<GitFailure | null>(null);
  let folder = $derived(app.project(projectId)?.path ?? '');
  let valid = $derived(address.trim() !== '' && addressProblem(address) === null);
  let url = $derived(valid ? address.trim() : '');
  let profile = $derived(picked ?? (suggested?.url === url ? suggested.profile : undefined));

  /** There is nothing in the folder; null: not known yet. */
  let empty = $state<boolean | null>(null);
  $effect(() => {
    const base = folder;
    let ended = false;
    void (async () => {
      const root = await rootOf({ scope: { kind: 'project', id: projectId }, base, path: '' });
      const listed = root ? await workspace.fsList(root.id, '').catch(() => null) : null;
      if (!ended && listed?.status === 'ok') empty = listed.data.entries.length === 0;
    })();
    return () => {
      ended = true;
    };
  });
  // Who the clone is made as follows the address's host, a moment after the typing stops.
  $effect(() => {
    const asked = url;
    let ended = false;
    const timer = setTimeout(async () => {
      const r = await gitApi.gitCloneProfile(projectId, asked).catch(() => null);
      if (!ended) suggested = { url: asked, profile: r?.status === 'ok' ? r.data : null };
    }, 250);
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  });
  let into = $derived.by(() => {
    if (empty === null || !valid) return null;
    return empty ? folder : `${folder.replace(/[\\/]+$/u, '')}\\${cloneName(address)}`;
  });

  let phase = $derived(
    progress === null
      ? ''
      : progress.phase !== null && progress.percent !== null
        ? t('git.strip.percent', { phase: visibleText(progress.phase), percent: progress.percent })
        : visibleText(progress.phase ?? progress.line ?? t('git.dialog.cloning')),
  );

  async function clone(event: SubmitEvent) {
    event.preventDefault();
    if (!valid || progress) return;
    const run = new Progress();
    progress = run;
    failure = null;
    // Without a pick the core decides by the address it clones, as it did for the button.
    const result = await gitOps.clone(projectId, address.trim(), picked, run);
    progress = null;
    if (result.kind === 'done') {
      git.cloned(projectId);
      onclose();
    } else if (result.kind === 'failed' && result.failure.code !== 'cancelled') failure = result.failure;
  }

  function cancel() {
    if (progress) void gitOps.cancel(progress);
    else onclose();
  }
</script>

<Dialog {open} title={t('git.dialog.clone')} busy={progress !== null} {onclose}>
  <form id={form} class="grid gap-2.5" onsubmit={clone}>
    <AddressField
      value={address}
      disabled={progress !== null}
      onchange={(text) => {
        address = text;
        failure = null;
      }}
    />
    {#if into}
      <p class="truncate text-label text-faint">{t('git.dialog.cloneTo', { path: visibleText(into) })}</p>
    {/if}
    <div class="-ml-1.5 flex">
      <IdentityPicker value={profile} onpick={(id) => (picked = id)} disabled={progress !== null} />
    </div>
  </form>
  {#if progress}
    <div class="grid gap-2" role="status">
      <p class="truncate text-label text-muted">{phase}</p>
      <ProgressBar value={progress.percent ?? 0} width="full" label={phase} />
    </div>
  {:else if failure?.code === 'nameTaken'}
    <p class="text-error" role="alert">
      {t('git.dialog.folderTaken', { name: visibleText(cloneName(address)) })}
    </p>
  {:else if failure}
    <p class="text-error" role="alert">{visibleText(failureText(failure, null, null))}</p>
  {/if}
  {#snippet actions()}
    <Button
      variant="ghost"
      data-safe
      disabled={progress !== null && (progress.id === null || progress.cancelled)}
      onclick={cancel}
    >
      {t('ui.cancel')}
    </Button>
    <Button type="submit" {form} variant="primary" busy={progress !== null} disabled={!valid}>
      {t('git.dialog.cloneDo')}
    </Button>
  {/snippet}
</Dialog>
