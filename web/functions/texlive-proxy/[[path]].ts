export const onRequestGet = async (context: { request: Request; params: { path?: string[] } }) => {
  const pathParts = context.params.path ?? [];
  const targetUrl = `https://texlive.corca.ai/${pathParts.join('/')}`;

  const upstream = await fetch(targetUrl, {
    headers: { 'User-Agent': 'rsrch-web-proxy' },
  });

  const headers = new Headers(upstream.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  if (upstream.ok) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
};
