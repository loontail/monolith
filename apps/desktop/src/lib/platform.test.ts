import { afterEach, describe, expect, it } from 'vitest';
import { currentOs, isMac, osOf, primaryKey, schemeOrigin, useOs } from './platform';

afterEach(() => useOs(null));

describe('the platform', () => {
  it('comes from the webview user agent', () => {
    expect(
      osOf(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0',
      ),
    ).toBe('windows');
    expect(
      osOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'),
    ).toBe('macos');
    expect(osOf('Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe(
      'linux',
    );
  });

  it('is Windows when the agent names none, so tests answer the same on every machine', () => {
    expect(osOf('Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/27.0.0')).toBe('windows');
    // The test DOMs name the machine they run on.
    expect(
      osOf(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HappyDOM/20.0.0',
      ),
    ).toBe('windows');
    expect(
      osOf('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HappyDOM/20.0.0'),
    ).toBe('windows');
    expect(osOf('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36')).toBe('windows');
    expect(osOf('')).toBe('windows');
    expect(currentOs()).toBe('windows');
  });

  it('can be chosen by a test and put back', () => {
    useOs('macos');
    expect(isMac()).toBe(true);
    useOs(null);
    expect(isMac()).toBe(false);
  });

  it('names the app protocols the way Tauri serves them', () => {
    expect(schemeOrigin('monolith-fs', 'windows')).toBe('http://monolith-fs.localhost');
    expect(schemeOrigin('monolith-fs', 'macos')).toBe('monolith-fs://localhost');
    expect(schemeOrigin('monolith-view', 'linux')).toBe('monolith-view://localhost');
    useOs('macos');
    expect(schemeOrigin('monolith-view')).toBe('monolith-view://localhost');
  });

  it('takes Ctrl as the primary key on Windows and ⌘ on macOS', () => {
    expect(primaryKey({ ctrlKey: true, metaKey: false })).toBe(true);
    expect(primaryKey({ ctrlKey: false, metaKey: true })).toBe(false);
    useOs('macos');
    expect(primaryKey({ ctrlKey: true, metaKey: false })).toBe(false);
    expect(primaryKey({ ctrlKey: false, metaKey: true })).toBe(true);
  });
});
