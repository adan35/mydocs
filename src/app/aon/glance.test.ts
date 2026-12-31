import { expect, it } from 'vitest';
import { addDays } from '@/domain/repeat';
import { SPRINTS_FILE, SPRINTS_STARTER } from '@/domain/sprints';
import { isoDate } from '@/domain/templates';
import { MemoryProvider } from '@/storage/memory';
import { useApp } from '../app-store';
import { WorkspaceSession } from '../session';
import { Workspace } from '../workspace';
import { glance } from './glance';

const today = isoDate();

it('counts what is on the page, and nothing from a private folder', async () => {
  const provider = new MemoryProvider();
  const ws = await Workspace.open(await provider.open((await provider.create('Test')).id));
  const session = new WorkspaceSession(ws);
  useApp.setState({ provider, session });
  const doc = await ws.createFile(
    null,
    'Plan.md',
    `- [ ] A 📅 ${addDays(today, -1)}\n- [ ] B 📅 ${today} #sprint/1\n- [x] C\n${'word '.repeat(700)}`,
  );
  await ws.createFile(
    null,
    SPRINTS_FILE,
    `${SPRINTS_STARTER}| 1 | Week | ${addDays(today, -1)} | ${addDays(today, 5)} |  |\n`,
  );
  const folder = await ws.ensureFolder(null, 'Secret');
  await ws.createFile(folder.id, 'AON.md', '---\nprivate: true\n---\n');
  const secret = await ws.createFile(folder.id, 'S.md', `- [ ] Hide 📅 ${today}\n`);
  await session.ready;

  const facts = (route: Parameters<typeof glance>[0]) => glance(route).facts.map((f) => f.fact);
  expect(facts({ name: 'doc', id: doc.id }).slice(0, 2)).toEqual([
    '2 open tasks, 1 overdue',
    '3 min read',
  ]);
  expect(facts({ name: 'doc', id: secret.id })).toEqual([]);
  expect(facts({ name: 'home' }).slice(0, 2)).toEqual(['1 task overdue', '1 task due today']);
  expect(facts({ name: 'board' })).toEqual(['1 task left in Week']);
  expect(facts({ name: 'board', view: 'backlog' })).toEqual(['1 task without a sprint']);
});
