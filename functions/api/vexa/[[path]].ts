/**
 * Cloudflare Pages Function: passes the meeting agent's calls on to Vexa, whose API is not
 * documented to accept calls straight from a browser. It has no key of its own (the user's comes
 * with each request), stores and logs nothing, and reaches only the calls listed here.
 */
const UPSTREAM = 'https://api.cloud.vexa.ai/';
const CALL = '(google_meet|zoom|teams)/[^/.][^/]*';
const ALLOWED: Record<string, RegExp> = {
  GET: new RegExp(`^(bots/status|transcripts/by-id/[\\w-]+|transcripts/${CALL})$`),
  POST: /^bots$/,
  DELETE: new RegExp(`^bots/${CALL}$`),
};
const MAX_BODY = 4096;

const refuse = (status: number, detail: string) =>
  Response.json({ detail }, { status, headers: { 'cache-control': 'no-store' } });

export async function onRequest({ request }: { request: Request }): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/^\/api\/vexa\//, '');
  if (!ALLOWED[request.method]?.test(path)) return refuse(404, 'Not found');
  const key = request.headers.get('x-api-key');
  if (!key) return refuse(401, 'Missing API key');
  const body = request.method === 'POST' ? await request.text() : undefined;
  if (body && body.length > MAX_BODY) return refuse(413, 'Request too large');
  let res: Response;
  try {
    res = await fetch(UPSTREAM + path, {
      method: request.method,
      headers: { 'x-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
      body,
    });
  } catch {
    return refuse(502, 'Vexa could not be reached');
  }
  return new Response(res.body, {
    status: res.status,
    headers: {
      // Never HTML: this answer is served from the app's own address.
      'content-type': 'application/json',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
}
