<script lang="ts">
  // The trust gate (docs/design/chat-structured.md 1, constraint 10): before Claude Code
  // runs in a folder for the first time, or after what the folder runs changed, the user
  // sees what it will run and decides. Only "Trust this folder" records a trust, for
  // exactly the fingerprint shown; Cancel starts nothing. Dardanus never trusts for the user.
  import Bot from '@lucide/svelte/icons/bot';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderLock from '@lucide/svelte/icons/folder-lock';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Plug from '@lucide/svelte/icons/plug';
  import Puzzle from '@lucide/svelte/icons/puzzle';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Variable from '@lucide/svelte/icons/variable';
  import Webhook from '@lucide/svelte/icons/webhook';
  import type { Component } from 'svelte';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { trustGroups } from '$lib/chat/trust';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TrustItemKind } from '$lib/runtime/types';
  import { app, sessions } from '$lib/stores';

  const t = i18n.t;
  let prompt = $derived(sessions.trust);
  let project = $derived(prompt ? app.project(prompt.projectId) : undefined);
  let groups = $derived(prompt?.status ? trustGroups(prompt.status.items) : []);
  let blocking = $derived(prompt?.status?.blocking === true);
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
    unreadable: 'trust.unreadable',
    other: 'trust.other',
  };
  const hint: Partial<Record<TrustItemKind, MessageKey>> = {
    hook: 'trust.hooksHint',
    env: 'trust.envHint',
    helper: 'trust.helpersHint',
    mcpServer: 'trust.mcpHint',
    instructions: 'trust.instructionsHint',
    unreadable: 'trust.unreadableHint',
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
    unreadable: CircleAlert,
    other: Settings2,
  };
  const warningText: Record<string, MessageKey> = {
    sessionStart: 'trust.warning.sessionStart',
    providerOverride: 'trust.warning.providerOverride',
    credentials: 'trust.warning.credentials',
  };
  const then: Record<'start' | 'send' | 'retry', MessageKey> = {
    start: 'trust.then.start',
    send: 'trust.then.send',
    retry: 'trust.then.retry',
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
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-border-strong bg-hover text-foreground"
        >
          <FolderLock class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <AlertDialog.Title>
            {blocking
              ? t('trust.blockingTitle')
              : prompt.status?.changed
                ? t('trust.changedTitle')
                : t('trust.title')}
          </AlertDialog.Title>
          <p class="mt-1 truncate font-mono text-[12px] text-muted-foreground select-text" title={folder}>
            {folder}
          </p>
          <AlertDialog.Description class="mt-2">
            {blocking
              ? t('trust.blockingBody')
              : prompt.status?.changed
                ? t('trust.changedBody')
                : t('trust.body')}
          </AlertDialog.Description>
        </div>
      </div>

      <div class="max-h-[min(46vh,420px)] overflow-y-auto border-y border-border bg-background/60 px-6 py-4">
        {#if prompt.busy && !prompt.status}
          <p class="flex items-center gap-2 text-[13px] text-muted-foreground">
            <LoaderCircle class="size-4 animate-spin" />{t('trust.loading')}
          </p>
        {:else if prompt.error && !prompt.status}
          <p class="text-[12.5px] text-state-error select-text" role="alert">
            {t('trust.statusError', { message: prompt.error.message })}
          </p>
        {:else if groups.length === 0}
          <p class="text-[13px] text-muted-foreground">{t('trust.nothing')}</p>
        {:else}
          <div class="flex flex-col gap-4">
            {#each groups as group (group.kind)}
              {@const Icon = icon[group.kind]}
              <section>
                <h3 class="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                  <Icon class="size-3.5 text-muted-foreground" />
                  {t(heading[group.kind])}
                  <span class="font-normal text-faint tabular-nums">{group.items.length}</span>
                </h3>
                {#if hint[group.kind]}
                  <p class="mt-0.5 ml-[22px] text-[12px] text-muted-foreground">
                    {t(hint[group.kind] as MessageKey)}
                  </p>
                {/if}
                <ul class="mt-1.5 ml-[22px] flex flex-col gap-1">
                  {#each group.items as item, i (i)}
                    <li
                      class={[
                        'rounded-lg border px-3 py-1.5',
                        item.blocking
                          ? 'border-state-error/40 bg-state-error/[0.06]'
                          : 'border-border bg-card',
                      ]}
                    >
                      <div class="flex items-baseline gap-2 text-[12.5px]">
                        <span class="font-mono text-foreground select-text">{item.name}</span>
                        {#if item.blocking}
                          <span class="shrink-0 text-[11px] font-medium text-state-error">
                            {t('trust.blocks')}
                          </span>
                        {:else if item.warning}
                          <span
                            class="shrink-0 rounded-full border border-state-attention/40 px-1.5 text-[11px] text-state-attention"
                          >
                            {warningText[item.warning]
                              ? t(warningText[item.warning] as MessageKey)
                              : item.warning}
                          </span>
                        {/if}
                        {#if item.source}
                          <span class="ml-auto shrink-0 truncate font-mono text-[11px] text-faint">
                            {item.source}
                          </span>
                        {/if}
                      </div>
                      {#if item.detail}
                        <p
                          class="mt-0.5 font-mono text-[11.5px] leading-[1.5] break-all text-muted-foreground select-text"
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
        {/if}
      </div>

      {#if prompt.status?.changed && !blocking}
        <p class="mx-6 mt-4 flex items-start gap-2 text-[12.5px] text-state-attention">
          <TriangleAlert class="mt-0.5 size-3.5 shrink-0" />{t('trust.changedNote')}
        </p>
      {/if}
      {#if prompt.error && prompt.status}
        <p class="mx-6 mt-4 text-[12.5px] text-state-error select-text" role="alert">
          {t('trust.error', { message: prompt.error.message })}
        </p>
      {/if}

      <div class="flex items-center gap-2 px-6 pt-4 pb-5">
        {#if blocking}
          <span class="flex-1"></span>
          <AlertDialog.Cancel>{t('common.close')}</AlertDialog.Cancel>
        {:else}
          <p class="min-w-0 flex-1 text-[12px] leading-4 text-muted-foreground">{t(then[prompt.then])}</p>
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
