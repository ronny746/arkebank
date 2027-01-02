import { cached, delCache, delCachePattern } from '@/lib/cache';
import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { authorize, ownerQuery } from '@/lib/access';
import { recordActivity } from '@/lib/activity';
import { tenantDocumentQuery } from '@/lib/tenant';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authUser = await authorize(req);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Access Denied: Valid administrator authentication token is required.',
        },
        { status: 401 }
      );
    }

    const { id } = await params;
    const cacheKey = `paper:${authUser.tenantId}:id:${id}`;

    const paper = await cached(cacheKey, 300, async () => {
      const { db } = await connectToDatabase();
      const papersCol = db.collection('papers');
      return await papersCol.findOne({ id, ...tenantDocumentQuery(authUser.tenantId) });
    });

    // The cached copy is shared, so ownership is checked on the way out.
    if (!paper || (!authUser.isAdmin && paper.createdBy !== authUser.email)) {
      return NextResponse.json(
        { success: false, error: 'Question paper not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      paper,
    });
  } catch (error: any) {
    console.error('Fetch Single Paper Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch question paper' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authUser = await authorize(req);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Access Denied: Valid administrator authentication token is required.',
        },
        { status: 401 }
      );
    }

    const { id } = await params;

    const { db } = await connectToDatabase();
    const papersCol = db.collection('papers');

    const result = await papersCol.findOneAndDelete({ id, ...tenantDocumentQuery(authUser.tenantId), ...ownerQuery(authUser) }, { projection: { title: 1 } });
    await delCachePattern('papers:*');
    // Same key GET writes; the old key left deleted papers readable for 5 min.
    await delCache(`paper:${authUser.tenantId}:id:${id}`);

    if (result) recordActivity(authUser, 'paper_deleted', { title: String(result.title || '') });
    return NextResponse.json({
      success: true,
      deletedCount: result ? 1 : 0,
      message: `Paper ${id} deleted successfully.`,
    });
  } catch (error: any) {
    console.error('Delete Paper Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to delete question paper' },
      { status: 500 }
    );
  }
}
