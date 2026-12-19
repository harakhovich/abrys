import { applyMapExtract, complete, ensureSeedMap, listConcepts, listMaps, setConceptVerification } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ctx } from '../app';
import { useSession } from '../session';
import { Button } from './ui/button';

export function MapPage() {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const [skipped, setSkipped] = useState(false);
  const maps = useQuery({
    queryKey: ['maps'],
    queryFn: async () => {
      await ensureSeedMap(ctx);
      return listMaps(ctx);
    },
  });
  const concepts = useQuery({
    queryKey: ['concepts', (maps.data ?? []).map((map) => map.id).join(',')],
    enabled: Boolean(maps.data?.length),
    queryFn: async () => {
      const rows = [];
      for (const map of maps.data ?? []) {
        const items = await listConcepts(ctx, map.id);
        rows.push(...items.map((item) => ({ ...item, mapTitle: map.title })));
      }
      return rows;
    },
  });

  async function extract(raw?: string) {
    setSkipped(false);
    let body = raw;
    if (!body) {
      const resolved = await ctx.providers.resolve('fast');
      const result = await complete(resolved.provider, {
        model: resolved.model,
        messages: [{ role: 'user', content: 'Extract concepts from the lesson.' }],
        metadata: { task: 'map_extract' },
      });
      body = result.text;
    }
    const applied = await applyMapExtract(ctx, { raw: body });
    setSkipped(applied.skipped);
    await queryClient.invalidateQueries({ queryKey: ['maps'] });
    await queryClient.invalidateQueries({ queryKey: ['concepts'] });
  }

  return (
    <main className="settings" data-testid="map-page">
      <div className="card" style={{ width: 'min(720px, 100%)' }}>
        <h1>{t('map.title')}</h1>
        <div className="row">
          <Button data-testid="extract-concepts" onClick={() => void extract()}>
            {t('map.extract')}
          </Button>
          <Button variant="secondary" data-testid="extract-bad" onClick={() => void extract('{')}>
            {t('map.skipped')}
          </Button>
        </div>
        {skipped ? <p data-testid="map-skipped">{t('map.skipped')}</p> : null}
        <ul className="map-list">
          {(concepts.data ?? []).map((concept) => {
            const label = (JSON.parse(concept.label_json) as { en?: string }).en ?? concept.slug;
            return (
              <li key={concept.id} data-testid="concept-node" data-verification={concept.verification}>
                <strong>{label}</strong>
                <span className="muted">{concept.verification === 'unverified' ? t('map.unverified') : concept.verification}</span>
                {concept.verification === 'unverified' ? (
                  <>
                    <Button data-testid="confirm-concept" variant="secondary" onClick={() => void setConceptVerification(ctx, concept.id, 'verified').then(() => queryClient.invalidateQueries({ queryKey: ['concepts'] }))}>
                      {t('map.confirm')}
                    </Button>
                    <Button variant="secondary" onClick={() => void setConceptVerification(ctx, concept.id, 'rejected').then(() => queryClient.invalidateQueries({ queryKey: ['concepts'] }))}>
                      {t('map.reject')}
                    </Button>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </main>
  );
}
