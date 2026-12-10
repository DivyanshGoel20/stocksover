// Vercel function: tells the app which country the visitor connects from, so US visitors can be blocked.
export function GET(request: Request) {
  const country = request.headers.get('x-vercel-ip-country') ?? '';
  return new Response(JSON.stringify({ country }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
