<script lang="ts">
  // "Sign commits" and, while it is on, "Signing key" (docs/design/redesign/git-profiles.md 2.1,
  // 6.13). Switching it on without exactly one key that fits opens the key menu at once; closing it
  // without a choice turns the switch back off. A key is tried once when it is chosen, so a wrong
  // or locked one is found before the first commit.
  import { Button, Select, SettingRow, Switch, type Choice } from '$lib/components/ui';
  import type { GitProfileView, SigningKeyView } from '$lib/git-profiles/contract';
  import { gitProfiles } from '$lib/git-profiles';
  import { firstLine, refusalText } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';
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
  let copied = $state(false);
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

  $effect(() => {
    if (keyShown && keys === null) void readKeys();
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

  async function copy(): Promise<void> {
    if (!current || !copyable) return;
    const key = await gitProfiles.publicKey(current.id);
    if (key.status !== 'ok') {
      failed = refusalText(t, key.error);
      return;
    }
    try {
      await navigator.clipboard.writeText(key.data);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access.
    }
  }
</script>

<SettingRow label={t('gitProfiles.signCommits')} data-setting-row="git-profile-signing">
  <Switch bind:ref={switcher} checked={on} {busy} {disabled} onchange={(next) => void set(next)} />
</SettingRow>
{#if keyShown}
  <SettingRow
    label={t('gitProfiles.signingKey')}
    detail={failed ?? keysFailed ?? undefined}
    detailTone="error"
    data-setting-row="git-profile-signing-key"
  >
    {#if copyable}
      <Button variant="ghost" size="sm" onclick={() => void copy()}>
        {copied ? t('ui.copied') : t('gitProfiles.copyPublicKey')}
      </Button>
    {/if}
    <Select
      bind:open
      label={t('gitProfiles.signingKey')}
      value={current?.id ?? null}
      {groups}
      placeholder={t('gitProfiles.keys.none')}
      {disabled}
      busy={busy && choosing}
      menuWidth={322}
      class="max-w-[220px]"
      add={{
        label: t('gitProfiles.keys.new'),
        onselect: () => {
          making = true;
        },
      }}
      onchange={(id) => void use(id)}
    />
  </SettingRow>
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
