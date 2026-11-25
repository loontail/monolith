<script lang="ts">
  // A plugin's options (W4-06): the form the CLI's schema describes. Sensitive fields are
  // masked, never prefilled, and cleared as soon as they were handed to the CLI on stdin;
  // Monolith keeps nothing. The adopted default login is asked once more (D5).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { safeFocus } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { changedValues } from '$lib/library/model';
  import type { PluginOption } from '$lib/library/port';
  import { library } from '$lib/stores';

  const t = i18n.t;
  let flow = $derived(library.options);
  let options = $derived(flow?.options?.options ?? []);
  let values = $derived(flow ? changedValues(options, flow.typed) : {});
  let name = $derived(flow?.id.split('@')[0] ?? '');

  const field =
    'h-7 w-full rounded-sm border border-line-strong surface-card px-2 text-label text-fg outline-none placeholder:text-faint focus-visible:border-fg';
  const current = (o: PluginOption) => flow?.typed[o.key] ?? (o.sensitive ? '' : (o.value ?? ''));
  function type(o: PluginOption, value: string): void {
    if (flow) flow.typed = { ...flow.typed, [o.key]: value };
  }
</script>

<Dialog.Root
  open={flow !== null}
  onOpenChange={(next) => {
    if (!next) library.closeOptions();
  }}
>
  <Dialog.Content
    class="sm:max-w-[460px]"
    data-options-dialog={flow?.phase}
    onInteractOutside={(e) => e.preventDefault()}
  >
    <Dialog.Header>
      <Dialog.Title>
        {flow?.phase === 'ownSetup' ? t('library.own.title') : t('library.options.title', { name })}
      </Dialog.Title>
      {#if flow?.phase === 'ownSetup'}
        <Dialog.Description>{t('library.own.body')} {t('library.own.detail')}</Dialog.Description>
      {/if}
    </Dialog.Header>

    {#if flow}
      {#if flow.phase === 'loading' || flow.phase === 'saving'}
        <p class="text-label text-muted" aria-live="polite">{t('library.loading')}</p>
      {:else if flow.phase === 'form'}
        {#if options.length === 0}
          <p class="text-label text-muted">{t('library.options.none')}</p>
        {/if}
        <div class="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
          {#each options as o (o.key)}
            <label class="flex flex-col gap-1" data-option={o.key}>
              <span class="flex items-baseline gap-1.5 text-label text-fg">
                {o.title ?? o.key}
                <span class="text-caption text-faint">
                  {[
                    o.required ? t('library.options.required') : '',
                    t(o.configured ? 'library.options.set' : 'library.options.unset'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              {#if o.description}<span class="text-caption leading-4.5 text-muted">
                  {o.description}
                </span>{/if}
              {#if o.kind === 'boolean' && !o.sensitive}
                <select class={field} value={current(o)} onchange={(e) => type(o, e.currentTarget.value)}>
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              {:else if o.choices.length > 0 && !o.sensitive}
                <select class={field} value={current(o)} onchange={(e) => type(o, e.currentTarget.value)}>
                  {#each o.choices as choice (choice)}<option value={choice}>{choice}</option>{/each}
                </select>
              {:else}
                <input
                  class={field}
                  type={o.sensitive ? 'password' : 'text'}
                  autocomplete={o.sensitive ? 'new-password' : 'off'}
                  spellcheck="false"
                  placeholder={o.sensitive && o.configured ? t('library.options.keep') : undefined}
                  value={current(o)}
                  oninput={(e) => type(o, e.currentTarget.value)}
                />
              {/if}
              {#if o.sensitive}
                <span class="text-caption leading-4.5 text-muted">
                  {t('library.options.secret')}
                </span>
              {/if}
            </label>
          {/each}
        </div>
      {:else if flow.phase === 'saved' && flow.result}
        <div class="text-label leading-5 text-nav" data-options-saved>
          <p>{t('library.options.saved', { names: flow.result.saved.join(', ') })}</p>
          {#if flow.result.unconfigured.length > 0}
            <p class="text-attention">
              {t('library.options.missing', { names: flow.result.unconfigured.join(', ') })}
            </p>
          {/if}
          <p class="text-muted">{t('library.options.restart')}</p>
        </div>
      {:else if flow.phase === 'failed'}
        <p class="flex items-start gap-1.5 text-label leading-5 text-error" role="alert">
          <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
          <span class="select-text">
            {flow.error?.code === 'trustRequired'
              ? t('library.trustRequired')
              : (flow.error?.message ?? flow.result?.message ?? '')}
          </span>
        </p>
      {/if}

      <Dialog.Footer>
        <div class="contents" use:safeFocus={flow.phase}>
          <Button
            variant="ghost"
            size="sm"
            disabled={flow.phase === 'saving'}
            onclick={() => library.closeOptions()}
            data-options-cancel
            data-safe
          >
            {t(flow.phase === 'form' || flow.phase === 'ownSetup' ? 'common.cancel' : 'common.close')}
          </Button>
          {#if flow.phase === 'form' && options.length > 0}
            <Button
              size="sm"
              disabled={Object.keys(values).length === 0 || !flow.gate.armed}
              onclick={(e) => void library.saveOptions(values, e)}
              data-options-save
            >
              {t('library.options.save')}
            </Button>
          {:else if flow.phase === 'ownSetup'}
            <Button
              variant="destructive"
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void library.saveOptions(values, e)}
              data-own-setup-run
            >
              {t('library.own.run')}
            </Button>
          {/if}
        </div>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
