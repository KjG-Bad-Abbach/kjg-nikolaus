import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ConfirmDialog from './ConfirmDialog.svelte';
import SendConfirmation from './SendConfirmation.svelte';

const triggers: HTMLButtonElement[] = [];

afterEach(() => {
  for (const trigger of triggers.splice(0)) trigger.remove();
});

function renderFromTrigger(): ReturnType<typeof render<typeof ConfirmDialog>> & {
  trigger: HTMLButtonElement;
  onConfirm: ReturnType<typeof vi.fn>;
  onCancel: ReturnType<typeof vi.fn>;
} {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = render(ConfirmDialog, {
    title: 'Test Title',
    message: 'Test Message',
    onConfirm,
    onCancel,
  });
  const trigger = document.createElement('button');
  trigger.textContent = 'Open confirmation';
  trigger.onclick = () => void view.rerender({ open: true });
  document.body.append(trigger);
  triggers.push(trigger);
  return { ...view, trigger, onConfirm, onCancel };
}

describe('ConfirmDialog', () => {
  it.each(['default', 'rich'] as const)(
    'ConfirmDialog_%sContent_Expect_HalfBlackOverlayAndTransparentNativeBackdrop',
    async (content) => {
      // Arrange
      const callbacks = { onConfirm: vi.fn(), onCancel: vi.fn() };
      const { container } =
        content === 'default'
          ? render(ConfirmDialog, { open: true, title: 'Test', message: 'Test', ...callbacks })
          : render(SendConfirmation, { isOpen: true, emailCount: 5, ...callbacks });
      const colorProbe = document.createElement('div');
      colorProbe.style.backgroundColor = 'color-mix(in oklab, black 50%, transparent)';
      container.append(colorProbe);

      // Act
      const dialog = page.getByRole('dialog');
      await expect.element(dialog).toBeVisible();

      // Assert
      expect(getComputedStyle(dialog.element()).backgroundColor).toBe(
        getComputedStyle(colorProbe).backgroundColor,
      );
      expect(getComputedStyle(dialog.element(), '::backdrop').backgroundColor).toBe(
        'rgba(0, 0, 0, 0)',
      );
    },
  );

  it('ConfirmDialog_OpenedFromTrigger_Expect_InitialFocusAndContainedKeyboardTraversal', async () => {
    // Arrange
    const { trigger, onConfirm, onCancel } = renderFromTrigger();

    // Act
    await userEvent.click(trigger);

    // Assert
    const cancel = page.getByTestId('confirm-dialog-cancel');
    const confirm = page.getByTestId('confirm-dialog-confirm');
    await expect.element(cancel).toHaveFocus();
    await userEvent.tab();
    await expect.element(confirm).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(cancel).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    // Native traversal can visit browser chrome, but never a background control.
    expect(trigger).not.toBe(document.activeElement);
    expect(document.querySelector(':modal')).toBe(page.getByTestId('confirm-dialog').element());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('ConfirmDialog_ControlledClose_Expect_TriggerFocusWithoutCallbacks', async () => {
    // Arrange
    const { trigger, rerender, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);
    await expect.element(page.getByTestId('confirm-dialog-cancel')).toHaveFocus();

    // Act
    await rerender({ open: false });

    // Assert
    await expect.element(page.getByTestId('confirm-dialog')).not.toBeVisible();
    expect(getComputedStyle(page.getByTestId('confirm-dialog').element()).display).toBe('none');
    await expect.element(trigger).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it.each(['confirm', 'cancel', 'backdrop', 'Escape'] as const)(
    'ConfirmDialog_OwnerClosesAfter%s_Expect_OneCallbackRestoredFocusAndReopening',
    async (action) => {
      // Arrange
      const { trigger, rerender, onConfirm, onCancel } = renderFromTrigger();
      const close = (): void => void rerender({ open: false });
      onConfirm.mockImplementation(close);
      onCancel.mockImplementation(close);
      await userEvent.click(trigger);
      await expect.element(page.getByTestId('confirm-dialog-cancel')).toHaveFocus();

      // Act
      if (action === 'Escape') await userEvent.keyboard('{Escape}');
      else if (action === 'backdrop')
        await userEvent.click(page.getByTestId('confirm-dialog').element(), {
          position: { x: 10, y: 10 },
        });
      else await page.getByTestId(`confirm-dialog-${action}`).click();

      // Assert
      await expect.element(page.getByTestId('confirm-dialog')).not.toBeVisible();
      await expect.element(trigger).toHaveFocus();
      expect(onConfirm).toHaveBeenCalledTimes(action === 'confirm' ? 1 : 0);
      expect(onCancel).toHaveBeenCalledTimes(action === 'confirm' ? 0 : 1);
      await userEvent.click(trigger);
      await expect.element(page.getByTestId('confirm-dialog-cancel')).toHaveFocus();
    },
  );

  it('ConfirmDialog_Unmounted_Expect_ReleasedFocusWithoutCallbacks', async () => {
    // Arrange
    const { trigger, unmount, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);
    await expect.element(page.getByTestId('confirm-dialog-cancel')).toHaveFocus();

    // Act
    await unmount();

    // Assert
    expect(document.querySelector(':modal')).toBeNull();
    trigger.onclick = null;
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('ConfirmDialog_Closed_Expect_HiddenDialog', async () => {
    // Arrange
    const open = false;

    // Act
    render(ConfirmDialog, {
      open,
      title: 'Test Title',
      message: 'Test Message',
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Assert
    await expect.element(page.getByTestId('confirm-dialog')).not.toBeVisible();
  });

  it('ConfirmDialog_Open_Expect_VisibleModal', async () => {
    // Arrange
    const open = true;

    // Act
    render(ConfirmDialog, {
      open,
      title: 'Test Title',
      message: 'Test Message',
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Assert
    const dialog = page.getByTestId('confirm-dialog');
    await expect.element(dialog).toBeInTheDocument();
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await expect.element(dialog).toHaveAttribute('aria-modal', 'true');
    const title = page.getByRole('heading', { name: 'Test Title' });
    await expect.element(title).toHaveClass('mb-4', 'text-xl', 'font-semibold', 'text-gray-900');
    await expect
      .element(title.element().parentElement)
      .toHaveClass('w-full', 'max-w-md', 'rounded-lg', 'bg-white', 'p-6', 'shadow-xl');
    await expect
      .element(page.getByTestId('confirm-dialog-cancel'))
      .toHaveClass('border', 'border-gray-300', 'hover:bg-gray-50');
    await expect
      .element(page.getByTestId('confirm-dialog-confirm'))
      .toHaveClass('bg-blue-600', 'hover:bg-blue-700');
  });

  it('ConfirmDialog_TitleAndMessageProvided_Expect_VisibleCopy', async () => {
    // Arrange
    const title = 'Confirm Action';
    const message = 'Are you sure you want to proceed?';

    // Act
    render(ConfirmDialog, {
      open: true,
      title,
      message,
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Assert
    await expect.element(page.getByText(title)).toBeInTheDocument();
    await expect.element(page.getByText(message)).toBeInTheDocument();
  });

  it('ConfirmDialog_CustomButtonText_Expect_CustomLabels', async () => {
    // Arrange
    const confirmText = 'Yes, proceed';
    const cancelText = 'No, cancel';

    // Act
    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message: 'Test',
      confirmText,
      cancelText,
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Assert
    await expect.element(page.getByText(confirmText)).toBeInTheDocument();
    await expect.element(page.getByText(cancelText)).toBeInTheDocument();
  });

  it('ConfirmDialog_ButtonTextOmitted_Expect_DefaultLabels', async () => {
    // Arrange
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    // Act
    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message: 'Test',
      onConfirm,
      onCancel,
    });

    // Assert
    await expect.element(page.getByText('Bestätigen')).toBeInTheDocument();
    await expect.element(page.getByText('Abbrechen')).toBeInTheDocument();
  });

  it('ConfirmDialog_BusyThenIdle_Expect_BlockedActionsAndResumedConfirmation', async () => {
    // Arrange
    const { trigger, rerender, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);
    const cancel = page.getByTestId('confirm-dialog-cancel');
    const confirm = page.getByTestId('confirm-dialog-confirm');

    // Act
    await rerender({ busy: true });

    // Assert
    await expect.element(cancel).toBeDisabled();
    await expect.element(confirm).toBeDisabled();

    // Act
    (cancel.element() as HTMLButtonElement).click();
    (confirm.element() as HTMLButtonElement).click();
    await userEvent.keyboard('{Escape}');

    // Assert
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    await expect.element(page.getByTestId('confirm-dialog')).toBeVisible();

    // Act
    await rerender({ busy: false });

    // Assert
    await expect.element(cancel).toBeEnabled();
    await expect.element(confirm).toBeEnabled();

    // Act
    await confirm.click();

    // Assert
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    await expect.element(page.getByTestId('confirm-dialog')).toBeVisible();
  });

  it('ConfirmDialog_ConfirmClicked_Expect_OnlyConfirmCallbackAndControlledVisibility', async () => {
    // Arrange
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message: 'Test',
      onConfirm,
      onCancel,
    });

    const confirmButton = page.getByTestId('confirm-dialog-confirm');
    await expect.element(confirmButton).toBeInTheDocument();
    // Act
    await userEvent.click(confirmButton.element());

    // Assert
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    await expect.element(page.getByTestId('confirm-dialog')).toBeVisible();
    expect(document.querySelector(':modal')).toBe(page.getByTestId('confirm-dialog').element());
  });

  it('ConfirmDialog_CancelClicked_Expect_OnlyCancelCallbackAndControlledVisibility', async () => {
    // Arrange
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message: 'Test',
      onConfirm,
      onCancel,
    });

    const cancelButton = page.getByTestId('confirm-dialog-cancel');
    await expect.element(cancelButton).toBeInTheDocument();
    // Act
    await userEvent.click(cancelButton.element());

    // Assert
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await expect.element(page.getByTestId('confirm-dialog')).toBeVisible();
    expect(document.querySelector(':modal')).toBe(page.getByTestId('confirm-dialog').element());
  });

  it('ConfirmDialog_BackdropClicked_Expect_OnlyCancelCallbackAndControlledVisibility', async () => {
    // Arrange
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message: 'Test',
      onConfirm,
      onCancel,
    });

    const backdrop = page.getByTestId('confirm-dialog');
    await expect.element(backdrop).toBeInTheDocument();

    // Act
    // Click at coordinates (10, 10) which should be outside the centered card
    await userEvent.click(backdrop.element(), { position: { x: 10, y: 10 } });

    // Assert
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await expect.element(backdrop).toBeVisible();
    expect(document.querySelector(':modal')).toBe(backdrop.element());
  });

  it('ConfirmDialog_ContentClicked_Expect_NoCallbacks', async () => {
    // Arrange
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(ConfirmDialog, {
      open: true,
      title: 'Test Title',
      message: 'Test',
      onConfirm,
      onCancel,
    });

    const title = page.getByText('Test Title');
    await expect.element(title).toBeInTheDocument();
    // Act
    await userEvent.click(title.element());

    // Assert
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ConfirmDialog_MultilineMessage_Expect_PreservedWhitespace', async () => {
    // Arrange
    const message = 'Line 1\nLine 2\nLine 3';

    // Act
    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message,
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Assert
    const messageElement = page.getByText(message);
    await expect.element(messageElement).toHaveClass('whitespace-pre-line');
  });

  it('ConfirmDialog_MultipleInstances_Expect_UniqueAccessibleTitleReferences', async () => {
    // Arrange
    render(ConfirmDialog, {
      title: 'Another Title',
      message: 'Test',
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Act
    render(ConfirmDialog, {
      open: true,
      title: 'Test Title',
      message: 'Test',
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    });

    // Assert
    const title = page.getByText('Test Title');
    await expect.element(title).toHaveAttribute('id');
    await expect
      .element(page.getByRole('dialog', { name: 'Test Title' }))
      .toHaveAttribute('aria-labelledby', title.element().id);
    expect(page.getByText('Another Title').element().id).not.toBe(title.element().id);
  });

  it('ConfirmDialog_EscapePressed_Expect_OnlyCancelCallbackAndControlledVisibility', async () => {
    // Arrange
    const { trigger, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);

    const dialog = page.getByTestId('confirm-dialog');
    await expect.element(dialog).toBeInTheDocument();

    // Act
    await userEvent.keyboard('{Escape}');

    // Assert
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await expect.element(dialog).toBeVisible();
  });

  it('ConfirmDialog_OtherKeysPressed_Expect_NoCallbacks', async () => {
    // Arrange
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(ConfirmDialog, {
      open: true,
      title: 'Test',
      message: 'Test',
      onConfirm,
      onCancel,
    });

    const dialog = page.getByTestId('confirm-dialog');
    await expect.element(dialog).toBeInTheDocument();

    // Act
    await userEvent.keyboard('a{ArrowLeft}{ArrowRight}');

    // Assert
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
