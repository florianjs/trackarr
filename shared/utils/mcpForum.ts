export interface ForumTopicEditInvocation {
  method: 'PATCH';
  params: { id: string };
  body: { title?: string; categoryId?: string };
  staffScope?: 'moderation.forum';
}

/** Keep a title edit at member level. Moving a topic is the distinct staff
 * operation allowed by the moderation scope. */
export function forumTopicEditInvocation(
  topicId: string,
  body: { title?: string; categoryId?: string },
  canModerate: boolean,
): ForumTopicEditInvocation {
  const { categoryId, ...rest } = body;
  return {
    method: 'PATCH',
    params: { id: topicId },
    body: { ...rest, ...(categoryId !== undefined && { categoryId }) },
    ...(categoryId !== undefined && canModerate ? { staffScope: 'moderation.forum' } : {}),
  };
}

/** Browser forms may edit categories created before later MCP input bounds.
 * Preserve the web API's accepted values while honouring an explicit null. */
export function forumCategoryUpdateValues(
  existing: { name: string; description: string | null; order: number },
  body: { name?: string; description?: string | null; order?: number },
) {
  return {
    name: body.name ?? existing.name,
    ...(body.description !== undefined && { description: body.description }),
    order: body.order ?? existing.order,
  };
}
