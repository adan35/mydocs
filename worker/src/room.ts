import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import {
  canWrite,
  isEmail,
  MAX_FILE,
  MAX_FILES,
  MAX_PERSON_BYTES,
  MAX_PERSON_UPLOADS,
  MAX_TOTAL_BYTES,
  MAX_TOTAL_UPLOADS,
  normEmail,
  resolveRole,
  type LinkRole,
  type Role,
  type ShareMeta,
} from './access';
import { randomToken } from './auth';
import {
  MAIL_GOT_PER_DAY,
  MAIL_PER_REQUEST,
  MAIL_SENT_PER_DAY,
  sendInvitation,
  mailbox,
} from './email';
import type { Env } from './env';
import {
  emptyState,
  mergeOps,
  replay,
  summarize,
  type Entry,
  type Op,
  type State,
} from './history';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
/** Close codes the app understands: 4401 sign-in needed, 4403 no access, 4000 permissions changed. */
const MAX_MESSAGE = 1_000_000;
const MAX_STATE = 1_800_000;
const COMPACT_EVERY = 50;
/** Recorded edits kept in full; older ones are folded into a per-character authorship snapshot. */
const MAX_ROWS = 3000;
/** Edits closer together than this by one person are one history entry. */
const MERGE_MS = 2000;

interface Conn {
  email: string | null;
  name: string;
  key: string | null;
  role: Role;
  clientIds: Set<number>;
}

const buf = (u: Uint8Array) =>
  u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * One shared document: its access list and its Yjs state. It speaks the y-websocket
 * protocol, so clients sync through the stock `y-websocket` provider. Only the Worker
 * reaches it, and the Worker has already verified the identity in the x-* headers.
 */
export class Room implements DurableObject {
  private doc = new Y.Doc();
  private awareness = new awarenessProtocol.Awareness(this.doc);
  private meta: ShareMeta | null = null;
  /** Files kept in R2 for this document, by the path the text uses for them. */
  private files: Record<string, { size: number; at: number }> = {};
  /** File writes run one at a time, so the byte counts can't race. */
  private fileQueue: Promise<unknown> = Promise.resolve();
  private conns = new Map<WebSocket, Conn>();
  private sinceCompact = 0;
  private rows = 0;
  private last: { id: number; at: number; email: string; delta: Op[] } | null = null;

