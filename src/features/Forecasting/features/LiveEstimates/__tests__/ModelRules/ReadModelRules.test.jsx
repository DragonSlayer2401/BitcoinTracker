import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { makeStore } from '@/state/store';
import Methodology from '@/app/_dashboard/Methodology';

test.each(['Close rules', 'Close', 'Escape'])(
  'opens the model explanation and closes it using %s',
  async (dismissAction) => {
    const user = userEvent.setup();
    render(
      <Provider store={makeStore()}>
        <Methodology />
      </Provider>,
    );
    const rulesButton = screen.getByRole('button', { name: 'View model rules' });
    await user.click(rulesButton);
    const dialog = screen.getByRole('dialog', { name: 'Model and data rules' });
    const rules = within(dialog);
    expect(dialog).toBeVisible();
    expect(rules.getByRole('heading', { name: 'What the prediction means' })).toBeVisible();
    expect(
      rules.getByText(/A tie is Yes\. The official Kalshi result determines the score/),
    ).toBeVisible();
    expect(rules.getByRole('heading', { name: 'The final minute' })).toBeVisible();
    expect(rules.getByText(/Missing readings from elapsed seconds stay uncertain/)).toBeVisible();
    expect(rules.getByRole('heading', { name: 'Independent chart forecast' })).toBeVisible();
    expect(rules.getByRole('heading', { name: 'Chart-led settlement' })).toBeVisible();
    expect(
      rules.queryByText(/legacy|fixed prediction|futures and liquidations/i),
    ).not.toBeInTheDocument();
    expect(rules.getByRole('link', { name: 'Market rules and official results' })).toHaveAttribute(
      'href',
      'https://docs.kalshi.com/api-reference/market/get-market',
    );
    if (dismissAction === 'Escape') await user.keyboard('{Escape}');
    else await user.click(rules.getByRole('button', { name: dismissAction, exact: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(rulesButton).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Model and data rules' })).toBeVisible();
  },
);
