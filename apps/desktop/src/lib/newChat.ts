import { ulid } from '@abrys/core';

/** A fresh route is a temporary conversation; it does not allocate database rows. */
export function newChatLocation(projectId?: string) {
  return {
    to: '/new/$draftId' as const,
    params: { draftId: ulid() },
    search: projectId ? { projectId } : {},
  };
}
