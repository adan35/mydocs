import { describe, expect, it } from 'vitest';
import { composeUrl, parseEmails, shareUrl } from './share';

describe('inviting by email', () => {
  it('reads one address, or a list pasted from a mail app', () => {
    expect(parseEmails(' Ann@Example.com ')).toEqual({ emails: ['ann@example.com'], bad: [] });
    expect(
      parseEmails('"Khan, Sara" <sara@x.com>, bob@x.com; bob@x.com\ncarl@x.com dina@x.com, eve'),
    ).toEqual({ emails: ['sara@x.com', 'bob@x.com', 'carl@x.com', 'dina@x.com'], bad: ['eve'] });
  });

  it('opens a filled-in message, hiding a group from each other', () => {
    const base = { name: 'Q&A.md', url: 'https://x.com/#/s/1', from: 'me@x.com', phone: false };
    const one = new URL(composeUrl({ ...base, to: ['a+b@x.com'] }));
    expect(one.host).toBe('mail.google.com');
    expect(one.searchParams.get('to')).toBe('a+b@x.com');
    expect(one.searchParams.get('su')).toBe('I shared "Q&A.md" with you');
    expect(one.searchParams.get('body')).toContain('\nhttps://x.com/#/s/1\n');
    expect(one.searchParams.get('authuser')).toBe('me@x.com');
    const group = new URL(composeUrl({ ...base, to: ['a@x.com', 'b@x.com'] }));
    expect(group.searchParams.get('to')).toBe('');
    expect(group.searchParams.get('bcc')).toBe('a@x.com,b@x.com');
    expect(composeUrl({ ...base, to: ['a@x.com', 'b@x.com'], phone: true })).toMatch(
      /^mailto:\?bcc=a%40x\.com%2Cb%40x\.com&subject=I%20shared%20%22Q%26A\.md%22%20with%20you&body=Hi/,
    );
  });

  it('leaves the link secret out when only invited people may open it', () => {
    expect(shareUrl('abc')).toMatch(/#\/s\/abc$/);
    expect(shareUrl('abc', 'k1')).toMatch(/#\/s\/abc\?k=k1$/);
  });
});
