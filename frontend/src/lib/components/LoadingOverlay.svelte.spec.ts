import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LoadingOverlay from './LoadingOverlay.svelte';

describe('LoadingOverlay', () => {
  it('should render loading spinner when isLoading is true', async () => {
    const { container } = render(LoadingOverlay, { isLoading: true });

    const overlay = page.getByTestId('qa-loading');
    await expect.element(overlay).toBeInTheDocument();

    const svg = container.querySelector('svg');
    expect(svg).toBeTruthy();
    expect(svg?.classList.contains('animate-spin')).toBe(true);
  });

  it('should not render when isLoading is false', async () => {
    render(LoadingOverlay, { isLoading: false });

    const overlay = page.getByTestId('qa-loading');
    await expect.element(overlay).not.toBeInTheDocument();
  });

  it('should toggle visibility when isLoading prop changes', async () => {
    const { rerender } = render(LoadingOverlay, { isLoading: false });

    await expect.element(page.getByTestId('qa-loading')).not.toBeInTheDocument();

    await rerender({ isLoading: true });
    await expect.element(page.getByTestId('qa-loading')).toBeInTheDocument();

    await rerender({ isLoading: false });
    await expect.element(page.getByTestId('qa-loading')).not.toBeInTheDocument();
  });
});
