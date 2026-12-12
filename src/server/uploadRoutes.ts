import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';

export type UploadFolder = 'avatars' | 'social_posts' | 'teams' | 'pitches' | 'shop';

const ALLOWED_FOLDERS = new Set<UploadFolder>([
  'avatars',
  'social_posts',
  'teams',
  'pitches',
  'shop',
]);

export const MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
}

interface UploadRouteDeps {
  uploadsRootDir: string;
  storageBucketName?: string;
  requireAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
  isAdminDecodedUser: (decoded: DecodedIdToken) => Promise<boolean>;
}

function isSafeSegment(seg: string): boolean {
  return seg.length >= 1 && seg.length <= 128 && /^[a-zA-Z0-9._\-]+$/.test(seg) && !seg.includes('..');
}

function detectImageTypeFromMagicBytes(buf: Buffer): { mimeType: string; ext: string } | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }

  return null;
}

function resolveConfinedPath(baseDir: string, relativeParts: string[]): string | null {
  const root = path.resolve(baseDir);
  const target = path.resolve(root, ...relativeParts);
  if (target !== root && !target.startsWith(root + path.sep)) {
    return null;
  }
  return target;
}

function parseOwnedUploadPath(rawInput: string): {
  folder: UploadFolder;
  ownerUid: string;
  filename: string;
} | null {
  let clean = String(rawInput || '').trim();
  if (!clean) return null;

  // Strip full origin if caller sent absolute URL
  try {
    if (/^https?:\/\//i.test(clean)) {
      const parsed = new URL(clean);
      clean = parsed.pathname;
    }
  } catch {
    return null;
  }

  if (clean.startsWith('/uploads/')) {
    clean = clean.slice('/uploads/'.length);
  } else if (clean.startsWith('uploads/')) {
    clean = clean.slice('uploads/'.length);
  }

  const parts = clean.split('/').filter(Boolean);
  if (parts.length !== 3) return null;

  const [folderRaw, ownerUid, filename] = parts;
  if (!ALLOWED_FOLDERS.has(folderRaw as UploadFolder)) return null;
  if (!isSafeSegment(ownerUid) || !isSafeSegment(filename)) return null;
  if (!/\.(jpg|jpeg|png|webp)$/i.test(filename)) return null;

  return {
    folder: folderRaw as UploadFolder,
    ownerUid,
    filename,
  };
}

