export interface ForumTopicEditInvocation {
  method: 'PATCH';
  params: { id: string };
  body: { title?: string; categoryId?: string };
  staffScope?: 'moderation.forum';
}

export function forumTopicEditInvocation(topicId: string, body: { title?: string; categoryId?: string }, canModerate: boolean): ForumTopicEditInvocation {
  return {
    method: 'PATCH', params: { id: topicId }, body,
    ...((canModerate || body.categoryId !== undefined) && { staffScope: 'moderation.forum' as const }),
  };
}

export function forumCategoryUpdateValues(existing: { name: string; description: string | null; order: number }, body: { name?: string; description?: string | null; order?: number }) {
  return { name: body.name ?? existing.name, ...(body.description !== undefined && { description: body.description }), order: body.order ?? existing.order };
}
