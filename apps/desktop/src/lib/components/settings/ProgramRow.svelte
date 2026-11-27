<script lang="ts">
  // A program of Settings, About: its version, or what is the matter with it and where the vendor says
  // what to do. The page opens behind the link dialog; an AI vendor's only in the system browser,
  // since Monolith's own refuses it.
  import { Button, SettingRow, Spinner, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProgramRow as Program } from '$lib/ipc/client';
  import { links } from '$lib/stores';
  import Late from './Late.svelte';

  let {
    label,
    row,
    program,
    reading,
  }: {
    label: string;
    row: string;
    /** As it was read last. */
    program: Program | undefined;
    reading: boolean;
  } = $props();

  const t = i18n.t;
  let text = $derived.by(() => {
    if (!program || program.state === 'missing') return null;
    if (program.state === 'silent') return t('settings.about.silent');
    if (program.state === 'old')
      return t('settings.about.old', { version: program.version ?? '', required: program.required ?? '' });
    return program.version;
  });
  let action = $derived(
    program?.state === 'missing'
      ? t('settings.about.install')
      : program?.state === 'old'
        ? t('settings.about.update')
        : null,
  );
  let problem = $derived(
    !reading && program?.problem ? t('settings.about.failed', { reason: program.problem }) : undefined,
  );
</script>

<SettingRow
  {label}
  detail={problem}
  detailTone="error"
  tabindex={-1}
  class="focus-inset"
  data-setting-row={row}
  data-program={program?.state}
  data-measure="program-row"
>
  {#if reading}
    <Late><Spinner /></Late>
  {:else if program}
    {#if text !== null}
      <!-- Where it is: on hover, and for the keyboard on the version's focus. -->
      <Tip text={program.path ?? ''} side="left">
        {#snippet children({ props })}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex (a stop of Tab where the keyboard is shown the path) -->
          <span
            {...props}
            tabindex={program.path ? 0 : undefined}
            class={[
              'max-w-[60%] min-w-0 truncate rounded-xs tabular-nums',
              program.state === 'old' ? 'text-attention' : 'text-muted',
            ]}
          >
            {text}
          </span>
        {/snippet}
      </Tip>
    {/if}
    {#if action !== null}
      <Button
        size="sm"
        aria-label="{action}: {label}"
        onclick={() => links.request(program.page, { pane: program.pane })}
      >
        {action}
      </Button>
    {/if}
  {/if}
</SettingRow>
