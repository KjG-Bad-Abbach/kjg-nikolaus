import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import SendConfirmation from './SendConfirmation.svelte';

const triggers: HTMLButtonElement[] = [];

afterEach(() => {
  for (const trigger of triggers.splice(0)) trigger.remove();
});

function renderConfirmation(
  props: Partial<
    Pick<ComponentProps<typeof SendConfirmation>, 'emailCount' | 'isOpen' | 'isSending'>
  >,
): ReturnType<typeof render<typeof SendConfirmation>> & {
  onConfirm: ReturnType<typeof vi.fn>;
  onCancel: ReturnType<typeof vi.fn>;
} {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = render(SendConfirmation, {
    emailCount: 5,
    isOpen: true,
    onConfirm,
    onCancel,
    ...props,
  });
  return { ...view, onConfirm, onCancel };
}

function renderFromTrigger(): ReturnType<typeof renderConfirmation> & {
  trigger: HTMLButtonElement;
} {
  const view = renderConfirmation({ isOpen: false });
  const trigger = document.createElement('button');
  trigger.textContent = 'Open send approval';
  trigger.onclick = () => void view.rerender({ isOpen: true });
  document.body.append(trigger);
  triggers.push(trigger);
  return { ...view, trigger };
}

describe('SendConfirmation.svelte', () => {
  it('SendConfirmation_Closed_Expect_HiddenApproval', async () => {
    // Arrange
    const isOpen = false;

    // Act
    const { container } = renderConfirmation({ isOpen });

    // Assert
    expect(container.querySelector('[open]')).toBeNull();
    await expect.element(page.getByText('E-Mails wirklich versenden?')).not.toBeVisible();
  });

  it('SendConfirmation_Open_Expect_VisibleNamedModal', async () => {
    // Arrange
    const isOpen = true;

    // Act
    renderConfirmation({ isOpen });

    // Assert
    await expect.element(page.getByText(/E-Mails wirklich versenden/i)).toBeVisible();
    const dialog = page.getByRole('dialog', { name: 'E-Mails wirklich versenden?', exact: true });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog).toHaveAttribute('aria-modal', 'true');
    expect(document.querySelector(':modal')).toBe(dialog.element());
  });

  it.each([42, 1, 0])(
    'SendConfirmation_EmailCount%s_Expect_VisibleCountInApprovalCopy',
    async (emailCount) => {
      // Arrange
      const countCopy = new RegExp(`${emailCount}\\s+Bestätigungs-E-Mails`, 'i');

      // Act
      renderConfirmation({ emailCount });

      // Assert
      await expect.element(page.getByText(countCopy)).toBeVisible();
      await expect.element(page.getByText(String(emailCount), { exact: true })).toBeVisible();
    },
  );

  it('SendConfirmation_Open_Expect_AllDeliveryWarnings', async () => {
    // Arrange
    const isOpen = true;

    // Act
    renderConfirmation({ isOpen });

    // Assert
    await expect
      .element(page.getByText(/Die E-Mails werden sofort an die Familien versendet/i))
      .toBeVisible();
    await expect
      .element(page.getByText(/Der Status wird auf.*Gesendet.*aktualisiert/i))
      .toBeVisible();
    await expect
      .element(page.getByText(/Dieser Vorgang kann nicht rückgängig gemacht werden/i))
      .toBeVisible();
  });

  it('SendConfirmation_CancelClicked_Expect_OnlyCancelCallbackAndControlledVisibility', async () => {
    // Arrange
    const { onConfirm, onCancel } = renderConfirmation({});
    const cancelButton = page.getByRole('button', { name: 'Abbrechen', exact: true });

    // Act
    await cancelButton.click();

    // Assert
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await expect.element(page.getByRole('dialog')).toBeVisible();
  });

  it('SendConfirmation_ConfirmClicked_Expect_OnlyConfirmCallbackAndControlledVisibility', async () => {
    // Arrange
    const { onConfirm, onCancel } = renderConfirmation({});
    const confirmButton = page.getByRole('button', { name: 'E-Mails versenden', exact: true });

    // Act
    await confirmButton.click();

    // Assert
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    await expect.element(page.getByRole('dialog')).toBeVisible();
  });

  it('SendConfirmation_WarningClicked_Expect_NoCallbacksAndRetainedModality', async () => {
    // Arrange
    const { onConfirm, onCancel } = renderConfirmation({});

    // Act
    await page.getByText('Dieser Vorgang kann nicht rückgängig gemacht werden').click();

    // Assert
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    await expect.element(page.getByRole('dialog')).toBeVisible();
    expect(document.querySelector(':modal')).toBe(page.getByRole('dialog').element());
  });

  it('SendConfirmation_Sending_Expect_BothActionsDisabled', async () => {
    // Arrange
    const isSending = true;

    // Act
    renderConfirmation({ isSending });

    // Assert
    const buttons = await page.getByRole('button').all();
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      await expect.element(button).toBeDisabled();
    }
  });

  it('SendConfirmation_Sending_Expect_VisibleProgressMessage', async () => {
    // Arrange
    const isSending = true;

    // Act
    renderConfirmation({ isSending });

    // Assert
    await expect.element(page.getByText(/E-Mails werden versendet/i)).toBeVisible();
  });

  it('SendConfirmation_Sending_Expect_VisibleSpinner', async () => {
    // Arrange
    const isSending = true;

    // Act
    const { container } = renderConfirmation({ isSending });

    // Assert
    await expect.element(container.querySelector<HTMLElement>('.animate-spin')).toBeVisible();
  });

  it('SendConfirmation_Sending_Expect_ProgressConfirmLabel', async () => {
    // Arrange
    const isSending = true;

    // Act
    renderConfirmation({ isSending });

    // Assert
    await expect.element(page.getByText(/Wird versendet/i)).toBeVisible();
  });

  it('SendConfirmation_Open_Expect_SemitransparentBlackOverlay', async () => {
    // Arrange
    const isOpen = true;

    // Act
    const { container } = renderConfirmation({ isOpen });

    // Assert
    const overlay = container.querySelector<HTMLDialogElement>('dialog');
    await expect.element(overlay).toBeVisible();
  });

  it('SendConfirmation_Open_Expect_CenteredApproval', async () => {
    // Arrange
    const isOpen = true;

    // Act
    const { container } = renderConfirmation({ isOpen });

    // Assert
    const overlay = container.querySelector<HTMLElement>('.fixed.inset-0');
    expect(overlay?.classList.contains('flex')).toBe(true);
    expect(overlay?.classList.contains('items-center')).toBe(true);
    expect(overlay?.classList.contains('justify-center')).toBe(true);
    await expect.element(overlay).toBeVisible();
    const title = page.getByRole('heading', { name: 'E-Mails wirklich versenden?' });
    await expect.element(title).toHaveClass('mb-2', 'text-lg', 'font-semibold', 'text-gray-900');
    await expect
      .element(title.element().parentElement)
      .toHaveClass('mx-4', 'max-w-sm', 'rounded-lg', 'bg-white', 'p-6', 'shadow-lg');
    await expect
      .element(page.getByRole('button', { name: 'Abbrechen' }))
      .toHaveClass('bg-gray-200', 'hover:bg-gray-300', 'disabled:bg-gray-100');
    await expect
      .element(page.getByRole('button', { name: 'E-Mails versenden', exact: true }))
      .toHaveClass('bg-blue-600', 'hover:bg-blue-700', 'disabled:bg-blue-400');
  });

  it('SendConfirmation_OpenedFromTrigger_Expect_InitialFocusAndContainedKeyboardTraversal', async () => {
    // Arrange
    const { trigger, onConfirm, onCancel } = renderFromTrigger();

    // Act
    await userEvent.click(trigger);

    // Assert
    const cancel = page.getByRole('button', { name: 'Abbrechen', exact: true });
    const confirm = page.getByRole('button', { name: 'E-Mails versenden', exact: true });
    await expect.element(cancel).toHaveFocus();
    await userEvent.tab();
    await expect.element(confirm).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(cancel).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    // Native traversal can visit browser chrome, but never a background control.
    expect(trigger).not.toBe(document.activeElement);
    expect(document.querySelector(':modal')).toBe(page.getByRole('dialog').element());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('SendConfirmation_ControlledClose_Expect_TriggerFocusWithoutCallbacks', async () => {
    // Arrange
    const { trigger, rerender, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);
    await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();

    // Act
    await rerender({ isOpen: false });

    // Assert
    await expect.element(page.getByTestId('confirm-dialog')).not.toBeVisible();
    await expect.element(trigger).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it.each(['confirm', 'cancel', 'backdrop', 'Escape'] as const)(
    'SendConfirmation_OwnerClosesAfter%s_Expect_OneCallbackRestoredFocusAndReopening',
    async (action) => {
      // Arrange
      const { trigger, rerender, onConfirm, onCancel } = renderFromTrigger();
      const close = (): void => void rerender({ isOpen: false });
      onConfirm.mockImplementation(close);
      onCancel.mockImplementation(close);
      await userEvent.click(trigger);
      await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();

      // Act
      if (action === 'Escape') await userEvent.keyboard('{Escape}');
      else if (action === 'backdrop')
        await userEvent.click(page.getByRole('dialog').element(), {
          position: { x: 10, y: 10 },
        });
      else
        await page
          .getByRole('button', {
            name: action === 'confirm' ? 'E-Mails versenden' : 'Abbrechen',
            exact: true,
          })
          .click();

      // Assert
      await expect.element(page.getByTestId('confirm-dialog')).not.toBeVisible();
      await expect.element(trigger).toHaveFocus();
      expect(onConfirm).toHaveBeenCalledTimes(action === 'confirm' ? 1 : 0);
      expect(onCancel).toHaveBeenCalledTimes(action === 'confirm' ? 0 : 1);
      await userEvent.click(trigger);
      await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
    },
  );

  it('SendConfirmation_EscapePressed_Expect_CancelWithoutDispatchAndControlledVisibility', async () => {
    // Arrange
    const { trigger, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);
    await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();

    // Act
    await userEvent.keyboard('{Escape}');

    // Assert
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await expect.element(page.getByRole('dialog')).toBeVisible();
    expect(document.querySelector(':modal')).toBe(page.getByRole('dialog').element());
  });

  it('SendConfirmation_Unmounted_Expect_ReleasedFocusWithoutCallbacks', async () => {
    // Arrange
    const { trigger, unmount, onConfirm, onCancel } = renderFromTrigger();
    await userEvent.click(trigger);
    await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();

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

  it.each(['Escape', 'backdrop'] as const)(
    'SendConfirmation_SendingThenIdleWith%s_Expect_CancellationBlockedOnlyWhileBusy',
    async (action) => {
      // Arrange
      const { trigger, rerender, onConfirm, onCancel } = renderFromTrigger();
      const cancelApproval = async (): Promise<void> => {
        if (action === 'Escape') await userEvent.keyboard('{Escape}');
        else
          await userEvent.click(page.getByRole('dialog').element(), {
            position: { x: 10, y: 10 },
          });
      };
      await userEvent.click(trigger);
      await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();

      // Act
      await rerender({ isSending: true });
      await cancelApproval();
      await userEvent.tab();

      // Assert
      await expect.element(page.getByRole('dialog')).toBeVisible();
      expect(document.querySelector(':modal')).toBe(page.getByRole('dialog').element());
      expect(trigger).not.toBe(document.activeElement);
      await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toBeDisabled();
      await expect.element(page.getByRole('button', { name: 'Wird versendet...' })).toBeDisabled();
      await expect.element(page.getByText('E-Mails werden versendet...')).toBeVisible();
      expect(onConfirm).not.toHaveBeenCalled();
      expect(onCancel).not.toHaveBeenCalled();

      // Act
      await rerender({ isSending: false });

      // Assert
      await expect.element(page.getByRole('button', { name: 'Abbrechen' })).toBeEnabled();
      await expect.element(page.getByRole('button', { name: 'E-Mails versenden' })).toBeEnabled();
      await expect.element(page.getByText('E-Mails werden versendet...')).not.toBeInTheDocument();

      // Act
      await cancelApproval();

      // Assert
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onConfirm).not.toHaveBeenCalled();
      await expect.element(page.getByRole('dialog')).toBeVisible();
      expect(document.querySelector(':modal')).toBe(page.getByRole('dialog').element());
    },
  );
});
