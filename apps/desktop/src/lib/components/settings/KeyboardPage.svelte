<script lang="ts">
  // Settings, Keyboard (docs/design/redesign/accounts-settings.md 2.4): the actions whose keys can be
  // chosen, in the keymap's order, with their keys as they are now. A click on the keys records new
  // ones; "Reset" is the one way back to the defaults, with Undo. The keymap decides what may be bound
  // and stores it (stores/keymap.svelte.ts).
  import { Button, CardList, SettingRow } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { BINDABLE_ACTIONS, type ActionGroup, type BindableId } from '$lib/keys/actions';
  import type { Chord } from '$lib/keys/chord';
  import { keymap, notices, settings } from '$lib/stores';
  import KeyRecorder from './KeyRecorder.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;
  const groups: readonly { id: ActionGroup; label: MessageKey }[] = [
    { id: 'everywhere', label: 'settings.keys.everywhere' },
    { id: 'chat', label: 'settings.keys.inChat' },
  ];

  /** The action whose keys are recorded. */
  let recording = $state<BindableId | null>(null);
  /** Why the keys that were pressed are not its own: another action has them, or nothing may. */
  let refused = $state.raw<
    { id: BindableId; chord: Chord; by: BindableId } | { id: BindableId; why: MessageKey } | null
  >(null);
  /** The action changed last: where "Not saved" stands; null: all of them at once. */
  let changed = $state<BindableId | null>(null);
  let notSaved = $derived(settings.failed.get('ui.keymap'));

  function begin(id: BindableId): void {
    refused = null;
    recording = id;
  }

  function end(): void {
    recording = null;
    if (refused && 'why' in refused) refused = null;
  }

  function set(id: BindableId, chord: Chord | null): void {
    const result = keymap.set(id, chord);
    if ('ok' in result) {
      refused = null;
      changed = id;
      end();
    } else if ('conflict' in result) {
      if (chord) refused = { id, chord, by: result.conflict };
      end();
    } else {
      refused = {
        id,
        why: result.invalid === 'reserved' ? 'settings.keys.reserved' : 'settings.keys.needsModifier',
      };
    }
  }

  function replace(): void {
    if (!refused || !('by' in refused)) return;
    if (keymap.replace(refused.id, refused.chord)) changed = refused.id;
    refused = null;
  }

  function reset(): void {
    const before = keymap.overrides;
    refused = null;
    changed = null;
    void keymap.reset();
    notices.push('info', t('settings.keys.wasReset'), {
      action: { label: t('settings.keys.undo'), run: () => void keymap.put(before) },
    });
  }

  function label(id: BindableId): string {
    const action = BINDABLE_ACTIONS.find((a) => a.id === id);
    return action ? t(action.label) : '';
  }

  function detail(id: BindableId): { text: string | undefined; tone: 'muted' | 'attention' | 'error' } {
    if (refused?.id === id)
      return {
        text: 'by' in refused ? t('settings.keys.usedBy', { action: label(refused.by) }) : t(refused.why),
        tone: 'attention',
      };
    if (notSaved !== undefined && changed === id)
      return { text: t('settings.state.notSaved', { reason: notSaved }), tone: 'error' };
    return { text: undefined, tone: 'muted' };
  }
</script>

<SettingsPage title={t('settings.nav.keyboard')}>
  {#snippet actions()}
    <Button variant="ghost" size="sm" disabled={!keymap.changed} onclick={reset}>
      {t('settings.keys.reset')}
    </Button>
  {/snippet}
  {#if notSaved !== undefined && changed === null}
    <p class="text-label text-error" role="alert">
      {t('settings.state.notSaved', { reason: notSaved })}
    </p>
  {/if}
  {#each groups as group (group.id)}
    <CardList label={t(group.label)} density="settings" data-settings-group={group.id}>
      {#each BINDABLE_ACTIONS.filter((action) => action.group === group.id) as action (action.id)}
        {@const said = detail(action.id)}
        <SettingRow
          label={t(action.label)}
          detail={said.text}
          detailTone={said.tone}
          data-setting-row="key-{action.id}"
          data-measure="setting-row"
        >
          {#if refused?.id === action.id && 'by' in refused}
            <Button variant="ghost" size="sm" onclick={replace}>{t('settings.keys.replace')}</Button>
            <Button variant="ghost" size="sm" onclick={() => (refused = null)}>
              {t('settings.keys.cancel')}
            </Button>
          {/if}
          <KeyRecorder
            name={t(action.label)}
            caps={keymap.caps(action.id)}
            recording={recording === action.id}
            onbegin={() => begin(action.id)}
            onend={end}
            onchord={(chord) => set(action.id, chord)}
          />
        </SettingRow>
      {/each}
    </CardList>
  {/each}
</SettingsPage>
