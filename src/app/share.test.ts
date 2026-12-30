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
    const base = { subject: 'Q&A', body: 'a\nb', from: 'me@x.com', phone: false };
    const one = new URL(composeUrl({ ...base, to: ['a+b@x.com'] }));
    expect(one.host).toBe('mail.google.com');
    expect(one.searchParams.get('to')).toBe('a+b@x.com');
    expect(one.searchParams.get('su')).toBe('Q&A');
    expect(one.searchParams.get('body')).toBe('a\nb');
    expect(one.searchParams.get('authuser')).toBe('me@x.com');
    const group = new URL(composeUrl({ ...base, to: ['a@x.com', 'b@x.com'] }));
    expect(group.searchParams.get('to')).toBe('');
    expect(group.searchParams.get('bcc')).toBe('a@x.com,b@x.com');
    expect(composeUrl({ ...base, to: ['a@x.com', 'b@x.com'], phone: true })).toBe(
      'mailto:?bcc=a%40x.com%2Cb%40x.com&subject=Q%26A&body=a%0Ab',
    );
  });

  it('leaves the link secret out when only invited people may open it', () => {
    expect(shareUrl('abc')).toMatch(/#\/s\/abc$/);
    expect(shareUrl('abc', 'k1')).toMatch(/#\/s\/abc\?k=k1$/);
  });
});
