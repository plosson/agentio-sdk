import { describe, expect, test } from 'bun:test';
import { camel, pascal } from '../../generator/names';

describe('names', () => {
  test('kebab-case and other separators become camelCase and PascalCase', () => {
    expect(camel('fix-hairline')).toBe('fixHairline');
    expect(camel('doc-id-or-url')).toBe('docIdOrUrl');
    expect(camel('mark-paid')).toBe('markPaid');
    expect(camel('list')).toBe('list');
    expect(camel('x,y')).toBe('xY');
    expect(pascal('picsi-swap')).toBe('PicsiSwap');
    expect(pascal('gmail-draft-delete')).toBe('GmailDraftDelete');
  });

  test('a name that would not be an identifier is made one', () => {
    expect(camel('2fa')).toBe('_2fa');
    expect(camel('')).toBe('_');
    expect(camel('--')).toBe('_');
    expect(pascal('2fa')).toBe('_2fa');
  });

  test('upper-case letters inside a word are kept lower, so names are stable', () => {
    expect(camel('Read-ONLY')).toBe('readOnly');
  });
});
