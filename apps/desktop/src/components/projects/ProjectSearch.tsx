import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useSession } from '../../session';
import type { IconName } from '../../platform/icons';
import { AppIcon } from '../AppIcon';
import { IconButton } from '../ui/IconButton';

export type ProjectSearchResult<Value> = Readonly<{
  id: string;
  icon: IconName;
  title: string;
  subtitle: string;
  value: Value;
}>;

function highlight(text: string, query: string) {
  const match = query.trim();
  if (!match) return text;
  const index = text.toLowerCase().indexOf(match.toLowerCase());
  if (index < 0) return text;
  const end = index + match.length;
  return <>{text.slice(0, index)}<mark>{text.slice(index, end)}</mark>{text.slice(end)}</>;
}

export function ProjectSearch<Value>({ query, onQuery, results, onPick, placeholder, emptyMessage }: Readonly<{
  query: string;
  onQuery: (query: string) => void;
  results: readonly ProjectSearchResult<Value>[];
  onPick: (value: Value) => void;
  placeholder: string;
  emptyMessage: string;
}>) {
  const { t } = useSession();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hasQuery = Boolean(query.trim());
  const showResults = expanded && resultsOpen && hasQuery;
  const selected = Math.min(active, Math.max(0, results.length - 1));

  function open() {
    setExpanded(true);
    setResultsOpen(true);
    input.current?.focus();
  }

  function close() {
    returnFocus.current = true;
    setResultsOpen(false);
    setExpanded(false);
  }

  useLayoutEffect(() => {
    if (expanded) input.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      button.current?.focus();
    }
  }, [expanded]);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' ||
        event.defaultPrevented || window.document.querySelector('dialog[open]')) return;
      event.preventDefault();
      open();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  useEffect(() => {
    if (showResults) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, showResults]);

  function pick(result: ProjectSearchResult<Value>) {
    onPick(result.value);
    setResultsOpen(false);
  }

  return <div className="project-search" data-expanded={expanded} onBlur={(event) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    if (expanded && !hasQuery) {
      if (query) onQuery('');
      close();
    } else setResultsOpen(false);
  }}>
    {!expanded ? <IconButton ref={button} icon="search" size="icon" iconSize={16} label={t('project.searchShortcut')}
      data-testid="knowledge-palette-toggle" aria-expanded={false} onClick={open} /> : <>
      <AppIcon name="search" size={16} className="project-search-icon" />
      <input ref={input} type="search" role="combobox" data-testid="knowledge-search"
        aria-label={placeholder} placeholder={placeholder} value={query} autoComplete="off"
        aria-autocomplete="list" aria-expanded={showResults} aria-controls={showResults ? id : undefined}
        aria-activedescendant={showResults && results.length ? `${id}-${selected}` : undefined}
        onFocus={() => setResultsOpen(true)} onClick={() => setResultsOpen(true)}
        onChange={(event) => {
          onQuery(event.target.value);
          setActive(0);
          setResultsOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setActive(0);
            if (query) onQuery('');
            else close();
          } else if (hasQuery && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            setResultsOpen(true);
            if (showResults && results.length) {
              setActive((selected + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length);
            }
          } else if (event.key === 'Enter' && showResults) {
            const result = results[selected];
            if (result) {
              event.preventDefault();
              pick(result);
            }
          }
        }} />
      {!hasQuery && <kbd aria-hidden="true">⌘K</kbd>}
      {showResults && <div className="project-search-results">
        <div ref={list} id={id} role="listbox" aria-label={placeholder}>
          {results.map((result, index) => <div key={result.id} id={`${id}-${index}`} role="option"
            aria-selected={selected === index} data-testid={result.id} className="project-search-result"
            onMouseDown={(event) => event.preventDefault()} onClick={() => pick(result)}>
            <AppIcon name={result.icon} size={16} />
            <strong>{highlight(result.title, query)}</strong>
            <span className="project-search-subtitle">{highlight(result.subtitle, query)}</span>
          </div>)}
        </div>
        {!results.length && <p role="status" data-testid="knowledge-map-no-results">{emptyMessage}</p>}
      </div>}
    </>}
  </div>;
}
