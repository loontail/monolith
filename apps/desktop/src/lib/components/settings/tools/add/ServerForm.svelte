<script lang="ts">
  // Add, MCP server: one field for a search of the registries or a paste of a
  // command, an address or JSON; the form; then exactly what it runs. Values are masked until their eye
  // is pressed, and are gone once they were handed over. An Edit keeps the name and marks what Monolith
  // never read as "Type it again". Another search leaves the results that show for a moment, then a
  // spinner in their place until its own come.
  import {
    Button,
    CardList,
    EmptyState,
    ErrorState,
    IconButton,
    Input,
    ItemRow,
    LoadingState,
    Overdue,
    Segmented,
    Select,
    SettingRow,
  } from '@monolith/design-system';
  import { Eye, EyeOff, Plus, X } from '@monolith/design-system/icons';
  import { visibleLine } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ServerAdd } from '$lib/tools/add.svelte';
  import { failureText } from '$lib/tools/errors';
  import { onMount } from 'svelte';
  import { reasonKey, stateKey, type FieldRow } from '$lib/tools/servers';
  import McpReview from './McpReview.svelte';
  import Registries from './Registries.svelte';
  import ScopeSelect from './ScopeSelect.svelte';

  /** `browse`: a new server's dialog, which shows what the first registry that is on lists. */
  let { flow, browse = false }: { flow: ServerAdd; browse?: boolean } = $props();
  const t = i18n.t;

  onMount(() => {
    if (browse) void flow.browse();
  });

  let first = $derived(visibleLine(flow.registries?.[0]?.name ?? ''));
  /** Another search went on past the moment: the results that showed gave way to its wait. */
  const searched = new Overdue(() => flow.searching && flow.page !== null);
  let editing = $derived(flow.replaces !== null);
  let which = $derived<'env' | 'headers'>(flow.form.runs === 'command' ? 'env' : 'headers');
  let outcome = $derived.by(() => {
    const o = flow.outcome;
    if (!o || o.ok) return null;
    const key = stateKey(o.state);
    return key ? t(key) : o.message;
  });
</script>

