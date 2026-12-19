import type { Discussion } from '@abrys/core';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { Button } from '../ui/button';

export interface DiscussionMarks {
  paper: HTMLElement;
  positions: readonly { group: Discussion[]; top: number }[];
}

export function BookDiscussionMarks({ scroller, content, marks, current, onOpen }: {
  scroller: RefObject<HTMLDivElement | null>;
  content: RefObject<HTMLDivElement | null>;
  marks: ReadonlyMap<number, DiscussionMarks>;
  current?: string | undefined;
  onOpen: (group: Discussion[]) => void;
}) {
  const { t } = useSession();
  const rail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = rail.current!;
    const scroll = scroller.current!;
    const groups = [...layer.querySelectorAll<HTMLElement>('[data-discussion-page]')].map((node) => ({
      node,
      paper: marks.get(Number(node.dataset.discussionPage))!.paper,
      buttons: [...node.querySelectorAll<HTMLButtonElement>('button')].map((button) => ({ button, top: button.offsetTop })),
    }));
    if (!groups.length) return;
    const sync = () => {
      const { top, height } = layer.getBoundingClientRect();
      const offsets = groups.map(({ paper }) => paper.getBoundingClientRect().top - top);
      groups.forEach(({ node, buttons }, index) => {
        const offset = offsets[index]!;
        node.style.transform = `translateY(${offset}px)`;
        for (const { button, top } of buttons) {
          button.tabIndex = top + offset >= 0 && top + offset < height ? 0 : -1;
        }
      });
    };
    const observer = new ResizeObserver(sync);
    observer.observe(content.current!);
    observer.observe(scroll);
    sync();
    scroll.addEventListener('scroll', sync, { passive: true });
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', sync);
    };
  }, [content, marks, scroller]);

  return (
    <div className="book-discussion-rail" ref={rail}>
      {[...marks].sort(([a], [b]) => a - b).map(([page, { positions }]) => (
        <div className="book-discussion-page" key={page} data-discussion-page={page}>
          {positions.map(({ group, top }) => (
            <Button
              key={group[0]!.id}
              size="action"
              variant="ghost"
              className="book-pin"
              data-testid="book-pin"
              style={{ top }}
              title={group.map((item) => item.title).join(' · ')}
              aria-label={group.length === 1 ? group[0]!.title : t('message.threads') + ' · ' + group.length}
              aria-current={group.some((item) => item.id === current) || undefined}
              onClick={() => onOpen(group)}
            >
              <AppIcon name="thread" size={16} />
              {group.length > 1 ? group.length : null}
            </Button>
          ))}
        </div>
      ))}
    </div>
  );
}
