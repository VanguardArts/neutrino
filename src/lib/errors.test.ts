import { describe, expect, it } from 'vitest';
import { describeError, errorMessage, isAppError } from './errors';

describe('errorMessage', () => {
  it('reads structured backend errors', () => {
    const e = { kind: 'notFound', message: '/a.flac does not exist' };
    expect(isAppError(e)).toBe(true);
    expect(errorMessage(e)).toBe('/a.flac does not exist');
  });
  it('handles strings, Errors, and other values', () => {
    expect(errorMessage('plain')).toBe('plain');
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage({ a: 1 })).toBe('{"a":1}');
    expect(errorMessage(undefined)).toBe('undefined');
    expect(isAppError({ kind: 1, message: 'x' })).toBe(false);
  });
});

describe('describeError', () => {
  it('prefixes the context', () => {
    expect(describeError('Could not play', 'gone')).toBe('Could not play: gone');
    expect(describeError('', 'gone')).toBe('gone');
  });
});
