import { NextResponse } from 'next/server';
import { authorize } from '@/lib/access';
import { recordActivity } from '@/lib/activity';

export async function POST(req: Request) {
  // Signing out must work even when the database does not.
  const user = await authorize(req).catch(() => null);
  if (user) recordActivity(user, 'logout');
  const response = NextResponse.json({ success: true, message: 'Logged out successfully' });
  response.cookies.set('arke_session_token', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/'
  });
  return response;
}
