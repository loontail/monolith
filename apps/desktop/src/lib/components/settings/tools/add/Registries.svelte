<script lang="ts">
  // The registries the dialog lists and searches: a small menu beside the field. The known ones are on
  // until the user turns them off; the user's own can be added (on) and removed. The first that is on
  // is the one asked.
  import { Button, CutText, IconButton, Input, Popover, Switch } from '@monolith/design-system';
  import { X } from '@monolith/design-system/icons';
  import { visibleLine } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import type { ServerAdd } from '$lib/tools/add.svelte';
  import { failureText } from '$lib/tools/errors';

  let { flow }: { flow: ServerAdd } = $props();

  const t = i18n.t;
  let open = $state(false);
  let url = $state('');

  $effect(() => {
    if (open && flow.registries === null) void flow.loadRegistries();
  });

  async function add(event: MouseEvent): Promise<void> {
    if (await flow.addRegistry('', url.trim(), event)) url = '';
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button {...props} variant="ghost" size="sm" chevron data-tools-registries>
        {t('tools.server.registries')}
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={POP_WIDTH.md} pad="info" align="end" label={t('tools.server.registries')}>
    <div class="grid gap-2" data-tools-registries-list>
      {#each flow.registries ?? [] as registry (registry.id)}
        {@const name = visibleLine(registry.name)}
        <div class="flex min-h-8 min-w-0 items-center gap-2" data-registry={registry.id}>
          <CutText text={name} class="flex-1" />
          <Switch
            checked={registry.on}
            label={t('tools.registries.use', { name })}
            busy={flow.savingRegistry}
            onchange={(on, event) => void flow.setRegistry(registry.id, on, event)}
          />
          {#if registry.custom}
            <IconButton
              icon={X}
              iconSize={16}
              size="sm"
              label={t('tools.registries.remove', { name })}
              onclick={(event) => void flow.removeRegistry(registry.id, event)}
            />
          {/if}
        </div>
      {/each}
      <div class="flex min-w-0 items-center gap-2">
        <Input
          size="sm"
          class="min-w-0 flex-1"
          bind:value={url}
          aria-label={t('tools.registries.url')}
          placeholder={t('tools.registries.url')}
          spellcheck="false"
        />
        <Button
          size="sm"
          disabled={url.trim() === '' || flow.savingRegistry}
          onclick={(e: MouseEvent) => void add(e)}
        >
          {t('tools.registries.add')}
        </Button>
      </div>
      {#if flow.registriesError}
        <p class="text-error wrap-anywhere" role="alert">{failureText(t, null, flow.registriesError)}</p>
      {/if}
    </div>
  </Popover.Content>
</Popover.Root>
