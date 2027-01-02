import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { t } from '@/lib/i18n';
import { isImageName } from '@/lib/question-upload';
import { arkeFaculty, imageDir, saveImage, uploadsCollection } from '@/lib/question-uploads-server';

const MAX_BYTES = 5 * 1024 * 1024;

const refuse = (key: 'api.upload.unauthorized' | 'api.upload.badRequest' | 'api.upload.failed' | 'api.upload.imageInvalid' | 'api.upload.imageInUse' | 'api.upload.imageFolder', status: number) =>
  NextResponse.json({ success: false, error: t(key) }, { status });

// The extension is only a claim; the first bytes say what the file really is.
function matchesExtension(name: string, data: Buffer): boolean {
  const png = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  return /\.png$/i.test(name) ? png : jpeg;
}

/** Stores one picture under its own file name. */
export async function POST(req: Request) {
  const access = await arkeFaculty(req, 'upload');
  if ('status' in access) return refuse('api.upload.unauthorized', access.status);
  if (!imageDir()) return refuse('api.upload.imageFolder', 503);
  // Refuse before reading the body into memory.
  if (Number(req.headers.get('content-length') || 0) > MAX_BYTES + 64 * 1024) return refuse('api.upload.imageInvalid', 413);
  const file = (await req.formData().catch(() => null))?.get('file');
  if (!(file instanceof File)) return refuse('api.upload.badRequest', 400);
  if (!isImageName(file.name) || file.size > MAX_BYTES) return refuse('api.upload.imageInvalid', 400);
  try {
    const data = Buffer.from(await file.arrayBuffer());
    if (!matchesExtension(file.name, data)) return refuse('api.upload.imageInvalid', 400);
    const { db } = await connectToDatabase();
    // A picture can be corrected until a question that uses it is approved.
    const inUse = await uploadsCollection(db).findOne({
      status: 'approved',
      $or: [{ question_image: file.name }, { solution_image: file.name }, { 'options.image': file.name }],
    }, { projection: { _id: 1 } });
    const result = await saveImage(file.name, data, !inUse);
    if (result === 'exists') return refuse('api.upload.imageInUse', 409);
    return NextResponse.json({ success: true, name: file.name, result });
  } catch (error) {
    console.error('Picture upload error:', error);
    return refuse('api.upload.failed', 500);
  }
}
