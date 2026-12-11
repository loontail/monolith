<script lang="ts">
  // Add: an MCP server, a skill, a plugin or a hook, one at a time. Each kind has
  // its form; what runs a command is shown first, and its button takes a click only once it was there
  // to be read. Edit of a server or a hook is this dialog on its kind, with what is known of it. It is
  // centred as it opens, then keeps its top: the kinds, the results and the review do not move the
  // segments and the field under the pointer and the caret.
  import { Button, Dialog, Segmented } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { tools } from '$lib/stores';
  import type { Segment } from '$lib/tools/add.svelte';
  import { failureText } from '$lib/tools/errors';
  import { rowName } from '$lib/tools/model';
  import HookForm from './HookForm.svelte';
  import PluginPick from './PluginPick.svelte';
  import ServerForm from './ServerForm.svelte';
  import SkillForm from './SkillForm.svelte';

  const t = i18n.t;
  let flow = $derived(tools.add);
  let segments = $derived<{ value: Segment; label: string }[]>([
    { value: 'server', label: t('tools.kind.server') },
    { value: 'skill', label: t('tools.kind.skill') },
    { value: 'plugin', label: t('tools.kind.plugin') },
    { value: 'hook', label: t('tools.kind.hook') },
  ]);

  async function create(event: MouseEvent): Promise<void> {
    if (flow && (await flow.skill.create(event))) tools.closeAdd();
  }

  async function fromFolder(event: MouseEvent): Promise<void> {
    if (flow && (await flow.skill.fromFolder(event))) tools.closeAdd();
  }

  async function saveHook(event: MouseEvent): Promise<void> {
    if (flow && (await flow.hook.save(event))) tools.closeAdd();
  }

  function signIn(event: MouseEvent): void {
    const row = flow?.server.addedRow();
    tools.closeAdd();
    if (row) void tools.startSignIn(row, event);
  }

  /** The plugin's or marketplace's button of its plan. */
  function pluginLabel(): string {
    switch (flow?.plugin.change?.kind) {
      case 'install':
        return t('tools.plugin.install');
      case 'marketplaceUpdate':
        return t('tools.menu.update');
      case 'marketplaceRemove':
        return t('tools.menu.remove');
      default:
        return t('tools.plugin.add');
    }
  }
</script>

