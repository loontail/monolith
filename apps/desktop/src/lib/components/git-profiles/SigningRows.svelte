<script lang="ts">
  // "Sign commits" and, while it is on, "Signing key" (docs/design/redesign/git-profiles.md 2.1,
  // 6.13). Switching it on without exactly one key that fits opens the key menu at once; closing it
  // without a choice turns the switch back off. A key is tried once when it is chosen, so a wrong
  // or locked one is found before the first commit.
  import { Button, Select, SettingRow, Switch, type Choice } from '$lib/components/ui';
  import type { GitProfileView, SigningKeyView } from '$lib/git-profiles/contract';
  import { gitProfiles } from '$lib/git-profiles';
  import { i18n } from '$lib/i18n/index.svelte';
  import NewKeyDialog from './NewKeyDialog.svelte';

  let { profile, disabled }: { profile: GitProfileView; disabled: boolean } = $props();
  const t = i18n.t;

  let keys = $state.raw<readonly SigningKeyView[] | null>(null);
  let keysFailed = $state<string | null>(null);
  /** On, while a key is being chosen. */
  let choosing = $state(false);
  let open = $state(false);
  let busy = $state(false);
  let failed = $state<string | null>(null);
  let making = $state(false);
  let copied = $state(false);

  let on = $derived(profile.signing.on || choosing);
  /**
   * The key is shown while it is chosen, or once Monolith has one: the machine profile signs with
   * the key of the user's own Git settings until another is picked.
   */
  let keyShown = $derived(
    choosing || failed !== null || (profile.signing.on && (profile.signing.key !== null || !profile.machine)),
  );
  let current = $derived(
    keys?.find((k) => k.id === profile.signing.key?.value || k.name === profile.signing.key?.label) ?? null,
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
    return { value: key.id, label: key.name, detail: key.detail };
  }

  async function readKeys(): Promise<readonly SigningKeyView[] | null> {
    const read = await gitProfiles.signingKeys(profile.id);
    if (read.status === 'error') {
      keysFailed = read.error.message;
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
    if (!all) return;
    if (all.length === 1 && all[0]) return use(all[0].id);
    choosing = true;
    open = true;
  }

  async function use(keyId: string): Promise<void> {
    busy = true;
    const refused = await gitProfiles.setSigning(profile.id, true, keyId);
    busy = false;
    choosing = false;
    failed = message(refused);
  }

  function message(error: { code: string | null; message: string } | null): string | null {
    if (error === null) return null;
    if (error.code === 'signProbeFailed') {
      const line = error.message.split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
      return `${t('gitProfiles.error.signProbeFailed')}${line ? `: ${line}` : ''}`;
    }
    return error.message;
  }

  // Closing the menu without a choice turns the switch back off.
  $effect(() => {
    if (!open && choosing && !making && !busy) choosing = false;
  });

  async function copy(): Promise<void> {
    if (!current) return;
    const key = await gitProfiles.publicKey(current.id);
    if (key.status !== 'ok') return;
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
  <Switch checked={on} {busy} {disabled} onchange={(next) => void set(next)} />
</SettingRow>
{#if keyShown}
  <SettingRow
    label={t('gitProfiles.signingKey')}
    detail={failed ?? keysFailed ?? undefined}
    detailTone="error"
    data-setting-row="git-profile-signing-key"
  >
    {#if current?.format === 'ssh'}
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
  onmade={(id) => {
    making = false;
    void readKeys().then(() => use(id));
  }}
  onclose={() => {
    making = false;
    choosing = false;
  }}
/>
