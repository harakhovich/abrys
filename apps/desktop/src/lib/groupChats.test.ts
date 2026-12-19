import { describe, expect, it } from 'vitest';
import { groupChats } from './groupChats';

describe('groupChats', () => {
  const now = new Date('2026-04-10T15:00:00.000Z');
  it('splits pinned, today, yesterday, week, and older', () => {
    const groups = groupChats(
      [
        { id: 'p', title: 'Pinned', pinned: true, lastActivityAt: '2026-01-01T00:00:00.000Z' },
        { id: 't', title: 'Today', pinned: false, lastActivityAt: '2026-04-10T09:00:00.000Z' },
        { id: 'y', title: 'Yesterday', pinned: false, lastActivityAt: '2026-04-09T09:00:00.000Z' },
        { id: 'w', title: 'Week', pinned: false, lastActivityAt: '2026-04-06T09:00:00.000Z' },
        { id: 'o', title: 'Old', pinned: false, lastActivityAt: '2026-01-02T09:00:00.000Z' },
      ],
      now,
    );
    expect(groups.map((group) => group.group)).toEqual(['pinned', 'today', 'yesterday', 'week', 'older']);
  });
});
