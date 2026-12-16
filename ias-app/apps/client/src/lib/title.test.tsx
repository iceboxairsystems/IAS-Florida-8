import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Page } from '../components/Page';
import { usePageTitle } from './title';

function Titled({ title }: { title: string | null }) {
  usePageTitle(title);
  return null;
}

describe('page titles', () => {
  it('names the tab after the screen, with the app name', () => {
    const view = render(<Titled title="Visits" />);
    expect(document.title).toBe('Visits · IAS Florida');
    view.rerender(<Titled title={null} />);
    expect(document.title).toBe('IAS Florida');
  });

  it('Page uses its title, or the explicit document title while a skeleton is shown', () => {
    const view = render(
      <MemoryRouter>
        <Page title="Membership">content</Page>
      </MemoryRouter>,
    );
    expect(document.title).toBe('Membership · IAS Florida');
    view.rerender(
      <MemoryRouter>
        <Page title={<span>loading</span>} documentTitle="Visit">
          content
        </Page>
      </MemoryRouter>,
    );
    expect(document.title).toBe('Visit · IAS Florida');
  });
});
