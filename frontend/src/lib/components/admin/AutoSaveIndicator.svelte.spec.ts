import { page } from 'vitest/browser';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import AutoSaveIndicator from './AutoSaveIndicator.svelte';

describe('AutoSaveIndicator', () => {
  it('AutoSaveIndicator_NoActiveState_Expect_NoIndicator', () => {
    // Arrange
    // Act
    const { container } = render(AutoSaveIndicator, {
      loading: false,
      error: null,
      success: false,
    });

    // Assert
    expect(container.querySelector('[data-testid]')).toBeNull();
  });

  it('AutoSaveIndicator_Loading_Expect_LoadingTextAndSpinner', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      loading: true,
    });

    // Assert
    const loadingElement = page.getByTestId('autosave-loading');
    await expect.element(loadingElement).toBeInTheDocument();
    await expect.element(loadingElement).toHaveTextContent('Speichert...');

    const spinner = loadingElement.element().querySelector('svg');
    expect(spinner).toHaveClass('animate-spin');
  });

  it.each(['Speichern fehlgeschlagen', 'NetworkError: Failed to fetch'])(
    'AutoSaveIndicator_ErrorProvided_Expect_UnchangedErrorMessage (%s)',
    async (errorMessage) => {
      // Arrange
      // Act
      render(AutoSaveIndicator, {
        error: errorMessage,
      });

      // Assert
      const errorElement = page.getByTestId('autosave-error');
      await expect.element(errorElement).toBeInTheDocument();
      await expect.element(errorElement).toHaveTextContent(errorMessage);
    },
  );

  it('AutoSaveIndicator_Success_Expect_SavedMessage', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      success: true,
    });

    // Assert
    const successElement = page.getByTestId('autosave-success');
    await expect.element(successElement).toBeInTheDocument();
    await expect.element(successElement).toHaveTextContent('Gespeichert');
  });

  it('AutoSaveIndicator_AllStatesActive_Expect_OnlyLoading', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      loading: true,
      error: 'Error',
      success: true,
    });

    // Assert
    await expect.element(page.getByTestId('autosave-loading')).toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
  });

  it('AutoSaveIndicator_ErrorAndSuccessWithoutLoading_Expect_OnlyError', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      loading: false,
      error: 'Error',
      success: true,
    });

    // Assert
    await expect.element(page.getByTestId('autosave-loading')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-error')).toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
  });

  it('AutoSaveIndicator_SuccessWithoutLoadingOrError_Expect_OnlySuccess', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      loading: false,
      error: null,
      success: true,
    });

    // Assert
    await expect.element(page.getByTestId('autosave-loading')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-success')).toBeInTheDocument();
  });

  it('AutoSaveIndicator_Loading_Expect_GrayTextAndBlueSpinner', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      loading: true,
    });
    // Assert
    const loadingEl = page.getByTestId('autosave-loading');
    await expect.element(loadingEl).toHaveClass('text-gray-600');
    expect(loadingEl.element().querySelector('svg')).toHaveClass('text-blue-600');
  });

  it('AutoSaveIndicator_Error_Expect_RedText', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      error: 'Error',
    });
    // Assert
    const errorEl = page.getByTestId('autosave-error');
    await expect.element(errorEl).toHaveClass('text-red-600');
  });

  it('AutoSaveIndicator_Success_Expect_GreenText', async () => {
    // Arrange
    // Act
    render(AutoSaveIndicator, {
      success: true,
    });
    // Assert
    const successEl = page.getByTestId('autosave-success');
    await expect.element(successEl).toHaveClass('text-green-600');
  });
});
