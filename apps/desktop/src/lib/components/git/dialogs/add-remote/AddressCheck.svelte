<script lang="ts">
  // Enter an address: the field says what kind of address it is and on which host, and whether that
  // host is one of the profile's integrations; Check access reads it with `git ls-remote` as the
  // repository's Git profile, only on the click, and says what it found.
  import { Button, Field, Input } from '$lib/components/ui';
  import { CircleCheck, CircleX, Plug } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitOps } from '$lib/git';
  import type { AccessCheck, RemoteHostView } from '$lib/git/api';
  import { addressProblem, isPlainHttp, type AddressProblem } from '$lib/git/names';
  import { Progress } from '$lib/git/ops.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  interface Props {
    repoId: string;
    address: string;
    /** The profile's label. */
    profile: string | null;
    hosts: readonly RemoteHostView[];
    onaddress: (text: string) => void;
  }

  let { repoId, address, profile, hosts, onaddress }: Props = $props();
  const t = i18n.t;

  const PROBLEMS: Readonly<Record<AddressProblem, MessageKey>> = {
    notAnAddress: 'git.dialog.badAddress',
    kind: 'git.dialog.addressKind',
    secret: 'git.dialog.addressSecret',
  };
  let problem = $derived(addressProblem(address));

  /** What the address is: SSH or HTTPS, its host, and the integration on that host. */
  let parsed = $derived.by(() => {
    const text = address.trim();
    if (text === '' || problem !== null) return null;
    const url = /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/]*@)?([^/:]+)/iu.exec(text);
    const scp = /^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)/u.exec(text);
    let kind: string;
    let host: string;
    if (url) {
      const scheme = (url[1] ?? '').toLowerCase();
      if (scheme === 'file') return { folder: true as const };
      kind = scheme.includes('ssh') ? 'SSH' : scheme.toUpperCase();
      host = (url[2] ?? '').toLowerCase();
    } else if (scp && !/^[a-z]:[\\/]/iu.test(text)) {
      kind = 'SSH';
      host = (scp[1] ?? '').toLowerCase();
    } else {
      return { folder: true as const };
    }
    const of = hosts.find((h) => {
      const at = (h.address.split('/')[0] ?? '').split(':')[0]?.toLowerCase() ?? '';
      return at === host || host.endsWith(`.${at}`);
    });
    return { folder: false as const, kind, host, of };
  });

  let hint = $derived.by(() => {
    if (!parsed) return undefined;
    if (parsed.folder) return t('git.addRemote.folder');
    if (parsed.of)
      return t('git.addRemote.addressOf', {
        kind: parsed.kind,
        login: visibleText(parsed.of.login),
        host: parsed.of.name,
      });
    return t('git.addRemote.addressHint', { kind: parsed.kind, host: visibleText(parsed.host) });
  });

  let progress = $state<Progress | null>(null);
  let result = $state.raw<{ address: string; check: AccessCheck } | null>(null);
  /** What was found is of the address it was found for. */
  let shown = $derived(result !== null && result.address === address.trim() ? result.check : null);
  let checkable = $derived(address.trim() !== '' && problem === null && parsed !== null && !parsed.folder);

  async function check() {
    const asked = address.trim();
    const running = new Progress();
    progress = running;
    const found = await gitOps.checkAccess(repoId, asked, running);
    if (progress === running) progress = null;
    if (found) result = { address: asked, check: found };
  }

  function cancel() {
    if (progress) void gitOps.cancel(progress);
  }
</script>

<div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5" data-remote-address-pane>
  <Field label={t('git.addRemote.address')} error={problem === null ? null : t(PROBLEMS[problem])} {hint}>
    {#snippet children({ id, describedby, invalid })}
      <Input
        bind:value={() => address, onaddress}
        {id}
        {invalid}
        mono
        size="sm"
        maxlength={2048}
        aria-describedby={describedby}
        data-git-address
      />
      {#if problem === null && isPlainHttp(address)}
        <p class="text-label text-attention">{t('git.dialog.addressPlain')}</p>
      {/if}
    {/snippet}
  </Field>
  <div class="flex min-w-0 flex-wrap items-center gap-2">
    <Button
      size="sm"
      icon={Plug}
      busy={progress !== null}
      disabled={!checkable}
      onclick={check}
      data-remote-check
    >
      {t('git.addRemote.check')}
    </Button>
    {#if progress?.cancellable}
      <Button variant="ghost" size="sm" onclick={cancel}>{t('ui.cancel')}</Button>
    {/if}
    <span class="min-w-0 text-label text-faint">
      {profile
        ? t('git.addRemote.checkHint', { profile: visibleText(profile) })
        : t('git.addRemote.checkHintNone')}
    </span>
  </div>
  {#if shown?.kind === 'reachable'}
    <div
      class="flex items-start gap-2.5 rounded-md border border-line px-3 py-[9px] text-row"
      role="status"
      data-remote-access="ok"
    >
      <CircleCheck size={16} class="mt-0.5 shrink-0 text-ok" />
      <span class="min-w-0 flex-1">
        {#if shown.branches === 0}
          {t('git.addRemote.reachableEmpty')}
        {:else if shown.branches === 1}
          {t('git.addRemote.reachableOne', { head: visibleText(shown.head ?? '') })}
        {:else}
          {t('git.addRemote.reachable', { n: shown.branches, head: visibleText(shown.head ?? '') })}
        {/if}
      </span>
    </div>
  {:else if shown?.kind === 'failed'}
    <div
      class="flex items-start gap-2.5 rounded-md border border-line px-3 py-[9px] text-row"
      role="alert"
      data-remote-access="failed"
    >
      <CircleX size={16} class="mt-0.5 shrink-0 text-error" />
      <span class="grid min-w-0 flex-1 gap-0.5">
        <span>
          {profile
            ? t('git.addRemote.unreachable', { profile: visibleText(profile) })
            : t('git.addRemote.unreachableNone')}
        </span>
        {#if shown.failure.line}
          <span class="text-label wrap-anywhere text-muted">{visibleText(shown.failure.line)}</span>
        {/if}
      </span>
    </div>
  {/if}
</div>
