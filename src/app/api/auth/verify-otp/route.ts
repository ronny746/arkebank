import { NextResponse } from 'next/server';
import { verifyOtp } from '@/lib/otp-store';
import { profileOf, signInWithPassword } from '@/lib/access';
import { ALL_PERMISSIONS } from '@/lib/access-rules';
import { recordActivity } from '@/lib/activity';
import { signToken } from '@/lib/auth-token';
import { t } from '@/lib/i18n';
import { getTenantForRequest, tenantAdminEmails, userManagerEmails } from '@/lib/tenant';

export async function POST(req: Request) {
  try {
    const { email, otp } = await req.json();

    if (typeof email !== 'string' || typeof otp !== 'string' || !email || !otp) {
      return NextResponse.json({ error: 'Email and passcode are required.' }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const tenant = getTenantForRequest(req);
    const allowedEmails = tenantAdminEmails(tenant.id);

    const isAdmin = allowedEmails.includes(normalizedEmail);
    let token: string;
    let userObj: Record<string, unknown>;

    if (isAdmin) {
      if (!verifyOtp(`${tenant.id}:${normalizedEmail}`, otp)) {
        return NextResponse.json({ error: 'Invalid or expired passcode. Please request a new code.' }, { status: 401 });
      }
      // Generate cryptographic token valid for 7 days
      token = signToken(normalizedEmail, tenant.id);
      const displayName = normalizedEmail === 'rohit@arkescholar.com' ? 'Rohit Rana' : `${tenant.name} Administrator`;
      userObj = {
        ...profileOf({ email: normalizedEmail, tenantId: tenant.id, name: displayName, datasets: null, can: ALL_PERMISSIONS, isAdmin: true, isManager: tenant.id === 'arke' && userManagerEmails().includes(normalizedEmail) }),
        role: 'Verified Administrator',
      };
      recordActivity({ email: normalizedEmail, tenantId: tenant.id }, 'login');
    } else {
      // The shared code never works here: an added user has only their password.
      const result = await signInWithPassword(req, normalizedEmail, otp);
      if ('refused' in result) {
        return result.refused === 'locked'
          ? NextResponse.json({ error: t('api.access.locked') }, { status: 429 })
          : NextResponse.json({ error: t('api.access.wrongPassword') }, { status: 401 });
      }
      const { user } = result;
      token = signToken(user.email, tenant.id, user.sessionKey);
      userObj = { ...profileOf({ email: user.email, tenantId: tenant.id, name: user.name, datasets: user.datasets, can: user.can, isAdmin: false, isManager: false }), role: 'Portal User' };
    }

    const response = NextResponse.json({
      success: true,
      message: 'Authentication successful!',
      token,
      user: { ...userObj, tenantName: tenant.name }
    });

    // Set secure HTTP-only cookie
    response.cookies.set('arke_session_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 3600,
      path: '/'
    });

    return response;
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
