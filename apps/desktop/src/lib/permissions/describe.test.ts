// What a rule says in Settings, Permissions (docs/design/redesign/context-tools.md 2.9).

import { describe, expect, it } from 'vitest';
import { describeRule } from './describe';

const TABLE: readonly [string, string][] = [
  // Commands.
  ['Bash(cargo test:*)', 'cargo test *'],
  ['Bash(git push *)', 'git push *'],
  ['Bash(npm run build)', 'npm run build'],
  ['Bash(git commit -m "x (y)")', 'git commit -m "x (y)"'],
  ['PowerShell(Get-ChildItem:*)', 'Get-ChildItem *'],
  ['Bash( ls )', 'ls'],
  ['Bash(*)', 'Bash'],
  ['Bash(echo a:b)', 'echo a:b'],
  ['Bash', 'Bash'],
  ['Bash()', 'Bash()'],
  ['Bash(a\nb)', 'a⟨U+000A⟩b'],
  // Files.
  ['Read(//c/src/notes/**)', 'Read C:\\src\\notes'],
  ['Read(//c/Users/<user>/notes/**)', 'Read C:\\Users\\<user>\\notes'],
  ['Edit(//D/a/b.txt)', 'Edit D:\\a\\b.txt'],
  ['Read(//c/**)', 'Read C:\\'],
  ['Read(./.env)', 'Read .env'],
  ['Read(.env)', 'Read .env'],
  ['Read(~/x)', 'Read ~\\x'],
  ['Read(~/.ssh/**)', 'Read ~\\.ssh'],
  ['Edit(src/**/*.ts)', 'Edit src\\**\\*.ts'],
  ['Edit(docs/**)', 'Edit docs'],
  ['Read(**/.env)', 'Read **\\.env'],
  ['Read(/**)', 'Read(/**)'],
  ['Read(**)', 'Read **'],
  ['Write(./)', 'Write(./)'],
  // From the settings file's own folder, an exception, an escape: as written.
  ['Edit(/src/**)', 'Edit(/src/**)'],
  ['Read(//server/share/x)', 'Read(//server/share/x)'],
  ['Read(!keep.txt)', 'Read(!keep.txt)'],
  ['Read(a\\*b)', 'Read(a\\*b)'],
  ['Read', 'Read'],
  // Pages, servers, skills, agents.
  ['WebFetch(domain:docs.rs)', 'WebFetch docs.rs'],
  ['WebFetch(domain:*.example.com)', 'WebFetch *.example.com'],
  ['WebFetch(https://x)', 'WebFetch(https://x)'],
  ['WebSearch', 'WebSearch'],
  ['mcp__issue-tracker', 'issue-tracker'],
  ['mcp__issue-tracker__search_issues', 'issue-tracker search_issues'],
  ['mcp__issue-tracker__*', 'issue-tracker'],
  ['mcp__plugin_kit_db__read', 'plugin_kit_db read'],
  ['mcp__', 'mcp__'],
  ['Skill(release-notes)', 'Skill release-notes'],
  ['Skill(review:*)', 'Skill review *'],
  ['Agent(Explore)', 'Agent Explore'],
  // What is not known is shown as it is.
  ['Task(Explore)', 'Task(Explore)'],
  ['NewTool(x)', 'NewTool(x)'],
  ['Bash(x', 'Bash(x'],
  ['not a rule', 'not a rule'],
  ['', ''],
];

describe('describeRule', () => {
  it.each(TABLE)('%s', (raw, words) => {
    expect(describeRule(raw)).toBe(words);
  });

  it('shows line breaks as tokens too', () => {
    expect(describeRule('Odd(a\r\nb)')).toBe('Odd(a⟨U+000D⟩⟨U+000A⟩b)');
  });

  it('shows hidden characters as tokens, in what it reads and in what it does not', () => {
    expect(describeRule('Bash(echo safe\u202etxt.exe)')).toBe('echo safe⟨U+202E⟩txt.exe');
    expect(describeRule('New\u200bTool(x)')).toBe('New⟨U+200B⟩Tool(x)');
  });

  it('takes no time for a long one', () => {
    const start = performance.now();
    for (const raw of ['mcp__'.repeat(2000), `Bash(${'('.repeat(4000)})`, `Read(${'/**'.repeat(1300)})`])
      describeRule(raw);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
