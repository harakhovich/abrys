import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeNote, KnowledgeSourceRef } from '@abrys/core';
import { translate } from '../../i18n';
import { resolveFixtureKnowledgeSource } from './knowledgeMapFixture';
import { KnowledgeNotes, type KnowledgeNotesSourceOpenRequest } from './KnowledgeNotes';
import { KnowledgeNotesFixturePage } from './KnowledgeNotesFixturePage';
import {
  fixtureKnowledgeNote,
  KNOWLEDGE_NOTES_FIXTURE_CARD_ID,
  KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID,
} from './knowledgeNotesFixture';
import { resetKnowledgeNotesViewState } from './knowledgeNotesViewState';

vi.mock('../../session', () => ({
  useSession: () => ({
    t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
    locale: 'en',
  }),
}));

afterEach(() => {
  cleanup();
  resetKnowledgeNotesViewState();
});

const projectScope = { kind: 'project' } as const;
const cardScope = { kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID } as const;
const projectNote = fixtureKnowledgeNote(projectScope, false);
const cardNote = fixtureKnowledgeNote(cardScope, false);

function renderCardNotes(overrides: Partial<Parameters<typeof KnowledgeNotes>[0]> = {}) {
  return render(
    <KnowledgeNotes
      projectId={KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}
      scope={cardScope}
      note={cardNote}
      freshness="fresh"
      scopeTitle="Performance review"
      resolveSource={resolveFixtureKnowledgeSource}
      {...overrides}
    />,
  );
}

