import type { ChatListItem } from './groupChats';

export function projectEntries<T extends ChatListItem, M extends { id: string }>(chats: readonly T[], materials: readonly M[]) {
  const byMaterial = new Map(materials.map((material) => [material.id, { material, chats: [] as T[] }]));
  const conversations = chats.filter((chat) => {
    const document = chat.sourceMaterialId ? byMaterial.get(chat.sourceMaterialId) : undefined;
    if (!document) return true;
    document.chats.push(chat);
    return false;
  });
  return { documents: [...byMaterial.values()], conversations };
}
