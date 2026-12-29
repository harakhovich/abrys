import type { KnowledgeCard } from '@abrys/core';
import { useState } from 'react';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import {
  fixtureCardsForProject,
  fixtureConnectionsForProject,
  KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID,
  KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID,
  type KnowledgeMapFixtureProjectId,
} from './knowledgeMapFixture';
import { KnowledgeMap } from './KnowledgeMap';

/**
 * Development fixture only. This page holds its data in memory.
 * It writes no database rows and calls no core operation.
 */
export function KnowledgeMapFixturePage() {
  const { t } = useSession();
  const [projectId, setProjectId] = useState<KnowledgeMapFixtureProjectId>(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);
  const [interviewCards, setInterviewCards] = useState<readonly KnowledgeCard[]>(() =>
    fixtureCardsForProject(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID),
  );
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [addedCount, setAddedCount] = useState(0);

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

  return (
    <main className="knowledge-map" data-testid="knowledge-map-fixture-page">
      <h1>{t('knowledgeMap.fixture.title')}</h1>
      <p className="knowledge-map-empty">{t('knowledgeMap.fixture.note')}</p>
      <div className="knowledge-map-toolbar">
        <label>
          {t('knowledgeMap.fixture.project')}
          <select
            data-testid="knowledge-map-fixture-project"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value as KnowledgeMapFixtureProjectId)}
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
      </div>
      <KnowledgeMap
        key={projectId}
        projectId={projectId}
        cards={projectId === KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID ? interviewCards : fixtureCardsForProject(projectId)}
        connections={fixtureConnectionsForProject(projectId)}
        onSelectCard={setSelectedCardId}
      />
    </main>
  );
}
