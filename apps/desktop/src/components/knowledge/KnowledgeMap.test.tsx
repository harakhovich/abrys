import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../i18n';
import {
  fixtureCardsForProject,
  fixtureConnectionsForProject,
  KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID,
} from './knowledgeMapFixture';
import { KnowledgeMap } from './KnowledgeMap';
import { KnowledgeMapFixturePage } from './KnowledgeMapFixturePage';
import { resetKnowledgeMapViewports } from './knowledgeMapViewState';

vi.mock('../../session', () => ({
  useSession: () => ({
    t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
  }),
}));

afterEach(() => {
  cleanup();
  resetKnowledgeMapViewports();
});

const cards = fixtureCardsForProject(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);
const connections = fixtureConnectionsForProject(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);

describe('KnowledgeMap', () => {
  it('shows roots and direct children in overview and keeps depth two cards in the list', () => {
    render(<KnowledgeMap projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID} cards={cards} connections={connections} />);
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Overview');
    expect(screen.getByTestId('knowledge-node-people').getAttribute('data-kind')).toBe('root');
    expect(screen.getByTestId('knowledge-node-performance').getAttribute('data-kind')).toBe('child');
    expect(screen.queryByTestId('knowledge-node-tenure')).toBeNull();
    expect(screen.getByTestId('knowledge-list-item-tenure')).toBeTruthy();
    expect(screen.getByTestId('knowledge-fit-view')).toBeTruthy();
    expect(screen.getByTestId('knowledge-zoom-in')).toBeTruthy();
    expect(screen.getByTestId('knowledge-zoom-out')).toBeTruthy();
  });

  it('focuses a card from the keyboard list and marks it selected', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID} cards={cards} connections={connections} />);
    await user.click(screen.getByTestId('knowledge-list-item-performance'));
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Focused: Performance review');
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Performance review');
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Connections: 3');
    expect(screen.getByTestId('knowledge-node-performance').getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('knowledge-node-performance').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('knowledge-list-item-performance').getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('knowledge-node-tenure')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-node-scheduling')).toBeNull();
    await user.click(screen.getByTestId('knowledge-show-overview'));
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Overview');
    expect(screen.queryByTestId('knowledge-selected')).toBeNull();
  });

  it('filters the list with a native search input and clears it', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID} cards={cards} connections={connections} />);
    const search = screen.getByTestId('knowledge-search');
    expect(search.tagName).toBe('INPUT');
    expect(search.getAttribute('type')).toBe('search');
    await user.type(search, 'calendar');
    expect(screen.getByTestId('knowledge-list-item-scheduling')).toBeTruthy();
    expect(screen.getByTestId('knowledge-list-item-release')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-list-item-performance')).toBeNull();
    await user.click(screen.getByTestId('knowledge-search-clear'));
    expect(screen.getByTestId('knowledge-list-item-performance')).toBeTruthy();
  });

  it('shows a no-results state for an unmatched search', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID} cards={cards} connections={connections} />);
    await user.type(screen.getByTestId('knowledge-search'), 'unmatched-word');
    expect(screen.getByTestId('knowledge-map-no-results').textContent).toContain('No cards match the search.');
  });

  it('shows the empty state without a canvas', () => {
    render(<KnowledgeMap projectId="fixture-empty" cards={[]} connections={[]} />);
    expect(screen.getByTestId('knowledge-map-empty').textContent).toContain('No cards yet.');
    expect(screen.queryByTestId('knowledge-map-canvas')).toBeNull();
  });
});

describe('KnowledgeMapFixturePage', () => {
  it('adds a fixture child in memory and switches to the empty fixture project', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMapFixturePage />);
    await user.click(screen.getByTestId('knowledge-map-fixture-add-node'));
    expect(screen.getByTestId('knowledge-list-item-fixture-added-1')).toBeTruthy();
    await user.selectOptions(screen.getByTestId('knowledge-map-fixture-project'), 'fixture-empty');
    expect(screen.getByTestId('knowledge-map-empty')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-map-fixture-add-node')).toBeNull();
  });
});
