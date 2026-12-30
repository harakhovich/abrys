import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../i18n';
import {
  fixtureCardsForProject,
  fixtureConnectionsForProject,
  KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID,
  resolveFixtureKnowledgeSource,
} from './knowledgeMapFixture';
import { KnowledgeMap, type KnowledgeMapSourceOpenRequest } from './KnowledgeMap';
import { knowledgeMapPanOffset } from './knowledgeMapSelection';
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

async function openPalette(user: ReturnType<typeof userEvent.setup>) {
  const toggle = screen.getByTestId('knowledge-palette-toggle');
  if (toggle.getAttribute('aria-expanded') === 'false') await user.click(toggle);
}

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

  it('shows card details without narrowing the map until the user asks', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID} cards={cards} connections={connections} />);
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-list-item-performance'));
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Overview');
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Performance review');
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Connections (3)');
    expect(screen.getByTestId('knowledge-node-performance').getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('knowledge-node-performance').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('knowledge-list-item-performance').getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('knowledge-node-scheduling')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-node-tenure')).toBeNull();
    await user.click(screen.getByTestId('knowledge-inspector-close'));
    fireEvent.click(screen.getByTestId('knowledge-show-neighborhood'));
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Focused: Performance review');
    expect(screen.getByTestId('knowledge-node-tenure')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-node-scheduling')).toBeNull();
    const pane = document.querySelector('.react-flow__pane');
    if (!pane) throw new Error('Expected the board pane.');
    fireEvent.click(pane);
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Focused: Performance review');
    await user.click(screen.getByTestId('knowledge-show-overview'));
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Overview');
    expect(screen.queryByTestId('knowledge-selected')).toBeNull();
  });

  it('keeps the selected card’s section readable', () => {
    render(<KnowledgeMap projectId="section-brightness" cards={cards} connections={[]} />);
    fireEvent.click(screen.getByTestId('knowledge-node-intervention'));
    expect(screen.getByTestId('knowledge-node-intervention').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('knowledge-node-performance').closest('.knowledge-map-node-dimmed')).toBeNull();
    expect(screen.getByTestId('knowledge-node-scheduling').closest('.knowledge-map-node-dimmed')).not.toBeNull();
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

describe('KnowledgeMap inspectors', () => {
  it('shows a card summary, discussions, and verified sources', async () => {
    const user = userEvent.setup();
    render(
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
      />,
    );
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-list-item-performance'));
    const inspector = screen.getByTestId('knowledge-selected');
    expect(inspector.textContent).toContain('Tenure was corrected from twelve months to about nine months.');
    expect(inspector.textContent).toContain('What was the eventual outcome?');
    expect(inspector.textContent).toContain('Related concepts');
    expect(inspector.textContent).not.toContain('A junior engineer missed a feature flag.');
    expect(screen.queryByRole('button', { name: /View all/ })).toBeNull();
    await user.click(screen.getByRole('tab', { name: /Sources/ }));
    expect(inspector.textContent).toContain('The junior engineer had twelve months of tenure and missed the feature flag.');
    expect(inspector.textContent).toContain('I asked a colleague to take over the release.');
    expect(screen.getByTestId('knowledge-source-open-discussion-0-0')).toBeTruthy();
    expect(screen.getByTestId('knowledge-source-open-discussion-1-0')).toBeTruthy();
  });

  it('opens a card source with project, chat, thread, message, and span', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeMapSourceOpenRequest) => void>();
    render(
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={onOpenSource}
      />,
    );
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-list-item-performance'));
    await user.click(screen.getByRole('tab', { name: /Sources/ }));
    await user.click(screen.getByTestId('knowledge-source-open-discussion-0-0'));
    expect(onOpenSource).toHaveBeenCalledTimes(1);
    const request = onOpenSource.mock.calls[0]?.[0];
    if (!request) throw new Error('expected an open request');
    expect(request.projectId).toBe(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);
    expect(request.ref).toMatchObject({
      kind: 'message',
      chatId: 'chat-a',
      threadId: 'thread-a',
      messageId: 'message-a-1',
      span: { start: 0, end: 42 },
    });
    expect(request.locator).toMatchObject({ kind: 'message', chatId: 'chat-a', threadId: 'thread-a', messageId: 'message-a-1' });
    expect(request.returnState.selection).toEqual({ kind: 'card', cardId: 'performance' });
    expect(request.returnState.view).toEqual({ kind: 'overview' });
  });

  it('shows a connection inspector with origin, direction, explanation, and both endpoint sources', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeMapSourceOpenRequest) => void>();
    render(
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={onOpenSource}
      />,
    );
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-connection-item-connection-incident'));
    const inspector = screen.getByTestId('knowledge-connection-inspector');
    expect(inspector.textContent).toContain('Inferred by the model');
    expect(inspector.textContent).toContain('Undirected');
    expect(inspector.textContent).toContain('One incident raises two interview questions.');
    expect(inspector.textContent).toContain('The junior engineer had twelve months of tenure and missed the feature flag.');
    expect(inspector.textContent).toContain('I waited too long to intervene in that same feature flag incident.');
    await user.click(screen.getByTestId('knowledge-source-open-to-0'));
    expect(onOpenSource.mock.calls[0]?.[0].locator).toMatchObject({
      kind: 'message',
      chatId: 'chat-c',
      threadId: 'thread-c',
      messageId: 'message-c-1',
    });
    expect(onOpenSource.mock.calls[0]?.[0].returnState.selection).toEqual({
      kind: 'connection',
      connectionId: 'connection-incident',
    });
  });

  it('shows only the verified from source when the to endpoint has none', async () => {
    const user = userEvent.setup();
    render(
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
      />,
    );
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-connection-item-connection-release'));
    expect(screen.getByTestId('knowledge-connection-inspector').textContent).toContain('From a discussion');
    expect(screen.getByTestId('knowledge-source-open-from-0')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-source-open-to-0')).toBeNull();
  });

  it('hides source text and navigation when a locator is unavailable', async () => {
    const user = userEvent.setup();
    render(
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
      />,
    );
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-list-item-tenure'));
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('What tenure implied for expectations in the first interview answer.');
    expect(screen.queryByTestId('knowledge-source-discussion-0-0')).toBeNull();
    expect(screen.queryByTestId('knowledge-source-open-discussion-0-0')).toBeNull();
  });

  it('opens a passage source with material, page, and span', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeMapSourceOpenRequest) => void>();
    render(
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={onOpenSource}
      />,
    );
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-list-item-release'));
    expect(screen.getByTestId('knowledge-selected').textContent).toContain(
      'When releases are planned. The same incident touched this calendar.',
    );
    await user.click(screen.getByRole('tab', { name: /Sources/ }));
    await user.click(screen.getByTestId('knowledge-source-open-discussion-0-0'));
    expect(onOpenSource.mock.calls[0]?.[0].locator).toEqual({
      kind: 'passage',
      materialId: 'fixture-material-release',
      page: 3,
      span: { start: 0, end: 48 },
    });
  });

  it('restores card selection, view, and focus after a remount', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeMapSourceOpenRequest) => void>();
    const element = (
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={onOpenSource}
      />
    );
    const first = render(element);
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-list-item-performance'));
    await user.click(screen.getByRole('tab', { name: /Sources/ }));
    await user.click(screen.getByTestId('knowledge-source-open-discussion-0-0'));
    first.unmount();
    render(element);
    expect(screen.getByTestId('knowledge-map-status').textContent).toContain('Overview');
    expect(screen.getByTestId('knowledge-selected')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Sources/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('restores connection selection and focus after a remount', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeMapSourceOpenRequest) => void>();
    const element = (
      <KnowledgeMap
        projectId={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}
        cards={cards}
        connections={connections}
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={onOpenSource}
      />
    );
    const first = render(element);
    await openPalette(user);
    await user.click(screen.getByTestId('knowledge-connection-item-connection-incident'));
    await user.click(screen.getByTestId('knowledge-source-open-from-0'));
    first.unmount();
    render(element);
    expect(screen.getByTestId('knowledge-connection-inspector')).toBeTruthy();
    expect(screen.getByTestId('knowledge-palette-toggle').getAttribute('aria-expanded')).toBe('false');
  });

  it.each(['close button', 'Escape'])('closes with %s and focuses the selected canvas card', async (trigger) => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId="focus" cards={cards} connections={connections} />);
    const card = screen.getByTestId('knowledge-node-performance');
    fireEvent.doubleClick(card);
    const close = screen.getByTestId('knowledge-inspector-close');
    if (trigger === 'close button') await user.click(close);
    else {
      close.focus();
      await user.keyboard('{Escape}');
    }
    expect(screen.queryByTestId('knowledge-selected')).toBeNull();
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(card);
    expect(screen.getByTestId('knowledge-palette-toggle').getAttribute('aria-expanded')).toBe('false');
  });

  it('selects on single click and opens with the toolbar or Enter', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId="interaction" cards={cards} connections={connections} />);
    const card = screen.getByTestId('knowledge-node-performance');
    fireEvent.click(card);
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('knowledge-selected')).toBeNull();
    fireEvent.click(screen.getByTestId('knowledge-open-card'));
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Performance review');
    fireEvent.click(screen.getByTestId('knowledge-node-release'));
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Release calendar');
    await user.click(screen.getByTestId('knowledge-inspector-close'));
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Release calendar');
  });

  it('returns to the previous card and its Connections tab', async () => {
    const user = userEvent.setup();
    render(<KnowledgeMap projectId="history" cards={cards} connections={connections} />);
    fireEvent.doubleClick(screen.getByTestId('knowledge-node-performance'));
    await user.click(screen.getByRole('tab', { name: 'Connections (3)' }));
    await user.click(screen.getByTestId('knowledge-neighbor-connection-incident'));
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Timing of managerial intervention');
    expect(screen.getByRole('tab', { name: 'Content' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByTestId('knowledge-inspector-back'));
    expect(screen.getByTestId('knowledge-selected').textContent).toContain('Performance review');
    expect(screen.getByRole('tab', { name: 'Connections (3)' }).getAttribute('aria-selected')).toBe('true');
  });

  it('pans only enough to clear the available area', () => {
    const area = { left: 10, top: 10, right: 620, bottom: 700 };
    expect(knowledgeMapPanOffset({ left: 100, top: 100, right: 300, bottom: 230 }, area)).toEqual({ x: 0, y: 0 });
    expect(knowledgeMapPanOffset({ left: 500, top: 100, right: 700, bottom: 230 }, area)).toEqual({ x: -80, y: 0 });
    expect(knowledgeMapPanOffset({ left: -40, top: 720, right: 160, bottom: 850 }, area)).toEqual({ x: 50, y: -150 });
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
