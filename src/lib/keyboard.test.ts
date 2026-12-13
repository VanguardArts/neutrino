import { describe, expect, it } from 'vitest';
import { isTextEntry } from './keyboard';

const el = (tagName: string, extra: Record<string, unknown> = {}) =>
  ({ tagName, isContentEditable: false, ...extra }) as unknown as HTMLElement;

describe('isTextEntry', () => {
  it('detects text fields', () => {
    expect(isTextEntry(el('input', { type: 'text' }))).toBe(true);
    expect(isTextEntry(el('INPUT', { type: 'number' }))).toBe(true);
    expect(isTextEntry(el('textarea'))).toBe(true);
    expect(isTextEntry(el('select'))).toBe(true);
    expect(isTextEntry(el('div', { isContentEditable: true }))).toBe(true);
  });
  it('lets sliders and other elements receive shortcuts', () => {
    expect(isTextEntry(el('input', { type: 'RANGE' }))).toBe(false);
    expect(isTextEntry(el('button'))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
