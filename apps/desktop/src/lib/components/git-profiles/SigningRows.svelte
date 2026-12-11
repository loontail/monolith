<script lang="ts">
  // The rows of the card "Signing": "Sign commits" with the key that signs, the key menu while it is
  // on, and its switch; with an SSH key that signs, "Verified on hosts" with Copy public key and a
  // button to each integration's page of the account's keys. Without any key on this computer, one
  // line with New SSH key instead. Switching it on without exactly one key that fits opens the key
  // menu at once; closing it without a choice turns the switch back off. A key is tried once when it
  // is chosen, so a wrong or locked one is found before the first commit.
  import {
    Button,
    CopyButton,
    CutText,
    HostLogo,
    Select,
    SettingRow,
    Switch,
    Tip,
    type Choice,
  } from '@monolith/design-system';
  import { ExternalLink, KeyRound, Plus } from '@monolith/design-system/icons';
  import type { GitProfileView, SigningKeyView } from '$lib/git-profiles/contract';
  import { gitProfiles } from '$lib/git-profiles';
  import { firstLine, hostTitle, refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import NewKeyDialog from './NewKeyDialog.svelte';

  let { profile, disabled }: { profile: GitProfileView; disabled: boolean } = $props();
  const t = i18n.t;
  /** What holds the focus while it closes. */
  const CLOSING = '[data-overlay="menu"], [data-overlay="dialog"]';

  let keys = $state.raw<readonly SigningKeyView[] | null>(null);
  let keysFailed = $state<string | null>(null);
  /** On, while a key is being chosen. */
  let choosing = $state(false);
  let open = $state(false);
  let busy = $state(false);
  let failed = $state<string | null>(null);
  let making = $state(false);
  let switcher = $state<HTMLButtonElement | null>(null);

  let on = $derived(profile.signing.on || choosing);
  /**
   * The key is shown while it is chosen, or once Monolith has one: the machine profile signs with
   * the key of the user's own Git settings until another is picked.
   */
  let keyShown = $derived(
    choosing || failed !== null || (profile.signing.on && (profile.signing.key !== null || !profile.machine)),
  );
  let current = $derived(keys?.find((k) => k.current) ?? null);
  /** Its public half can be copied: an SSH key of this computer, not one the user's settings name. */
  let copyable = $derived(current?.format === 'ssh' && !current.settings);
  /** There is no key on this computer at all: one line offers to make one. */
  let keyless = $derived(keys !== null && keys.length === 0 && !profile.signing.on && !choosing);
  /** Which key signs, under "Sign commits". */
  let signsWith = $derived(
    profile.signing.on && current
      ? t('gitProfiles.signing.with', { key: current.label, detail: current.detail })
      : null,
  );
  let groups = $derived([
    {
      label: t('gitProfiles.keys.ssh'),
      items: (keys ?? []).filter((k) => k.format === 'ssh').map(choice),
    },
    {
      label: t('gitProfiles.keys.gpg'),
      items: (keys ?? []).filter((k) => k.format !== 'ssh').map(choice),
    },
  ]);

  function choice(key: SigningKeyView): Choice {
    return { value: key.id, label: key.label, detail: key.detail };
  }

  async function readKeys(): Promise<readonly SigningKeyView[] | null> {
    const read = await gitProfiles.signingKeys(profile.id);
    if (read.status === 'error') {
      const line = firstLine(read.error.message);
      keysFailed = `${t('gitProfiles.keys.failed')}${line ? `: ${line}` : ''}`;
      return null;
    }
    keysFailed = null;
    keys = read.data;
    return read.data;
  }

  // Whether there is a key at all is known once they are read.
  $effect(() => {
    if (keys === null && !disabled) void readKeys();
  });

  async function set(next: boolean): Promise<void> {
    failed = null;
    if (!next) {
      choosing = false;
      busy = true;
      failed = message(await gitProfiles.setSigning(profile.id, false, null));
      busy = false;
      return;
    }
    busy = true;
    const all = await readKeys();
    busy = false;
    // The switch stays off; why stands where the key would be chosen.
    if (!all) {
      failed = keysFailed;
      return;
    }
    // The key it signed with before, else the one key that fits: no question.
    const obvious = all.filter((k) => k.obvious);
    const known = all.find((k) => k.current) ?? (obvious.length === 1 ? obvious[0] : undefined);
    if (known) return use(known.id);
    choosing = true;
    open = true;
  }

  async function use(keyId: string): Promise<void> {
    busy = true;
    const refused = await gitProfiles.setSigning(profile.id, true, keyId);
    busy = false;
    choosing = false;
    failed = message(refused);
    if (refused === null) keys = keys?.map((k) => ({ ...k, current: k.id === keyId })) ?? null;
  }

  function message(error: { code: string | null; message: string } | null): string | null {
    if (error === null) return null;
    if (error.code === 'signProbeFailed') {
      const line = firstLine(error.message);
      return `${t('gitProfiles.error.signProbeFailed')}${line ? `: ${line}` : ''}`;
    }
    return refusalText(t, error);
  }

  // Closing the menu without a choice turns the switch back off. The menu's button goes with the
  // row, so the focus goes back to the switch.
  $effect(() => {
    if (open || !choosing || making || busy) return;
    choosing = false;
    if (!profile.signing.on) backToSwitch();
  });

  /**
   * Once what had the focus is gone (the menu, its row, the New SSH key dialog), the switch has it.
   * A closing menu or dialog may keep the focus for some frames: it is waited for, a little while.
   */
  function backToSwitch(): void {
    let frames = 0;
    const look = () => {
      const at = document.activeElement;
      if (at === null || at === document.body || !at.isConnected) {
        switcher?.focus({ preventScroll: true });
      } else if (at.closest(CLOSING) && frames++ < 30) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }

  /** The public half of the signing key, for Copy; null where it could not be read, which is said. */
  async function publicKey(): Promise<string | null> {
    if (!current || !copyable) return null;
    const key = await gitProfiles.publicKey(current.id);
    if (key.status === 'ok') return key.data;
    failed = refusalText(t, key.error);
    return null;
  }
</script>

<!-- A tile at the row's start, as an integration's logo stands in the card over it: 26 px, where the
     card's words start, so the words beside it start where theirs do. -->
{#snippet keyMark()}
  <span class="grid size-control-sm shrink-0 place-items-center rounded-sm bg-selected text-muted">
    <KeyRound size={14} />
  </span>
{/snippet}

{#snippet keyLine()}
  <!-- One line: the key's name first, its fingerprint as far as it goes. -->
  <CutText text={signsWith ?? ''} tip />
{/snippet}

{#if keyless}
  <SettingRow
    label={t('gitProfiles.signing.needsKey')}
    leading={keyMark}
    data-setting-row="git-profile-signing-none"
  >
    <Button variant="outline" size="sm" icon={Plus} {disabled} onclick={() => (making = true)}>
      {t('gitProfiles.keys.new')}
    </Button>
  </SettingRow>
{:else}
  <SettingRow
    label={t('gitProfiles.signCommits')}
    detail={failed ?? keysFailed ?? (signsWith ? keyLine : undefined)}
    detailTone={(failed ?? keysFailed) ? 'error' : undefined}
    leading={keyMark}
    data-setting-row="git-profile-signing"
  >
    {#if keyShown}
      <Select
        bind:open
        label={t('gitProfiles.signingKey')}
        value={current?.id ?? null}
        {groups}
        placeholder={t('gitProfiles.keys.none')}
        {disabled}
        busy={busy && choosing}
        menuWidth={322}
        class="max-w-pick"
        add={{
          label: t('gitProfiles.keys.new'),
          onselect: () => {
            making = true;
          },
        }}
        onchange={(id) => void use(id)}
        data-signing-key
      />
    {/if}
    <Switch bind:ref={switcher} checked={on} {busy} {disabled} onchange={(next) => void set(next)} />
  </SettingRow>
  {#if profile.signing.on && copyable}
    <SettingRow
      label={t('gitProfiles.signing.verified')}
      detail={t('gitProfiles.signing.verifiedDetail')}
      data-setting-row="git-profile-verified"
    >
      <CopyButton text={publicKey} label={t('gitProfiles.copyPublicKey')} words="ghost" size="sm" />
    </SettingRow>
    {#if profile.hosts.length > 0}
      <!-- Each account takes the key on its own host's page: a click opens it. -->
      <div class="flex flex-wrap gap-1.5 px-3.5 pb-3" data-attached data-signing-hosts>
        {#each profile.hosts as host (host.id)}
          <Tip text={t('gitProfiles.signing.keysOf', { user: hostTitle(host), address: host.address })}>
            {#snippet children({ props })}
              <Button
                {...props}
                variant="outline"
                size="chip"
                onclick={() => links.request(host.keysUrl)}
                data-signing-host={host.id}
              >
                {#snippet leading()}<HostLogo kind={host.kind} size={12} />{/snippet}
                {hostTitle(host)}
                <ExternalLink size={12} class="shrink-0 text-faint" />
              </Button>
            {/snippet}
          </Tip>
        {/each}
      </div>
    {/if}
  {/if}
{/if}
<NewKeyDialog
  open={making}
  profileId={profile.id}
  onmade={(id) => {
    making = false;
    void readKeys().then(() => use(id));
  }}
  onclose={() => {
    making = false;
    if (!choosing) return;
    choosing = false;
    if (!profile.signing.on) backToSwitch();
  }}
/>
