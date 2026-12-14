<script lang="ts">
  // An integration of a Git profile: its logo in its colour, the account, the host and where it is
  // (or that it is signed out or could not be reached), whether its picture is the profile's, and
  // the account's picture. Opened, it says how it
  // signs in, with which account, which e-mail its commits carry and which key it uses, and offers to
  // sign in again or disconnect. Opening it checks the sign-in, at most every five minutes.
  import { tick } from 'svelte';
  import {
    Button,
    CopyButton,
    CutText,
    HostAccount,
    HostLogo,
    Input,
    Select,
    SettingRow,
    Spinner,
    Tag,
    type Choice,
  } from '@monolith/design-system';
  import { ChevronRight } from '@monolith/design-system/icons';
  import { gitProfiles } from '$lib/git-profiles';
  import type {
    GitHostView,
    GitProfileView,
    HostOptions,
    HostPatch,
    SignInMethod,
    SshKeyView,
  } from '$lib/git-profiles/contract';
  import {
    commitEmailChoices,
    emailProblem,
    FIELD_WORDS,
    hostKeys,
    hostLine,
    hostTitle,
    METHOD_NAME,
    pictureHost,
    refusalText,
    sshKeyDetail,
  } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    profile: GitProfileView;
    host: GitHostView;
    open: boolean;
    disabled: boolean;
    ontoggle: () => void;
  }

  let { profile, host, open, disabled, ontoggle }: Props = $props();
  const t = i18n.t;
  /** The row "Other…" of the commit e-mails: no address is empty. */
  const OTHER = '';
  /** The row "Default key": no fingerprint is empty, and an empty key is the one SSH chooses. */
  const DEFAULT_KEY = '';
  /** The menus of an open row are as wide as a profile menu. */
  const MENU = 322;
  /** The profile's own e-mail, which the core keeps as none (an empty patch). */
  const own = (email: string): boolean =>
    email.trim().toLowerCase() === profile.authorEmail.trim().toLowerCase();

  let checking = $state(false);
  let options = $state.raw<HostOptions | null>(null);
  let keys = $state.raw<readonly SshKeyView[] | null>(null);
  let failed = $state<string | null>(null);
  let typing = $state(false);
  let typed = $state('');
  let typedProblem = $state<string | null>(null);
  let field = $state<HTMLInputElement | null>(null);

  let line = $derived(
    host.state === 'signedOut'
      ? t('gitProfiles.host.signedOut', { address: host.address })
      : host.state === 'unreachable'
        ? t('gitProfiles.host.unreachable', { address: host.address })
        : hostLine(host),
  );
  let tone = $derived<'muted' | 'error' | 'attention'>(
    host.state === 'signedOut' ? 'error' : host.state === 'unreachable' ? 'attention' : 'muted',
  );
  let ssh = $derived(host.method === 'sshKey');
  /** Its account's picture stands for the profile. */
  let pictured = $derived(pictureHost(profile)?.id === host.id);

  // Without Git there is nothing to check.
  $effect(() => {
    if (open && !disabled) void look();
  });

  async function look(): Promise<void> {
    checking = true;
    const [read] = await Promise.all([
      gitProfiles.hostOptions(host),
      gitProfiles.checkHost(host),
      ssh ? readKeys() : Promise.resolve(),
    ]);
    checking = false;
    if (read.status === 'ok') options = read.data;
  }

  async function readKeys(): Promise<void> {
    const read = await gitProfiles.sshKeys();
    if (read.status === 'ok') keys = hostKeys(read.data);
    else failed = refusalText(t, read.error);
  }

  async function change(patch: HostPatch): Promise<void> {
    failed = null;
    const refused = await gitProfiles.updateHost(host, patch);
    if (refused) failed = refusalText(t, refused, { address: host.address });
  }

  let methods = $derived<Choice<SignInMethod>[]>(
    [...new Set([host.method, ...(options?.methods ?? [])])].map((m) => ({
      value: m,
      label: t(METHOD_NAME[m]),
    })),
  );
  /** GitHub on the machine's sign-in with several accounts in Credential Manager. */
  let accounts = $derived(
    host.kind === 'github' &&
      (profile.machine || host.machineSignIn) &&
      host.method === 'credentialManager' &&
      (options?.accounts.length ?? 0) > 1
      ? (options?.accounts ?? []).map((a): Choice => ({ value: a, label: a }))
      : null,
  );
  let emails = $derived<Choice[]>([
    ...commitEmailChoices(profile, host).map((e): Choice => ({ value: e, label: e })),
    { value: OTHER, label: t('gitProfiles.host.otherEmail') },
  ]);
  let keyId = $derived(keys?.find((k) => k.fingerprint === host.ssh?.key?.fingerprint)?.id ?? null);
  let keyChoices = $derived<Choice[]>([
    { value: DEFAULT_KEY, label: t('gitProfiles.host.defaultKey') },
    ...(keys ?? []).map((k): Choice => ({ value: k.id, label: k.name, detail: sshKeyDetail(k) })),
  ]);
  let again = $derived(
    ssh
      ? t('gitProfiles.host.check')
      : host.method === 'token'
        ? t('gitProfiles.host.replaceToken')
        : t('gitProfiles.host.again'),
  );

  async function chooseEmail(value: string): Promise<void> {
    if (value !== OTHER) return change({ commitEmail: own(value) ? '' : value });
    typed = host.commitEmail ?? '';
    typedProblem = null;
    typing = true;
    await tick();
    field?.focus();
    field?.select();
  }

  async function saveTyped(): Promise<void> {
    if (!typing) return;
    const email = typed.trim();
    const problem = emailProblem(email);
    if (problem) {
      typedProblem = t(FIELD_WORDS[problem]);
      return;
    }
    typing = false;
    await change({ commitEmail: own(email) ? '' : email });
  }

  function typedKeys(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void saveTyped();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      typing = false;
      typedProblem = null;
    }
  }

  /** The public half of the host's key, for Copy; null where it could not be read, which is said. */
  async function publicKey(): Promise<string | null> {
    if (!keyId) return null;
    const key = await gitProfiles.publicKey(keyId);
    if (key.status === 'ok') return key.data;
    failed = refusalText(t, key.error);
    return null;
  }

  /** Esc inside an open row closes it; the focus goes back to its head. */
  function closeOnEsc(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    ontoggle();
    void tick().then(() => document.querySelector<HTMLElement>(`[data-host-row="${host.id}"]`)?.focus());
  }
