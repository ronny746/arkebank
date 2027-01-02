import { NextResponse } from 'next/server';
import { authorize, profileOf } from '@/lib/access';
import { t } from '@/lib/i18n';

/** The signed-in person's current access, so the page never relies on what it was at sign-in. */
export async function GET(req: Request) {
  const user = await authorize(req);
  if (!user) return NextResponse.json({ success: false, error: t('api.access.unauthorized') }, { status: 401 });
  return NextResponse.json({ success: true, user: profileOf(user) });
}
