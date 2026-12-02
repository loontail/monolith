<script lang="ts">
  // "Connect an integration" and "Sign in to {name}": the integration by its logo, its address and
  // how it signs in, each label over its field; then where the sign-in is, step by step, as the core
  // says. Where Monolith's own browser sign-in is offered (github.com, gitlab.com, bitbucket.org) it
  // is one large button, "Sign in with GitHub", which waits for the browser in its place; the address
  // and the other ways wait behind "Other ways to sign in".
  // Over Settings and over the window alike (an entry of the shell's dialogs). Esc and Cancel end a
  // running sign-in first. A typed token is handed over once.
  import {
    Button,
    CardList,
    ChoiceTiles,
    CopyButton,
    Dialog,
    Field,
    HostLogo,
    Input,
    RadioGroup,
    Select,
    SettingRow,
    Spinner,
    type Choice,
  } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import { RUNNING_STEPS } from '$lib/git-profiles/signin.svelte';
  import type { SignInMethod, SshKeyView } from '$lib/git-profiles/contract';
  import {
    ADDRESS,
    codeWords,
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

  let again = $derived(flow.againHost);
  let step = $derived(flow.step);
  let running = $derived(flow.running);
  let method = $derived<SignInMethod | null>(flow.chosenMethod);
  let address = $derived(flow.readAddress ?? flow.address.trim());
  /** One button: the browser sign-in, while nothing else asks the user. */
  let simple = $derived(
    flow.simple && (step.kind === 'form' || RUNNING_STEPS.includes(step.kind)) && step.kind !== 'window',
  );
  /** The host in "Sign in with GitHub". */
  let hostName = $derived(flow.fixedName ?? t(KIND_NAME[flow.kind]));

  const LOGOS = { github, gitlab, bitbucket } as const;
  let tiles = $derived(
    TILE_KINDS.map((kind) => ({
      value: kind,
      label: t(KIND_NAME[kind]),
      disabled: running,
      leading: LOGOS[kind],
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
  let failure = $derived(flow.failure ? refusalText(t, flow.failure, { address }) : null);
  let optionsFailed = $derived(flow.optionsFailed ? refusalText(t, flow.optionsFailed, { address }) : null);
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
    step.kind === 'browser' && simple
      ? t('gitProfiles.connect.finishInBrowser')
      : step.kind === 'browser'
        ? t('gitProfiles.connect.browser')
        : step.kind === 'window'
          ? t('gitProfiles.connect.window')
          : step.kind === 'checking' || step.kind === 'starting'
            ? t('gitProfiles.connect.checking')
            : null,
  );
  let changedKey = $derived(flow.failure?.code === 'hostKeyChanged');
  /** What the primary waits for, where the fields say it nowhere else; null while its ways are read. */
  let waits = $derived.by(() => {
    if (running) return undefined;
    if (step.kind === 'account') return flow.chosen ? undefined : t('gitProfiles.connect.chooseAccount');
    if (step.kind !== 'form' || flow.ready) return undefined;
    if (flow.readAddress === null) return addressProblem ? undefined : t('gitProfiles.connect.typeAddress');
    if (method === 'token' && flow.token.trim() === '') return t('gitProfiles.connect.pasteToken');
    if (method === 'token' && flow.kind === 'bitbucket') return t('gitProfiles.connect.typeEmail');
    return undefined;
  });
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

  // "Sign in again" and a repository's "Sign in": the host is given, so is the title.
  const title = $derived(
    flow.fixed
      ? t('gitProfiles.connect.again', { name: flow.fixedName ?? t(KIND_NAME[flow.kind]) })
      : t('gitProfiles.connect.title'),
  );
</script>

{#snippet github()}<HostLogo kind="github" tile />{/snippet}
{#snippet gitlab()}<HostLogo kind="gitlab" tile />{/snippet}
{#snippet bitbucket()}<HostLogo kind="bitbucket" tile />{/snippet}

<Dialog
  open={flow.open}
  {title}
  initialFocus="first"
  onclose={() => void flow.cancel()}
  data-connect-host={step.kind}
>
  <form id={form} class="grid gap-3.5" onsubmit={submit} novalidate>
    {#if !flow.fixed && step.kind !== 'code' && step.kind !== 'account' && step.kind !== 'hostKey' && step.kind !== 'other'}
      <ChoiceTiles
        label={t('gitProfiles.connect.kinds')}
        value={flow.kind}
        items={tiles}
        columns={3}
        onchange={(kind) => flow.choose(kind)}
        data-measure="host-tiles"
      />
    {/if}

    {#if step.kind === 'code'}
      <div class="grid justify-items-center gap-3 py-2" data-sign-in-code>
        <!-- The dialog's title and Copy say what it is: the code alone stands here. -->
        <span class="mono text-dialog select-all" data-sign-in-code-text>{step.code}</span>
        <CopyButton text={step.code} words="ghost" size="sm" />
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
    {:else if simple}
      <!-- The one action: the host's page opens in the system browser, and the dialog waits here. -->
      <div class="grid gap-2.5 pt-0.5" data-sign-in-simple>
        {#if running}
          <span
            class="flex h-10 items-center justify-center gap-2 text-muted"
            role="status"
            data-sign-in-waiting={step.kind}
          >
            <Spinner />{waiting}
          </span>
        {:else}
          <Button variant="primary" size="lg" full type="submit" {form} data-sign-in-browser>
            {#snippet leading()}<HostLogo kind={flow.kind} plain />{/snippet}
            {t('gitProfiles.connect.signInWith', { name: hostName })}
          </Button>
          <span class="justify-self-center">
            <Button variant="link" size="sm" onclick={() => flow.showOthers()} data-sign-in-others>
              {t('gitProfiles.connect.otherWays')}
            </Button>
          </span>
        {/if}
      </div>
    {:else}
      <Field label={t('gitProfiles.connect.address')} error={addressProblem ?? optionsFailed}>
        {#snippet children({ id, describedby, invalid })}
          <Input
            bind:value={flow.address}
            {id}
            {invalid}
            placeholder={ADDRESS[flow.kind].example}
            disabled={running || flow.fixed}
            spellcheck={false}
            maxlength={300}
            aria-describedby={describedby}
            oninput={() => flow.edited()}
            data-host-address
          />
        {/snippet}
      </Field>
      {#if methods.length > 1}
        <!-- How it signs in, the default first; the fields a way needs follow. -->
        <Field label={t('gitProfiles.host.signInWith')}>
          {#snippet children({ id })}
            <Select
              {id}
              label={t('gitProfiles.host.signInWith')}
              value={method}
              items={methods}
              width="full"
              disabled={running}
              onchange={(next) => flow.use(next)}
              data-sign-in-method
            />
          {/snippet}
        </Field>
      {/if}
      {#if accounts.length > 0 && !again}
        <Field label={t('gitProfiles.host.account')}>
          {#snippet children({ id })}
            <Select
              {id}
              label={t('gitProfiles.host.account')}
              value={flow.account ?? ANOTHER}
              items={accounts}
              width="full"
              disabled={running}
              onchange={(account) => (flow.account = account === ANOTHER ? null : account)}
            />
          {/snippet}
        </Field>
      {/if}
      {#if method === 'token'}
        {#if flow.kind === 'bitbucket'}
          <!-- A Bitbucket API token goes with the account's e-mail. -->
          <Field label={t('gitProfiles.connect.email')}>
            {#snippet children({ id, describedby })}
              <Input
                bind:value={flow.user}
                {id}
                type="email"
                disabled={running}
                spellcheck={false}
                maxlength={254}
                aria-describedby={describedby}
              />
            {/snippet}
          </Field>
        {/if}
        <Field label={t('gitProfiles.connect.token')}>
          {#snippet children({ id, describedby })}
            <Input
              bind:value={flow.token}
              {id}
              type="password"
              autocomplete="off"
              disabled={running}
              spellcheck={false}
              maxlength={4096}
              aria-describedby={describedby}
              data-host-token
            />
            {#if flow.options?.tokenUrl}
              <span class="justify-self-start">
                <Button
                  variant="link"
                  size="sm"
                  onclick={() => flow.options?.tokenUrl && links.request(flow.options.tokenUrl)}
                >
                  {t('gitProfiles.connect.createToken')}
                </Button>
              </span>
            {/if}
          {/snippet}
        </Field>
      {/if}
      {#if method === 'sshKey'}
        <Field label={t('gitProfiles.host.key')}>
          {#snippet children({ id })}
            <Select
              {id}
              label={t('gitProfiles.host.key')}
              value={flow.sshKeyId ?? DEFAULT_KEY}
              items={keyChoices}
              width="full"
              disabled={running}
              add={{ label: t('gitProfiles.keys.new'), onselect: () => (making = true) }}
              onchange={(id) => (flow.sshKeyId = id === DEFAULT_KEY ? null : id)}
            />
          {/snippet}
        </Field>
      {/if}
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
    {#if waiting && !simple}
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
    {:else if !changedKey && !simple}
      <Button
        type="submit"
        {form}
        variant="primary"
        hint={step.kind === 'form' ? 'Enter' : undefined}
        why={waits}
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