{#if flow}
  {@const s = flow.server}
  {@const p = flow.plugin}
  <Dialog
    open
    title={flow.editing ? t('tools.edit.title', { name: rowName(flow.editing, t) }) : t('tools.add.title')}
    size="xl"
    steady
    busy={flow.running}
    onclose={() => tools.closeAdd()}
    data-tools-add-dialog={flow.segment}
  >
    {#if !flow.editing}
      <!-- Across the dialog, its kinds sharing it: a well that ends past its last kind would end in
           the air. -->
      <Segmented
        label={t('tools.add.title')}
        class="flex w-full *:flex-1 *:justify-center"
        value={flow.segment}
        items={segments}
        disabled={flow.running}
        onchange={(segment) => flow.pick(segment)}
      />
    {/if}
    {#if flow.error}
      <p class="text-error wrap-anywhere" role="alert">{failureText(t, flow.editing, flow.error)}</p>
    {:else if flow.segment === 'server'}
      <ServerForm flow={s} browse={!flow.editing} />
    {:else if flow.segment === 'skill'}
      <SkillForm flow={flow.skill} />
    {:else if flow.segment === 'plugin'}
      <PluginPick flow={p} />
    {:else}
      <HookForm flow={flow.hook} />
    {/if}
    {#snippet actions()}
      {#if flow.segment === 'server' && !flow.error}
        {#if s.phase === 'review' || s.phase === 'running' || s.phase === 'failed'}
          <Button variant="ghost" data-safe disabled={s.phase === 'running'} onclick={() => s.back()}>
            {t('ui.back')}
          </Button>
          <Button
            variant="primary"
            busy={s.phase === 'running'}
            disabled={s.phase !== 'review' || !s.gate.armed || s.plan?.blocked !== null}
            onclick={(e: MouseEvent) => void s.confirm(e, flow.setRunning)}
            data-tools-server-add
          >
            {flow.editing ? t('tools.save') : t('tools.server.add')}
          </Button>
        {:else if s.phase === 'added'}
          {#if s.asksSignIn}
            <Button variant="ghost" data-safe onclick={() => tools.closeAdd()}>
              {t('tools.server.later')}
            </Button>
            <Button variant="primary" onclick={signIn} data-tools-added-sign-in>
              {t('tools.menu.signIn')}
            </Button>
          {:else}
            <Button variant="primary" data-safe onclick={() => tools.closeAdd()}>{t('ui.close')}</Button>
          {/if}
        {:else}
          <Button variant="ghost" data-safe onclick={() => tools.closeAdd()}>{t('ui.cancel')}</Button>
          {#if s.phase === 'find'}
            <!-- While the field holds search words, the primary searches them. -->
            <Button
              variant="primary"
              busy={s.searching}
              why={s.query.trim() === '' ? t('tools.add.typeQuery') : undefined}
              onclick={(e: MouseEvent) => void s.search(e)}
              data-tools-search
            >
              {t('tools.server.search')}
            </Button>
          {:else}
            <Button
              variant="primary"
              busy={s.phase === 'planning'}
              why={s.phase === 'form' && s.name.trim() === '' ? t('tools.add.typeName') : undefined}
              disabled={s.phase !== 'form'}
              onclick={(e: MouseEvent) => void s.review(e)}
              data-tools-review
            >
              {t('tools.server.review')}
            </Button>
          {/if}
        {/if}
      {:else if flow.segment === 'skill'}
        <Button
          variant="ghost"
          data-safe
          disabled={flow.skill.busy !== null}
          onclick={() => tools.closeAdd()}
        >
          {t('ui.cancel')}
        </Button>
        <Button
          busy={flow.skill.busy === 'folder'}
          disabled={flow.skill.busy === 'create'}
          onclick={fromFolder}
          data-tools-skill-folder
        >
          {t('tools.skill.fromFolder')}
        </Button>
        <Button
          variant="primary"
          busy={flow.skill.busy === 'create'}
          why={flow.skill.name.trim() === '' ? t('tools.add.typeName') : undefined}
          disabled={flow.skill.busy === 'folder'}
          onclick={create}
          data-tools-skill-create
        >
          {t('tools.skill.create')}
        </Button>
      {:else if flow.segment === 'plugin'}
        {#if p.phase === 'review' || p.phase === 'shown' || p.phase === 'running' || p.phase === 'planning'}
          <Button variant="ghost" data-safe disabled={p.phase === 'running'} onclick={() => p.back()}>
            {t('ui.back')}
          </Button>
          <Button
            variant="primary"
            busy={p.phase === 'running'}
            disabled={(p.phase !== 'review' && p.phase !== 'shown') ||
              !p.gate.armed ||
              !p.preview ||
              p.preview.policyLocked}
            onclick={(e: MouseEvent) => void p.confirm(e, flow.setRunning)}
            data-tools-plugin-run
          >
            {p.phase === 'shown' ? t('tools.shown.run') : pluginLabel()}
          </Button>
        {:else if p.phase === 'done'}
          <Button variant="ghost" onclick={() => p.back()}>{t('ui.back')}</Button>
          <Button variant="primary" data-safe onclick={() => tools.closeAdd()}>{t('ui.close')}</Button>
        {:else}
          <Button variant="ghost" data-safe onclick={() => tools.closeAdd()}>{t('ui.cancel')}</Button>
        {/if}
      {:else if flow.segment === 'hook' && !flow.error}
        <Button variant="ghost" data-safe disabled={flow.hook.busy} onclick={() => tools.closeAdd()}>
          {t('ui.cancel')}
        </Button>
        <Button
          variant="primary"
          busy={flow.hook.busy}
          why={flow.hook.command.trim() === '' ? t('tools.add.typeCommand') : undefined}
          onclick={saveHook}
          data-tools-hook-save
        >
          {flow.editing ? t('tools.save') : t('tools.hook.add')}
        </Button>
      {:else}
        <Button variant="primary" data-safe onclick={() => tools.closeAdd()}>{t('ui.close')}</Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}
