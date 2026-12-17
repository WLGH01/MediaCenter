import { eq, and, isNull } from 'drizzle-orm';
import { getDatabase, schema } from '../db';
export async function getStreamRecord(id: string, admin: boolean) {
    const db = getDatabase();
    const result = await db
        .select({
            id: schema.media.id,
            thumbPath: schema.media.thumbPath,
            filePath: schema.media.filePath,
            mimeType: schema.media.mimeType,
            minRole: schema.media.minRole,
            fileName: schema.media.fileName,
            uploaderId: schema.media.uploaderId,
            mediaInfo: schema.media.mediaInfo,
            fileSize: schema.media.fileSize
        })
        .from(schema.media)
        .where(and(eq(schema.media.id, id), !admin ? isNull(schema.media.deletedAt) : undefined))
        .limit(1)
        .execute();
    return result[0];
}
