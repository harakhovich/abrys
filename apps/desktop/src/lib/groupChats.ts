export interface ChatListItem {
  id: string;
  title: string;
  pinned: boolean;
  lastActivityAt: string;
  projectId?: string | null;
  unreadCount?: number;
  sourceMaterialId?: string | null;
}

export type ChatGroupId = 'pinned' | 'today' | 'yesterday' | 'week' | 'older';

export function groupChats(chats: ChatListItem[], now = new Date()): Array<{ group: ChatGroupId; chats: ChatListItem[] }> {
  const start = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = start(now);
  const day = 86_400_000;
  const buckets: Record<ChatGroupId, ChatListItem[]> = { pinned: [], today: [], yesterday: [], week: [], older: [] };
  for (const chat of chats) {
    if (chat.pinned) {
      buckets.pinned.push(chat);
      continue;
    }
    const when = start(new Date(chat.lastActivityAt));
    if (when === today) buckets.today.push(chat);
    else if (when === today - day) buckets.yesterday.push(chat);
    else if (when >= today - 6 * day) buckets.week.push(chat);
    else buckets.older.push(chat);
  }
  return (['pinned', 'today', 'yesterday', 'week', 'older'] as const)
    .filter((group) => buckets[group].length > 0)
    .map((group) => ({ group, chats: buckets[group] }));
}
