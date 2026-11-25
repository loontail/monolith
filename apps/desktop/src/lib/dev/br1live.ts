import { browser, layout } from '$lib/stores';
import { browserPort } from '$lib/browser/port';
const SRV = 'http://localhost:9555';
const g = (id: string) => ({ kind: 'git' as const, id });
const PRIV = { kind: 'private' as const };
const report = (name: string, data: unknown) => import.meta.hot?.send('br1:report', { name, data });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function load(path: string, identity: any) {
  const id = browser.newTab(SRV + path, identity);
  for (let i = 0; i < 300; i++) {
    const p = browser.page(id);
    if (p && (p.error || p.ended || (p.info && !p.info.loading && p.info.url.includes(path)))) break;
    await sleep(100);
  }
  const p = browser.page(id);
  return { id, error: p?.error?.code ?? null, ended: p?.ended ?? null, title: p?.info?.title ?? null, as: p?.identity };
}
const code = async (c: Promise<any>) => {
  const r = await c;
  return r.status === 'ok' ? 'ok' : r.error.code ?? `${r.error.kind}: ${r.error.message}`;
};
async function run() {
  const n = Number(localStorage.getItem('br1run') ?? '0') + 1;
  localStorage.setItem('br1run', String(n));
  await browser.ensure();
  report('run', n);
  report('status', { ids: browser.status?.identities, refusals: browser.status?.refusals, settings: browser.status?.settings, keys: Object.keys(browser.status ?? {}) });
  if (n % 2 === 1) {
    report('work set', await load('/set?v=work', g('g2')));
    report('personal', await load('/echo?b', g('g1')));
    report('private', await load('/echo?c', PRIV));
    report('work again', await load('/echo?d', g('g2')));
    report('keep', [await browser.setKeep(g('g2'), true), browser.keeps(g('g2'))]);
    report('personal set', await load('/set?v=personal', g('g1')));
    report('personal has', await load('/echo?p', g('g1')));
    const t0 = performance.now();
    const clear = browser.clearData(g('g1'));
    const opened = load('/echo?e', g('g1'));
    report('clear + open', [await clear, await opened, Math.round(performance.now() - t0)]);
    report('clear twice', await Promise.all([code(browserPort().clearData(g('g1'))), code(browserPort().clearData(g('g1')))]));
    const f = load('/echo?f', g('g3'));
    await sleep(40);
    report('clear while opening', [await code(browserPort().clearData(g('g3'))), await f]);
    report('g3 later', await load('/echo?g', g('g3')));
    await browser.setSettings({ componentUpdates: false });
    const s1 = browser.status?.stale;
    await browser.setSettings({ componentUpdates: true });
    report('stale', [s1, browser.status?.stale]);
    report('refused', [
      await code(browserPort().open({ kind: 'account', id: 'aaaa1234' } as any, SRV)).catch((e) => String(e)),
      await code(browserPort().open({ kind: 'clean' } as any, SRV)).catch((e) => String(e)),
      await code(browserPort().open(g('zzz'), SRV)),
      await code(browserPort().setPrefs(PRIV, { keepData: true })),
      await code(browserPort().open(PRIV, 'two words')),
      await code(browserPort().clearData(g('zzz'))),
    ]);
    for (const tab of [...layout.set.tabs]) if (browser.page(tab.id)?.identity.kind === 'private') layout.close(tab.id);
    await sleep(500);
    report('private set', await load('/set?v=priv', PRIV));
    report('private has', await load('/echo?q', PRIV));
    for (const tab of [...layout.set.tabs]) if (browser.page(tab.id)?.identity.kind === 'private') layout.close(tab.id);
    await sleep(200);
    report('private new', await load('/echo?r', PRIV));
    report('engine tabs', (await browserPort().status() as any).data.tabs.map((t: any) => [t.id, t.identity, t.url]));
  } else {
    report('work after restart', await load('/echo?k', g('g2')));
    report('personal after restart', await load('/echo?l', g('g1')));
    report('open', browser.status?.identities);
    report('clear work', await browser.clearData(g('g2')));
    report('work cleared', await load('/echo?m', g('g2')));
    report('keep off', [browser.keeps(g('g2')), await browser.setKeep(g('g2'), false), browser.keeps(g('g2'))]);
  }
  report('done', n);
}
setTimeout(() => void run().catch((e) => report('failed', String(e?.stack ?? e))), 4000);
