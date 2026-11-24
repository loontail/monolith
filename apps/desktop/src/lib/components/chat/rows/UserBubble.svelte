<script lang="ts">
  // The user's message: a quiet surface, aligned right, with thumbnails of attached images.
  // A queued message passes its controls (W3-08: Take back, Send now) as `actions`. The chat's
  // latest message offers Branch from here (W3-12, `onBranch`: it opens the dialog).
  import Check from '@lucide/svelte/icons/check';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import Copy from '@lucide/svelte/icons/copy';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import FileText from '@lucide/svelte/icons/file-text';
  import ImageIcon from '@lucide/svelte/icons/image';
  import type { UserItem } from '$lib/chat/timeline.svelte';
  import AttachmentImage from '$lib/components/chat/AttachmentImage.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Snippet } from 'svelte';

  let { item, actions, onBranch }: { item: UserItem; actions?: Snippet; onBranch?: () => void } = $props();
  const t = i18n.t;
  let copied = $state(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(item.text);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access.
    }
  }
</script>

<div class="group/user flex flex-col items-end gap-1.5" data-user-message>
  {#if item.attachments.length > 0}
    <div class="flex max-w-[85%] flex-wrap justify-end gap-2">
      {#each item.attachments as a, i (i)}
        {#if a.url || a.image}
          <!-- A new message's local preview, else the thumbnail the runtime kept (W2-09). -->
          <AttachmentImage
            image={a.image}
            url={a.url}
            alt={t('user.attachment', { name: a.name })}
            class="size-20 rounded-xl border border-border"
          />
        {:else}
          <span
            class="flex h-9 max-w-56 items-center gap-2 rounded-xl border border-border bg-bubble px-3 text-[12.5px] text-muted-foreground"
            title={a.name}
          >
            <!-- W3-06b: a PDF or text file went as a document. -->
            {#if a.kind === 'file'}<FileText class="size-3.5 shrink-0" />{:else}<ImageIcon
                class="size-3.5 shrink-0"
              />{/if}
            <span class="truncate">{a.name}</span>
          </span>
        {/if}
      {/each}
    </div>
  {/if}
  {#if item.text}
    <div class="relative max-w-[min(85%,640px)]">
      <div
        class={[
          'rounded-[20px] bg-bubble px-4 py-2.5 text-[14.5px] leading-[1.62] whitespace-pre-wrap text-foreground transition-opacity duration-200 select-text [overflow-wrap:anywhere]',
          item.pending && 'opacity-70',
        ]}
      >
        {item.text}
      </div>
      <button
        type="button"
        class="absolute right-full bottom-1.5 mr-1.5 grid size-7 place-items-center rounded-md text-faint opacity-0 transition-opacity duration-150 group-hover/user:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100"
        aria-label={copied ? t('code.copied') : t('user.copy')}
        title={copied ? t('code.copied') : t('user.copy')}
        onclick={() => void copy()}
      >
        {#if copied}<Check class="size-3.5" />{:else}<Copy class="size-3.5" />{/if}
      </button>
      {#if onBranch}
        <button
          type="button"
          class="absolute right-full bottom-1.5 mr-9 grid size-7 place-items-center rounded-md text-faint opacity-0 transition-opacity duration-150 group-hover/user:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100"
          aria-label={t('branch.here')}
          title={t('branch.here')}
          data-branch-here
          onclick={onBranch}
        >
          <GitFork class="size-3.5" />
        </button>
      {/if}
    </div>
  {/if}
  {@render actions?.()}
  {#if item.notSent}
    <p class="mr-1 flex items-center gap-1.5 text-[12px] text-state-error" role="status">
      <CircleAlert class="size-3.5" />{t('user.notSent')}
    </p>
  {:else if item.cancelled}
    <p class="mr-1 flex items-center gap-1.5 text-[12px] text-muted-foreground" role="status" data-cancelled>
      <CircleSlash class="size-3.5" />{t('user.cancelled')}
    </p>
  {/if}
</div>