export function registerUploadRoutes(app: Express, deps: UploadRouteDeps) {
  const uploadsRoot = path.resolve(deps.uploadsRootDir);
  fs.mkdirSync(uploadsRoot, { recursive: true });

  // Serve persisted uploaded images permanently before Vite/SPA fallback
  app.use(
    '/uploads',
    express.static(uploadsRoot, {
      fallthrough: false,
      index: false,
      dotfiles: 'deny',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    })
  );

  // Clean 404 handler for missing /uploads/* files instead of leaking stack trace
  app.use(
    '/uploads',
    (err: { status?: number; statusCode?: number }, _req: Request, res: Response, next: NextFunction) => {
      if (err && (err.status === 404 || err.statusCode === 404)) {
        res.status(404).json({ error: 'Không tìm thấy tệp hình ảnh.' });
        return;
      }
      next(err);
    }
  );

  // Storage health/status endpoint (non-sensitive)
  app.get('/api/uploads/status', (_req: Request, res: Response) => {
    res.json({
      activeProvider: 'persistent_server_storage',
      maxFileSizeBytes: MAX_UPLOAD_IMAGE_BYTES,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      firebaseStorageBucketConfigured: Boolean(deps.storageBucketName),
    });
  });

  // Raw binary image upload (supports real XHR upload progress 0-100%, strict magic-byte check, 10MB cap)
  const rawImageParser = express.raw({
    type: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/octet-stream'],
    limit: MAX_UPLOAD_IMAGE_BYTES,
  });

  app.post(
    '/api/uploads/image',
    deps.requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      rawImageParser(req, res, (err: unknown) => {
        if (err) {
          const status = (err as { status?: number })?.status;
          if (status === 413) {
            res.status(413).json({
              error: 'Dung lượng ảnh vượt quá giới hạn tối đa 10 MB. Vui lòng chọn ảnh nhẹ hơn.',
            });
            return;
          }
          res.status(400).json({
            error: 'Dữ liệu hình ảnh không hợp lệ. Chỉ hỗ trợ JPG, JPEG, PNG, WEBP tối đa 10 MB.',
          });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const uid = req.authUser?.uid;
        if (!uid || !isSafeSegment(uid)) {
          res.status(401).json({ error: 'Vui lòng đăng nhập để tải ảnh lên.' });
          return;
        }

        const folderRaw = String(req.query.folder || '').trim();
        if (!ALLOWED_FOLDERS.has(folderRaw as UploadFolder)) {
          res.status(400).json({ error: 'Thư mục lưu ảnh không hợp lệ.' });
          return;
        }
        const folder = folderRaw as UploadFolder;
        if (folder === 'shop') {
          const isAdmin = await deps.isAdminDecodedUser(req.authUser!);
          if (!isAdmin) {
            res.status(403).json({ error: 'Chỉ quản trị viên mới được phép tải ảnh sản phẩm Shop.' });
            return;
          }
        }

        const contentTypeHeader = String(req.headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();

        if (contentTypeHeader !== 'application/octet-stream' && !MIME_TO_EXT[contentTypeHeader]) {
          res.status(400).json({
            error: 'Định dạng ảnh không được hỗ trợ. Chỉ chấp nhận JPG, JPEG, PNG hoặc WEBP.',
          });
          return;
        }

        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buf.length === 0) {
          res.status(400).json({ error: 'Tệp hình ảnh trống. Vui lòng chọn lại ảnh.' });
          return;
        }
        if (buf.length > MAX_UPLOAD_IMAGE_BYTES) {
          res.status(413).json({
            error: 'Dung lượng ảnh vượt quá giới hạn tối đa 10 MB.',
          });
          return;
        }

        const detected = detectImageTypeFromMagicBytes(buf);
        if (!detected) {
          res.status(400).json({
            error:
              'Nội dung tệp không phải hình ảnh hợp lệ (JPG, PNG, WEBP). Vui lòng kiểm tra lại tệp đã chọn.',
          });
          return;
        }

        const targetDir = resolveConfinedPath(uploadsRoot, [folder, uid]);
        if (!targetDir) {
          res.status(400).json({ error: 'Đường dẫn lưu trữ không hợp lệ.' });
          return;
        }

        await fsp.mkdir(targetDir, { recursive: true });
        const filename = `${Date.now()}-${crypto.randomUUID().slice(0, 12)}.${detected.ext}`;
        const filePath = resolveConfinedPath(uploadsRoot, [folder, uid, filename]);
        if (!filePath) {
          res.status(400).json({ error: 'Tên tệp lưu trữ không hợp lệ.' });
          return;
        }

        await fsp.writeFile(filePath, buf);

        const storagePath = `${folder}/${uid}/${filename}`;
        const url = `/uploads/${storagePath}`;

        res.status(201).json({
          url,
          storagePath,
          size: buf.length,
          mimeType: detected.mimeType,
          storageProvider: 'persistent_server_storage',
        });
      } catch (err) {
        console.error('Upload image error:', err);
        res.status(500).json({ error: 'Không thể lưu hình ảnh lên máy chủ. Vui lòng thử lại.' });
      }
    }
  );

  // Authenticated owner-only (or admin) image deletion
  app.delete(
    '/api/uploads/image',
    deps.requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const authUser = req.authUser;
        if (!authUser) {
          res.status(401).json({ error: 'Vui lòng đăng nhập.' });
          return;
        }

        const rawTarget = String(
          req.body?.storagePath || req.body?.url || req.query.path || ''
        ).trim();
        const parsed = parseOwnedUploadPath(rawTarget);
        if (!parsed) {
          res.status(400).json({ error: 'Đường dẫn hình ảnh không hợp lệ.' });
          return;
        }

        const isAdmin = await deps.isAdminDecodedUser(authUser);
        if (parsed.ownerUid !== authUser.uid && !isAdmin) {
          res.status(403).json({
            error: 'Bạn chỉ có quyền xóa hình ảnh thuộc quyền sở hữu của mình.',
          });
          return;
        }

        const targetFile = resolveConfinedPath(uploadsRoot, [
          parsed.folder,
          parsed.ownerUid,
          parsed.filename,
        ]);
        if (!targetFile) {
          res.status(400).json({ error: 'Đường dẫn hình ảnh không hợp lệ.' });
          return;
        }

        try {
          await fsp.unlink(targetFile);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            throw err;
          }
        }

        res.json({ ok: true, deletedPath: `${parsed.folder}/${parsed.ownerUid}/${parsed.filename}` });
      } catch (err) {
        console.error('Delete uploaded image error:', err);
        res.status(500).json({ error: 'Không thể xóa hình ảnh khỏi hệ thống lưu trữ.' });
      }
    }
  );
}
