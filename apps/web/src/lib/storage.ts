// S3-compatible object storage (SeaweedFS in compose — ADR 0020). Server-side only:
// the browser never talks to S3; every read/write goes through a permission check.
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getEnv } from "./env.ts";

const g = globalThis as unknown as { __sabboraS3?: S3Client; __sabboraBucket?: Promise<void> };

function client(): S3Client {
  if (!g.__sabboraS3) {
    const env = getEnv();
    g.__sabboraS3 = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
    });
  }
  return g.__sabboraS3;
}

/** Creates the bucket on first use (idempotent). */
export function ensureBucket(): Promise<void> {
  g.__sabboraBucket ??= (async () => {
    const Bucket = getEnv().S3_BUCKET;
    try {
      await client().send(new HeadBucketCommand({ Bucket }));
    } catch {
      await client().send(new CreateBucketCommand({ Bucket }));
    }
  })().catch((err) => {
    g.__sabboraBucket = undefined;
    throw err;
  });
  return g.__sabboraBucket;
}

export async function putObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
  await ensureBucket();
  await client().send(
    new PutObjectCommand({
      Bucket: getEnv().S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function getObject(
  key: string,
): Promise<{ body: ReadableStream; contentType: string; size?: number } | null> {
  await ensureBucket();
  try {
    const res = await client().send(new GetObjectCommand({ Bucket: getEnv().S3_BUCKET, Key: key }));
    if (!res.Body) return null;
    return {
      body: res.Body.transformToWebStream(),
      contentType: res.ContentType ?? "application/octet-stream",
      size: res.ContentLength,
    };
  } catch (err) {
    if ((err as { name?: string }).name === "NoSuchKey") return null;
    throw err;
  }
}

export async function deleteObject(key: string): Promise<void> {
  await client().send(new DeleteObjectCommand({ Bucket: getEnv().S3_BUCKET, Key: key }));
}

export const keys = {
  sceneFile: (sceneId: string, fileId: string) => `scenes/${sceneId}/files/${fileId}`,
  thumbnail: (sceneId: string) => `scenes/${sceneId}/thumbnail.png`,
  /** server-rendered schematic (ADR 0053), used until a browser uploads the PNG */
  thumbnailSvg: (sceneId: string) => `scenes/${sceneId}/thumbnail.svg`,
  pdfDoc: (pdfId: string) => `pdfs/${pdfId}/document.pdf`,
};
