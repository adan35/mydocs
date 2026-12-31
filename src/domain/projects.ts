/**
 * A project is a folder with a document marked `mydocs: project`, which lists its tasks. There is
 * one such folder in every sprint the project has tasks in, and one in the backlog:
 *
 *     Doerwise / Dec 31 to Jan 6 / DeepDopple / Tasks.md
 *     Doerwise / Backlog         / DeepDopple / Tasks.md
 *
 * The folders only say where a task is kept. Which sprint it is in is the tag on its line, so
 * the board is right even when a file is moved by hand or a move could not be made.
 */
export const BACKLOG_FOLDER = 'Backlog';
export const PROJECT_FILE = 'Tasks.md';
export const PROJECT_STARTER = `---
mydocs: project
---

# Tasks
`;
/** Where documents shared by others arrive, in a folder for each person: `Shared/Adan/Plan.md`. */
export const SHARED_FOLDER = 'Shared';
/** What it was called until 2026-12-31. */
export const OLD_SHARED_FOLDER = 'Shared with me';
export const isShared = (path: string) =>
  path.split('/')[0]!.toLowerCase() === SHARED_FOLDER.toLowerCase();
