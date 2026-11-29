import { describe, expect, test } from 'bun:test';
import { AgentioError, errorFromOutput, parseLine } from '../../typescript/src/runtime/errors';

describe('errorFromOutput', () => {
  test("a JSON command's error event, with its code, message and suggestion", () => {
    const err = errorFromOutput('{"v":1,"event":"error","code":"VAULT_NOT_CONFIGURED","message":"No vault configured","suggestion":"Run: agentio vault init"}\n', '', 2);
    expect(err).toMatchObject({ code: 'VAULT_NOT_CONFIGURED', message: 'No vault configured', suggestion: 'Run: agentio vault init', exitCode: 2 });
    expect(err).toBeInstanceOf(AgentioError);
  });

  test("a text command's Error [CODE] and Suggestion lines on stderr", () => {
    const err = errorFromOutput('', 'Error [NOT_FOUND]: No such message\nSuggestion: Check the id\n', 5);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'No such message', suggestion: 'Check the id', exitCode: 5 });
  });

  test('a code the SDK has never seen is reported as it is', () => {
    expect(errorFromOutput('', 'Error [BRAND_NEW]: Something new\n', 1).code).toBe('BRAND_NEW');
  });

  test('anything else is UNKNOWN_ERROR with the last stderr line, or the exit code', () => {
    expect(errorFromOutput('', 'progress\nError: boom\n', 3)).toMatchObject({ code: 'UNKNOWN_ERROR', message: 'boom', exitCode: 3 });
    expect(errorFromOutput('not json', '', 7).message).toBe('agentio exited with code 7');
  });
});

describe('parseLine', () => {
  test('objects only', () => {
    expect(parseLine('{"event":"code"}')).toEqual({ event: 'code' });
    for (const line of ['', 'text', '[1]', '"x"', '{broken', 'null']) expect(parseLine(line)).toBeNull();
  });
});
