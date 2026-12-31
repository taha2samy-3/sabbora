// Pure comment permission rules, shared by lib/comments.ts and testable without a server.

/** who may delete a whole thread: editors, or a commenter whose thread holds only their own messages */
export function canDeleteThread(
  actor: { id: string; editor: boolean },
  authorIds: (string | null)[],
): boolean {
  return actor.editor || (authorIds.length > 0 && authorIds.every((a) => a === actor.id));
}
