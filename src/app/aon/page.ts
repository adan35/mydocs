import { SPRINTS_FILE } from '@/domain/sprints';
import type { Route } from '../router';

export interface AonPage {
  /** What the user is looking at, told to AON with each question. */
  where: string;
}

const SPRINTS = `Tasks tagged #sprint/N belong to sprint N (…/doing is in progress, …/waiting is waiting). ${SPRINTS_FILE} lists the sprints with their dates. A task's project is the folder its Tasks.md is in.`;

/** The page the user is on, as AON sees it; null where a question has nothing to be about. */
export function aonPage(route: Route): AonPage | null {
  switch (route.name) {
    case 'home':
      return { where: 'Home' };
    case 'doc':
      return {
        where: 'a document',
      };
    case 'board':
      return route.view === 'backlog'
        ? {
            where: `the Backlog: open tasks without a sprint. ${SPRINTS}`,
          }
        : {
            where: `the Board: the tasks of one sprint, by default the one running today. Say which sprint you answer about. ${SPRINTS}`,
          };
    case 'tasks':
      return {
        where: 'the Tasks page: checklist items from all documents',
      };
    case 'calendar':
      return {
        where: 'the Calendar: tasks and reminders by day',
      };
    case 'notes':
      return {
        where: 'the Notes page',
      };
    case 'folder':
    case 'table':
    case 'recent':
    case 'favorites':
    case 'tags':
    case 'graph':
    case 'search':
      return {
        where: `the ${route.name} page${
          route.name === 'search' && route.q
            ? `, searching for “${route.q}”`
            : route.name === 'tags' && route.tag
              ? ` of #${route.tag}`
              : ''
        }`,
      };
    default:
      return null;
  }
}
