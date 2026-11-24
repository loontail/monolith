<script lang="ts">
  // The editor's footer (W3-14; it moves into W3-11's status bar when that lands): line and
  // column, the selection, indentation, encoding, line breaks and the language, plus the
  // wrap and whitespace toggles. Mixed line breaks show their counts ("Mixed: CRLF 120,
  // LF 3"); nothing here converts them (W4-02's explicit Change EOL does).
  import Check from '@lucide/svelte/icons/check';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import LspStatus from './lsp/LspStatus.svelte';

  let {
    doc,
    buffer,
    onreopen,
  }: { doc: FileDoc; buffer: Buffer | null; onreopen: (encoding: string) => void } = $props();
  const t = i18n.t;

  /** "Reopen with encoding" choices (WHATWG labels). W4-02 adds Save with encoding. */
  const ENCODINGS: readonly [string, string][] = [
    ['utf-8', 'UTF-8'],
    ['utf-16le', 'UTF-16 LE'],
    ['utf-16be', 'UTF-16 BE'],
    ['windows-1251', 'Cyrillic (Windows 1251)'],
    ['ibm866', 'Cyrillic (DOS 866)'],
    ['koi8-r', 'Cyrillic (KOI8-R)'],
    ['windows-1252', 'Western (Windows 1252)'],
    ['iso-8859-2', 'Central European (ISO 8859-2)'],
    ['windows-1250', 'Central European (Windows 1250)'],
    ['iso-8859-7', 'Greek (ISO 8859-7)'],
    ['windows-1254', 'Turkish (Windows 1254)'],
    ['shift_jis', 'Japanese (Shift JIS)'],
    ['euc-kr', 'Korean (EUC-KR)'],
    ['gbk', 'Chinese Simplified (GBK)'],
    ['big5', 'Chinese Traditional (Big5)'],
  ];

  let meta = $derived(doc.meta);
  let position = $derived(t('editor.footer.position', { line: doc.cursor.line, col: doc.cursor.col }));
  let canReopen = $derived(!doc.isDirty && !!buffer);
  const indents: readonly { tabs: boolean; size: number }[] = [
    { tabs: false, size: 2 },
    { tabs: false, size: 4 },
    { tabs: false, size: 8 },
    { tabs: true, size: 4 },
  ];
</script>

<footer
  class="flex h-6 shrink-0 items-center gap-3 border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint"
  data-editor-footer
>
  <span class="tabular-nums" data-footer-position>{position}</span>
  {#if doc.cursor.ranges > 1}
    <span>{t('editor.footer.selections', { count: doc.cursor.ranges })}</span>
  {/if}
  {#if doc.cursor.selected > 0}
    <span class="tabular-nums">{t('editor.footer.selected', { count: doc.cursor.selected })}</span>
  {/if}
  {#if doc.band === 'plain'}
    <span class="truncate text-muted-foreground" title={t('editor.largeFile')}>{t('editor.largeFile')}</span>
  {/if}
  <span class="ml-auto"></span>
  <!-- W4-10: the language server, its state and the problem counts. -->
  <LspStatus {doc} />
  {#if buffer}
    <button
      type="button"
      class={cn('rounded px-1 hover:bg-hover hover:text-body', doc.wrap && 'text-body')}
      aria-pressed={doc.wrap}
      onclick={() => buffer?.setWrap(!doc.wrap)}
    >
      {t('editor.footer.wrap')}
    </button>
    <button
      type="button"
      class={cn('rounded px-1 hover:bg-hover hover:text-body', doc.whitespace && 'text-body')}
      aria-pressed={doc.whitespace}
      onclick={() => buffer?.setWhitespace(!doc.whitespace)}
    >
      {t('editor.footer.whitespace')}
    </button>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="rounded px-1 hover:bg-hover hover:text-body"
            data-footer-indent
          >
            {doc.indent}
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-44">
        <p class="px-2 py-1 text-[11.5px] text-faint">{t('editor.footer.indent')}</p>
        {#each indents as indent (`${indent.tabs}${indent.size}`)}
          {@const current =
            buffer.indentation.tabs === indent.tabs && buffer.indentation.size === indent.size}
          <DropdownMenu.Item onSelect={() => buffer?.setIndent(indent)}>
            <Check class={cn(!current && 'invisible')} />
            {indent.tabs
              ? t('editor.footer.tabs', { size: indent.size })
              : t('editor.footer.spaces', { size: indent.size })}
          </DropdownMenu.Item>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
  {#if meta}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger disabled={!canReopen}>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="rounded px-1 hover:bg-hover hover:text-body disabled:hover:bg-transparent"
            title={t('editor.reopenWith')}
            data-footer-encoding
          >
            {meta.encoding}{meta.bom ? ` ${t('editor.footer.bom')}` : ''}{meta.source === 'guess'
              ? ` (${t('editor.footer.guessed')})`
              : ''}
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="max-h-80 w-64 overflow-auto">
        <p class="px-2 py-1 text-[11.5px] text-faint">{t('editor.reopenWith')}</p>
        {#each ENCODINGS as [label, name] (label)}
          <DropdownMenu.Item onSelect={() => onreopen(label)}>
            <Check class={cn(meta.encoding.toLowerCase() !== label && 'invisible')} />
            {name}
          </DropdownMenu.Item>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
  {#if doc.eol}
    <span title={t('editor.footer.eol')} data-footer-eol>{doc.eol}</span>
  {/if}
  <span data-footer-language>{doc.language ?? t('editor.footer.plain')}</span>
</footer>
