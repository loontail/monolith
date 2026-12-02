// What the switcher says under a project's name: the branch only of one repository, else the folder
// the project stands in, the home folder as `~`.

import { describe, expect, it } from 'vitest';
import { homeShort, oneRepository, whereItLies } from './folder';

describe('oneRepository', () => {
  it('is a folder in one repository, its submodules and worktrees part of it', () => {
    expect(oneRepository([{ kind: 'root' }])).toBe(true);
    expect(oneRepository([{ kind: 'root' }, { kind: 'submodule' }, { kind: 'worktree' }])).toBe(true);
  });

  it('is not a folder that holds several, or none at its root', () => {
    expect(oneRepository([{ kind: 'root' }, { kind: 'nested' }])).toBe(false);
    expect(oneRepository([{ kind: 'nested' }])).toBe(false);
    expect(oneRepository([{ kind: 'nested' }, { kind: 'nested' }])).toBe(false);
    expect(oneRepository([])).toBe(false);
  });
});

describe('whereItLies', () => {
  const WIN = 'C:\\Users\\<user>';
  const MAC = '/Users/<user>';

  it('is the folder the project stands in, the home folder as ~', () => {
    expect(whereItLies('C:\\Users\\<user>\\src\\monolith', WIN)).toBe('~\\src');
    expect(whereItLies('/Users/<user>/src/monolith', MAC)).toBe('~/src');
    expect(whereItLies('C:\\Users\\<user>\\monolith', WIN)).toBe('~');
    expect(whereItLies('/Users/<user>/monolith/', MAC)).toBe('~');
  });

  it('is the whole path outside the home folder, and without one', () => {
    expect(whereItLies('D:\\work\\services\\api', WIN)).toBe('D:\\work\\services');
    expect(whereItLies('/opt/src/api', MAC)).toBe('/opt/src');
    expect(whereItLies('C:\\Users\\<user>\\src\\monolith', null)).toBe('C:\\Users\\<user>\\src');
  });

  it('is a root with its separator', () => {
    expect(whereItLies('C:\\monolith', WIN)).toBe('C:\\');
    expect(whereItLies('/monolith', MAC)).toBe('/');
    expect(whereItLies('C:\\', WIN)).toBe('C:\\');
  });

  it('compares Windows paths without case, others as they are', () => {
    expect(whereItLies('c:\\users\\<USER>\\src\\app', WIN)).toBe('~\\src');
    expect(whereItLies('/users/<user>/src/app', MAC)).toBe('/users/<user>/src');
  });
});

describe('homeShort', () => {
  it('takes only a whole folder of the home folder', () => {
    expect(homeShort('C:\\Users\\<user>x\\src', 'C:\\Users\\<user>')).toBe('C:\\Users\\<user>x\\src');
    expect(homeShort('/Users/<user>', '/Users/<user>/')).toBe('~');
    expect(homeShort('/Users', '/Users/<user>')).toBe('/Users');
  });
});
