import type { StoryContext } from '@storybook/svelte-vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { installDevMocks, start } = vi.hoisted(() => ({
  installDevMocks: vi.fn(),
  start: vi.fn(),
}));
vi.mock('$lib/dev/mocks', () => ({ installDevMocks }));
vi.mock('$lib/components/shell/start', () => ({ start }));

const story = (id: string, parameters: Record<string, unknown>) => ({ id, parameters }) as StoryContext;

describe('the preview’s mock window', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubGlobal('window', {
      location: {
        reload() {
          throw new Error('preview reloaded');
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never carries the selected account to another story with the same flags', async () => {
    const { mockLoader } = await import('../.storybook/mocks');
    await mockLoader(story('organization', { mocks: 'ref' }));
    await expect(mockLoader(story('accounts', { mocks: 'ref' }))).rejects.toThrow('preview reloaded');
  });

  it('does not mistake the mocks alone for a started window', async () => {
    const { mockLoader } = await import('../.storybook/mocks');
    await mockLoader(story('row', { mocks: 'ref', start: false }));
    expect(start).not.toHaveBeenCalled();
    await expect(mockLoader(story('row', { mocks: 'ref' }))).rejects.toThrow('preview reloaded');
  });

  it('waits until the next mocked story to discard the previous window', async () => {
    const { mockLoader } = await import('../.storybook/mocks');
    const accounts = story('accounts', { mocks: 'ref' });
    await mockLoader(accounts);
    await mockLoader(story('button', {}));
    await expect(mockLoader(accounts)).rejects.toThrow('preview reloaded');
  });

  it('shares one start for redraws and waits for it before setup', async () => {
    const { mockLoader } = await import('../.storybook/mocks');
    const setup = vi.fn(() => ({ ready: true }));
    const accounts = story('accounts', { mocks: 'ref', setup });
    await Promise.all([mockLoader(accounts), mockLoader(accounts)]);
    expect(installDevMocks).toHaveBeenCalledExactlyOnceWith('ref');
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledBefore(setup);
    expect(setup).toHaveBeenCalledTimes(2);
  });
});