</script>

<SettingRow
  label={hostTitle(host)}
  detail={line}
  detailTone={tone}
  tight
  {disabled}
  aria-expanded={open && !disabled}
  data-host-row={host.id}
  data-host-state={host.state}
  data-measure="host-row"
  onclick={ontoggle}
>
  {#snippet leading()}<HostLogo kind={host.kind} tile label={host.name} />{/snippet}
  {#if pictured}<Tag text={t('gitProfiles.host.picture')} data-host-pictured />{/if}
  {#if host.picture}
    <HostAccount name={hostTitle(host)} picture={host.picture} size={22} />
  {:else}
    <span class="shrink-0 text-label text-faint" data-host-no-picture>{t('gitProfiles.host.noPicture')}</span>
  {/if}
  {#if checking}
    <Spinner />
  {:else}
    <ChevronRight
      size={16}
      class={[
        'shrink-0 text-fg transition-transform motion-reduce:transition-none',
        open && !disabled && 'rotate-90',
      ]}
    />
  {/if}
</SettingRow>
{#if open && !disabled}
  <!-- svelte-ignore a11y_no_static_element_interactions (Esc closes the row it is in) -->
  <div
    class="grid pt-0.5 pr-card pb-3.5 pl-[calc(var(--space-card)+var(--space-control-sm)+--spacing(3))]"
    data-attached
    data-host-open={host.id}
    onkeydown={closeOnEsc}
  >
    {#if methods.length > 1}
      <div class="flex min-h-row-card items-center gap-3">
        <CutText text={t('gitProfiles.host.signInWith')} class="flex-1 text-muted" />
        <!-- Another way is another sign-in: the dialog makes it, the one before stays until then. -->
        <Select
          label={t('gitProfiles.host.signInWith')}
          value={host.method}
          items={methods}
          menuWidth={MENU}
          {disabled}
          onchange={(method) => gitProfiles.againHost(host, { method })}
        />
      </div>
    {/if}
    {#if accounts}
      <div class="flex min-h-row-card items-center gap-3">
        <CutText text={t('gitProfiles.host.account')} class="flex-1 text-muted" />
        <Select
          label={t('gitProfiles.host.account')}
          value={host.username ?? null}
          items={accounts}
          placeholder={t('gitProfiles.host.chooseAccount')}
          menuWidth={MENU}
          {disabled}
          onchange={(account) => void change({ account })}
        />
      </div>
    {/if}
    <!-- Whatever way it signs in, commits pushed to it carry this address. -->
    <div class="flex min-h-row-card items-center gap-3">
      <CutText text={t('gitProfiles.host.commitEmail')} class="flex-1 text-muted" />
      {#if typing}
        <Input
          bind:ref={field}
          bind:value={typed}
          type="email"
          size="sm"
          maxlength={254}
          spellcheck={false}
          invalid={typedProblem !== null}
          aria-label={t('gitProfiles.host.commitEmail')}
          class="w-field shrink"
          oninput={() => (typedProblem = null)}
          onkeydown={typedKeys}
          onblur={() => void saveTyped()}
        />
      {:else}
        <Select
          label={t('gitProfiles.host.commitEmail')}
          value={host.commitEmail ?? profile.authorEmail}
          items={emails}
          menuWidth={MENU}
          {disabled}
          onchange={(value) => void chooseEmail(value)}
        />
      {/if}
    </div>
    {#if typedProblem}<p class="pb-1 text-label text-error" role="alert">{typedProblem}</p>{/if}
    {#if ssh}
      <div class="flex min-h-row-card items-center gap-3">
        <CutText text={t('gitProfiles.host.key')} class="flex-1 text-muted" />
        <Select
          label={t('gitProfiles.host.key')}
          value={keyId ?? DEFAULT_KEY}
          items={keyChoices}
          menuWidth={MENU}
          {disabled}
          onchange={(id) => void change({ keyId: id })}
        />
      </div>
    {/if}
    {#if failed}<p class="pb-1 text-label text-error" role="alert">{failed}</p>{/if}
    <div class="flex items-center gap-2 pt-2">
      <!-- Its words on the labels' column: the ghost's border and padding (10 px in either look) stand out before it. -->
      <Button
        variant="ghost"
        size="sm"
        class="-ml-2.5"
        {disabled}
        onclick={() => gitProfiles.againHost(host)}
        data-host-again
      >
        {again}
      </Button>
      {#if ssh && keyId}
        <CopyButton
          text={publicKey}
          label={t('gitProfiles.copyPublicKey')}
          words="ghost"
          size="sm"
          {disabled}
        />
      {/if}
      <span class="min-w-0 flex-1"></span>
      <Button variant="danger" size="sm" {disabled} onclick={() => void gitProfiles.askDisconnect(host)}>
        {t('gitProfiles.host.disconnect')}
      </Button>
    </div>
  </div>
{/if}
