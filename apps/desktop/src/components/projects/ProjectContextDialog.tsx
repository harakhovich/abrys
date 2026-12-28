import { PROJECT_CONTEXT_MAX_LENGTH, type ProjectContext } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { loadProjectContext, projectContextStarter, saveProjectContext } from '../../app';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { Switch } from '../ui/Switch';

export function ProjectContextDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t, locale } = useSession();
  const queries = useQueryClient();
  const switchId = useId();
  const hintId = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [initial, setInitial] = useState<ProjectContext | null>(null);
  const [starter, setStarter] = useState<string | undefined>(undefined);
  const [text, setText] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['project-context', projectId],
    queryFn: () => loadProjectContext(projectId),
    retry: false,
    // Reopen must show the saved value, not a cached one from an earlier open.
    refetchOnMount: 'always',
  });

  // A new project starts from a clean draft even if this instance is reused.
  // ProjectPage also keys this dialog by projectId.
  useEffect(() => {
    setInitial(null);
    setStarter(undefined);
    setText('');
    setEnabled(false);
    setValidationError(null);
  }, [projectId]);

  const mutation = useMutation({
    mutationFn: () => {
      // A starter shown in an empty, disabled field is a draft only.
      // Do not store it when the user saves without enabling the field.
      const instructions = !enabled && initial?.instructions === '' && text === starter ? '' : text;
      return saveProjectContext(projectId, instructions, enabled);
    },
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['project-context', projectId] });
      await queries.invalidateQueries({ queryKey: ['project', projectId] });
      onClose();
    },
  });

  useEffect(() => {
    // Wait for a fresh fetch: cached data must not seed the draft, and the
    // effect must not run against another project's result.
    if (!query.data || initial || query.isFetching || query.data.projectId !== projectId) return;
    const starterText = projectContextStarter(locale);
    setInitial(query.data);
    setStarter(starterText);
    setText(query.data.instructions || starterText || '');
    setEnabled(query.data.enabled);
  }, [query.data, initial, locale, projectId, query.isFetching]);

  useEffect(() => {
    if (validationError) textRef.current?.focus();
  }, [validationError]);

  useEffect(() => {
    if (mutation.isError && !mutation.isPending) textRef.current?.focus();
  }, [mutation.isError, mutation.isPending]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    if (enabled && !text.trim()) {
      setValidationError(t('project.contextRequired'));
      return;
    }
    if (text.length > PROJECT_CONTEXT_MAX_LENGTH) {
      setValidationError(t('project.contextTooLong'));
      return;
    }
    setValidationError(null);
    mutation.mutate();
  }

  return (
    <Modal title={t('project.context')} onClose={onClose} busy={mutation.isPending}>
      {query.isError ? (
        <>
          <p role="alert">{t('error.generic')}</p>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={onClose}>{t('project.cancel')}</Button>
          </div>
        </>
      ) : !initial ? (
        // Data may have arrived but the draft effect has not run yet.
        // Show loading, never an error, until the draft is seeded.
        <p role="status">{t('project.loading')}</p>
      ) : (
        <form className="dialog-form" onSubmit={submit}>
          <Field label={t('project.contextText')} help={t('project.contextHelp')} error={validationError}>
            <textarea
              ref={textRef}
              className="project-context-textarea"
              autoFocus
              rows={8}
              data-testid="project-context-text"
              value={text}
              disabled={mutation.isPending}
              onChange={(event) => {
                setText(event.target.value);
                setValidationError(null);
              }}
            />
          </Field>
          <div className="ui-line">
            <label className="ui-line-text" htmlFor={switchId}>
              <span>{t('project.contextEnabled')}</span>
              <span className="muted" id={hintId}>{t('project.contextEnabledHint')}</span>
            </label>
            <Switch
              id={switchId}
              className="ui-line-trailing"
              aria-label={t('project.contextEnabled')}
              aria-describedby={hintId}
              checked={enabled}
              disabled={mutation.isPending}
              data-testid="project-context-enabled"
              onChange={(event) => {
                setEnabled(event.currentTarget.checked);
                setValidationError(null);
              }}
            />
          </div>
          {mutation.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
          <div className="dialog-actions">
            <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>{t('project.cancel')}</Button>
            <Button type="submit" data-testid="project-context-save" disabled={mutation.isPending}>{t('project.saveChanges')}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
