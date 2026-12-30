import { FolderKanban, Pencil, Plus, Trash2 } from 'lucide-react';
import { deleteTask, renameTask, type DocTask } from '@/app/doc-edits';
import { newProject, sameProject, setTaskProject } from '@/app/projects';
import type { MenuEntry } from '../components/Menu';

/** What the Board and Backlog show: every project, one of them, or the tasks that have none. */
export type ProjectFilter = { all: true } | { all: false; name: string };

/** Every project, none, and a new one. `current` is ticked; '' is none. */
export function projectItems(
  projects: string[],
  current: string | null,
  pick: (name: string) => void,
): MenuEntry[] {
  return [
    ...projects.map((name): MenuEntry => ({
      label: name,
      icon: <FolderKanban />,
      checked: current !== null && sameProject(current, name),
      onSelect: () => pick(name),
    })),
    { label: 'No project', checked: current === '', onSelect: () => pick('') },
    'separator',
    {
      label: 'New project…',
      icon: <Plus />,
      onSelect: () => void newProject().then((name) => name && pick(name)),
    },
  ];
}

/** What can be done with a task wherever it is listed. */
export const taskItems = (projects: string[], t: DocTask): MenuEntry[] => [
  {
    label: 'Project',
    icon: <FolderKanban />,
    submenu: projectItems(projects, t.project ?? '', (name) => void setTaskProject(t, name)),
  },
  { label: 'Edit…', icon: <Pencil />, onSelect: () => void renameTask(t) },
  { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => void deleteTask(t) },
];
