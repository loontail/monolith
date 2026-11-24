// What a server's row shows, from the manager's view (pure; lsp/model.test.ts).

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CommandError } from '$lib/runtime/types';
import type { LspProgress, LspServer } from './port';

type Translate = (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;

export type RowStatus =
  | { kind: 'progress'; phase: LspProgress['phase']; percent: number }
  | { kind: 'unavailable' }
  | { kind: 'failed'; message: string }
  | { kind: 'update'; version: string; verifiable: boolean }
  | { kind: 'installed'; version: string }
  | { kind: 'notInstalled' };

export function percent(p: LspProgress): number {
  if (p.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((p.received / p.total) * 100)));
}

export function rowStatus(server: LspServer, progress?: LspProgress, failure?: CommandError): RowStatus {
  if (progress) return { kind: 'progress', phase: progress.phase, percent: percent(progress) };
  if (!server.available) return { kind: 'unavailable' };
  if (failure) return { kind: 'failed', message: failure.message || failure.code || failure.kind };
  const u = server.update;
  if (server.installed && u?.kind === 'available' && u.version !== server.installed.version)
    return { kind: 'update', version: u.version, verifiable: u.verifiable };
  if (server.installed) return { kind: 'installed', version: server.installed.version };
  return { kind: 'notInstalled' };
}

const PHASE: Readonly<Record<LspProgress['phase'], MessageKey>> = {
  downloading: 'lsp.status.downloading',
  verifying: 'lsp.status.verifying',
  extracting: 'lsp.status.extracting',
  installing: 'lsp.status.installing',
  done: 'lsp.status.done',
};

export function statusText(t: Translate, status: RowStatus): string {
  switch (status.kind) {
    case 'progress':
      return t(PHASE[status.phase], { percent: status.percent });
    case 'unavailable':
      return t('lsp.status.unavailable');
    case 'failed':
      return status.message;
    case 'update':
      return t(status.verifiable ? 'lsp.status.update' : 'lsp.status.updateUnverified', {
        version: status.version,
      });
    case 'installed':
      return t('lsp.status.installed');
    case 'notInstalled':
      return t('lsp.status.notInstalled');
  }
}

const CHECK: Readonly<Record<string, MessageKey>> = {
  githubDigest: 'lsp.check.githubDigest',
  sha256File: 'lsp.check.sha256File',
  minisign: 'lsp.check.minisign',
  npmRegistry: 'lsp.check.npmRegistry',
  npmLockfile: 'lsp.check.npmLockfile',
};

/** "Verified with the pinned hash, GitHub's digest". */
export function checksText(t: Translate, server: LspServer): string {
  const parts = [t('lsp.check.hash'), ...server.verification.flatMap((v) => (CHECK[v] ? [t(CHECK[v])] : []))];
  return t('lsp.checks', { checks: parts.join(', ') });
}

/**
 * The notice for a licence outside the list Monolith ships under (brief §12.4), shown before
 * the download; null for servers on the list.
 */
export function licenceNotice(t: Translate, server: LspServer): string | null {
  if (server.licenceOnList) return null;
  if (server.dependencyLicences.length > 0)
    return t('lsp.offListDeps', {
      name: server.name,
      licences: server.dependencyLicences.join(', '),
      source: server.sourceLabel,
    });
  return t('lsp.offList', { name: server.name, licence: server.licence, source: server.sourceLabel });
}
