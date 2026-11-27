<script lang="ts">
  // "Projects" of every kind in Add (context-tools.md 2.8): all projects, one project, or (servers and
  // plugins) one project's files that are shared in its repository.
  import { Select, SettingRow } from '$lib/components/ui';
  import { visibleLine } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import { placeOf, placeValue, type Place } from '$lib/tools/add.svelte';

  let {
    value,
    shared = false,
    disabled = false,
    onchange,
  }: { value: Place; shared?: boolean; disabled?: boolean; onchange: (place: Place) => void } = $props();

  const t = i18n.t;
  let items = $derived([
    { value: 'all', label: t('tools.scope.all') },
    ...app.projects.flatMap((p) => {
      const name = visibleLine(p.name);
      const own = { value: `p:${p.id}`, label: name };
      return shared
        ? [own, { value: `s:${p.id}`, label: t('tools.scope.shared', { project: name }) }]
        : [own];
    }),
  ]);
</script>

<SettingRow label={t('tools.projects')} data-tools-scope>
  <Select
    label={t('tools.projects')}
    value={placeValue(value)}
    {items}
    {disabled}
    width={250}
    onchange={(v) => onchange(placeOf(v))}
  />
</SettingRow>
