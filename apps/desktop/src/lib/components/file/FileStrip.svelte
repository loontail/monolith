<script lang="ts">
  // The one strip under a file's header: what keeps the file from being saved,
  // read or shown as it is, and what can be done about it. It never closes by itself, and nothing is
  // written without a click.
  import { Button, KeysText, Strip } from '@monolith/design-system';
  import { CircleX, Info, TriangleAlert } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FileMode, TabRef } from '$lib/layout/strip';
  import { keymap, layout } from '$lib/stores';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { reveal, revealLabel } from '$lib/workspace/external';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import { editorMode } from '$lib/workspace/modes';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import { fileStrip, type ServerStrip, type StripAction } from '$lib/workspace/strips';
  import { fileStatus } from './status.svelte';

  let { tab, doc, mode }: { tab: TabRef; doc: FileDoc; mode: FileMode } = $props();
  const t = i18n.t;

  /** What the file's language server waits for (the editor chunk's clients, once it is loaded). */
  let entry = $derived(activeLsp.clients?.entryKeyOf(doc.key) ?? null);
  let server = $derived.by((): ServerStrip | null => {
    const state = activeLsp.clients?.stateOf(doc.key);
    switch (state?.kind) {
      // The stopped strip is for a server that ran and stopped; one that never started has its mark
      // in the status line.
      case 'server':
        return state.server.status === 'crashed' || state.server.status === 'failed'
          ? { kind: 'stopped', name: state.server.name }
          : null;
      case 'untrusted':
        return { kind: 'untrusted' };
      case 'needsReview':
        return { kind: 'review', name: state.preview.launch.name };
      default:
        return null;
    }
  });

  let strip = $derived(
    fileStrip({
      status: doc.status,
      isDirty: doc.isDirty,
      conflict: doc.conflict,
      deleted: doc.deleted,
      askOverwrite: doc.askOverwrite,
      saveError: doc.saveError,
      restored: doc.draft?.restored ?? false,
      lossy: doc.lossy,
      access: doc.access,
      comparing: doc.comparing && editorMode(mode),
      encoding: doc.meta?.encoding ?? '',
      tried: doc.triedEncoding?.encoding ?? null,
      readOnlyRoot: doc.root?.readOnly ?? false,
      fileRoot: doc.root?.isFile ?? false,
      mode,
      server,
    }),
  );
  /** What its words say besides; the keys they name are caps. */
  let params = $derived.by(() => {
    if (!strip) return {};
    const reason = strip.reason ? t(strip.reason, strip.params) : '';
    return { ...strip.params, reason };
  });
  let buffer = $derived(doc.buffer as Buffer | null);

  /** Leaves Compare; its right side becomes the text unless the disk's does. */
  function leaveCompare(keep: boolean): void {
    if (!doc.comparing) return;
    const mine = doc.compared?.();
    doc.comparing = false;
    if (keep && mine !== undefined) buffer?.applyText(mine);
  }

  /** A Save clicked in the strip is the user's own, as Ctrl+S is. */
  const BY_USER = { format: true, byUser: true } as const;

  /**
   * Over the read-only attribute: the save that met it, in the encoding it was in. The click is the
   * user's own save, so a guarded file that has the attribute is written too.
   */
  async function overwrite(): Promise<void> {
    if ((await buffer?.retrySave({ ...BY_USER, overwriteReadOnly: true })) === 'saved')
      buffer?.refreshAccess();
  }

  async function saveAgain(): Promise<void> {
    if (doc.conflict) await buffer?.keepMine();
    else await buffer?.save(BY_USER);
  }

  function showInExplorer(): void {
    if (doc.root && tab.target) void reveal(doc.root, tab.target.path);
  }

  const DO: Readonly<Record<StripAction, (event: MouseEvent) => void>> = {
    compare: () => {
      // Both texts show where the file is edited.
      if (!editorMode(mode)) layout.patch(tab.id, { mode: 'edit' });
      doc.comparing = true;
    },
    back: () => leaveCompare(true),
    takeDisk: () => {
      leaveCompare(false);
      buffer?.takeDisk();
    },
    keepMine: () => {
      leaveCompare(true);
      void buffer?.keepMine();
    },
    // Through the close guard: unsaved edits are saved first or asked about.
    closeTab: () => layout.close(tab.id),
    saveAgain: () => void saveAgain(),
    notNow: () => {
      doc.askOverwrite = false;
      doc.triedEncoding = null;
    },
    overwrite: () => void overwrite(),
    retry: () => void buffer?.retrySave(BY_USER),
    reopen: () => fileStatus.ask(tab.id, 'reopen'),
    reveal: showInExplorer,
    discard: () => void buffer?.discardRestored(),
    save: () => void buffer?.save(BY_USER),
    output: (e) => {
      if (entry) void activeLsp.clients?.showOutput(entry, e);
    },
    restart: (e) => {
      if (entry) void activeLsp.clients?.restart(entry, e);
    },
    trust: (e) => {
      if (entry) activeLsp.clients?.trust(entry, e);
    },
    review: () => (activeLsp.reviewing = entry),
  };
</script>

{#if strip}
  {@const all = strip.actions}
  <Strip
    icon={strip.tone === 'error' ? CircleX : strip.tone === 'attention' ? TriangleAlert : Info}
    tone={strip.tone ?? 'muted'}
    role={strip.tone === null ? 'status' : 'alert'}
    data-file-strip={strip.id}
  >
    {#if strip}<KeysText message={t(strip.text)} {params} keys={{ save: keymap.caps('save') }} />{/if}
    {#snippet actions()}
      {#each all as action, i (action)}
        <Button
          size="strip"
          variant={i === all.length - 1 ? 'quiet' : 'ghost'}
          onclick={DO[action]}
          data-strip-do={action}
        >
          {action === 'reveal' ? revealLabel() : t(`file.do.${action}`)}
        </Button>
      {/each}
    {/snippet}
  </Strip>
{/if}
