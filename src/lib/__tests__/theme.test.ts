import { describe, expect, it } from 'vitest';
import { isThemePref, resolveTheme } from '../theme';

describe('theme', () => {
  it('« système » suit le telephone', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
  it('un choix explicite ignore le telephone', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });
  it('reconnait les seules valeurs valides', () => {
    expect(['system', 'light', 'dark'].every(isThemePref)).toBe(true);
    expect(isThemePref('sepia')).toBe(false);
    expect(isThemePref(null)).toBe(false);
  });
});
