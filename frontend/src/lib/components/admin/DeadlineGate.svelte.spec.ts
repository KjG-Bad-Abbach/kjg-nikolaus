import { page } from 'vitest/browser';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DeadlineGateTest from './DeadlineGate.test.svelte';

describe('DeadlineGate', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('DeadlineGate_ViewOnlyToEditable_Expect_CallerDisablesMutationsButDetailsStayEnabled', async () => {
    // Arrange
    const { rerender } = render(DeadlineGateTest, { canEdit: false });
    const checkbox = page.getByRole('checkbox', { name: 'Test assignment' });
    await expect.element(checkbox).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Test details' })).toBeEnabled();

    // Act
    await rerender({ canEdit: true });

    // Assert
    await expect.element(checkbox).not.toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Test details' })).toBeEnabled();
  });
  it('DeadlineGate_Readonly_Expect_WarningAndReadableContentWithoutEditableContent', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: false,
      deadlineDate: '2024-12-01T23:59:59+01:00',
    });

    // Assert
    const warning = page.getByTestId('deadline-gate-warning');
    await expect.element(warning).toBeInTheDocument();
    await expect.element(warning).toHaveTextContent('Nur-Ansicht-Modus');
    await expect
      .element(warning)
      .toHaveTextContent('Die Zeitslot-Zuweisung ist erst nach der Routenplanungsfrist möglich.');

    const content = page.getByTestId('deadline-gate-content');
    await expect.element(content).not.toHaveClass('pointer-events-none');
    await expect.element(content).not.toHaveClass('opacity-60');
    await expect.element(page.getByRole('checkbox')).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Test details' })).toBeEnabled();

    await expect.element(page.getByTestId('deadline-gate-editable')).not.toBeInTheDocument();
  });

  it('DeadlineGate_Editable_Expect_EditableContentWithoutReadonlyContentOrWarning', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: true,
      deadlineDate: '2024-12-01T23:59:59+01:00',
    });

    // Assert
    const editable = page.getByTestId('deadline-gate-editable');
    await expect.element(editable).toBeInTheDocument();

    await expect.element(page.getByTestId('deadline-gate-warning')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('deadline-gate-content')).not.toBeInTheDocument();
  });

  it('DeadlineGate_DeadlineProvided_Expect_GermanLocaleDate', async () => {
    // Arrange
    const deadlineDate = '2024-12-01T23:59:59+01:00';
    const utc = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC' }).resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue(utc);

    // Act
    render(DeadlineGateTest, {
      canEdit: false,
      deadlineDate,
    });

    const warning = page.getByTestId('deadline-gate-warning');

    // Assert
    await expect.element(warning).toHaveTextContent('Frist:');
    await expect.element(warning).toHaveTextContent('01.12.2024 22:59 Uhr');
  });

  it('DeadlineGate_NullDeadline_Expect_NoDeadlineText', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: false,
      deadlineDate: null,
    });

    // Assert
    const warning = page.getByTestId('deadline-gate-warning');
    await expect.element(warning).not.toHaveTextContent('Frist:');
  });

  it('DeadlineGate_UndefinedDeadline_Expect_NoDeadlineText', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: false,
    });

    // Assert
    const warning = page.getByTestId('deadline-gate-warning');
    await expect.element(warning).not.toHaveTextContent('Frist:');
  });

  it('DeadlineGate_ReadonlyToEditable_Expect_ChildrenInBothModes', async () => {
    // Arrange
    const { rerender } = render(DeadlineGateTest, {
      canEdit: false,
    });

    await expect.element(page.getByText('Test Content')).toBeInTheDocument();

    // Act
    rerender({ canEdit: true });
    // Assert
    await expect.element(page.getByText('Test Content')).toBeInTheDocument();
  });

  it('DeadlineGate_Readonly_Expect_YellowWarningStyling', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: false,
    });

    // Assert
    const warning = page.getByTestId('deadline-gate-warning');
    await expect.element(warning).toHaveClass('border-yellow-400');
    await expect.element(warning).toHaveClass('bg-yellow-50');
  });

  it('DeadlineGate_EmptyDeadline_Expect_NoDeadlineText', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: false,
      deadlineDate: '',
    });

    // Assert
    const warning = page.getByTestId('deadline-gate-warning');
    await expect.element(warning).not.toHaveTextContent('Frist:');
  });

  it('DeadlineGate_Readonly_Expect_WarningIconWithViewBox', () => {
    // Arrange
    // Act
    const { container } = render(DeadlineGateTest, {
      canEdit: false,
    });

    // Assert
    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(getComputedStyle(svg!).flexShrink).toBe('0');
    expect(svg!.getBoundingClientRect().width).toBe(24);
  });

  it('DeadlineGate_Readonly_Expect_ReadonlyModeAndDeadlineExplanation', async () => {
    // Arrange
    // Act
    render(DeadlineGateTest, {
      canEdit: false,
    });

    // Assert
    const warning = page.getByTestId('deadline-gate-warning');
    await expect.element(warning).toHaveTextContent('Nur-Ansicht-Modus');
    await expect
      .element(warning)
      .toHaveTextContent('Die Zeitslot-Zuweisung ist erst nach der Routenplanungsfrist möglich.');
  });
});
