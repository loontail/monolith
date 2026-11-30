import { describe, expect, it } from 'vitest';
import { folderNameProblem, inFolder, parentFolder } from './name';

const t = (key: string) => key;

describe('a new project folder', () => {
  it('goes in the folder its neighbour is in, a drive root being its own', () => {
    expect(parentFolder('C:\\src\\atlas')).toBe('C:\\src');
    expect(parentFolder('C:\\src\\atlas\\')).toBe('C:\\src');
    expect(parentFolder('C:\\atlas')).toBe('C:\\');
    expect(parentFolder('C:\\')).toBe('C:\\');
    expect(parentFolder('\\\\server\\share\\atlas')).toBe('\\\\server\\share');
    expect(parentFolder('/home/<user>/src/atlas')).toBe('/home/<user>/src');
  });

  it('is named in its place with the place’s separator', () => {
    expect(inFolder('C:\\src', 'beacon')).toBe('C:\\src\\beacon');
    expect(inFolder('C:\\', 'beacon')).toBe('C:\\beacon');
    expect(inFolder('/home/<user>/src/', 'beacon')).toBe('/home/<user>/src/beacon');
  });

  it('has a name a folder can have, as the core checks it', () => {
    expect(folderNameProblem('', t)).toBeNull();
    expect(folderNameProblem('my app.v2', t)).toBeNull();
    for (const bad of ['a/b', 'a\\b', 'c:', 'a?', '<a>', 'dot.', '.', '..', 'a\u0007'])
      expect(folderNameProblem(bad, t), bad).toBe('project.new.nameBad');
    expect(folderNameProblem('x'.repeat(81), t)).toBe('settings.projects.name.long');
  });
});
