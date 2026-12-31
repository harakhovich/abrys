import type { KnowledgeNote, KnowledgeNoteStatus, KnowledgeScope } from '@abrys/core';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../../session';
import { knowledgeSourceLocation } from '../../lib/knowledgeSourceLocation';
import { Button } from '../ui/button';
import { resolveFixtureKnowledgeSource } from './knowledgeMapFixture';
import { KnowledgeNotes, type KnowledgeNotesSourceOpenRequest } from './KnowledgeNotes';
import {
  fixtureKnowledgeNote,
  fixtureKnowledgeNoteScopeTitle,
  KNOWLEDGE_NOTES_FIXTURE_CARD_ID,
  KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID,
  type KnowledgeNotesFixtureScope,
} from './knowledgeNotesFixture';
import { notesReadingExample, type NotesReadingExample } from './knowledgeNotesReadingFixture';
import { knowledgeNotesScopeKey } from './knowledgeNotesView';

type FixtureRefreshOutcome = 'success' | 'failure';

type FixtureNoteState = Readonly<{
  note: KnowledgeNote;
  freshness: KnowledgeNoteStatus;
  staleSectionIds: readonly string[];
  refreshed: boolean;
}>;

function initialFixtureNoteState(scope: KnowledgeNotesFixtureScope): FixtureNoteState {
  if (scope.kind === 'project') {
    return {
      note: fixtureKnowledgeNote(scope, false),
      freshness: 'stale',
      staleSectionIds: ['sec-intervention'],
      refreshed: false,
    };
  }
  return {
    note: fixtureKnowledgeNote(scope, false),
    freshness: 'fresh',
    staleSectionIds: [],
    refreshed: false,
  };
}

function initialFixtureStates(): Readonly<Record<string, FixtureNoteState>> {
  const projectScope: KnowledgeNotesFixtureScope = { kind: 'project' };
  const cardScope: KnowledgeNotesFixtureScope = { kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID };
  return {
    [knowledgeNotesScopeKey(projectScope)]: initialFixtureNoteState(projectScope),
    [knowledgeNotesScopeKey(cardScope)]: initialFixtureNoteState(cardScope),
  };
}

/**
 * Development fixture only. This page holds its data in
 * memory. It writes no database rows and calls no core
 * operation or engine. Opening a source shows a fixture
 * source view and unmounts the reader. Return remounts
 * the reader and restores the saved section and scroll
 * position. Synthetic IDs have no stored records.
 */
