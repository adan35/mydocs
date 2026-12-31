import { stripComments } from '@/domain/markdown-scan';
import { currentSprint } from '@/domain/sprints';
import { addDays } from '@/domain/repeat';
import { countWords } from '@/domain/tasks';
import { isoDate } from '@/domain/templates';
import type { EntryId } from '@/domain/types';
import { session, ws } from '../app-store';
import { allTasks } from '../doc-edits';
import type { Route } from '../router';
import { seenSprints } from './jobs';
import { aonSees } from './memory';

export interface Fact {
  /** What is true now, counted on this device without any AI. */
  fact: string;
  /** What AON is asked when it is pressed. */
  ask: string;
}
export interface Glance {
  title: string;
  facts: Fact[];
}

/** The same as the document's details show. */
const WORDS_A_MINUTE = 230;
const MOST_RELATED = 12;
const DAY = 86_400_000;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (...facts: (Fact | false)[]) => facts.filter((f): f is Fact => !!f).slice(0, 3);

function docGlance(id: EntryId, today: string): Fact[] {
  const sees = aonSees();
  if (!sees(id)) return [];
  const { knowledge, files } = session();
  const { tree } = ws();
  const text = ws().allTexts().get(id) ?? files.get(id)?.text ?? '';
  const minutes = Math.round(countWords(stripComments(text)) / WORDS_A_MINUTE);
  const open = allTasks().filter((t) => t.docId === id && !t.done);
  const late = open.filter((t) => t.due && t.due < today).length;
  const related = knowledge.related(tree, id, MOST_RELATED).filter(sees).length;
  return list(
    !!open.length && {
      fact: `${count(open.length, 'open task')}${late ? `, ${late} overdue` : ''}`,
      ask: 'What is left to do here?',
    },
    minutes > 0 && { fact: `${minutes} min read`, ask: 'Summarize this document' },
    related > 0 && {
      fact:
        related === MOST_RELATED
          ? `${related}+ related documents`
          : count(related, 'related document'),
      ask: 'How do the related documents connect to this one?',
    },
  );
}

/** What stands out on the page the user is on. No facts means there is nothing to say. */
export function glance(route: Route, now = new Date()): Glance {
  const today = isoDate(now);
  if (route.name === 'doc') return { title: 'This document', facts: docGlance(route.id, today) };

  const sees = aonSees();
  const open = allTasks().filter((t) => !t.done && sees(t.docId));
  if (route.name === 'board') {
    const sprints = seenSprints();
    if (route.view === 'backlog') {
      // What a finished sprint left open is back in the backlog.
      const over = new Set(sprints.filter((s) => s.done).map((s) => s.id));
      const loose = open.filter((t) => !t.sprint || over.has(t.sprint)).length;
      return {
        title: 'Backlog',
        facts: list(
          loose > 0 && {
            fact: `${count(loose, 'task')} without a sprint`,
            ask: 'What should go in the next sprint?',
          },
        ),
      };
    }
    const sprint = currentSprint(
      sprints.filter((s) => !s.done),
      today,
    );
    const mine = open.filter((t) => sprint && t.sprint === sprint.id);
    const waiting = mine.filter((t) => t.state === 'waiting').length;
    const late = mine.filter((t) => t.due && t.due < today).length;
    return {
      title: 'Sprint running now',
      facts: list(
        mine.length > 0 && {
          fact: `${count(mine.length, 'task')} left in ${sprint!.name}`,
          ask: `What should I do next in ${sprint!.name}?`,
        },
        late > 0 && { fact: `${late} overdue`, ask: `Which tasks of ${sprint!.name} are overdue?` },
        waiting > 0 && { fact: `${waiting} waiting`, ask: 'What is waiting, and on what?' },
      ),
    };
  }

  const late = open.filter((t) => t.due && t.due < today).length;
  const due = open.filter((t) => t.due === today).length;
  const soon = open.filter((t) => t.due > today && t.due <= addDays(today, 7)).length;
  const changed = ws()
    .tree.liveFiles()
    .filter((e) => e.updatedAt > now.getTime() - DAY && sees(e.id)).length;
  return {
    title: 'Today',
    facts: list(
      late > 0 && {
        fact: `${count(late, 'task')} overdue`,
        ask: 'Which tasks are overdue, and what should I do first?',
      },
      due > 0 && { fact: `${count(due, 'task')} due today`, ask: 'What should I do today?' },
      soon > 0 && {
        fact: `${count(soon, 'task')} due in the next 7 days`,
        ask: 'Plan my week from my tasks',
      },
      changed > 0 && {
        fact: `${count(changed, 'document')} changed since yesterday`,
        ask: 'Summarize what I changed since yesterday',
      },
    ),
  };
}
