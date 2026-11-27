<script lang="ts">
  // Add, Skill (context-tools.md 2.8): its name, what it is for, and where it goes. "Create" writes its
  // SKILL.md and opens it; "From a folder" copies a folder that holds one.
  import { CardList, Input, SettingRow } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SkillAdd } from '$lib/tools/add.svelte';
  import { failureText } from '$lib/tools/errors';
  import ScopeSelect from './ScopeSelect.svelte';

  let { flow }: { flow: SkillAdd } = $props();
  const t = i18n.t;
</script>

<CardList density="settings" data-tools-skill-form>
  <SettingRow label={t('tools.skill.name')}>
    <Input
      size="sm"
      class="w-[250px]"
      mono
      autofocus
      spellcheck="false"
      value={flow.name}
      aria-label={t('tools.skill.name')}
      oninput={(e) => (flow.name = e.currentTarget.value)}
    />
  </SettingRow>
  <SettingRow label={t('tools.skill.description')}>
    <Input
      size="sm"
      class="w-[250px]"
      value={flow.description}
      aria-label={t('tools.skill.description')}
      oninput={(e) => (flow.description = e.currentTarget.value)}
    />
  </SettingRow>
  <ScopeSelect value={flow.place} onchange={(place) => (flow.place = place)} />
</CardList>
{#if flow.error}
  <p class="text-error wrap-anywhere" role="alert">{failureText(t, null, flow.error)}</p>
{/if}