export function KnowledgeNotesFixturePage() {
  const { t } = useSession();
  const [scope, setScope] = useState<KnowledgeNotesFixtureScope>(() => new URLSearchParams(location.search).get('scope') === 'card'
    ? { kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID } : { kind: 'project' });
  const [states, setStates] = useState<Readonly<Record<string, FixtureNoteState>>>(initialFixtureStates);
  const [refreshOutcome, setRefreshOutcome] = useState<FixtureRefreshOutcome>('success');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshErrorCode, setRefreshErrorCode] = useState<'unavailable' | null>(null);
  const [openedSource, setOpenedSource] = useState<KnowledgeNotesSourceOpenRequest | null>(null);
  const refreshTimeout = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimeout.current !== null) window.clearTimeout(refreshTimeout.current);
    };
  }, []);

  const query = new URLSearchParams(location.search);
  const variant = query.get('document');
  const example: NotesReadingExample | null = variant === 'interview' || variant === 'technical' ? variant : null;
  const current = states[knowledgeNotesScopeKey(scope)] ?? initialFixtureNoteState(scope);
  const fullDocument = example ? notesReadingExample(example, scope, current.refreshed) : current.note;
  const short = query.get('short') === '1';
  const displayed = short ? {
    ...fullDocument,
    sections: fullDocument.sections.slice(0, 1).map((section) => ({
      ...section,
      markdown: section.markdown.replace(' The tenure was corrected', '\n\nThe tenure was corrected'),
    })),
  } : fullDocument;
  const currentFreshness = query.get('state') === 'stale' && !current.refreshed ? 'stale'
    : example ? 'fresh' : current.freshness;
  const demoTitle = example === 'interview' ? scope.kind === 'card' ? 'Managing Underperformance' : 'Engineering Manager Interview Preparation'
    : example === 'technical' ? 'KV-cache memory planning' : null;


  function changeScope(nextScope: KnowledgeNotesFixtureScope) {
    setScope(nextScope);
    setRefreshErrorCode(null);
  }

  function refreshCurrentNote() {
    if (refreshing) return;
    const scopeAtStart = scope;
    const outcome = refreshOutcome;
    setRefreshing(true);
    setRefreshErrorCode(null);
    refreshTimeout.current = window.setTimeout(() => {
      refreshTimeout.current = null;
      setRefreshing(false);
      if (outcome === 'failure') {
        setRefreshErrorCode('unavailable');
        return;
      }
      setStates((previous) => {
        const key = knowledgeNotesScopeKey(scopeAtStart);
        const before = previous[key];
        if (!before) return previous;
        return {
          ...previous,
          [key]: {
            note: fixtureKnowledgeNote(scopeAtStart, true),
            freshness: 'fresh' as const,
            staleSectionIds: [],
            refreshed: true,
          },
        };
      });
    }, 25);
  }

  function resolveDemoSource(ref: KnowledgeNotesSourceOpenRequest['ref']) {
    const source = resolveFixtureKnowledgeSource(ref);
    if (!example || source.status !== 'available') return source;
    return { ...source, title: ref.kind === 'message' ? 'Interview rehearsal discussion' : 'Release planning checklist' };
  }

  if (openedSource) {
    const resolution = resolveDemoSource(openedSource.ref);
    const location = knowledgeSourceLocation(openedSource.projectId, openedSource.locator);
    const locationText =
      location.kind === 'message'
        ? `${location.to} ${location.params.chatId} ${location.search.threadId} ${location.search.messageId}`
        : `${location.to} ${location.params.projectId} ${location.params.materialId}`;
    const returnScope =
      openedSource.returnState.scope.kind === 'project'
        ? t('knowledgeNotes.fixture.project')
        : t('knowledgeNotes.fixture.card');
    return (
      <main className="knowledge-notes" data-testid="knowledge-notes-fixture-source-page">
        <h1>{t('knowledgeNotes.fixture.sourceTitle')}</h1>
        <p data-testid="knowledge-notes-fixture-opened-source">
          {t('knowledgeMap.fixture.openedSource', { kind: openedSource.locator.kind })}
        </p>
        {resolution.status === 'available' && resolution.text.length > 0 ? (
          <blockquote data-testid="knowledge-notes-fixture-source-text">{resolution.text}</blockquote>
        ) : null}
        <p data-testid="knowledge-notes-fixture-source-location">
          {t('knowledgeNotes.fixture.sourceLocation', { location: locationText })}
        </p>
        <p data-testid="knowledge-notes-fixture-return-state">
          {t('knowledgeNotes.fixture.returnState', {
            scope: returnScope,
            section: openedSource.returnState.sectionId ?? '',
            offset: openedSource.returnState.scrollOffset,
          })}
        </p>
        <Button variant="secondary" data-testid="knowledge-notes-fixture-return" onClick={() => setOpenedSource(null)}>
          {t('knowledgeNotes.fixture.return')}
        </Button>
      </main>
    );
  }

  return (
    <main className="project-knowledge-board knowledge-notes-demo" data-testid="knowledge-notes-fixture-page">
      {query.get('clean') !== '1' && <>
        <h1>{t('knowledgeNotes.fixture.title')}</h1>
        <p className="knowledge-notes-empty">{t('knowledgeNotes.fixture.note')}</p>
        <div className="knowledge-notes-header">
          <label>
            {t('knowledgeNotes.fixture.scope')}
            <select
              data-testid="knowledge-notes-fixture-scope"
              value={scope.kind === 'project' ? 'project' : `card:${scope.cardId}`}
              onChange={(event) => {
                changeScope(
                  event.target.value === 'project'
                    ? { kind: 'project' }
                    : { kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID },
                );
              }}
            >
              <option value="project">{t('knowledgeNotes.fixture.project')}</option>
              <option value={`card:${KNOWLEDGE_NOTES_FIXTURE_CARD_ID}`}>{t('knowledgeNotes.fixture.card')}</option>
            </select>
          </label>
          <label>
            {t('knowledgeNotes.fixture.refreshOutcome')}
            <select
              data-testid="knowledge-notes-fixture-refresh-outcome"
              value={refreshOutcome}
              onChange={(event) => {
                setRefreshOutcome(event.target.value === 'failure' ? 'failure' : 'success');
              }}
            >
              <option value="success">{t('knowledgeNotes.fixture.refreshSuccess')}</option>
              <option value="failure">{t('knowledgeNotes.fixture.refreshFailure')}</option>
            </select>
          </label>
        </div>
      </>}
      <KnowledgeNotes
        key={`${KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}:${knowledgeNotesScopeKey(scope)}`}
        projectId={KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID}
        scope={scope satisfies KnowledgeScope}
        note={displayed}
        freshness={currentFreshness}
        scopeTitle={demoTitle ?? fixtureKnowledgeNoteScopeTitle(scope) ?? (short ? 'Release handoff' : t('knowledgeNotes.fixture.title'))}
        projectTitle={example === 'interview' ? 'Engineering Manager Interview Preparation' : 'Release handoff'}
        returnLink={scope.kind === 'card' ? <a href="/knowledge-map-fixture"><span aria-hidden="true">←</span> {t('knowledgeNotes.backToMap')}</a> : undefined}
        refreshing={refreshing}
        refreshErrorCode={refreshErrorCode}
        onRefresh={refreshCurrentNote}
        resolveSource={resolveDemoSource}
        onOpenSource={setOpenedSource}
      />
    </main>
  );
}
