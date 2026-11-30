<script lang="ts">
  // A plugin's options (the row menu's Options): the form its schema describes.
  // A sensitive field is masked, never prefilled, and cleared as soon as it was handed to Claude Code on
  // its standard input; Monolith keeps nothing of it.
  import { Button, CardList, Dialog, Input, LoadingState, Select, SettingRow } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { tools } from '$lib/stores';
  import { changedValues } from '$lib/tools/catalog';
  import { failureText } from '$lib/tools/errors';
  import { rowName } from '$lib/tools/model';
  import type { PluginOption } from '$lib/tools/port';

  const t = i18n.t;
  let flow = $derived(tools.options);
  let options = $derived(flow?.options?.options ?? []);
  let values = $derived(flow ? changedValues(options, flow.typed) : {});

  const current = (o: PluginOption) => flow?.typed[o.key] ?? (o.sensitive ? '' : (o.value ?? ''));
  function type(o: PluginOption, value: string): void {
    if (flow) flow.typed = { ...flow.typed, [o.key]: value };
  }
  const choices = (o: PluginOption) =>
    (o.kind === 'boolean' ? ['true', 'false'] : o.choices).map((value) => ({ value, label: value }));
</script>

{#if flow}
  {@const name = rowName(flow.row, t)}
  <Dialog
    open
    title={t('tools.options.title', { name })}
    busy={flow.phase === 'saving'}
    initialFocus={flow.phase === 'form' ? 'first' : 'safe'}
    onclose={() => tools.closeOptions()}
    data-tools-options={flow.phase}
  >
    {#if flow.phase === 'loading'}
      <CardList density="settings">
        <LoadingState scale="row" text={t('tools.reading')} />
      </CardList>
    {:else if flow.phase === 'form' || flow.phase === 'saving'}
      {@const saving = flow.phase === 'saving'}
      {#if options.length === 0}
        <p class="text-muted">{t('tools.options.none')}</p>
      {:else}
        <CardList density="settings">
          {#each options as o (o.key)}
            <SettingRow label={o.title ?? o.key} detail={o.description ?? undefined} data-option={o.key}>
              {#if !o.sensitive && (o.kind === 'boolean' || o.choices.length > 0)}
                <Select
                  label={o.title ?? o.key}
                  value={current(o)}
                  items={choices(o)}
                  width={250}
                  disabled={saving}
                  onchange={(v) => type(o, v)}
                />
              {:else}
                <Input
                  size="sm"
                  class="w-[250px]"
                  disabled={saving}
                  type={o.sensitive ? 'password' : 'text'}
                  autocomplete={o.sensitive ? 'new-password' : 'off'}
                  spellcheck="false"
                  aria-label={o.title ?? o.key}
                  placeholder={o.sensitive && o.configured ? t('tools.options.keep') : undefined}
                  value={current(o)}
                  oninput={(e) => type(o, e.currentTarget.value)}
                />
              {/if}
            </SettingRow>
          {/each}
        </CardList>
      {/if}
    {:else if flow.phase === 'saved'}
      <p data-tools-options-saved>{t('tools.options.saved')}</p>
    {:else if flow.phase === 'failed'}
      <p class="text-error wrap-anywhere" role="alert">
        {flow.error ? failureText(t, null, flow.error) : (flow.result?.message ?? '')}
      </p>
    {/if}
    {#snippet actions()}
      <Button
        variant="ghost"
        data-safe
        disabled={flow.phase === 'saving'}
        onclick={() => tools.closeOptions()}
      >
        {t(flow.phase === 'form' || flow.phase === 'saving' ? 'ui.cancel' : 'ui.close')}
      </Button>
      {#if (flow.phase === 'form' || flow.phase === 'saving') && options.length > 0}
        <Button
          variant="primary"
          busy={flow.phase === 'saving'}
          why={flow.gate.armed && Object.keys(values).length === 0 ? t('tools.options.waits') : undefined}
          disabled={!flow.gate.armed}
          onclick={(e: MouseEvent) => void tools.saveOptions(values, e)}
          data-tools-options-save
        >
          {t('tools.options.save')}
        </Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}