{#snippet field(row: FieldRow)}
  <div class="flex min-w-0 items-center gap-2" data-tools-field={row.name}>
    <Input
      size="sm"
      class="w-field-sm"
      mono
      value={row.name}
      aria-label={t('tools.server.fieldName')}
      placeholder={t('tools.server.fieldName')}
      spellcheck="false"
      oninput={(e) => flow.setRow(which, row.id, { name: e.currentTarget.value })}
    />
    <Input
      size="sm"
      class="min-w-0 flex-1"
      type={row.masked ? 'password' : 'text'}
      autocomplete="new-password"
      spellcheck="false"
      value={row.value}
      aria-label={t('tools.server.valueOf', { name: row.name })}
      placeholder={row.again ? t('tools.server.again') : t('tools.server.value')}
      oninput={(e) => flow.setRow(which, row.id, { value: e.currentTarget.value })}
    />
    <IconButton
      icon={row.masked ? Eye : EyeOff}
      iconSize={16}
      size="sm"
      label={row.masked
        ? t('tools.server.show', { name: row.name })
        : t('tools.server.hide', { name: row.name })}
      onclick={() => flow.setRow(which, row.id, { masked: !row.masked })}
    />
    <IconButton
      icon={X}
      iconSize={16}
      size="sm"
      label={t('tools.server.removeRow', { name: row.name })}
      onclick={() => flow.removeRow(which, row.id)}
    />
  </div>
{/snippet}

{#if flow.phase === 'find'}
  <div class="flex min-w-0 items-center gap-2" data-tools-find>
    <Input
      class="min-w-0 flex-1"
      value={flow.query}
      autofocus
      spellcheck="false"
      aria-label={t('tools.server.find')}
      placeholder={t('tools.server.find')}
      oninput={(e) => flow.type(e.currentTarget.value)}
      onpaste={(e) => {
        // Only a paste fills the form: what is typed stays search words until Enter or Search.
        if (flow.paste(e.clipboardData?.getData('text/plain') ?? '')) e.preventDefault();
      }}
      onkeydown={(e) => {
        if (e.key === 'Enter') void flow.search(e);
      }}
    />
    <Registries {flow} />
    <Button variant="ghost" size="sm" onclick={() => flow.byHand()} data-tools-by-hand>
      {t('tools.server.byHand')}
    </Button>
  </div>
  {#if flow.notWords}
    <CardList density="settings" data-tools-not-words>
      <!-- "By hand" stands beside the field. -->
      <ErrorState scale="row" text={t('tools.server.notWords')} />
    </CardList>
  {:else if flow.allOff}
    <CardList density="settings" data-tools-all-off>
      <SettingRow label={t('tools.server.allOff')}>
        <Button size="sm" busy={flow.savingRegistry} onclick={(e: MouseEvent) => void flow.turnOn(e)}>
          {t('tools.server.turnOn', { name: first })}
        </Button>
      </SettingRow>
    </CardList>
  {:else if flow.searching || flow.searchError || flow.page}
    <CardList
      density="settings"
      aria-busy={flow.searching || undefined}
      data-tools-results={flow.searching ? 'searching' : 'ready'}
    >
      {#if flow.searching && !flow.page}
        <LoadingState scale="row" />
      {:else if searched.late}
        <LoadingState scale="row" after={0} />
      {:else if flow.searchError}
        <ErrorState scale="row" text={failureText(t, null, flow.searchError)} />
      {:else if flow.entries.length === 0}
        <EmptyState scale="row" text={t('tools.server.none')} />
      {:else}
        {#each flow.entries as entry (entry.name)}
          <ItemRow
            size="one"
            title={visibleLine(entry.title ?? entry.name)}
            source={visibleLine(entry.options[0]?.target ?? entry.name)}
            onclick={() => flow.pick(entry)}
            data-tools-entry={entry.name}
          />
        {/each}
      {/if}
    </CardList>
  {/if}
{:else if flow.phase === 'form' || flow.phase === 'planning'}
  <CardList density="settings" data-tools-server-form>
    <SettingRow label={t('tools.server.name')}>
      <Input
        size="sm"
        class="w-field"
        mono
        value={flow.name}
        disabled={editing}
        spellcheck="false"
        aria-label={t('tools.server.name')}
        oninput={(e) => (flow.name = e.currentTarget.value)}
      />
    </SettingRow>
    {#if flow.entry}
      {@const option = flow.option}
      <SettingRow
        label={visibleLine(flow.entry.title ?? flow.entry.name)}
        value={flow.entry.version}
        detail={option?.installable === false ? t(reasonKey(option.reason)) : undefined}
        detailTone="error"
      >
        {#if flow.entry.options.length > 1}
          <Select
            label={t('tools.server.option')}
            width={250}
            value={flow.optionId}
            items={flow.entry.options.map((o) => ({ value: o.id, label: visibleLine(o.target) }))}
            onchange={(id) => flow.pickOption(id)}
          />
        {/if}
      </SettingRow>
      {#each option?.inputs ?? [] as input (input.id)}
        <SettingRow label={visibleLine(input.label)} detail={input.description ?? undefined}>
          <Input
            size="sm"
            class="w-field"
            type={input.secret ? 'password' : 'text'}
            autocomplete={input.secret ? 'new-password' : 'off'}
            spellcheck="false"
            aria-label={visibleLine(input.label)}
            value={flow.inputs[input.id] ?? ''}
            oninput={(e) => (flow.inputs = { ...flow.inputs, [input.id]: e.currentTarget.value })}
          />
        </SettingRow>
      {/each}
    {:else}
      <SettingRow label={t('tools.server.runs')}>
        <Segmented
          label={t('tools.server.runs')}
          value={flow.form.runs}
          items={[
            { value: 'command', label: t('tools.server.runs.command') },
            { value: 'address', label: t('tools.server.runs.address') },
          ]}
          onchange={(runs) => (flow.form = { ...flow.form, runs })}
        />
      </SettingRow>
      {#if flow.form.runs === 'command'}
        <SettingRow label={t('tools.server.command')}>
          <Input
            size="sm"
            class="w-field"
            mono
            spellcheck="false"
            value={flow.form.command}
            placeholder={flow.form.again.command ? t('tools.server.again') : undefined}
            aria-label={t('tools.server.command')}
            oninput={(e) =>
              (flow.form = {
                ...flow.form,
                command: e.currentTarget.value,
                again: { ...flow.form.again, command: false },
              })}
          />
        </SettingRow>
        <SettingRow
          label={t('tools.server.args')}
          detail={flow.form.again.args ? t('tools.server.again') : undefined}
        >
          <div class="grid w-field gap-1.5">
            <!-- One empty row more to type the next into. -->
            {#each flow.form.args.at(-1) === '' ? flow.form.args : [...flow.form.args, ''] as arg, i (i)}
              <Input
                size="sm"
                mono
                spellcheck="false"
                value={arg}
                aria-label={t('tools.server.arg', { n: i + 1 })}
                oninput={(e) => flow.setArg(i, e.currentTarget.value)}
              />
            {/each}
          </div>
        </SettingRow>
      {:else}
        <SettingRow
          label={t('tools.server.address')}
          detail={flow.form.again.url ? t('tools.server.again') : undefined}
        >
          <Input
            size="sm"
            class="w-field"
            mono
            spellcheck="false"
            value={flow.form.url}
            aria-label={t('tools.server.address')}
            oninput={(e) => {
              const url = e.currentTarget.value;
              const transport = /\/sse\/?$/iu.test(url) ? 'sse' : 'http';
              flow.form = { ...flow.form, url, transport, again: { ...flow.form.again, url: false } };
            }}
          />
        </SettingRow>
      {/if}
      <SettingRow label={which === 'env' ? t('tools.server.variables') : t('tools.server.headers')}>
        <Button
          variant="ghost"
          size="sm"
          icon={Plus}
          aria-label={which === 'env' ? t('tools.server.addVariable') : t('tools.server.addHeader')}
          onclick={() => flow.addRow(which)}
        >
          {which === 'env' ? t('tools.server.addVariable') : t('tools.server.addHeader')}
        </Button>
      </SettingRow>
      {#each flow.form[which] as row (row.id)}
        <div class="px-3.5 pb-2" data-attached>{@render field(row)}</div>
      {/each}
    {/if}
    <ScopeSelect value={flow.place} shared disabled={editing} onchange={(place) => (flow.place = place)} />
  </CardList>
  {#if flow.error}
    <p class="text-error wrap-anywhere" role="alert">{failureText(t, null, flow.error)}</p>
  {/if}
{:else if (flow.phase === 'review' || flow.phase === 'running' || flow.phase === 'failed') && flow.plan}
  <McpReview plan={flow.plan} />
  {#if flow.error || outcome}
    <p class="text-error wrap-anywhere" role="alert">
      {flow.error ? failureText(t, null, flow.error) : outcome}
    </p>
  {/if}
{:else if flow.phase === 'added'}
  <p role="status" data-tools-added>
    {flow.asksSignIn ? t('tools.server.addedSignIn') : t('tools.server.added')}
  </p>
{/if}
