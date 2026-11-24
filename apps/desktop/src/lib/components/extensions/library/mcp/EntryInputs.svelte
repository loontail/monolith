<script lang="ts">
  // What a registry entry asks for (W4-07): its ways to install it, and the values of the one
  // picked. Secrets are masked, never prefilled, and dropped as soon as they were handed over.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { AddFlow } from '$lib/library/mcp.svelte';
  import { kindKey } from '$lib/library/mcpModel';
  import type { RegistryInput, RegistryOption } from '$lib/library/mcpPort';

  let { flow }: { flow: AddFlow } = $props();
  const t = i18n.t;
  const field =
    'w-full rounded-md border border-border-strong bg-input px-2 text-[12.5px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50';
  let options = $derived((flow.entry?.options ?? []).filter((o) => o.installable));
  let option = $derived(flow.option);
  const label = (o: RegistryOption) => {
    const key = kindKey(o.kind);
    return `${key ? t(key) : o.kind} · ${o.target}`;
  };
  const hint = (i: RegistryInput) =>
    [i.required ? t('mcp.add.required') : '', i.repeated ? t('mcp.add.perLine') : '']
      .filter(Boolean)
      .join(' · ');
  function type(i: RegistryInput, value: string): void {
    flow.typed = { ...flow.typed, [i.id]: value };
  }
</script>

{#if options.length > 1}
  <fieldset class="flex flex-col gap-1 text-[12.5px] text-body">
    <legend class="mb-1 text-[12px] text-muted-foreground">{t('mcp.add.option')}</legend>
    {#each options as o (o.id)}
      <label class="flex items-center gap-2">
        <input
          type="radio"
          name="mcp-option"
          checked={flow.optionId === o.id}
          onchange={() => flow.pick(o)}
          data-mcp-option={o.id}
        />
        <span class="min-w-0 truncate" title={o.target}>{label(o)}</span>
      </label>
    {/each}
  </fieldset>
{/if}

{#if option}
  {#if options.length === 1}
    <p class="truncate text-[12.5px] text-body" title={option.target}>{label(option)}</p>
  {/if}
  {#each option.inputs as i (i.id)}
    <label class="flex flex-col gap-1" data-mcp-input={i.id}>
      <span class="flex items-baseline gap-1.5 text-[12.5px] text-foreground">
        <span class="font-mono">{i.label}</span>
        <span class="text-[11px] text-faint">{hint(i)}</span>
      </span>
      {#if i.description}<span class="text-[11.5px] leading-4.5 text-muted-foreground">
          {i.description}
        </span>{/if}
      {#if i.choices.length > 0 && !i.secret}
        <select
          class="{field} h-7"
          value={flow.typed[i.id] ?? ''}
          onchange={(e) => type(i, e.currentTarget.value)}
        >
          <option value="">{t('mcp.add.none')}</option>
          {#each i.choices as choice (choice)}<option value={choice}>{choice}</option>{/each}
        </select>
      {:else if i.format === 'boolean' && !i.secret}
        <select
          class="{field} h-7"
          value={flow.typed[i.id] ?? ''}
          onchange={(e) => type(i, e.currentTarget.value)}
        >
          <option value="">{t('mcp.add.none')}</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      {:else if i.repeated && !i.secret}
        <textarea
          class="{field} py-1 font-mono"
          rows="2"
          spellcheck="false"
          placeholder={i.placeholder ?? undefined}
          value={flow.typed[i.id] ?? ''}
          oninput={(e) => type(i, e.currentTarget.value)}></textarea>
      {:else}
        <input
          class="{field} h-7 font-mono"
          type={i.secret ? 'password' : 'text'}
          autocomplete={i.secret ? 'new-password' : 'off'}
          spellcheck="false"
          placeholder={i.placeholder ?? undefined}
          value={flow.typed[i.id] ?? ''}
          oninput={(e) => type(i, e.currentTarget.value)}
        />
      {/if}
      {#if i.secret}
        <span class="text-[11.5px] leading-4.5 text-muted-foreground">{t('mcp.add.secretHint')}</span>
      {/if}
    </label>
  {:else}
    <p class="text-[12.5px] text-muted-foreground">{t('mcp.add.noInputs')}</p>
  {/each}
{/if}
