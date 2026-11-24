<script lang="ts">
  // What a PolicyView turns off, key by key, with where each key was found (docs/design/
  // policy.md). Shown in the Policy badge's popover. Read-only: no actions at all, and never
  // another account (C5); values are never part of a view.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Landmark from '@lucide/svelte/icons/landmark';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { EFFECT_TEXT, groups, PROBLEM_TEXT, SOURCE_TEXT, tone } from '$lib/policy/model';
  import type { PolicyView } from '$lib/runtime/types';
  import { cn } from '$lib/utils';

  let { view, intro }: { view: PolicyView; intro: string } = $props();
  const t = i18n.t;

  const TITLE: Record<ReturnType<typeof tone>, MessageKey> = {
    blocked: 'policy.title.blocked',
    limited: 'policy.title.limited',
    unknown: 'policy.title.unknown',
  };
  let kind = $derived(tone(view));
  let list = $derived(groups(view));
</script>

<div class="flex max-h-[min(70vh,520px)] flex-col" data-policy-details>
  <div class="flex items-start gap-2.5 px-3.5 pt-3 pb-2">
    <Landmark
      class={cn(
        'mt-0.5 size-4 shrink-0',
        kind === 'blocked'
          ? 'text-state-error'
          : kind === 'limited'
            ? 'text-state-attention'
            : 'text-muted-foreground',
      )}
    />
    <div class="min-w-0">
      <h2 class="text-[13px] font-semibold text-foreground">{t(TITLE[kind])}</h2>
      <p class="mt-0.5 text-[12px] leading-[17px] text-muted-foreground">{intro}</p>
    </div>
  </div>

  <div class="min-h-0 overflow-y-auto px-1.5 pb-1.5">
    {#each list as group (`${group.source.kind}:${group.source.location}`)}
      <section class="rounded-md px-2 py-1.5" data-policy-source={group.source.kind}>
        <p class="flex items-center gap-1.5 text-[11.5px] leading-4">
          <span class="font-medium text-body">{t(SOURCE_TEXT[group.source.kind])}</span>
          <span class="text-faint">·</span>
          <span class="text-faint">{group.managed ? t('policy.managed') : t('policy.own')}</span>
        </p>
        <p
          class="truncate font-mono text-[10.5px] leading-4 text-faint select-text"
          title={group.source.location}
        >
          {group.source.location}
        </p>
        <ul class="mt-1 flex flex-col gap-1">
          {#each group.keys as key (`${key.key}:${key.effect}`)}
            <li class="flex flex-col" data-policy-key={key.key}>
              <code
                class="font-mono text-[11.5px] leading-4 text-foreground select-text [overflow-wrap:anywhere]"
              >
                {key.key}
              </code>
              <span
                class={cn(
                  'text-[12px] leading-4',
                  key.effect === 'versionBlocked' ? 'text-state-error' : 'text-muted-foreground',
                )}
              >
                {t(EFFECT_TEXT[key.effect])}
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}

    {#if view.notes.length > 0}
      <section class="rounded-md px-2 py-1.5" data-policy-notes>
        <p class="text-[11.5px] leading-4 font-medium text-body">{t('policy.unreadable')}</p>
        <ul class="mt-1 flex flex-col gap-1">
          {#each view.notes as note (`${note.source.kind}:${note.source.location}`)}
            <li class="flex items-start gap-1.5">
              <CircleAlert class="mt-0.5 size-3 shrink-0 text-state-attention" />
              <span class="min-w-0 text-[12px] leading-4 text-muted-foreground">
                {t(SOURCE_TEXT[note.source.kind])}, {t(PROBLEM_TEXT[note.problem])}
                <span
                  class="block truncate font-mono text-[10.5px] text-faint select-text"
                  title={note.source.location}
                >
                  {note.source.location}
                </span>
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if view.mayApplyUnknown}
      <p
        class="mx-2 mt-1 rounded-md bg-hover px-2.5 py-2 text-[12px] leading-[17px] text-body"
        data-policy-unknown
      >
        {t('policy.unknown')}
      </p>
    {/if}
  </div>

  <p class="border-t border-border px-3.5 py-2 text-[11.5px] leading-4 text-faint">{t('policy.change')}</p>
</div>
