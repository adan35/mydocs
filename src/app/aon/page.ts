import { SPRINTS_FILE } from '@/domain/sprints';
import type { Route } from '../router';

export interface AonPage {
  /** What the user is looking at, told to AON with each question. */
  where: string;
  /** Questions that fit the page. One that ends in "…" is finished by the user. */
  ideas: string[];
}

const SPRINTS = `Tasks tagged #sprint/N belong to sprint N (…/doing is in progress, …/waiting is waiting). ${SPRINTS_FILE} lists the sprints with their dates. A task's project is the folder its Tasks.md is in.`;

const ANYWHERE = [
  'What should I do today?',
  'Find my notes about …',
  'Add a task: …',
  'Remind me tomorrow at 9:00 to …',
];

export const SELECTION_IDEAS = ['Explain this', 'Summarize this', 'Make a checklist note of this'];

/** The page the user is on, as AON sees it; null where a question has nothing to be about. */
export function aonPage(route: Route): AonPage | null {
  switch (route.name) {
    case 'home':
      return { where: 'Home', ideas: ANYWHERE };
    case 'doc':
      return {
        where: 'a document',
        ideas: ['Summarize this document', 'What is left to do here?', 'Find related documents'],
      };
    case 'board':
      return route.view === 'backlog'
        ? {
            where: `the Backlog: open tasks without a sprint. ${SPRINTS}`,
            ideas: ['What should go in the next sprint?', 'Which backlog tasks are overdue?'],
          }
        : {
            where: `the Board: the tasks of one sprint, by default the one running today. Say which sprint you answer about. ${SPRINTS}`,
            ideas: [
              'What should I do next in this sprint?',
              'Which sprint tasks are due soon?',
              'What is waiting, and on what?',
            ],
          };
    case 'tasks':
      return {
        where: 'the Tasks page: checklist items from all documents',
        ideas: ['What should I do first?', 'What is overdue?', 'Group my open tasks by topic'],
      };
    case 'calendar':
      return {
        where: 'the Calendar: tasks and reminders by day',
        ideas: ['What is due this week?', 'Plan my day from my tasks'],
      };
    case 'notes':
      return {
        where: 'the Notes page',
        ideas: ['What reminders do I have?', ...ANYWHERE.slice(1)],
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
        ideas: ['Find my notes about …', 'Summarize what I changed recently'],
      };
    default:
      return null;
  }
}
