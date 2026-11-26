<script lang="ts">
  // Add, Hook (context-tools.md 2.8): the event, what of it (for the events that have a matcher), the
  // command, and where it goes (a project's goes to its settings.local.json). Edit of a command hook is
  // the same form.
  import { CardList, Input, Select, SettingRow } from '$lib/components/ui';
  import { HOOK_EVENTS } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { HookAdd } from '$lib/tools/add.svelte';
  import { failureText } from '$lib/tools/errors';
  import ScopeSelect from './ScopeSelect.svelte';

  let { flow }: { flow: HookAdd } = $props();
  const t = i18n.t;

  let matches = $derived(HOOK_EVENTS.find(([name]) => name === flow.event)?.[1] ?? false);
</script>

<CardList density="settings" data-tools-hook-form>
  <SettingRow label={t('tools.hook.event')}>
    <Select
      label={t('tools.hook.event')}
      value={flow.event}
      items={HOOK_EVENTS.map(([value]) => ({ value, label: value }))}
      width={240}
      onchange={(event) => {
        flow.event = event;
        if (!HOOK_EVENTS.find(([name]) => name === event)?.[1]) flow.matcher = '';
      }}
    />
  </SettingRow>
  {#if matches}
    <SettingRow label={t('tools.hook.matcher')}>
      <Input
        size="sm"
        class="w-[240px]"
        mono
        spellcheck="false"
        value={flow.matcher}
        aria-label={t('tools.hook.matcher')}
        oninput={(e) => (flow.matcher = e.currentTarget.value)}
      />
    </SettingRow>
  {/if}
  <SettingRow label={t('tools.hook.command')}>
    <Input
      size="sm"
      class="w-[300px]"
      mono
      autofocus
      spellcheck="false"
      value={flow.command}
      aria-label={t('tools.hook.command')}
      oninput={(e) => (flow.command = e.currentTarget.value)}
    />
  </SettingRow>
  <ScopeSelect value={flow.place} onchange={(place) => (flow.place = place)} />
</CardList>
{#if flow.error}
  <p class="text-error wrap-anywhere" role="alert">{failureText(t, null, flow.error)}</p>
{/if}
