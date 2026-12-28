import { readFile } from 'node:fs/promises';
import { imageKey, imagePath } from '@/lib/question-uploads-server';

/**
 * No sign-in on purpose: students open exam links without an account, and
 * printed papers load pictures as plain <img> tags. The key in the link is what
 * keeps draft and solution pictures private (see imageKey).
 */
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const key = new URL(req.url).searchParams.get('key');
  const file = key ? imagePath(name) : null;
  const data = file && await readFile(file).catch(() => null);
  if (!data || imageKey(data) !== key) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': /\.png$/i.test(name) ? 'image/png' : 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
      // A corrected picture gets a new key, so a link never changes its content.
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
