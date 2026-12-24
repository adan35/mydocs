import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../../functions/api/vexa/[[path]]';
import { useAiSettings } from '../ai';
import { shouldCut, SPEECH_LEVEL } from './listen';
import { clock, resumeMeeting, suspendMeeting, useMeeting } from './meeting';
import { notesPrompt, parts, transcriptMarkdown } from './notes';
import { speechKey, useMeetingSettings } from './settings';
import { findCallLink, readCall, toLines } from './vexa';

describe('findCallLink', () => {
  it.each([
    ['https://meet.google.com/abc-defg-hij?authuser=0', 'google_meet', 'abc-defg-hij'],
    ['https://us02web.zoom.us/j/81234567890?pwd=x.1', 'zoom', '81234567890'],
    ['https://zoom.us/wc/join/81234567890', 'zoom', '81234567890'],
    ['https://teams.live.com/meet/9397421056486?p=abc', 'teams', '9397421056486'],
    ['https://teams.microsoft.com/meet/397421056486982?p=abc', 'teams', '397421056486982'],
    [
      'https://teams.microsoft.com/l/meetup-join/19%3ameeting_AbC%40thread.v2/0?context=%7b%7d',
      'teams',
      '19:meeting_AbC@thread.v2',
    ],
  ])('reads %s', (url, platform, native) => {
    expect(findCallLink(url)).toMatchObject({ platform, native });
  });

  it('finds the link inside an invitation', () => {
    const text =
      'Join: <https://teams.microsoft.com/meet/397421056486982?p=abc>\nHelp https://aka.ms/JoinTeamsMeeting';
    expect(findCallLink(text)?.url).toBe('https://teams.microsoft.com/meet/397421056486982?p=abc');
    expect(findCallLink('see (https://meet.google.com/abc-defg-hij).')?.native).toBe(
      'abc-defg-hij',
    );
  });

  it('refuses other sites and look-alikes', () => {
    for (const url of [
      'https://example.com/j/81234567890',
      'https://evilzoom.us/j/81234567890',
      'https://meet.google.com.evil.com/abc-defg-hij',
      'http://meet.google.com/abc-defg-hij',
      'https://meet.google.com/landing',
    ])
      expect(findCallLink(url)).toBeNull();
  });
});

describe('transcript', () => {
  it('uses settled text while the call runs and everything once it ended', () => {
    const segments = [
      { speaker: 'Jane', text: 'second', start: 9.6, completed: true },
      { speaker: '', text: ' first ', start: 1.2 },
      { speaker: 'Jane', text: 'guess', start: 12, completed: false },
      { speaker: 'Jane', text: ' ', start: 13 },
    ];
    expect(toLines(segments, false)).toEqual([
      { at: 1, speaker: 'Someone', text: 'first' },
      { at: 10, speaker: 'Jane', text: 'second' },
    ]);
    expect(toLines(segments, true)).toHaveLength(3);
  });

  it('joins turns and keeps spoken Markdown harmless', () => {
    const md = transcriptMarkdown([
      { at: 5, speaker: 'Jane', text: 'See [[Secret]]' },
      { at: 7, speaker: 'Jane', text: '<img src=x>\n# not a heading' },
      { at: 3700, speaker: 'Me', text: 'Ok' },
    ]);
    expect(md).toBe(
      '**00:05 · Jane:** See \\[\\[Secret\\]\\] \\<img src=x> # not a heading\n\n**1:01:40 · Me:** Ok',
    );
  });

  it('splits a long call without losing a turn', () => {
    const lines = Array.from({ length: 50 }, (_, i) => ({
      at: i,
      speaker: i % 2 ? 'A' : 'B',
      text: `line ${i} ${'x'.repeat(80)}`,
    }));
    const split = parts(lines, 1000);
    expect(split.length).toBeGreaterThan(1);
    expect(split.every((p) => p.length <= 1000)).toBe(true);
    expect(split.join('')).toBe(parts(lines)[0]);
    expect(parts([])).toEqual([]);
  });
});

it('asks for a section about the user only when it knows the name', () => {
  expect(notesPrompt('Adan')).toContain('## For Adan');
  expect(notesPrompt('')).not.toContain('## For');
});

