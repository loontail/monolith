<script lang="ts">
  // "Connect a host" and "Sign in to {name}" (docs/design/redesign/git-profiles.md 2.2): the kind of
  // host, its address and how it signs in; then where the sign-in is, step by step, as the core says.
  // Over Settings and over the window alike (an entry of the shell's dialogs). Esc and Cancel end a
  // running sign-in first. A typed token is handed over once.
  import {
    Button,
    CardList,
    ChoiceTiles,
    Dialog,
    HostBadge,
    Input,
    RadioGroup,
    Select,
    SettingRow,
    Spinner,
    type Choice,
  } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import type { SignInMethod, SshKeyView } from '$lib/git-profiles/contract';
  import {
    ADDRESS,
    codeWords,
    HOST_LETTER,
    hostKeys,
    KIND_NAME,
    METHOD_NAME,
    publisherOf,
    refusalText,
    sshKeyDetail,
    TILE_KINDS,
    useToken,
  } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import NewKeyDialog from './NewKeyDialog.svelte';

  const t = i18n.t;
  const form = $props.id();
  const flow = gitProfiles.flow;
  /** The row "Another account" of the accounts. */
  const ANOTHER = '';
  /** The row "Default key": SSH chooses the key itself. */
  const DEFAULT_KEY = '';

  let keys = $state.raw<readonly SshKeyView[]>([]);
  let making = $state(false);
  let copied = $state(false);

  let again = $derived(flow.againHost);
  let step = $derived(flow.step);
  let running = $derived(flow.running);
  let method = $derived<SignInMethod | null>(flow.chosenMethod);
  let address = $derived(flow.readAddress ?? flow.address.trim());

  const BADGES = { github, gitlab, bitbucket, gitea, azureDevops: azure, ssh } as const;
  let tiles = $derived(
    TILE_KINDS.map((kind) => ({
      value: kind,
      label: t(KIND_NAME[kind]),
      disabled: running,
      leading: BADGES[kind],
    })),
  );
  let methods = $derived<Choice<SignInMethod>[]>(
    flow.methods.map((m) => ({ value: m, label: t(METHOD_NAME[m]) })),
  );
  let accounts = $derived<Choice[]>(
    flow.kind === 'github' && method === 'credentialManager' && (flow.options?.accounts.length ?? 0) > 0
      ? [
          ...(flow.options?.accounts ?? []).map((a): Choice => ({ value: a, label: a })),
          { value: ANOTHER, label: t('gitProfiles.connect.anotherAccount') },
        ]
      : [],
  );
  let keyChoices = $derived<Choice[]>([
    { value: DEFAULT_KEY, label: t('gitProfiles.host.defaultKey') },
    ...keys.map((k): Choice => ({ value: k.id, label: k.name, detail: sshKeyDetail(k) })),
  ]);
  let failure = $derived(flow.failure ? refusalText(t, flow.failure, { address }, true) : null);
  let optionsFailed = $derived(
    flow.optionsFailed ? refusalText(t, flow.optionsFailed, { address }, true) : null,
  );
  let addressProblem = $derived.by(() => {
    const problem = flow.addressProblem;
    return problem && problem !== 'empty'
      ? t(codeWords(problem) ?? 'gitProfiles.error.addressInvalid')
      : null;
  });
  let primary = $derived(
    {
      signIn: t('gitProfiles.connect.signIn'),
      connect: t('gitProfiles.connect.connect'),
      continue: t('gitProfiles.connect.continue'),
      trust: t('gitProfiles.connect.trust'),
      tryAgain: t('ui.tryAgain'),
      use: t('gitProfiles.connect.use', { account: step.kind === 'other' ? step.actual : '' }),
    }[flow.primary],
  );
  let waiting = $derived(
    step.kind === 'browser'
      ? t('gitProfiles.connect.browser')
      : step.kind === 'window'
        ? t('gitProfiles.connect.window')
        : step.kind === 'checking' || step.kind === 'starting'
          ? t('gitProfiles.connect.checking')
          : null,
  );
  let changedKey = $derived(flow.failure?.code === 'hostKeyChanged');
  /** "Published by GitHub": the host whose key it is, whatever tile it was reached through. */
  let publishedBy = $derived.by(() => {
    const by = publisherOf(address);
    return t('gitProfiles.connect.published', { host: 'key' in by ? t(by.key) : by.name });
  });

  $effect(() => {
    if (flow.open && method === 'sshKey') void readKeys();
  });

  async function readKeys(): Promise<void> {
    const read = await gitProfiles.sshKeys();
    if (read.status === 'ok') keys = hostKeys(read.data);
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void flow.submit();
  }

  async function copy(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access.
    }
  }

  // "Sign in again" and a repository's "Sign in": the host is given, so is the title.
  const title = $derived(
    flow.fixed
      ? t('gitProfiles.connect.again', { name: flow.fixedName ?? t(KIND_NAME[flow.kind]) })
      : t('gitProfiles.connect.title'),
  );
