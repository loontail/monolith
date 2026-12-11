<script lang="ts">
  // "Clone into this folder": the folder itself while it is empty,
  // else a new one in it, called as the repository. Its button shows the Git profile the core gives a
  // clone of the address typed until another is picked.
  import { Button, CutText, Dialog, ProgressBar, Spinner } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git, gitOps } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitFailure } from '$lib/git/api';
  import { addressProblem, cloneName, pathIn } from '$lib/git/names';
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
  /** The user's pick of a Git profile. */
  let chosen = $state<string | null>(null);
  /** The profile the core gives a clone of `url`; the last answer stays while the next is asked. */
  let given = $state.raw<{ url: string; id: string | null } | null>(null);
  $effect(() => {
    const url = address.trim();
    // A profile made or connected to a host meanwhile may be the answer now.
    void gitProfiles.profiles;
    let ended = false;
    void gitProfiles.cloneProfile(projectId, url).then((id) => {
      if (!ended) given = { url, id };
    });
    return () => {
      ended = true;
    };
  });
  /** What the button shows: the pick, else the core's answer; undefined until it has one. */
  let shown = $derived(
    gitProfiles.view(chosen)?.id ?? (given ? (gitProfiles.view(given.id)?.id ?? null) : undefined),
  );
  /** What the clone is made as: an answer for another address is asked again by the core. */
  let profile = $derived(
    gitProfiles.view(chosen)?.id ?? (given?.url === address.trim() ? (shown ?? null) : null),
  );
  let progress = $state.raw<Progress | null>(null);
  let failure = $state.raw<GitFailure | null>(null);
  let folder = $derived(app.project(projectId)?.path ?? '');
  let valid = $derived(address.trim() !== '' && addressProblem(address) === null);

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
  let into = $derived.by(() => {
    if (empty === null || !valid) return null;
    return empty ? folder : pathIn(folder, cloneName(address));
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
    const result = await gitOps.clone(projectId, address.trim(), run, profile);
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
      <CutText
        text={t('git.dialog.cloneTo', { path: visibleText(into) })}
        tip
        class="text-label text-faint"
      />
    {/if}
  </form>
  {#if gitProfiles.profiles.length > 0}
    <!-- The ring stands in the column of the address: the chip's border and padding go out to the left. -->
    <div class="-ml-2.5 flex min-w-0" data-clone-profile>
      <IdentityPicker value={shown} onpick={(id) => (chosen = id)} disabled={progress !== null} />
    </div>
  {/if}
  {#if progress}
    <!-- A spinner says it runs; the bar how far, where Git says so (its row kept meanwhile). -->
    <div class="grid gap-2" role="status">
      <span class="flex min-w-0 items-center gap-2">
        <Spinner />
        <CutText text={phase} class="text-label text-muted" />
      </span>
      {#if progress.percent !== null}
        <ProgressBar value={progress.percent} width="full" label={phase} />
      {:else}
        <span class="h-meter" aria-hidden="true"></span>
      {/if}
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
    <Button type="submit" {form} variant="primary" hint="Enter" busy={progress !== null} disabled={!valid}>
      {t('git.dialog.cloneDo')}
    </Button>
  {/snippet}
</Dialog>
