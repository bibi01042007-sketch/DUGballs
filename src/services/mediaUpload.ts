import { auth } from '../firebase';

export type MediaUploadFolder = 'avatars' | 'social_posts' | 'teams' | 'pitches' | 'shop';

export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'] as const;
export const ALLOWED_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

export interface UploadedImageResult {
  url: string;
  storagePath: string;
  size: number;
  mimeType: string;
  storageProvider: string;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function validateImageFile(file: File): void {
  if (!file) {
    throw new Error('Không tìm thấy tệp hình ảnh để tải lên.');
  }

  const mime = (file.type || '').toLowerCase();
  const extMatch = /\.(jpg|jpeg|png|webp)$/i.test(file.name || '');

  const isAllowedMime = (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime);
  if (!isAllowedMime && !(mime === '' && extMatch)) {
    throw new Error('Định dạng ảnh không hỗ trợ. Chỉ chấp nhận JPG, JPEG, PNG hoặc WEBP.');
  }

  if (file.size <= 0) {
    throw new Error('Tệp hình ảnh bị rỗng. Vui lòng chọn tệp khác.');
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(
      `Ảnh "${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn tối đa 10 MB.`
    );
  }
}

export function isOwnedUploadedImageUrl(url?: string | null): boolean {
  if (!url) return false;
  return url.startsWith('/uploads/');
}

export async function uploadImageWithProgress(params: {
  folder: MediaUploadFolder;
  file: File;
  onProgress?: (percent: number) => void;
}): Promise<UploadedImageResult> {
  const { folder, file, onProgress } = params;

  if (!auth.currentUser) {
    throw new Error('Vui lòng đăng nhập tài khoản trước khi tải ảnh lên.');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Mất kết nối mạng. Vui lòng kiểm tra Internet và thử lại.');
  }

  validateImageFile(file);

  const token = await auth.currentUser.getIdToken();
  if (!token) {
    throw new Error('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.');
  }

  onProgress?.(2);

  return new Promise<UploadedImageResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/uploads/image?folder=${encodeURIComponent(folder)}`, true);
    xhr.timeout = 45000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(95, Math.max(5, Math.round((evt.loaded / evt.total) * 95)));
        onProgress?.(pct);
      }
    };

    xhr.onerror = () => {
      reject(
        new Error('Mất kết nối tới máy chủ trong lúc tải ảnh. Vui lòng kiểm tra mạng và thử lại.')
      );
    };

    xhr.ontimeout = () => {
      reject(new Error('Quá thời gian tải ảnh lên máy chủ. Vui lòng thử lại với kết nối ổn định hơn.'));
    };

    xhr.onabort = () => {
      reject(new Error('Đã hủy tiến trình tải ảnh lên.'));
    };

    xhr.onload = () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as Record<string, unknown>) : {};
      } catch {
        parsed = {};
      }

      if (xhr.status >= 200 && xhr.status < 300 && typeof parsed.url === 'string' && parsed.url) {
        onProgress?.(100);
        resolve({
          url: parsed.url,
          storagePath: String(parsed.storagePath || ''),
          size: Number(parsed.size || file.size),
          mimeType: String(parsed.mimeType || file.type || 'image/jpeg'),
          storageProvider: String(parsed.storageProvider || 'persistent_server_storage'),
        });
        return;
      }

      const serverMsg =
        typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : xhr.status === 401
          ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
          : xhr.status === 413
          ? 'Dung lượng ảnh vượt quá giới hạn tối đa 10 MB.'
          : `Tải ảnh thất bại (mã lỗi ${xhr.status}). Vui lòng thử lại.`;

      reject(new Error(serverMsg));
    };

    xhr.send(file);
  });
}

export async function deleteUploadedImage(urlOrPath: string): Promise<boolean> {
  const clean = String(urlOrPath || '').trim();
  if (!clean || !isOwnedUploadedImageUrl(clean)) return false;
  if (!auth.currentUser) return false;

  try {
    const token = await auth.currentUser.getIdToken();
    if (!token) return false;

    const res = await fetch('/api/uploads/image', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url: clean }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
