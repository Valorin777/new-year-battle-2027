import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { PrivateObjectStorage } from './neon-repository';

export interface NeonStorageSettings {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket?: string;
}

function storageFailure(message: string, code = 'MEDIA_UNAVAILABLE', status = 503): Error {
  return Object.assign(new Error(message), { code, status });
}

function objectKey(path: string): string {
  // The API and seed both store opaque media IDs below the live game prefix.
  if (!/^live\/[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(path) || path.includes('..')) {
    throw storageFailure('Неверный путь к медиафайлу.', 'INVALID_MEDIA', 400);
  }
  return path;
}

/** Private objects are read through the authenticated API, never through public bucket URLs. */
export function createNeonObjectStorage(settings: NeonStorageSettings): PrivateObjectStorage {
  const endpoint = new URL(settings.endpoint);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))) {
    throw new Error('Object storage requires an HTTPS endpoint.');
  }
  if (!settings.region || !settings.accessKeyId || !settings.secretAccessKey) {
    throw new Error('Object storage environment is incomplete.');
  }
  const bucket = settings.bucket ?? 'nyb-media';
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('Invalid object storage bucket name.');
  const client = new S3Client({
    endpoint: endpoint.href,
    region: settings.region,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 15_000 },
  });
  return {
    async upload(path, blob) {
      const Key = objectKey(path);
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket, Key, Body: new Uint8Array(await blob.arrayBuffer()),
          ContentType: blob.type || 'application/octet-stream', ContentLength: blob.size,
        }));
      } catch {
        throw storageFailure('Не удалось сохранить файл. Проверьте соединение и свободное место в медиатеке.');
      }
    },
    async signedURL(path) {
      const Key = objectKey(path);
      try {
        return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key }), { expiresIn: 60 });
      } catch {
        throw storageFailure('Файл временно недоступен. Проверьте медиатеку и повторите попытку.');
      }
    },
  };
}