describe('KnowledgeNotes reader', () => {
  it('uses the project name and navigates to nested Markdown headings', async () => {
    const user = userEvent.setup();
    const [first, ...others] = projectNote.sections;
    if (!first) throw new Error('Expected a project section.');
    render(<KnowledgeNotes projectId="sample-project" scope={projectScope} scopeTitle="Engineering Manager Interview"
      note={{ ...projectNote, sections: [{ ...first, markdown: first.markdown + '\n\n## Interview approach\n\n### Discuss evidence' }, ...others] }}
      freshness="fresh" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Engineering Manager Interview' })).toBeTruthy();
    const outline = screen.getByTestId('knowledge-notes-outline');
    await user.click(screen.getByRole('link', { name: 'Discuss evidence' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Discuss evidence', level: 4 }));
    expect(screen.getByRole('link', { name: 'Discuss evidence' }).getAttribute('aria-current')).toBe('location');
    await user.click(screen.getByTestId('knowledge-notes-outline-toggle'));
    expect(outline.hidden).toBe(true);
    expect(screen.queryByTestId('knowledge-notes-refresh')).toBeNull();
  });

  it('numbers repeated citations once and checks a source only when requested', async () => {
    const user = userEvent.setup();
    const section = cardNote.sections[0];
    const ref = section?.citations.correction;
    if (!section || !ref) throw new Error('Expected fixture evidence.');
    const loadSource = vi.fn(async () => ({ status: 'available' as const, title: 'Rehearsal chat', text: 'Example excerpt' }));
    renderCardNotes({ resolveSource: undefined, loadSource, note: { ...cardNote, sections: [section, {
      ...section, id: 'repeat', markdown: 'Repeated evidence [Again](#knowledge-source-again).', citations: { again: ref },
    }] } });
    const citations = screen.getAllByRole('button', { name: /^Source 1$/ });
    expect(citations).toHaveLength(3);
    expect(loadSource).not.toHaveBeenCalled();
    const first = citations[0];
    if (!first) throw new Error('Expected a citation.');
    await user.hover(first);
    expect(await screen.findByText('Example excerpt')).toBeTruthy();
    expect(loadSource).toHaveBeenCalledTimes(1);
  });

  it('renders the project scope with outline, freshness, formula, and section links', () => {
    render(
      <KnowledgeNotes
        projectId={KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}
        scope={projectScope}
        note={projectNote}
        freshness="stale"
        staleSectionIds={['sec-intervention']}
        resolveSource={resolveFixtureKnowledgeSource}
      />,
    );
    expect(screen.getByTestId('knowledge-notes-freshness').textContent).toContain('Needs refresh: 1 section');
    expect(screen.getByTestId('knowledge-notes-freshness').getAttribute('data-freshness')).toBe('stale');
    expect(screen.getByTestId('knowledge-notes-section-stale-sec-intervention')).toBeTruthy();
    expect(screen.getByTestId('knowledge-notes-outline-sec-incident-primary')).toBeTruthy();
    expect(screen.getByTestId('knowledge-notes-section-sec-intervention').textContent).toContain('The manager waited too long');
    expect(screen.getByTestId('knowledge-notes-section-sec-intervention').querySelector('a[href="#section-sec-incident-primary"]')).toBeTruthy();
  });

  it('renders the card scope with Markdown, formula, and code from the shared renderer', () => {
    renderCardNotes();
    expect(screen.getByRole('heading', { name: 'Performance review' })).toBeTruthy();
    expect(screen.getByTestId('knowledge-notes-freshness').textContent).toContain('Up to date');
    expect(screen.getByTestId('knowledge-notes-section-sec-performance-detail').textContent).toContain('const tenureMonths = 9;');
    expect(screen.getByTestId('knowledge-notes-section-sec-performance-detail').querySelector('[data-testid="katex"]')).toBeTruthy();
    expect(screen.getByTestId('knowledge-notes-section-sec-performance-detail').querySelector('.knowledge-notes-citation-mark')).toBeTruthy();
  });

  it('moves active section and focus from the outline with the keyboard', async () => {
    const user = userEvent.setup();
    renderCardNotes();
    await user.click(screen.getByTestId('knowledge-notes-outline-sec-performance-context'));
    expect(screen.getByTestId('knowledge-notes-outline-sec-performance-context').getAttribute('aria-current')).toBe('location');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('knowledge-notes-section-sec-performance-context');
  });

  it('follows a section anchor inside rendered Markdown', async () => {
    const user = userEvent.setup();
    renderCardNotes();
    const link = screen
      .getByTestId('knowledge-notes-section-sec-performance-context')
      .querySelector('a[href="#section-sec-performance-detail"]');
    expect(link).toBeTruthy();
    if (link) await user.click(link);
    expect(screen.getByTestId('knowledge-notes-outline-sec-performance-detail').getAttribute('aria-current')).toBe('location');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('knowledge-notes-section-sec-performance-detail');
  });

  it('opens a citation only for the section that contains the link', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeNotesSourceOpenRequest) => void>();
    renderCardNotes({ onOpenSource });
    const scroller = screen.getByTestId('knowledge-notes-reading');
    scroller.scrollTop = 42;
    const link = screen
      .getByTestId('knowledge-notes-section-sec-performance-context')
      .querySelector('.knowledge-notes-citation-mark');
    expect(link).toBeTruthy();
    if (link) await user.click(link);
    expect(onOpenSource).toHaveBeenCalledTimes(1);
    const request = onOpenSource.mock.calls[0]?.[0];
    expect(request?.ref).toMatchObject({ kind: 'message', chatId: 'chat-c', messageId: 'message-c-1' });
    expect(request?.locator).toMatchObject({ kind: 'message', chatId: 'chat-c', threadId: 'thread-c' });
    expect(request?.returnState).toMatchObject({
      projectId: KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID,
      scope: cardScope,
      sectionId: 'sec-performance-context',
      scrollOffset: 42,
    });
  });

  it('does not open a citation when the injected source check is unavailable', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeNotesSourceOpenRequest) => void>();
    const resolveSource = vi.fn<(ref: KnowledgeSourceRef) => { status: 'unavailable' }>(() => ({ status: 'unavailable' }));
    renderCardNotes({ resolveSource, onOpenSource });
    const link = screen
      .getByTestId('knowledge-notes-section-sec-performance-detail')
      .querySelector('.knowledge-notes-citation-mark');
    expect(link).toBeTruthy();
    if (link) await user.click(link);
    expect(resolveSource).toHaveBeenCalledWith(expect.objectContaining({ kind: 'message' }));
    expect(onOpenSource).not.toHaveBeenCalled();
  });

  it('does not open a citation whose key is missing in its own section', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeNotesSourceOpenRequest) => void>();
    const note: KnowledgeNote = {
      ...cardNote,
      sections: [
        {
          ...cardNote.sections[0]!,
          markdown: 'Missing key. [Missing](#knowledge-source-missing)',
          citations: {},
        },
      ],
    };
    renderCardNotes({ note, onOpenSource });
    const link = screen.getByTestId('knowledge-notes-section-sec-performance-detail').querySelector('.knowledge-notes-citation-mark');
    expect(link).toBeTruthy();
    if (link) await user.click(link);
    expect(onOpenSource).not.toHaveBeenCalled();
  });

  it('keeps the note visible during refresh and after a refresh failure', () => {
    const { rerender } = renderCardNotes({ refreshing: true });
    expect(screen.getByTestId('knowledge-notes-refreshing')).toBeTruthy();
    expect(screen.getByTestId('knowledge-notes-refresh').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('knowledge-notes-section-sec-performance-detail')).toBeTruthy();
    rerender(
      <KnowledgeNotes
        projectId={KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}
        scope={cardScope}
        note={cardNote}
        freshness="fresh"
        scopeTitle="Performance review"
        refreshErrorCode="unavailable"
        resolveSource={resolveFixtureKnowledgeSource}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Refresh failed. The previous notes are still shown.');
    expect(screen.getByTestId('knowledge-notes-section-sec-performance-detail').textContent).toContain('The tenure was corrected');
  });

  it('shows the missing state and calls refresh', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    render(
      <KnowledgeNotes
        projectId={KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}
        scope={projectScope}
        note={null}
        freshness="missing"
        onRefresh={onRefresh}
      />,
    );
    expect(screen.getByTestId('knowledge-notes-empty')).toBeTruthy();
    expect(screen.queryByTestId('knowledge-notes-outline')).toBeNull();
    await user.click(screen.getByTestId('knowledge-notes-refresh'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('restores the exact section, focus, and scroll position after a remount', async () => {
    const user = userEvent.setup();
    const onOpenSource = vi.fn<(request: KnowledgeNotesSourceOpenRequest) => void>();
    const element = (
      <KnowledgeNotes
        projectId={KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}
        scope={cardScope}
        note={cardNote}
        freshness="fresh"
        scopeTitle="Performance review"
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={onOpenSource}
      />
    );
    const first = render(element);
    screen.getByTestId('knowledge-notes-reading').scrollTop = 42;
    const link = screen
      .getByTestId('knowledge-notes-section-sec-performance-detail')
      .querySelector('.knowledge-notes-citation-mark');
    expect(link).toBeTruthy();
    if (link) await user.click(link);
    first.unmount();
    render(element);
    expect(screen.getByTestId('knowledge-notes-outline-sec-performance-detail').getAttribute('aria-current')).toBe('location');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('knowledge-notes-section-sec-performance-detail');
    expect(screen.getByTestId('knowledge-notes-reading').scrollTop).toBe(42);
  });
});

describe('KnowledgeNotesFixturePage', () => {
  it('switches scopes and refreshes with success', async () => {
    const user = userEvent.setup();
    render(<KnowledgeNotesFixturePage />);
    expect(screen.getByTestId('knowledge-notes-freshness').textContent).toContain('Needs refresh: 1 section');
    await user.click(screen.getByTestId('knowledge-notes-refresh'));
    await waitFor(() => expect(screen.getByTestId('knowledge-notes-freshness').textContent).toContain('Up to date'));
    expect(screen.getByTestId('knowledge-notes').textContent).toContain('Weekly check-ins were agreed');
    await user.selectOptions(screen.getByTestId('knowledge-notes-fixture-scope'), `card:${KNOWLEDGE_NOTES_FIXTURE_CARD_ID}`);
    expect(screen.getByRole('heading', { name: 'Performance review' })).toBeTruthy();
    expect(screen.getByTestId('knowledge-notes-section-sec-performance-detail')).toBeTruthy();
  });

  it('keeps the prior note after a fixture refresh failure', async () => {
    const user = userEvent.setup();
    render(<KnowledgeNotesFixturePage />);
    await user.selectOptions(screen.getByTestId('knowledge-notes-fixture-refresh-outcome'), 'failure');
    await user.click(screen.getByTestId('knowledge-notes-refresh'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByTestId('knowledge-notes-freshness').textContent).toContain('Needs refresh: 1 section');
    expect(screen.getByTestId('knowledge-notes').textContent).toContain('The tenure was corrected to about nine months.');
    expect(screen.getByTestId('knowledge-notes').textContent).not.toContain('Weekly check-ins were agreed');
  });
});
