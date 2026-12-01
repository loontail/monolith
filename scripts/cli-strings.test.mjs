// scripts/cli-strings.mjs on a minified bundle like the CLI's: the schema's message types and
// subtypes, the control requests and responses, the enums behind names, the auth status keys.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { closing, defaultExe, extract, topLevelKeys } from './cli-strings.mjs';

const BUNDLE = [
  'junk // Version: 2.1.999',
  'var Ab=["completed","aborted_streaming"],Cd=[...Ab,"max_turns"];',
  'pk=p(()=>U(Cd).describe("Why it ended."));',
  'PF=p(()=>U(["cli_version_too_old","bypass_root"]));',
  'var A=p(()=>u({type:x("system"),subtype:x("init"),cwd:r(),uuid:g(),session_id:r()}));',
  'var B=p(()=>u({type:x("system"),subtype:x("task_progress"),task_id:r(),session_id:r()}));',
  'var C=p(()=>u({type:x("result"),subtype:x("success"),terminal_reason:pk().optional(),startup_failure_reason:PF().optional(),session_id:r()}));',
  'var D=p(()=>u({type:x("result"),subtype:U(["error_during_execution","error_max_turns"]),session_id:r()}));',
  'var E=p(()=>u({type:x("assistant"),message:de(),error:U(["rate_limit","server_error"]).optional(),session_id:r()}));',
  'var F=u({type:x("text"),text:r()});',
  'var G=p(()=>u({subtype:x("initialize"),hooks:Te(r(),de()).optional()}));',
  'var H=p(()=>u({subtype:x("interrupt")}));',
  'var I=p(()=>u({subtype:x("error"),request_id:r(),error:r(),error_code:U(Ee).optional()}));var Ee=["auto_mode_model"];',
  'throw Error("generate_session_title: description must be a string");',
  'let w=1,r={loggedIn:v,authMethod:P,apiProvider:w,configDirectory:nt()},p=Lv();if(p)r.forcedLoginMethod=p;',
].join('\n');

test('reads the schema, the enums and the keys of a minified bundle', () => {
  const s = extract(BUNDLE);
  assert.equal(s.version, '2.1.999');
  assert.deepEqual(s.messageTypes, { assistant: [], result: ['error_during_execution', 'error_max_turns', 'success'], system: ['init', 'task_progress'] });
  assert.deepEqual(s.controlRequests, ['generate_session_title', 'initialize', 'interrupt']);
  assert.deepEqual(s.controlResponses, ['error']);
  assert.deepEqual(s.failureCodes, {
    resultSubtypes: ['error_during_execution', 'error_max_turns', 'success'],
    startupFailureReasons: ['bypass_root', 'cli_version_too_old'],
    terminalReasons: ['aborted_streaming', 'completed', 'max_turns'],
    controlErrorCodes: ['auto_mode_model'],
    assistantErrors: ['rate_limit', 'server_error'],
  });
  assert.deepEqual(s.authStatusKeys, ['apiProvider', 'authMethod', 'configDirectory', 'forcedLoginMethod', 'loggedIn']);
});

test('brackets skip strings, keys are the top level only', () => {
  const t = '{a:"}",b:{c:1},d:`}`}';
  assert.equal(closing(t, 0), t.length);
  assert.deepEqual(topLevelKeys(t), ['a', 'b', 'd']);
  assert.equal(closing('{(]', 0), -1);
});

test('the binary is the native installer\'s on each OS', () => {
  assert.equal(defaultExe('win32', 'H'), join('H', '.local', 'bin', 'claude.exe'));
  assert.equal(defaultExe('darwin', 'H'), join('H', '.local', 'bin', 'claude'));
  assert.equal(defaultExe('linux', 'H'), join('H', '.local', 'bin', 'claude'));
});
