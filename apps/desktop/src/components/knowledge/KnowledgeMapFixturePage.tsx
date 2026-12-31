import type { KnowledgeCard } from '@abrys/core';
import { useState } from 'react';
import { useSession } from '../../session';
import { ProjectSearch } from '../projects/ProjectSearch';
import { searchKnowledgeMap } from './knowledgeSearch';
import type { KnowledgeMapSelection } from './knowledgeMapSelection';
import { Button } from '../ui/button';
import {
  fixtureCardsForProject,
  fixtureConnectionsForProject,
  KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID,
  KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID,
  resolveFixtureKnowledgeSource,
  type KnowledgeMapFixtureProjectId,
} from './knowledgeMapFixture';
import { KnowledgeMap, type KnowledgeMapSourceOpenRequest } from './KnowledgeMap';
import { knowledgeSourceLocation } from '../../lib/knowledgeSourceLocation';

/**
 * Development fixture only. This page holds its data in memory.
 * It writes no database rows and calls no core operation.
 *
 * Opening a source shows a fixture source view and unmounts
 * the map. The map saves its return state before the view
 * opens. Return remounts the map and restores the saved
 * selection, view, viewport, and focus. The fixture never
 * navigates to a real chat or reader route. Synthetic IDs
 * have no stored records.
 */
export function KnowledgeMapFixturePage() {
  const { t } = useSession();
  const [projectId, setProjectId] = useState<KnowledgeMapFixtureProjectId>(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);
  const [interviewCards, setInterviewCards] = useState<readonly KnowledgeCard[]>(() =>
    fixtureCardsForProject(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID),
  );
  const [query, setQuery] = useState('');
  const [searchSelection, setSearchSelection] = useState<KnowledgeMapSelection | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [addedCount, setAddedCount] = useState(0);
  const [openedSource, setOpenedSource] = useState<KnowledgeMapSourceOpenRequest | null>(null);

  function addFixtureNode() {
    const parentId = selectedCardId && interviewCards.some((card) => card.id === selectedCardId)
      ? selectedCardId
      : 'performance';
    const nextCount = addedCount + 1;
    const card: KnowledgeCard = {
      id: `fixture-added-${nextCount}`,
      parentId,
      title: `Fixture follow-up ${nextCount}`,
      description: 'A fixture child added from the development route. It has no stored source.',
      aliases: [],
      discussions: [],
      revision: 1,
    };
    setAddedCount(nextCount);
    setInterviewCards((current) => [...current, card]);
  }

  if (openedSource) {
    const resolution = resolveFixtureKnowledgeSource(openedSource.ref);
    const location = knowledgeSourceLocation(openedSource.projectId, openedSource.locator);
    const returnSelection =
      openedSource.returnState.selection?.kind === 'card'
        ? openedSource.returnState.selection.cardId
        : openedSource.returnState.selection?.kind === 'connection'
          ? openedSource.returnState.selection.connectionId
          : t('knowledgeMap.overview');
    const locationText =
      location.kind === 'message'
        ? `${location.to} ${location.params.chatId} ${location.search.threadId} ${location.search.messageId}`
        : `${location.to} ${location.params.projectId} ${location.params.materialId}`;
    return (
      <main className="project-page" data-testid="knowledge-map-fixture-source-page">
        <h1>{t('knowledgeMap.fixture.sourceTitle')}</h1>
        <p data-testid="knowledge-map-fixture-opened-source">
          {t('knowledgeMap.fixture.openedSource', { kind: openedSource.locator.kind })}
        </p>
        {resolution.status === 'available' && resolution.text.length > 0 ? (
          <blockquote data-testid="knowledge-map-fixture-source-text">{resolution.text}</blockquote>
        ) : null}
        <p data-testid="knowledge-map-fixture-source-location">
          {t('knowledgeMap.fixture.sourceLocation', { location: locationText })}
        </p>
        <p data-testid="knowledge-map-fixture-return-state">
          {t('knowledgeMap.fixture.returnState', { selection: returnSelection })}
        </p>
        <Button variant="secondary" data-testid="knowledge-map-fixture-return" onClick={() => setOpenedSource(null)}>
          {t('knowledgeMap.fixture.return')}
        </Button>
      </main>
    );
  }

  const cards = projectId === KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID ? interviewCards : fixtureCardsForProject(projectId);
  const connections = fixtureConnectionsForProject(projectId);
  const search = searchKnowledgeMap(cards, connections, query);
  return (
    <main className="project-knowledge-board" data-testid="knowledge-map-fixture-page">
      <h1>{t('knowledgeMap.fixture.title')}</h1>
      <p className="knowledge-map-empty">{t('knowledgeMap.fixture.note')}</p>
      <div className="knowledge-board-project-bar">
        <label>
          {t('knowledgeMap.fixture.project')}
          <select
            data-testid="knowledge-map-fixture-project"
            value={projectId}
            onChange={(event) => {
              setProjectId(
                event.target.value === KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID
                  ? KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID
                  : KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID,
              );
              setSelectedCardId(null);
              setSearchSelection(null);
              setQuery('');
            }}
          >
            <option value={KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID}>{t('knowledgeMap.fixture.interview')}</option>
            <option value={KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID}>{t('knowledgeMap.fixture.empty')}</option>
          </select>
        </label>
        {projectId === KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID ? (
          <Button variant="secondary" data-testid="knowledge-map-fixture-add-node" onClick={addFixtureNode}>
            {t('knowledgeMap.fixture.addNode')}
          </Button>
        ) : null}
        <ProjectSearch key={projectId} query={query} onQuery={setQuery} results={search.results} onPick={setSearchSelection}
          placeholder={t('knowledgeMap.searchPlaceholder')} emptyMessage={t('knowledgeMap.noResults', { query: query.trim() })} />
      </div>
      <KnowledgeMap
        key={projectId}
        projectId={projectId}
        cards={cards}
        connections={connections}
        searchMatchIds={search.cardIds}
        searchSelection={searchSelection}
        onSelectCard={setSelectedCardId}
        resolveSource={resolveFixtureKnowledgeSource}
        onOpenSource={(request) => { setSearchSelection(null); setQuery(''); setOpenedSource(request); }}
      />
    </main>
  );
}