  constructor(
    private ctx: DurableObjectState,
    private env: Env,
  ) {
    this.awareness.setLocalState(null);
    ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec(
        'CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB NOT NULL)',
      );
      sql.exec(
        'CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, delta TEXT NOT NULL)',
      );
      sql.exec('CREATE TABLE IF NOT EXISTS base (id INTEGER PRIMARY KEY, state TEXT NOT NULL)');
      this.rows = Number(sql.exec('SELECT COUNT(*) AS n FROM history').one().n);
      this.meta = (await ctx.storage.get<ShareMeta>('meta')) ?? null;
      this.files = (await ctx.storage.get<Room['files']>('files')) ?? {};
      for (const row of ctx.storage.sql.exec('SELECT data FROM updates ORDER BY id'))
        Y.applyUpdate(this.doc, new Uint8Array(row.data as ArrayBuffer));
    });
    // Every change a collaborator makes is recorded with who made it (see history.ts).
    this.doc.getText('text').observe((event, txn) => {
      const who = txn.origin as Conn | null;
      if (!who || typeof who !== 'object' || !('role' in who)) return;
      const delta: Op[] = [];
      for (const d of event.delta) {
        if (typeof d.insert === 'string') delta.push({ insert: d.insert });
        else if (d.delete) delta.push({ delete: d.delete });
        else if (d.retain) delta.push({ retain: d.retain });
      }
      this.record(who.email ?? 'unknown', who.name, delta);
    });
    this.doc.on('update', (update: Uint8Array) => {
      this.persist(update);
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      this.broadcast(encoding.toUint8Array(enc));
    });
    this.awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const conn = origin && typeof origin === 'object' ? (origin as Conn) : null;
        if (conn) {
          for (const id of added) conn.clientIds.add(id);
          for (const id of removed) conn.clientIds.delete(id);
        }
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_AWARENESS);
        encoding.writeVarUint8Array(
          enc,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, [
            ...added,
            ...updated,
            ...removed,
          ]),
        );
        this.broadcast(encoding.toUint8Array(enc));
      },
    );
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const email = req.headers.get('x-email') || null;
    const name = decodeURIComponent(req.headers.get('x-name') || '');
    const key = req.headers.get('x-key') || null;

    if (url.pathname === '/init' && req.method === 'POST') {
      if (this.meta || !email) return json({ error: 'Already exists' }, 409);
      const {
        name: title,
        text,
        file,
      } = (await req.json()) as { name: string; text: string; file: boolean };
      this.meta = {
        name: title,
        ownerEmail: normEmail(email),
        ownerName: name || email,
        linkRole: 'off',
        linkKey: randomToken(),
        members: {},
        ...(file ? { file } : {}),
        createdAt: Date.now(),
      };
      await this.ctx.storage.put('meta', this.meta);
      this.doc.getText('text').insert(0, text);
      if (text) this.record(this.meta.ownerEmail, this.meta.ownerName, [{ insert: text }]);
      this.compact();
      return json({ ok: true, linkKey: this.meta.linkKey });
    }

    const meta = this.meta;
    if (!meta) return json({ error: 'Not found' }, 404);
    const inTeams = await this.teamsOf(email);
    const role = resolveRole(meta, email, key, inTeams);

    if (url.pathname === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket')
        return json({ error: 'Expected WebSocket' }, 426);
      if (!role)
        return json(
          { error: email ? 'No access' : 'Sign in to open this document' },
          email ? 403 : 401,
        );
      return this.accept(email, name, key, role);
    }

    if (url.pathname === '/file') {
      const name = url.searchParams.get('name') ?? '';
      if (!role)
        return json(
          { error: email ? 'No access' : 'Sign in to open this document' },
          email ? 403 : 401,
        );
      if (req.method === 'GET') {
        const obj = Object.hasOwn(this.files, name)
          ? await this.env.FILES.get(this.fileKey(url, name))
          : null;
        if (!obj) return json({ error: 'Not found' }, 404);
        // Never shown by the browser itself: these are other people's files on the API's origin.
        return new Response(obj.body, {
          headers: {
            'content-type': 'application/octet-stream',
            'x-content-type-options': 'nosniff',
            'content-disposition': 'attachment',
            'cache-control': 'private, no-store',
          },
        });
      }
      if (meta.file ? role !== 'owner' : !canWrite(role))
        return json({ error: 'You cannot change this document.' }, 403);
      return this.putFile(url, name, await req.arrayBuffer());
    }

    if (url.pathname === '/history' && req.method === 'GET') {
      if (!role)
        return json(
          { error: email ? 'No access' : 'Sign in to open this document' },
          email ? 403 : 401,
        );
      const { base, entries } = this.loadHistory();
      // Only the owner sees collaborators' email addresses.
      return json(summarize(base, entries, role === 'owner'));
    }

    if (url.pathname === '/info' && req.method === 'GET') {
      if (!role)
        return json(
          { error: email ? 'No access' : 'Sign in to open this document' },
          email ? 403 : 401,
        );
      return json(await this.info(role, email, inTeams));
    }

    if (role !== 'owner') return json({ error: 'Only the owner can do that' }, 403);

    if (url.pathname === '/settings' && req.method === 'POST') {
      const b = (await req.json()) as {
        linkRole?: LinkRole;
        rotateKey?: boolean;
        name?: string;
        addMember?: { email: string; role: 'view' | 'edit' };
        addMembers?: { emails: string[]; role: 'view' | 'edit' };
        removeMember?: string;
        addTeam?: { id: string; role: 'view' | 'edit' };
        removeTeam?: string;
        folder?: string;
      };
      if (b.linkRole && ['off', 'view', 'edit'].includes(b.linkRole)) meta.linkRole = b.linkRole;
      if (b.rotateKey) meta.linkKey = randomToken();
      if (typeof b.name === 'string' && b.name.trim()) meta.name = b.name.trim().slice(0, 200);
      if (typeof b?.folder === 'string') {
        const folder = b.folder.slice(0, 500);
        // People invited with another folder are not told this one's name.
        if (folder !== meta.folder) meta.inFolder = [];
        meta.folder = folder;
      }
      if (b.addTeam) {
        const { id: team, role: as } = b.addTeam;
        if (!['view', 'edit'].includes(as)) return json({ error: 'Bad role' }, 400);
        const res = await this.user(meta.ownerEmail, '/teams/link', {
          team,
          id: this.shareId(url),
          name: meta.name,
          ownerName: meta.ownerName,
          role: as,
          folder: meta.folder,
        });
        if (!res.ok) return res;
        meta.teams = { ...meta.teams, [team]: as };
      }
      if (b.removeTeam) {
        const { [b.removeTeam]: _gone, ...rest } = meta.teams ?? {};
        meta.teams = rest;
        await this.user(meta.ownerEmail, '/teams/unlink', {
          team: b.removeTeam,
          id: this.shareId(url),
        });
      }
      if (b.addMember || b.addMembers) {
        const { emails, role: as } = b.addMembers ?? {
          emails: [b.addMember!.email],
          role: b.addMember!.role,
        };
        if (!Array.isArray(emails) || emails.length > 100)
          return json({ error: 'Invite up to 100 people at once.' }, 400);
        const people = [...new Set(emails.map((e) => normEmail(String(e))))];
        if (!people.every(isEmail)) return json({ error: 'That is not an email address.' }, 400);
        if (!['view', 'edit'].includes(as)) return json({ error: 'Bad role' }, 400);
        const add = people.filter((who) => who !== meta.ownerEmail);
        const fresh = add.filter((who) => !meta.members[who]);
        if (fresh.length && Object.keys(meta.members).length + fresh.length > 100)
          return json({ error: 'A document can be shared with up to 100 people.' }, 400);
        const id = this.shareId(url);
        const inFolder = new Set([...(meta.inFolder ?? []), ...(b.folder ? add : [])]);
        const listed = await Promise.all(
          add.map((who) =>
            this.inbox(who, 'add', {
              id,
              role: as,
              folder: inFolder.has(who) ? meta.folder : undefined,
            }).then(
              (r) => r.ok,
              () => false,
            ),
          ),
        );
        const full = add.filter((_, n) => !listed[n]);
        if (full.length) {
          await Promise.allSettled(fresh.map((who) => this.inbox(who, 'remove', { id })));
          return json(
            { error: `Could not add ${full.join(', ')}. They may have too many shared documents.` },
            400,
          );
        }
        for (const who of add) meta.members[who] = as;
        if (b.folder) meta.inFolder = [...new Set([...(meta.inFolder ?? []), ...add])];
      }
      if (b.removeMember) {
        const who = normEmail(b.removeMember);
        delete meta.members[who];
        meta.inFolder = meta.inFolder?.filter((w) => w !== who);
        await this.inbox(who, 'remove', { id: this.shareId(url) });
      }
      await this.ctx.storage.put('meta', meta);
      await this.reauthorize();
      return json(await this.info('owner', email));
    }

    if (url.pathname === '/email' && req.method === 'POST')
      return this.email(
        url,
        meta,
        email!,
        name,
        (await req.json().catch(() => null)) as { to?: unknown; folder?: unknown } | null,
      );

    // The owner changed a team this document is shared with.
    if (url.pathname === '/recheck' && req.method === 'POST') {
      await this.reauthorize();
      return json({ ok: true });
    }

    if (url.pathname === '/' && req.method === 'DELETE') {
      if (Object.keys(meta.teams ?? {}).length)
        await this.user(meta.ownerEmail, '/teams/unlink', { id: this.shareId(url) });
      for (const who of Object.keys(meta.members))
        await this.inbox(who, 'remove', { id: this.shareId(url) });
      await this.dropFiles(url);
      for (const ws of this.conns.keys()) ws.close(4403, 'Sharing stopped');
      this.conns.clear();
      await this.ctx.storage.deleteAll();
      return json({ ok: true });
    }
    return json({ error: 'Not found' }, 404);
  }

  private shareId(url: URL) {
    return url.searchParams.get('id') ?? '';
  }

  private fileKey = (url: URL, name: string) => `${this.shareId(url)}/${name}`;

  /** Runs after every earlier file change of this document has finished. */
  private queued<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.fileQueue.then(fn);
    this.fileQueue = run.catch(() => {});
    return run;
  }

  /** Counts bytes against the document's owner and the whole site; false when over a limit. */
  private async count(delta: number, upload = false): Promise<'ok' | 'person' | 'total'> {
    const add = async (who: string, d: number, limit: number, uploads: number) => {
      const res = await this.env.USER.get(this.env.USER.idFromName(who)).fetch(
        'https://user/files/add',
        {
          method: 'POST',
          body: JSON.stringify({ delta: d, limit, ...(upload ? { uploads } : {}) }),
        },
      );
      return ((await res.json()) as { ok: boolean }).ok;
    };
    const owner = this.meta!.ownerEmail;
    if (!(await add(owner, delta, MAX_PERSON_BYTES, MAX_PERSON_UPLOADS))) return 'person';
    if (await add('*files', delta, MAX_TOTAL_BYTES, MAX_TOTAL_UPLOADS)) return 'ok';
    await add(owner, -delta, MAX_PERSON_BYTES, 0);
    return 'total';
  }

  private putFile(url: URL, name: string, data: ArrayBuffer): Promise<Response> {
    return this.queued(async () => {
      if (!this.meta) return json({ error: 'Not found' }, 404);
      if (!name || name.length > 300) return json({ error: 'That file name is too long.' }, 400);
      if (data.byteLength > MAX_FILE)
        return json({ error: 'Shared files can be at most 10 MB.' }, 413);
      const old = Object.hasOwn(this.files, name) ? this.files[name] : undefined;
      if (!old && Object.keys(this.files).length >= MAX_FILES)
        return json({ error: `A document can share up to ${MAX_FILES} pictures.` }, 400);
      const delta = data.byteLength - (old?.size ?? 0);
      const room = await this.count(delta, true);
      if (room !== 'ok')
        return json(
          {
            error:
              room === 'person'
                ? 'The owner of this document has used their 100 MB, or this month’s uploads, for shared files.'
                : 'The space for shared files on this site is full for now.',
          },
          507,
        );
      try {
        await this.env.FILES.put(this.fileKey(url, name), data);
      } catch (err) {
        await this.count(-delta);
        throw err;
      }
      this.files = { ...this.files, [name]: { size: data.byteLength, at: Date.now() } };
      await this.ctx.storage.put('files', this.files);
      return json({ ok: true });
    });
  }

  /** Ends the share: deletes its files, and refuses any that are still arriving. */
  private dropFiles(url: URL): Promise<void> {
    return this.queued(async () => {
      const names = Object.keys(this.files);
      if (names.length) {
        await this.env.FILES.delete(names.map((n) => this.fileKey(url, n)));
        await this.count(-Object.values(this.files).reduce((sum, f) => sum + f.size, 0));
        this.files = {};
        await this.ctx.storage.put('files', this.files);
      }
      // Set here, so an upload waiting its turn finds the document gone.
      this.meta = null;
    });
  }

  private user(email: string, path: string, body: unknown) {
    return this.env.USER.get(this.env.USER.idFromName(email)).fetch(`https://user${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Emails people who already have access. Either everyone gets one or nobody does. */
  private async email(
    url: URL,
    meta: ShareMeta,
    fromEmail: string,
    fromName: string,
    b: { to?: unknown; folder?: unknown } | null,
  ): Promise<Response> {
    if (!this.env.RESEND_API_KEY) return json({ error: 'Email is not set up on this site.' }, 503);
    const to = [...new Set(Array.isArray(b?.to) ? b.to.map((t) => normEmail(String(t))) : [])];
    if (!to.length || to.length > MAIL_PER_REQUEST)
      return json({ error: `You can email up to ${MAIL_PER_REQUEST} people at once.` }, 400);
    const inTeams = await this.teamsOfAll(to);
    const roles = to.map((t) => resolveRole(meta, t, null, inTeams[t]));
    if (roles.some((r) => !r || r === 'owner'))
      return json({ error: 'You can only email people this document is shared with.' }, 403);

    const add = async (who: string, kind: 'sent' | 'got', n: number, limit: number) => {
      const res = await this.user(who, '/mail/add', { kind, n, limit });
      return ((await res.json()) as { ok: boolean }).ok;
    };
    if (!(await add(fromEmail, 'sent', to.length, MAIL_SENT_PER_DAY)))
      return json({ error: `MyDocs sends up to ${MAIL_SENT_PER_DAY} invites a day for you.` }, 429);
    const got = await Promise.all(to.map((t) => add(mailbox(t), 'got', 1, MAIL_GOT_PER_DAY)));
    const undo = () =>
      Promise.all([
        add(fromEmail, 'sent', -to.length, MAIL_SENT_PER_DAY),
        ...to.filter((_, i) => got[i]).map((t) => add(mailbox(t), 'got', -1, MAIL_GOT_PER_DAY)),
      ]);
    const full = to.filter((_, i) => !got[i]);
    if (full.length) {
      await undo();
      return json({ error: `${full.join(', ')} already got several invites today.` }, 429);
    }

    const app = this.env.APP_ORIGINS.split(',')[0]!.trim();
    const many = typeof b?.folder === 'string';
    const result = await sendInvitation(
      this.env,
      {
        fromName,
        fromEmail,
        name: many ? String(b.folder) : meta.name,
        many,
        file: !!meta.file && !many,
        app,
        link: many ? `${app}/#/shared` : `${app}/#/s/${this.shareId(url)}`,
      },
      to.map((email, n) => ({ email, role: roles[n] === 'edit' ? 'edit' : 'view' })),
    );
    if (result === 'sent') return json({ ok: true });
    if (result === 'refused') await undo();
    return json({ error: 'The email could not be sent.' }, 502);
  }

  private async inbox(
    email: string,
    op: 'add' | 'remove',
    extra: { id: string; role?: string; folder?: string },
  ) {
    return this.user(email, `/inbox/${op}`, {
      ...extra,
      name: this.meta?.name,
      ownerName: this.meta?.ownerName,
    });
  }

  /** The owner's teams each person is in. Asked every time, so leaving a team takes effect at once. */
  private async teamsOfAll(emails: string[]): Promise<Record<string, string[]>> {
    const m = this.meta;
    if (!m || !emails.length || !Object.keys(m.teams ?? {}).length) return {};
    const res = await this.user(m.ownerEmail, '/teams/of', { emails });
    if (!res.ok) throw new Error('Could not check teams');
    return res.json();
  }

  private async teamsOf(email: string | null): Promise<string[]> {
    return email ? ((await this.teamsOfAll([email]))[email] ?? []) : [];
  }

  /** The teams this document is shared with, leaving out ones that were deleted. */
  private async teams() {
    const m = this.meta!;
    if (!Object.keys(m.teams ?? {}).length) return [];
    const res = await this.user(m.ownerEmail, '/teams', {});
    const all: { id: string; name: string; members: string[] }[] = await res.json();
    return all
      .filter((t) => m.teams?.[t.id])
      .map((t) => ({ id: t.id, name: t.name, members: t.members, role: m.teams![t.id]! }));
  }

  private async info(role: Role, email: string | null, inTeams: string[] = []) {
    const m = this.meta!;
    // The folder's name was meant for the people invited, not for everyone with a link.
    const invited =
      role === 'owner' ||
      (!!email && !!m.inFolder?.includes(normEmail(email))) ||
      inTeams.some((id) => m.teams?.[id]);
    return {
      name: m.name,
      owner: { name: m.ownerName, email: m.ownerEmail },
      role,
      linkRole: m.linkRole,
      file: !!m.file,
      files: this.files,
      ...(m.folder && invited ? { folder: m.folder } : {}),
      ...(role === 'owner'
        ? {
            linkKey: m.linkKey,
            members: m.members,
            teams: await this.teams(),
            canEmail: !!this.env.RESEND_API_KEY,
          }
        : {}),
    };
  }

  private accept(email: string | null, name: string, key: string | null, role: Role): Response {
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    // Newer compatibility dates default to Blob, which can't be decoded synchronously.
    server.binaryType = 'arraybuffer';
    const conn: Conn = { email, name, key, role, clientIds: new Set() };
    this.conns.set(server, conn);
    server.addEventListener('message', (ev) => this.onMessage(server, conn, ev.data));
    const gone = () => this.onClose(server, conn);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);

    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, this.doc);
    server.send(encoding.toUint8Array(enc));
    const states = this.awareness.getStates();
    if (states.size) {
      const a = encoding.createEncoder();
      encoding.writeVarUint(a, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        a,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...states.keys()]),
      );
      server.send(encoding.toUint8Array(a));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private onMessage(ws: WebSocket, conn: Conn, data: string | ArrayBuffer) {
    if (typeof data === 'string' || data.byteLength > MAX_MESSAGE) {
      ws.close(1009, 'Message too large');
      return;
    }
    try {
      const dec = decoding.createDecoder(new Uint8Array(data));
      const type = decoding.readVarUint(dec);
      if (type === MSG_SYNC) {
        const step = decoding.readVarUint(dec);
        if (step === syncProtocol.messageYjsSyncStep1) {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, MSG_SYNC);
          syncProtocol.readSyncStep1(dec, enc, this.doc);
          ws.send(encoding.toUint8Array(enc));
        } else if (canWrite(conn.role)) {
          // The origin is the connection, so the persist step can tell a client's edit apart.
          Y.applyUpdate(this.doc, decoding.readVarUint8Array(dec), conn);
        }
        // Viewers' updates are dropped: reading is all a view link allows.
      } else if (type === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(
          this.awareness,
          decoding.readVarUint8Array(dec),
          conn,
        );
      }
    } catch (err) {
      console.error('bad message', err);
      ws.close(1007, 'Bad message');
    }
  }

  private onClose(ws: WebSocket, conn: Conn) {
    if (!this.conns.delete(ws)) return;
    awarenessProtocol.removeAwarenessStates(this.awareness, [...conn.clientIds], null);
    if (!this.conns.size) this.compact();
  }

  private broadcast(msg: Uint8Array) {
    for (const ws of this.conns.keys()) {
      try {
        ws.send(msg);
      } catch {
        /* closed sockets are removed by their close handler */
      }
    }
  }

  private record(email: string, name: string, delta: Op[], at = Date.now()) {
    if (!delta.length) return;
    const sql = this.ctx.storage.sql;
    const l = this.last;
    if (l && l.email === email && at - l.at <= MERGE_MS) {
      const merged = mergeOps(l.delta, delta);
      if (merged) {
        if (merged.length) {
          sql.exec(
            'UPDATE history SET at = ?, delta = ? WHERE id = ?',
            at,
            JSON.stringify(merged),
            l.id,
          );
          this.last = { ...l, at, delta: merged };
        } else {
          sql.exec('DELETE FROM history WHERE id = ?', l.id);
          this.rows--;
          this.last = null;
        }
        return;
      }
    }
    const id = Number(
      sql
        .exec(
          'INSERT INTO history (at, email, name, delta) VALUES (?, ?, ?, ?) RETURNING id',
          at,
          email,
          name,
          JSON.stringify(delta),
        )
        .one().id,
    );
    this.last = { id, at, email, delta };
    if (++this.rows > MAX_ROWS) this.fold();
  }

  private loadHistory(): { base: State; entries: Entry[] } {
    const sql = this.ctx.storage.sql;
    const b = [...sql.exec('SELECT state FROM base WHERE id = 1')][0];
    const base = b ? (JSON.parse(b.state as string) as State) : emptyState();
    const entries = [...sql.exec('SELECT at, email, name, delta FROM history ORDER BY id')].map(
      (r) => ({
        at: r.at as number,
        email: r.email as string,
        name: r.name as string,
        delta: JSON.parse(r.delta as string) as Op[],
      }),
    );
    return { base, entries };
  }

  /** Folds the oldest half of the recorded edits into the snapshot, keeping who wrote each character. */
  private fold() {
    try {
      const { base, entries } = this.loadHistory();
      const old = entries.slice(0, Math.floor(entries.length / 2));
      const upTo = Number(
        [
          ...this.ctx.storage.sql.exec(
            'SELECT id FROM history ORDER BY id LIMIT 1 OFFSET ?',
            old.length - 1,
          ),
        ][0]?.id,
      );
      const state = replay(base, old);
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO base (id, state) VALUES (1, ?)',
          JSON.stringify(state),
        );
        this.ctx.storage.sql.exec('DELETE FROM history WHERE id <= ?', upTo);
      });
      this.rows -= old.length;
      if (this.last && this.last.id <= upTo) this.last = null;
    } catch (err) {
      // History is a record, not the document: never let it break editing.
      console.error('history fold failed', err);
    }
  }

  private persist(update: Uint8Array) {
    if (!this.meta) return;
    this.ctx.storage.sql.exec('INSERT INTO updates (data) VALUES (?)', buf(update));
    if (++this.sinceCompact >= COMPACT_EVERY) this.compact();
  }

  private compact() {
    this.sinceCompact = 0;
    const state = Y.encodeStateAsUpdate(this.doc);
    if (state.byteLength > MAX_STATE) {
      for (const [ws, c] of this.conns) if (canWrite(c.role)) ws.close(1009, 'Document too large');
      return;
    }
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec('DELETE FROM updates');
      this.ctx.storage.sql.exec('INSERT INTO updates (data) VALUES (?)', buf(state));
    });
  }

  /** After the access list changed: close connections that lost access or changed role. */
  private async reauthorize() {
    const emails = [...new Set([...this.conns.values()].flatMap((c) => c.email ?? []))];
    // Unknown: whoever has access only through a team reconnects, and is asked about then.
    const teams = await this.teamsOfAll(emails).catch(() => null);
    for (const [ws, c] of this.conns) {
      // Connected while the teams were looked up, so just checked.
      if (c.email && !emails.includes(c.email)) continue;
      const inTeams = c.email ? teams?.[c.email] : undefined;
      const role = this.meta ? resolveRole(this.meta, c.email, c.key, inTeams) : null;
      if (role === c.role) continue;
      c.role = role ?? 'view';
      if (!teams) ws.close(1011, 'Check access again');
      else if (!role) ws.close(4403, 'Access removed');
      else ws.close(4000, 'Permissions changed');
    }
  }
}
