<script lang="ts">
  // The trust gate (docs/design/chat-structured.md 1, constraint 10): before Claude Code
  // runs in a folder for the first time, or after what the folder runs changed, the user
  // sees what it will run and decides. Only "Trust this folder" records a trust, for
  // exactly the fingerprint shown; Cancel starts nothing. Monolith never trusts for the user.
  // The list has two sections (amendments 4.4): what runs in chats now, and what applies
  // only once Claude Code itself trusts the folder.
  import Bot from '@lucide/svelte/icons/bot';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderLock from '@lucide/svelte/icons/folder-lock';
  import Info from '@lucide/svelte/icons/info';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import Layers from '@lucide/svelte/icons/layers';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import Palette from '@lucide/svelte/icons/palette';
  import Terminal from '@lucide/svelte/icons/terminal';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Plug from '@lucide/svelte/icons/plug';
  import Puzzle from '@lucide/svelte/icons/puzzle';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Variable from '@lucide/svelte/icons/variable';
  import Webhook from '@lucide/svelte/icons/webhook';
  import Workflow from '@lucide/svelte/icons/workflow';
  import type { Component } from 'svelte';
  import { Button as DsButton } from '$lib/components/ui';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { ATTENTION_CHIPS, trustChips, trustSections } from '$lib/chat/trust';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TrustApplies, TrustItemKind } from '$lib/runtime/types';
  import { app, sessions } from '$lib/stores';
  import type { TrustPrompt } from '$lib/stores/sessions.svelte';

  const t = i18n.t;
  let prompt = $derived(sessions.trust);
  let project = $derived(prompt ? app.project(prompt.projectId) : undefined);
  let sections = $derived(prompt?.status ? trustSections(prompt.status.items) : []);
  let blocking = $derived(prompt?.status?.blocking === true);
  // Asked again because the gate checks more now (the fingerprint scheme changed), not
  // because the folder changed: said once, until the folder is trusted again.
  let gateUpdated = $derived(prompt?.status?.gateUpdated === true);
  // Opened from Settings to look at a folder that is trusted: it can be left.
  let leave = $derived(prompt?.then === 'settings' && prompt.status?.trusted === true);
  let folder = $derived(prompt?.status?.folder ?? project?.path ?? project?.name ?? '');

  const heading: Record<TrustItemKind, MessageKey> = {
    hook: 'trust.hooks',
    env: 'trust.env',
    helper: 'trust.helpers',
    mcpServer: 'trust.mcp',
    mcpSetting: 'trust.mcpSettings',
    plugin: 'trust.plugins',
    instructions: 'trust.instructions',
    skill: 'trust.skills',
    agent: 'trust.agents',
    command: 'trust.commands',
    injected: 'trust.injected',
    outputStyle: 'trust.outputStyles',
    rule: 'trust.rules',
    workflow: 'trust.workflows',
    sessionMod: 'trust.sessionMods',
    unreadable: 'trust.unreadable',
    other: 'trust.other',
  };
  const hint: Partial<Record<TrustItemKind, MessageKey>> = {
    hook: 'trust.hooksHint',
    injected: 'trust.injectedHint',
    env: 'trust.envHint',
    helper: 'trust.helpersHint',
    mcpServer: 'trust.mcpHint',
    skill: 'trust.skillsHint',
    sessionMod: 'trust.sessionModsHint',
    instructions: 'trust.instructionsHint',
    unreadable: 'trust.unreadableHint',
  };
  const sectionTitle: Record<TrustApplies, MessageKey> = {
    now: 'trust.section.now',
    cliTrust: 'trust.section.cliTrust',
  };
  const sectionHint: Record<TrustApplies, MessageKey> = {
    now: 'trust.section.nowHint',
    cliTrust: 'trust.section.cliTrustHint',
  };
  const chipText: Record<string, MessageKey> = {
    tooLarge: 'trust.flag.tooLarge',
    badHeader: 'trust.flag.badHeader',
    unreadable: 'trust.flag.unreadable',
    protected: 'trust.flag.protected',
    truncated: 'trust.flag.truncated',
    injected: 'trust.flag.injected',
    allowedTools: 'trust.flag.allowedTools',
    hooks: 'trust.flag.hooks',
    permissionMode: 'trust.flag.permissionMode',
    mcpServers: 'trust.flag.mcpServers',
    contextFork: 'trust.flag.contextFork',
    symlink: 'trust.flag.symlink',
    headersHelper: 'trust.flag.headersHelper',
    off: 'trust.flag.off',
    parent: 'trust.flag.parent',
    nested: 'trust.flag.nested',
  };
  const icon: Record<TrustItemKind, Component<{ class?: string }>> = {
    hook: Webhook,
    env: Variable,
    helper: KeyRound,
    mcpServer: Plug,
    mcpSetting: Settings2,
    plugin: Puzzle,
    instructions: FileText,
    skill: Sparkles,
    agent: Bot,
    command: SquareTerminal,
    injected: Terminal,
    outputStyle: Palette,
    rule: ListChecks,
    workflow: Workflow,
    sessionMod: Layers,
    unreadable: CircleAlert,
    other: Settings2,
  };
  const warningText: Record<string, MessageKey> = {
    sessionStart: 'trust.warning.sessionStart',
    providerOverride: 'trust.warning.providerOverride',
    credentials: 'trust.warning.credentials',
  };
  const then: Partial<Record<TrustPrompt['then'], MessageKey>> = {
    start: 'trust.then.start',
    send: 'trust.then.send',
    retry: 'trust.then.retry',
    worktree: 'trust.then.worktree',
    branch: 'trust.then.branch',
    lsp: 'trust.then.lsp',
    tools: 'trust.then.tools',
  };