</script>

{#snippet github()}<HostBadge letter={HOST_LETTER.github} size={26} />{/snippet}
{#snippet gitlab()}<HostBadge letter={HOST_LETTER.gitlab} size={26} />{/snippet}
{#snippet bitbucket()}<HostBadge letter={HOST_LETTER.bitbucket} size={26} />{/snippet}
{#snippet gitea()}<HostBadge letter={HOST_LETTER.gitea} size={26} />{/snippet}
{#snippet azure()}<HostBadge letter={HOST_LETTER.azureDevops} size={26} />{/snippet}
{#snippet ssh()}<HostBadge letter={HOST_LETTER.ssh} size={26} />{/snippet}

<Dialog
  open={flow.open}
  {title}
  size="lg"
  initialFocus="first"
  onclose={() => void flow.cancel()}
  data-connect-host={step.kind}
>
  <form id={form} class="grid gap-4" onsubmit={submit} novalidate>
    {#if !flow.fixed && step.kind !== 'code' && step.kind !== 'account' && step.kind !== 'hostKey' && step.kind !== 'other'}
      <ChoiceTiles
        label={t('gitProfiles.connect.kinds')}
        value={flow.kind}
        items={tiles}
        columns={2}
        onchange={(kind) => flow.choose(kind)}
        data-measure="host-tiles"
      />
    {/if}

    {#if step.kind === 'code'}
      <div class="grid justify-items-center gap-3 py-2" data-sign-in-code>
        <!-- The dialog's title and Copy say what it is: the code alone stands here. -->
        <span class="mono text-dialog select-all" data-sign-in-code-text>{step.code}</span>
        <Button variant="ghost" size="sm" onclick={() => void copy(step.code)}>
          {copied ? t('ui.copied') : t('gitProfiles.connect.copy')}
        </Button>
      </div>
    {:else if step.kind === 'account'}
      <RadioGroup
        label={t('gitProfiles.connect.whichAccount')}
        value={flow.chosen}
        items={step.accounts.map((a) => ({ value: a, label: a }))}
        onchange={(account) => (flow.chosen = account)}
      />
    {:else if step.kind === 'hostKey'}
      <CardList density="settings">
        <SettingRow label={t('gitProfiles.connect.hostKey')}>
          {#snippet detail()}
            <!-- What is trusted is read whole, the row's width: it wraps, it is never cut. -->
            <span class="mono block text-fg" data-host-key>{step.algorithm} {step.fingerprint}</span>
            <span class="block">
              {step.published ? publishedBy : t('gitProfiles.connect.newHere')}
            </span>
          {/snippet}
        </SettingRow>
      </CardList>
    {:else if step.kind === 'other'}
      <p class="text-muted" data-sign-in-other>
        {t('gitProfiles.connect.otherAccount', { actual: step.actual, expected: step.expected })}
      </p>
    {:else}
      <CardList density="settings">
        <SettingRow
          label={t('gitProfiles.connect.address')}
          detail={addressProblem ?? optionsFailed ?? undefined}
          detailTone="error"
        >
          <Input
            bind:value={flow.address}
            placeholder={ADDRESS[flow.kind].example}
            disabled={running || flow.fixed}
            invalid={addressProblem !== null || optionsFailed !== null}
            spellcheck={false}
            maxlength={300}
            class="w-[250px] shrink"
            oninput={() => flow.edited()}
            data-host-address
          />
        </SettingRow>
        {#if methods.length > 1}
          <!-- How it signs in, the default first; the rows a way needs follow. -->
          <SettingRow label={t('gitProfiles.host.signInWith')}>
            <Select
              label={t('gitProfiles.host.signInWith')}
              value={method}
              items={methods}
              disabled={running}
              onchange={(next) => flow.use(next)}
              data-sign-in-method
            />
          </SettingRow>
        {/if}
        {#if accounts.length > 0 && !again}
          <SettingRow label={t('gitProfiles.host.account')}>
            <Select
              label={t('gitProfiles.host.account')}
              value={flow.account ?? ANOTHER}
              items={accounts}
              disabled={running}
              onchange={(account) => (flow.account = account === ANOTHER ? null : account)}
            />
          </SettingRow>
        {/if}
        {#if method === 'token'}
          {#if flow.kind === 'https' || flow.kind === 'bitbucket'}
            <SettingRow
              label={flow.kind === 'bitbucket'
                ? t('gitProfiles.connect.email')
                : t('gitProfiles.connect.user')}
            >
              <Input
                bind:value={flow.user}
                type={flow.kind === 'bitbucket' ? 'email' : 'text'}
                disabled={running}
                spellcheck={false}
                maxlength={254}
                class="w-[250px] shrink"
              />
            </SettingRow>
          {/if}
          <SettingRow label={t('gitProfiles.connect.token')}>
            {#snippet detail()}
              {#if flow.options?.tokenUrl}
                <Button
                  variant="link"
                  size="sm"
                  onclick={() => flow.options?.tokenUrl && links.request(flow.options.tokenUrl)}
                >
                  {t('gitProfiles.connect.createToken')}
                </Button>
              {/if}
            {/snippet}
            <Input
              bind:value={flow.token}
              type="password"
              autocomplete="off"
              disabled={running}
              spellcheck={false}
              maxlength={4096}
              class="w-[250px] shrink"
              data-host-token
            />
          </SettingRow>
        {/if}
        {#if method === 'sshKey'}
          <SettingRow label={t('gitProfiles.host.key')}>
            <Select
              label={t('gitProfiles.host.key')}
              value={flow.sshKeyId ?? DEFAULT_KEY}
              items={keyChoices}
              disabled={running}
              add={{ label: t('gitProfiles.keys.new'), onselect: () => (making = true) }}
              onchange={(id) => (flow.sshKeyId = id === DEFAULT_KEY ? null : id)}
            />
          </SettingRow>
        {/if}
      </CardList>
    {/if}

    {#if failure}
      <div class="flex min-w-0 items-center gap-2" data-sign-in-failed={flow.failure?.code}>
        <p class="min-w-0 flex-1 text-label text-error" role="alert">{failure}</p>
        {#if useToken(flow.failure?.code)}
          <Button variant="ghost" size="sm" onclick={() => flow.use('token')}>
            {t('gitProfiles.connect.useToken')}
          </Button>
        {:else if flow.offersCode}
          <Button variant="ghost" size="sm" onclick={() => flow.useCode()}>
            {t('gitProfiles.connect.useCode')}
          </Button>
        {/if}
      </div>
    {/if}
  </form>

  {#snippet aside()}
    {#if waiting}
      <span class="flex items-center gap-2 text-label text-muted" role="status" data-sign-in-waiting>
        <Spinner />{waiting}
      </span>
    {/if}
  {/snippet}

  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => void flow.cancel()}>{t('ui.cancel')}</Button>
    {#if step.kind === 'code'}
      <Button variant="primary" onclick={() => links.request(step.url)}>
        {t('gitProfiles.connect.openPage')}
      </Button>
    {:else if !changedKey}
      <Button
        type="submit"
        {form}
        variant="primary"
        disabled={running ||
          (step.kind === 'form' && !flow.ready) ||
          (step.kind === 'account' && !flow.chosen)}
        data-connect-primary
      >
        {primary}
      </Button>
    {/if}
  {/snippet}
</Dialog>

<NewKeyDialog
  open={making}
  profileId={flow.profileId}
  onmade={(id) => {
    making = false;
    flow.sshKeyId = id;
    void readKeys();
  }}
  onclose={() => (making = false)}
/>
