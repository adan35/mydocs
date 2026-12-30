import {
  isEmail,
  MAX_TEAM_MEMBERS,
  MAX_TEAM_SHARES,
  MAX_TEAMS,
  monthKey,
  nextMonthStart,
  normEmail,
  settle,
  tryReserve,
} from './access';

interface InboxItem {
  name: string;
  ownerName: string;
  role: string;
  at: number;
  folder?: string;
}

/** A group of people its owner shares with. Documents point to it, so a change applies to all. */
interface Team {
  name: string;
  members: string[];
  /** Documents shared with the team, by share id. */
  shares: Record<string, InboxItem>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Per-user state, keyed by email: documents shared with them, their teams and their AI token usage. */
export class UserState implements DurableObject {
  constructor(private ctx: DurableObjectState) {}

  /** One key a team: all of them together could outgrow the 2 MB a stored value may have. */
  private async teams(): Promise<Record<string, Team>> {
    const rows = await this.ctx.storage.list<Team>({ prefix: 'team:' });
    return Object.fromEntries([...rows].map(([k, t]) => [k.slice('team:'.length), t]));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const s = this.ctx.storage;
    const b = req.method === 'POST' ? ((await req.json()) as Record<string, unknown>) : {};

    switch (url.pathname) {
      case '/inbox/add': {
        const inbox = (await s.get<Record<string, InboxItem>>('inbox')) ?? {};
        if (Object.keys(inbox).length >= 500 && !inbox[String(b.id)])
          return json({ error: 'Inbox full' }, 400);
        inbox[String(b.id)] = {
          name: String(b.name ?? ''),
          ownerName: String(b.ownerName ?? ''),
          role: String(b.role ?? 'view'),
          at: Date.now(),
          ...(b.folder ? { folder: String(b.folder) } : {}),
        };
        await s.put('inbox', inbox);
        return json({ ok: true });
      }
      case '/inbox/remove': {
        const inbox = (await s.get<Record<string, InboxItem>>('inbox')) ?? {};
        delete inbox[String(b.id)];
        await s.put('inbox', inbox);
        return json({ ok: true });
      }
      case '/inbox': {
        const inbox = (await s.get<Record<string, InboxItem>>('inbox')) ?? {};
        return json(
          Object.entries(inbox)
            .map(([id, v]) => ({ id, ...v }))
            .sort((a, c) => c.at - a.at),
        );
      }
      // Teams this person owns. Nothing but storage is awaited between reading and writing one.
      case '/teams': {
        const teams = await this.teams();
        return json(
          Object.entries(teams)
            .map(([id, t]) => ({
              id,
              name: t.name,
              members: t.members,
              documents: Object.keys(t.shares).length,
            }))
            .sort((a, c) => a.name.localeCompare(c.name)),
        );
      }
      case '/teams/save': {
        const teams = await this.teams();
        const id = String(b.id);
        const old = Object.hasOwn(teams, id) ? teams[id] : undefined;
        if (!old && !b.isNew) return json({ error: 'This team no longer exists.' }, 404);
        if (!old && Object.keys(teams).length >= MAX_TEAMS)
          return json({ error: `You can have up to ${MAX_TEAMS} teams.` }, 400);
        const name = String(b.name ?? '')
          .trim()
          .slice(0, 80);
        if (!name) return json({ error: 'Give the team a name.' }, 400);
        const list = Array.isArray(b.members) ? b.members.map((m) => normEmail(String(m))) : [];
        const members = [...new Set(list)].filter((m) => m !== b.owner);
        const wrong = members.find((m) => !isEmail(m));
        if (wrong) return json({ error: `${wrong} is not an email address.` }, 400);
        if (members.length > MAX_TEAM_MEMBERS)
          return json({ error: `A team can have up to ${MAX_TEAM_MEMBERS} people.` }, 400);
        const team: Team = { name, members, shares: old?.shares ?? {} };
        await s.put(`team:${id}`, team);
        return json({
          id,
          name,
          members,
          shares: Object.keys(team.shares),
        });
      }
      case '/teams/delete': {
        const key = `team:${String(b.id)}`;
        const old = await s.get<Team>(key);
        await s.delete(key);
        return json({ shares: Object.keys(old?.shares ?? {}) });
      }
      case '/teams/link': {
        const key = `team:${String(b.team)}`;
        const team = await s.get<Team>(key);
        if (!team) return json({ error: 'This team no longer exists.' }, 404);
        const share = String(b.id);
        if (!team.shares[share] && Object.keys(team.shares).length >= MAX_TEAM_SHARES)
          return json(
            { error: `A team can have up to ${MAX_TEAM_SHARES} documents shared with it.` },
            400,
          );
        team.shares[share] = {
          name: String(b.name ?? ''),
          ownerName: String(b.ownerName ?? ''),
          role: String(b.role ?? 'view'),
          at: team.shares[share]?.at ?? Date.now(),
          ...(b.folder ? { folder: String(b.folder) } : {}),
        };
        await s.put(key, team);
        return json({ ok: true });
      }
      // Without `team`, the document stopped being shared with anyone.
      case '/teams/unlink': {
        const teams = await this.teams();
        for (const [id, t] of Object.entries(teams)) {
          if ((b.team && b.team !== id) || !t.shares[String(b.id)]) continue;
          delete t.shares[String(b.id)];
          await s.put(`team:${id}`, t);
        }
        return json({ ok: true });
      }
      /** Which teams each of these people is in: the one place that decides team access. */
      case '/teams/of': {
        const teams = await this.teams();
        const emails = b.emails as string[];
        return json(
          Object.fromEntries(
            emails.map((e) => [
              e,
              Object.keys(teams).filter((id) => teams[id]!.members.includes(normEmail(e))),
            ]),
          ),
        );
      }
      case '/teams/shared': {
        const teams = await this.teams();
        return json(
          Object.values(teams)
            .filter((t) => t.members.includes(String(b.email)))
            .flatMap((t) => Object.entries(t.shares).map(([id, v]) => ({ id, ...v }))),
        );
      }
      // People whose teams this person is in, to list what those teams were given.
      case '/teams/owners': {
        return json((await s.get<string[]>('teamOwners')) ?? []);
      }
      case '/teams/joined': {
        const owners = (await s.get<string[]>('teamOwners')) ?? [];
        const owner = String(b.owner);
        if (!owners.includes(owner)) {
          // shortcut: never cleared when they leave the team, add a leave call if anyone nears 200
          if (owners.length >= 200) return json({ error: 'In too many teams' }, 400);
          await s.put('teamOwners', [...owners, owner]);
        }
        return json({ ok: true });
      }
      // Bytes and monthly uploads of shared files, per owner and (under a name no email can have) in total.
      case '/files/add': {
        const used = (await s.get<number>('files')) ?? 0;
        const next = Math.max(0, used + Number(b.delta));
        const uploads = `uploads:${monthKey()}`;
        const done = (await s.get<number>(uploads)) ?? 0;
        const ok =
          (Number(b.delta) <= 0 || next <= Number(b.limit)) &&
          (!b.uploads || done < Number(b.uploads));
        if (ok) await s.put('files', next);
        if (ok && b.uploads) await s.put(uploads, done + 1);
        return json({ ok });
      }
      // Invite emails today: the ones this person sent, or the ones this address got.
      case '/mail/add': {
        const key = b.kind === 'got' ? 'mailGot' : 'mailSent';
        const day = new Date().toISOString().slice(0, 10);
        const old = await s.get<{ day: string; n: number }>(key);
        const n = (old?.day === day ? old.n : 0) + Number(b.n);
        const ok = n <= Number(b.limit);
        if (ok) await s.put(key, { day, n: Math.max(0, n) });
        return json({ ok });
      }
      case '/ai/usage': {
        const used = (await s.get<number>(`ai:${monthKey()}`)) ?? 0;
        return json({ used, resetsAt: nextMonthStart() });
      }
      // The DO handles one request at a time, so reserve and settle can't race.
      case '/ai/reserve': {
        const key = `ai:${monthKey()}`;
        const used = (await s.get<number>(key)) ?? 0;
        const r = tryReserve(used, Number(b.limit), Number(b.want));
        if (r.ok) await s.put(key, r.used);
        return json({ ok: r.ok, used: r.used, key });
      }
      case '/ai/settle': {
        const key = String(b.key);
        const used = (await s.get<number>(key)) ?? 0;
        const next = settle(used, Number(b.reserved), Number(b.actual));
        await s.put(key, next);
        return json({ used: next });
      }
    }
    return json({ error: 'Not found' }, 404);
  }
}