</script>

<AlertDialog.Root
  open={prompt !== null}
  onOpenChange={(open) => {
    if (!open) sessions.cancelTrust();
  }}
>
  <AlertDialog.Content class="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-[580px]" data-trust-dialog>
    {#if prompt}
      <div class="flex items-start gap-3.5 px-6 pt-6 pb-4">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-md border border-line-strong bg-hover text-fg"
        >
          <FolderLock class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <AlertDialog.Title>
            {blocking
              ? t('trust.blockingTitle')
              : leave
                ? t('trust.trustedTitle')
                : gateUpdated
                  ? t('trust.gateUpdatedTitle')
                  : prompt.status?.changed
                    ? t('trust.changedTitle')
                    : t('trust.title')}
          </AlertDialog.Title>
          <p class="mt-1 truncate font-mono text-caption text-muted select-text" title={folder}>
            {folder}
          </p>
          <AlertDialog.Description class="mt-2">
            {blocking
              ? t('trust.blockingBody')
              : leave
                ? t('trust.trustedBody')
                : gateUpdated
                  ? t('trust.gateUpdatedBody')
                  : prompt.status?.changed
                    ? t('trust.changedBody')
                    : t('trust.body')}
          </AlertDialog.Description>
        </div>
      </div>

      {#if prompt.worktreeId}
        <p class="-mt-1 flex items-start gap-2 px-6 pb-4 text-label text-muted" data-trust-worktree>
          <Info class="mt-0.5 size-3.5 shrink-0" />{t('trust.worktreeNote')}
        </p>
      {/if}
      <div class="max-h-[min(46vh,420px)] overflow-y-auto border-y border-line bg-ground/60 px-6 py-4">
        {#if prompt.busy && !prompt.status}
          <p class="flex items-center gap-2 text-base text-muted">
            <LoaderCircle class="size-4 animate-spin" />{t('trust.loading')}
          </p>
        {:else if prompt.error && !prompt.status}
          <p class="text-label text-error select-text" role="alert">
            {t('trust.statusError', { message: prompt.error.message })}
          </p>
        {:else if sections.length === 0}
          <p class="text-base text-muted">{t('trust.nothing')}</p>
        {:else}
          <div class="flex flex-col gap-5">
            {#each sections as section (section.applies)}
              <section data-trust-section={section.applies}>
                <h3 class="text-label font-semibold text-muted">
                  {t(sectionTitle[section.applies])}
                </h3>
                <p class="mt-0.5 text-caption text-muted">
                  {t(
                    leave && section.applies === 'now'
                      ? 'trust.section.nowHintTrusted'
                      : sectionHint[section.applies],
                  )}
                </p>
                <div class="mt-2.5 flex flex-col gap-4">
                  {#each section.groups as group (group.kind)}
                    {@const Icon = icon[group.kind]}
                    <section data-trust-group={group.kind}>
                      <h4 class="flex items-center gap-2 text-label font-medium text-fg">
                        <Icon class="size-3.5 text-muted" />
                        {t(heading[group.kind])}
                        <span class="font-normal text-faint tabular-nums">{group.items.length}</span>
                      </h4>
                      {#if hint[group.kind]}
                        <p class="mt-0.5 ml-[22px] text-caption text-muted">
                          {t(hint[group.kind] as MessageKey)}
                        </p>
                      {/if}
                      <ul class="mt-1.5 ml-[22px] flex flex-col gap-1">
                        {#each group.items as item, i (i)}
                          {@const chips = trustChips(item)}
                          <li
                            class={[
                              'rounded-md border px-3 py-1.5',
                              item.blocking
                                ? 'border-error/40 bg-error-fill/[0.06]'
                                : 'border-line surface-card',
                            ]}
                          >
                            <!-- Neither the name nor the file it comes from is ever cut: what does not
                                 fit beside the name takes a line of its own. -->
                            <div class="flex flex-wrap items-baseline gap-x-2 text-label">
                              <span class="max-w-full shrink-0 font-mono break-all text-fg select-text">
                                {item.name}
                              </span>
                              {#if item.blocking}
                                <span class="shrink-0 text-caption font-medium text-error">
                                  {t('trust.blocks')}
                                </span>
                              {:else if item.warning}
                                <span
                                  class="shrink-0 rounded-full border border-attention-fill/40 px-1.5 text-caption text-attention"
                                >
                                  {warningText[item.warning]
                                    ? t(warningText[item.warning] as MessageKey)
                                    : item.warning}
                                </span>
                              {/if}
                              {#if item.source}
                                <span
                                  class="ml-auto max-w-full shrink-0 font-mono text-caption break-all text-faint select-text"
                                >
                                  {item.source}
                                </span>
                              {/if}
                            </div>
                            {#if chips.length > 0}
                              <div class="mt-1 flex flex-wrap gap-1" data-trust-chips>
                                {#each chips as chip (chip)}
                                  <span
                                    class={[
                                      'rounded-full border px-1.5 text-caption leading-[18px]',
                                      ATTENTION_CHIPS.has(chip)
                                        ? 'border-attention-fill/40 text-attention'
                                        : 'border-line text-muted',
                                    ]}
                                  >
                                    {chipText[chip] ? t(chipText[chip] as MessageKey) : chip}
                                  </span>
                                {/each}
                              </div>
                            {/if}
                            {#if item.detail}
                              <p
                                class="mt-0.5 font-mono text-caption leading-[1.5] break-all whitespace-pre-wrap text-muted select-text"
                              >
                                {item.detail}
                              </p>
                            {/if}
                          </li>
                        {/each}
                      </ul>
                    </section>
                  {/each}
                </div>
              </section>
            {/each}
          </div>
        {/if}
      </div>

      {#if gateUpdated && !blocking}
        <p class="mx-6 mt-4 flex items-start gap-2 text-label text-fg" data-trust-gate-updated>
          <Info class="mt-0.5 size-3.5 shrink-0 text-muted" />{t('trust.gateUpdatedNote')}
        </p>
      {:else if prompt.status?.changed && !blocking}
        <p class="mx-6 mt-4 flex items-start gap-2 text-label text-attention">
          <TriangleAlert class="mt-0.5 size-3.5 shrink-0" />{t('trust.changedNote')}
        </p>
      {/if}
      {#if prompt.error && prompt.status}
        <p class="mx-6 mt-4 text-label text-error select-text" role="alert">
          {t(leave ? 'trust.revokeError' : 'trust.error', { message: prompt.error.message })}
        </p>
      {/if}

      <div class="flex items-center gap-2 px-6 pt-4 pb-5">
        {#if blocking}
          <span class="flex-1"></span>
          <AlertDialog.Cancel>{t('common.close')}</AlertDialog.Cancel>
        {:else if leave}
          <span class="flex-1"></span>
          <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
          <DsButton
            variant="danger"
            busy={prompt.busy}
            data-trust-revoke
            onclick={() => void sessions.revokeTrust()}
          >
            {t('trust.revoke')}
          </DsButton>
        {:else}
          {@const next = then[prompt.then]}
          <p class="min-w-0 flex-1 text-caption leading-4 text-muted">{next ? t(next) : ''}</p>
          <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
          <Button disabled={!prompt.status || prompt.busy} onclick={() => void sessions.acceptTrust()}>
            {#if prompt.busy && prompt.status}<LoaderCircle class="animate-spin" />{/if}
            {t('trust.accept')}
          </Button>
        {/if}
      </div>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
