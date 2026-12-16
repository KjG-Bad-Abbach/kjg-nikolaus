import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DeadlineBanner from './DeadlineBanner.svelte';

describe('DeadlineBanner', () => {
  const routePlanningDeadline = new Date('2024-12-05T19:30:00+01:00');
  const finalDeadline = new Date('2024-12-20T23:59:00+01:00');

  it('DeadlineBanner_UnsetDeadlines_Expect_MeaningfulGermanText', async () => {
    // Arrange
    const deadlines = { routePlanningDeadline: null, finalDeadline: null };

    // Act
    render(DeadlineBanner, {
      ...deadlines,
      canEditRoutePlanning: false,
      canEditAnything: false,
    });

    // Assert
    for (const testId of ['qa-deadline-route-planning', 'qa-deadline-final']) {
      await expect.element(page.getByTestId(testId)).toHaveTextContent('noch nicht festgelegt');
    }
  });

  it('should render both deadlines with explanation text', async () => {
    render(DeadlineBanner, {
      routePlanningDeadline,
      finalDeadline,
      canEditRoutePlanning: true,
      canEditAnything: true,
    });

    await expect
      .element(page.getByText('Adresse und Zeitslots:', { exact: false }))
      .toBeInTheDocument();
    await expect.element(page.getByText('Finale Deadline:', { exact: false })).toBeInTheDocument();
    await expect.element(page.getByText('(wichtig für Routenplanung)')).toBeInTheDocument();
    await expect.element(page.getByText('(für alle restlichen Angaben)')).toBeInTheDocument();
  });

  it('should apply strikethrough when route planning deadline passed', async () => {
    render(DeadlineBanner, {
      routePlanningDeadline,
      finalDeadline,
      canEditRoutePlanning: false,
      canEditAnything: true,
    });

    const routePlanningElement = page.getByTestId('qa-deadline-route-planning');
    await expect.element(routePlanningElement).toHaveClass('line-through');
    await expect.element(routePlanningElement).toHaveClass('text-calypso-700');
  });

  it('should apply strikethrough when final deadline passed', async () => {
    render(DeadlineBanner, {
      routePlanningDeadline,
      finalDeadline,
      canEditRoutePlanning: false,
      canEditAnything: false,
    });

    const finalElement = page.getByTestId('qa-deadline-final');
    await expect.element(finalElement).toHaveClass('line-through');
    await expect.element(finalElement).toHaveClass('text-calypso-700');
  });

  it('should not apply strikethrough when deadlines are active', async () => {
    render(DeadlineBanner, {
      routePlanningDeadline,
      finalDeadline,
      canEditRoutePlanning: true,
      canEditAnything: true,
    });

    const routePlanningElement = page.getByTestId('qa-deadline-route-planning');
    const finalElement = page.getByTestId('qa-deadline-final');

    await expect.element(routePlanningElement).not.toHaveClass('line-through');
    await expect.element(finalElement).not.toHaveClass('line-through');
  });
});
