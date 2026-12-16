import { afterEach, describe, expect, it, vi } from 'vitest';
import { previewBadgeText, isPreviewBuild } from './PreviewBadge';

afterEach(() => vi.unstubAllEnvs());

describe('PreviewBadge', () => {
  it('is off unless the build was made with VITE_PREVIEW=true', () => {
    vi.stubEnv('VITE_PREVIEW', '');
    expect(isPreviewBuild()).toBe(false);
    vi.stubEnv('VITE_PREVIEW', 'true');
    expect(isPreviewBuild()).toBe(true);
  });

  it('speaks both languages', () => {
    expect(previewBadgeText('en')).toMatch(/demo data/);
    expect(previewBadgeText('es')).toMatch(/datos de ejemplo/);
  });
});