it('cuts a clip at a pause, or before it gets too long', () => {
  const loud = SPEECH_LEVEL * 5;
  expect(shouldCut(10_000, 0)).toBe(false);
  expect(shouldCut(16_000, loud)).toBe(false);
  expect(shouldCut(16_000, 0)).toBe(true);
  expect(shouldCut(30_000, loud)).toBe(true);
  expect(clock(59.9)).toBe('00:59');
});

it('picks the speech key: typed first, then OpenAI or Groq saved under AI', () => {
  useAiSettings.setState({ provider: 'anthropic', key: 'sk-ant-1', saved: {} });
  useMeetingSettings.setState({ speechKey: '' });
  expect(speechKey()).toBeNull();
  useAiSettings.setState({ saved: { groq: { key: 'gsk_1', model: '' } } });
  expect(speechKey()).toEqual({ provider: 'groq', key: 'gsk_1' });
  useMeetingSettings.setState({ speechKey: 'sk-2' });
  expect(speechKey()).toEqual({ provider: 'openai', key: 'sk-2' });
});

it('reads a call by its link when the id is unknown to Vexa', async () => {
  const seen: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    seen.push(url);
    return url.includes('by-id')
      ? Response.json({ detail: 'Not found' }, { status: 404 })
      : Response.json({ status: 'completed', segments: [{ text: 'hi', completed: false }] });
  });
  const call = await readCall('k', { id: '7', platform: 'zoom', native: '81234567890' });
  vi.unstubAllGlobals();
  expect(seen).toEqual(['/api/vexa/transcripts/by-id/7', '/api/vexa/transcripts/zoom/81234567890']);
  expect(call).toMatchObject({ ended: true, lines: [{ text: 'hi', speaker: 'Someone' }] });
});

it('brings back a call that was cut off, and leaving again keeps it saved', () => {
  const record = {
    kind: 'listen',
    title: 'Sync',
    me: '',
    startedAt: 1,
    lines: [{ at: 1, speaker: 'Me', text: 'hi' }],
  };
  localStorage.setItem('mydoc:meeting', JSON.stringify(record));
  resumeMeeting();
  expect(useMeeting.getState()).toMatchObject({ phase: 'stuck', record: { title: 'Sync' } });
  suspendMeeting();
  expect(useMeeting.getState().record).toBeNull();
  expect(JSON.parse(localStorage.getItem('mydoc:meeting')!)).toEqual(record);
  localStorage.removeItem('mydoc:meeting');
});

describe('the relay to Vexa', () => {
  afterEach(() => vi.unstubAllGlobals());
  const send = (path: string, init: RequestInit = {}) =>
    onRequest({ request: new Request(`https://app.test/api/vexa/${path}`, init) });
  const headers = { 'x-api-key': 'k', cookie: 'private=1' };

  it('passes on only the calls it knows, with only the key', async () => {
    const upstream = vi.fn(async () => new Response('{"ok":1}', { status: 201 }));
    vi.stubGlobal('fetch', upstream);
    const res = await send('bots/teams/19%3Ameeting_x%40thread.v2', { method: 'DELETE', headers });
    expect(res.status).toBe(201);
    expect(upstream).toHaveBeenCalledWith(
      'https://api.cloud.vexa.ai/bots/teams/19%3Ameeting_x%40thread.v2',
      { method: 'DELETE', headers: { 'x-api-key': 'k' }, body: undefined },
    );
    expect((await send('bots', { method: 'POST', headers, body: '{}' })).status).toBe(201);
    expect((await send('transcripts/by-id/42', { headers })).status).toBe(201);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it('refuses everything else', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    expect((await send('admin/users', { headers })).status).toBe(404);
    expect((await send('bots/../admin', { headers })).status).toBe(404);
    expect((await send('meetings/1', { method: 'DELETE', headers })).status).toBe(404);
    expect((await send('bots/teams/..;x', { method: 'DELETE', headers })).status).toBe(404);
    expect((await send('bots/status')).status).toBe(401);
    const body = 'x'.repeat(5000);
    expect((await send('bots', { method: 'POST', headers, body })).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });
});
