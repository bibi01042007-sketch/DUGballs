import React, { useEffect, useRef, useState } from 'react';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  ImagePlus,
  MapPin,
  Send,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { BLUEPRINT_LIMITS, db, sanitizeText } from '../firebase';
import {
  ALLOWED_IMAGE_ACCEPT,
  deleteUploadedImage,
  formatFileSize,
  uploadImageWithProgress,
  validateImageFile,
} from '../services/mediaUpload';
import { ResilientImage } from './ResilientImage';
import { UserAvatar } from './UserAvatar';

export interface SocialActivityPost {
  id: string;
  authorUid: string;
  authorName: string;
  authorAvatarUrl: string;
  caption: string;
  location?: string;
  imageUrls: string[];
  isPublic: boolean;
  createdAtMs: number;
  createdAtFormatted: string;
}

interface PendingPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

interface LightboxState {
  post: SocialActivityPost;
  index: number;
}

interface SocialActivityFeedProps {
  userAvatarMap?: Record<string, string>;
  onRequireAuth: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const MAX_PHOTOS_PER_POST = 6;

function formatPostDateTime(ts: unknown): { ms: number; formatted: string } {
  let d: Date | null = null;
  if (ts instanceof Timestamp) {
    d = ts.toDate();
  } else if (ts && typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    d = (ts as { toDate: () => Date }).toDate();
  } else if (typeof ts === 'string') {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) {
    return { ms: Date.now(), formatted: 'Vừa xong' };
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return {
    ms: d.getTime(),
    formatted: `${dd}/${mm}/${yyyy} · ${hh}:${min}`,
  };
}

export const SocialActivityFeed: React.FC<SocialActivityFeedProps> = ({
  userAvatarMap,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, isAdminUser, isAccountVerified } = useFirebase();

  const [posts, setPosts] = useState<SocialActivityPost[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  // Post composer state
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState('');
  const [pendingPhotos, setPendingPhotos] = useState<PendingPhoto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadStageText, setUploadStageText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Delete confirmation & action state
  const [confirmDeletePostId, setConfirmDeletePostId] = useState<string | null>(null);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [removingPhotoKey, setRemovingPhotoKey] = useState<string | null>(null);

  // Fullscreen lightbox state
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  // Revoke preview object URLs on unmount
  const pendingPhotosRef = useRef<PendingPhoto[]>(pendingPhotos);
  pendingPhotosRef.current = pendingPhotos;
  useEffect(() => {
    return () => {
      pendingPhotosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, []);

  // Subscribe to public Social activity photo posts in Firestore
  useEffect(() => {
    setLoadingFeed(true);
    setFeedError(null);
    const q = query(collection(db, 'social_posts'), where('isPublic', '==', true));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: SocialActivityPost[] = snap.docs
          .map((d) => {
            const x = d.data();
            const { ms, formatted } = formatPostDateTime(x.createdAt);
            const rawUrls = Array.isArray(x.imageUrls)
              ? x.imageUrls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
              : [];
            return {
              id: d.id,
              authorUid: String(x.authorUid || ''),
              authorName: String(x.authorName || 'Cầu thủ'),
              authorAvatarUrl: typeof x.authorAvatarUrl === 'string' ? x.authorAvatarUrl : '',
              caption: String(x.caption || ''),
              location: typeof x.location === 'string' ? x.location : '',
              imageUrls: rawUrls,
              isPublic: Boolean(x.isPublic),
              createdAtMs: ms,
              createdAtFormatted: formatted,
            };
          })
          .filter((p) => p.imageUrls.length > 0)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        setPosts(list);
        setLoadingFeed(false);
      },
      (err) => {
        console.error('Load social_posts error:', err);
        setFeedError('Không thể tải bảng tin ảnh hoạt động lúc này. Vui lòng thử tải lại trang.');
        setLoadingFeed(false);
      }
    );
    return () => unsub();
  }, []);

  // Keyboard controls for fullscreen lightbox
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
      } else if (e.key === 'ArrowRight') {
        setLightbox((prev) =>
          prev
            ? {
                ...prev,
                index: (prev.index + 1) % prev.post.imageUrls.length,
              }
            : null
        );
      } else if (e.key === 'ArrowLeft') {
        setLightbox((prev) =>
          prev
            ? {
                ...prev,
                index:
                  (prev.index - 1 + prev.post.imageUrls.length) % prev.post.imageUrls.length,
              }
            : null
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  const handleSelectPhotos = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (!user) {
      onRequireAuth();
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const remainingSlots = MAX_PHOTOS_PER_POST - pendingPhotos.length;
    if (remainingSlots <= 0) {
      onNotify(`Mỗi bài đăng tối đa ${MAX_PHOTOS_PER_POST} hình ảnh.`, 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const files = Array.from(fileList);
    if (files.length > remainingSlots) {
      onNotify(
        `Chỉ chọn thêm được ${remainingSlots} ảnh (tối đa ${MAX_PHOTOS_PER_POST} ảnh mỗi bài).`,
        'info'
      );
    }

    const accepted: PendingPhoto[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      try {
        validateImageFile(file);
        accepted.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewUrl: URL.createObjectURL(file),
        });
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Tệp hình ảnh không hợp lệ.', 'error');
      }
    }

    if (accepted.length > 0) {
      setPendingPhotos((prev) => [...prev, ...accepted]);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removePendingPhoto = (id: string) => {
    setPendingPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const clearComposer = () => {
    pendingPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPendingPhotos([]);
    setCaption('');
    setLocation('');
    setUploadPercent(0);
    setUploadStageText('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!isAccountVerified) {
      onNotify(
        'Vui lòng xác minh email trong mục Hồ sơ trước khi đăng hình ảnh lên Football Social.',
        'error'
      );
      return;
    }
    if (pendingPhotos.length === 0) {
      onNotify('Vui lòng chọn ít nhất 1 hình ảnh hoạt động bóng đá trước khi đăng.', 'error');
      return;
    }

    setSubmitting(true);
    setUploadPercent(2);
    const uploadedUrls: string[] = [];

    try {
      const total = pendingPhotos.length;
      for (let i = 0; i < total; i += 1) {
        const item = pendingPhotos[i];
        setUploadStageText(`Đang tải ảnh ${i + 1}/${total}...`);
        const res = await uploadImageWithProgress({
          folder: 'social_posts',
          file: item.file,
          onProgress: (pct) => {
            const overall = Math.min(95, Math.round(((i + pct / 100) / total) * 95));
            setUploadPercent(overall);
          },
        });
        uploadedUrls.push(res.url);
      }

      setUploadStageText('Đang lưu bài đăng lên Football Social...');
      setUploadPercent(98);

      const authorName = sanitizeText(
        profile?.displayName || user.displayName || 'Cầu thủ Football Hub',
        BLUEPRINT_LIMITS.displayNameMax
      );
      const authorAvatarUrl = (profile?.avatarUrl ?? '').trim().slice(0, 500);
      const cleanCaption = caption.trim().slice(0, 1000);
      const cleanLocation = location.trim().slice(0, 120);

      const payload: Record<string, unknown> = {
        authorUid: user.uid,
        authorName,
        authorAvatarUrl,
        caption: cleanCaption,
        imageUrls: uploadedUrls,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanLocation) {
        payload.location = cleanLocation;
      }

      await addDoc(collection(db, 'social_posts'), payload);

      setUploadPercent(100);
      clearComposer();
      onNotify('Đã đăng hình ảnh hoạt động bóng đá lên Football Social!', 'success');
    } catch (err) {
      // Clean up partially uploaded files if Firestore write or mid-batch upload failed
      for (const orphanUrl of uploadedUrls) {
        void deleteUploadedImage(orphanUrl);
      }
      onNotify(
        err instanceof Error ? err.message : 'Không thể đăng bài viết ảnh lúc này. Vui lòng thử lại.',
        'error'
      );
    } finally {
      setSubmitting(false);
      setUploadPercent(0);
      setUploadStageText('');
    }
  };

  const handleDeletePost = async (post: SocialActivityPost) => {
    if (!user) return;
    if (post.authorUid !== user.uid && !isAdminUser) {
      onNotify('Bạn chỉ có quyền xóa bài đăng của chính mình.', 'error');
      return;
    }

    setDeletingPostId(post.id);
    try {
      await deleteDoc(doc(db, 'social_posts', post.id));
      for (const imgUrl of post.imageUrls) {
        void deleteUploadedImage(imgUrl);
      }
      if (lightbox?.post.id === post.id) {
        setLightbox(null);
      }
      setConfirmDeletePostId(null);
      onNotify('Đã xóa bài đăng và hình ảnh liên quan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa bài đăng lúc này.', 'error');
    } finally {
      setDeletingPostId(null);
    }
  };

  const handleRemoveSinglePhoto = async (post: SocialActivityPost, photoIndex: number) => {
    if (!user) return;
    if (post.authorUid !== user.uid && !isAdminUser) {
      onNotify('Bạn chỉ có quyền xóa hình ảnh của chính mình.', 'error');
      return;
    }

    // If this is the last remaining photo in the post, delete the whole post
    if (post.imageUrls.length <= 1) {
      await handleDeletePost(post);
      return;
    }

    const removedUrl = post.imageUrls[photoIndex];
    const nextUrls = post.imageUrls.filter((_, idx) => idx !== photoIndex);
    const key = `${post.id}:${photoIndex}`;
    setRemovingPhotoKey(key);

    try {
      await updateDoc(doc(db, 'social_posts', post.id), {
        imageUrls: nextUrls,
        updatedAt: serverTimestamp(),
      });
      if (removedUrl) {
        void deleteUploadedImage(removedUrl);
      }
      if (lightbox?.post.id === post.id) {
        setLightbox(null);
      }
      onNotify('Đã xóa ảnh khỏi bài đăng.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa ảnh này.', 'error');
    } finally {
      setRemovingPhotoKey(null);
    }
  };

  const resolveAuthorAvatar = (post: SocialActivityPost): string => {
    if (user && post.authorUid === user.uid && profile) {
      return profile.avatarUrl ?? '';
    }
    if (userAvatarMap && Object.prototype.hasOwnProperty.call(userAvatarMap, post.authorUid)) {
      return userAvatarMap[post.authorUid];
    }
    return post.authorAvatarUrl || '';
  };

  return (
    <div className="space-y-6">
      {/* COMPOSER CARD */}
      <section className="bg-white border border-zinc-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-zinc-950 tracking-tight">
              Chia sẻ khoảnh khắc bóng đá cộng đồng
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Đăng ảnh trận đấu, bàn thắng, đội hình ra sân (JPG, PNG, WEBP · tối đa 10 MB/ảnh, tối đa 6 ảnh/bài).
            </p>
          </div>
          {user && (
            <div className="flex items-center gap-2 text-xs text-zinc-600">
              <UserAvatar
                src={profile?.avatarUrl}
                name={profile?.displayName || user.displayName || 'Cầu thủ'}
                sizeClass="w-8 h-8"
              />
              <span className="font-bold text-zinc-900 truncate max-w-[160px]">
                {profile?.displayName || user.displayName || 'Cầu thủ'}
              </span>
            </div>
          )}
        </div>

        {!user ? (
          <div className="p-5 bg-zinc-50 border border-zinc-200 rounded-xl flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-zinc-900">
                Đăng nhập để đăng hình ảnh hoạt động bóng đá
              </p>
              <p className="text-xs text-zinc-500">
                Chỉ thành viên đã đăng nhập mới được phép tải ảnh lên và quản lý bài đăng của mình.
              </p>
            </div>
            <button
              type="button"
              onClick={onRequireAuth}
              className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
            >
              Đăng nhập ngay
            </button>
          </div>
        ) : (
          <form onSubmit={handlePublishPost} className="space-y-4">
            {!isAccountVerified && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Tài khoản của bạn chưa xác minh email. Vui lòng vào mục <strong>Hồ sơ</strong> để xác minh trước khi đăng ảnh.
                </span>
              </div>
            )}

            <textarea
              rows={3}
              maxLength={1000}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              disabled={submitting}
              placeholder="Chia sẻ cảm nhận sau trận, tỉ số, khoảnh khắc đáng nhớ cùng anh em..."
              className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="relative">
                <MapPin className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  maxLength={120}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  disabled={submitting}
                  placeholder="Tên sân bóng / khu vực (tuỳ chọn)"
                  className="w-full pl-9 pr-3.5 py-2 text-sm border border-zinc-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <label
                className={`flex items-center justify-center gap-2 px-4 py-2 border-2 border-dashed rounded-xl text-xs font-bold transition-colors ${
                  submitting || pendingPhotos.length >= MAX_PHOTOS_PER_POST
                    ? 'border-zinc-200 text-zinc-400 bg-zinc-50 cursor-not-allowed'
                    : 'border-emerald-300 hover:border-emerald-600 text-emerald-800 bg-emerald-50/40 cursor-pointer'
                }`}
              >
                <ImagePlus className="w-4 h-4 shrink-0" />
                <span>
                  {pendingPhotos.length > 0
                    ? `Thêm ảnh (${pendingPhotos.length}/${MAX_PHOTOS_PER_POST})`
                    : 'Chọn 1 hoặc nhiều ảnh từ thiết bị'}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ALLOWED_IMAGE_ACCEPT}
                  multiple
                  disabled={submitting || pendingPhotos.length >= MAX_PHOTOS_PER_POST}
                  onChange={(e) => handleSelectPhotos(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>

            {/* Live Previews BEFORE Posting */}
            {pendingPhotos.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-600">
                  <span className="font-semibold">
                    Xem trước trước khi đăng ({pendingPhotos.length} ảnh)
                  </span>
                  {!submitting && (
                    <button
                      type="button"
                      onClick={() => {
                        pendingPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
                        setPendingPhotos([]);
                      }}
                      className="text-red-600 hover:text-red-700 font-semibold cursor-pointer"
                    >
                      Xóa tất cả ảnh đã chọn
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                  {pendingPhotos.map((item) => (
                    <div
                      key={item.id}
                      className="relative group rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900 aspect-square"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2 py-1.5">
                        <p className="text-[10px] text-white font-medium truncate">
                          {formatFileSize(item.file.size)}
                        </p>
                      </div>
                      {!submitting && (
                        <button
                          type="button"
                          onClick={() => removePendingPhoto(item.id)}
                          aria-label={`Bỏ ảnh ${item.file.name}`}
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-zinc-950/80 hover:bg-red-600 text-white flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Real Upload Progress Bar */}
            {submitting && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-emerald-900 tabular-nums">
                  <span>{uploadStageText || 'Đang tải hình ảnh lên...'}</span>
                  <span>{uploadPercent}%</span>
                </div>
                <div className="w-full h-2 bg-emerald-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-700 transition-all duration-150"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-zinc-500">
                Định dạng hỗ trợ: JPG, JPEG, PNG, WEBP · Tối đa 10 MB/ảnh
              </span>
              <button
                type="submit"
                disabled={submitting || pendingPhotos.length === 0}
                className="px-5 py-2.5 bg-zinc-950 hover:bg-emerald-700 disabled:bg-zinc-300 text-white text-xs sm:text-sm font-bold rounded-xl inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{submitting ? `Đang tải (${uploadPercent}%)` : 'Đăng lên Football Social'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* FEED SECTION */}
      {loadingFeed ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4 animate-pulse"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-zinc-200" />
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 bg-zinc-200 rounded w-1/3" />
                  <div className="h-3 bg-zinc-100 rounded w-1/4" />
                </div>
              </div>
              <div className="aspect-[16/10] bg-zinc-100 rounded-xl" />
            </div>
          ))}
        </div>
      ) : feedError ? (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center space-y-2">
          <AlertTriangle className="w-6 h-6 text-red-600 mx-auto" />
          <p className="text-sm font-bold text-red-900">{feedError}</p>
        </div>
      ) : posts.length === 0 ? (
        <div className="bg-white border border-dashed border-zinc-300 rounded-2xl p-10 text-center space-y-2.5">
          <Camera className="w-9 h-9 text-zinc-400 mx-auto" />
          <h3 className="text-base font-extrabold text-zinc-900">
            Chưa có bài đăng hình ảnh nào trên Football Social
          </h3>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            Hãy là người đầu tiên chia sẻ ảnh trận đấu, sân bóng hoặc đội hình ra sân của bạn với cộng đồng!
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {posts.map((post) => {
            const isOwnerOrAdmin = Boolean(user && (post.authorUid === user.uid || isAdminUser));
            const authorAvatar = resolveAuthorAvatar(post);
            const gridCols =
              post.imageUrls.length === 1
                ? 'grid-cols-1'
                : post.imageUrls.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-2 sm:grid-cols-3';

            return (
              <article
                key={post.id}
                className="bg-white border border-zinc-200 rounded-2xl overflow-hidden flex flex-col"
              >
                {/* Post Header */}
                <div className="p-4 sm:p-5 flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar
                      src={authorAvatar}
                      name={post.authorName}
                      sizeClass="w-10 h-10"
                    />
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-zinc-950 truncate">
                        {post.authorName}
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 mt-0.5">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3" />
                          {post.createdAtFormatted}
                        </span>
                        {post.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-emerald-800 font-medium truncate max-w-[200px]">
                              <MapPin className="w-3 h-3 shrink-0" />
                              {post.location}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {isOwnerOrAdmin && confirmDeletePostId !== post.id && (
                    <button
                      type="button"
                      disabled={deletingPostId === post.id}
                      onClick={() => setConfirmDeletePostId(post.id)}
                      className="px-2.5 py-1.5 text-xs font-semibold text-zinc-500 hover:text-red-700 hover:bg-red-50 rounded-lg inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                      title="Xóa bài đăng"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa bài</span>
                    </button>
                  )}
                </div>

                {/* Inline Delete Post Confirmation */}
                {isOwnerOrAdmin && confirmDeletePostId === post.id && (
                  <div className="mx-4 sm:mx-5 mb-3 p-3 bg-red-50 border border-red-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-red-900">
                      Xóa bài đăng này cùng toàn bộ {post.imageUrls.length} hình ảnh?
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingPostId === post.id}
                        onClick={() => void handleDeletePost(post)}
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        {deletingPostId === post.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                      </button>
                      <button
                        type="button"
                        disabled={deletingPostId === post.id}
                        onClick={() => setConfirmDeletePostId(null)}
                        className="px-2.5 py-1.5 bg-white border border-zinc-300 text-zinc-700 font-semibold rounded-lg cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}

                {/* Caption */}
                {post.caption && (
                  <div className="px-4 sm:px-5 pb-3.5">
                    <p className="text-sm text-zinc-800 leading-relaxed whitespace-pre-line">
                      {post.caption}
                    </p>
                  </div>
                )}

                {/* Image Gallery */}
                <div className={`px-4 sm:px-5 pb-4 sm:pb-5 grid ${gridCols} gap-2`}>
                  {post.imageUrls.map((url, idx) => {
                    const photoKey = `${post.id}:${idx}`;
                    const aspectClass =
                      post.imageUrls.length === 1 ? 'aspect-[16/10]' : 'aspect-[4/3]';
                    return (
                      <div
                        key={photoKey}
                        className={`relative group rounded-xl overflow-hidden bg-zinc-900 border border-zinc-200 ${aspectClass}`}
                      >
                        <button
                          type="button"
                          onClick={() => setLightbox({ post, index: idx })}
                          className="w-full h-full block cursor-pointer relative text-left"
                          aria-label={`Xem ảnh lớn ${idx + 1} trong bài đăng của ${post.authorName}`}
                        >
                          <ResilientImage
                            src={url}
                            alt={post.caption || `Ảnh hoạt động bóng đá của ${post.authorName}`}
                            title={post.authorName}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                          <span className="absolute bottom-2 right-2 w-7 h-7 rounded-lg bg-black/60 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <ZoomIn className="w-3.5 h-3.5" />
                          </span>
                        </button>

                        {isOwnerOrAdmin && post.imageUrls.length > 1 && (
                          <button
                            type="button"
                            disabled={removingPhotoKey === photoKey}
                            onClick={() => void handleRemoveSinglePhoto(post, idx)}
                            title="Xóa ảnh này khỏi bài đăng"
                            aria-label="Xóa ảnh này khỏi bài đăng"
                            className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-zinc-950/75 hover:bg-red-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{removingPhotoKey === photoKey ? '...' : 'Xóa'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* FULLSCREEN LIGHTBOX MODAL */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex flex-col justify-between p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Xem hình ảnh kích thước lớn"
          onClick={() => setLightbox(null)}
        >
          {/* Top Bar */}
          <div
            className="flex items-center justify-between gap-4 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 min-w-0">
              <UserAvatar
                src={resolveAuthorAvatar(lightbox.post)}
                name={lightbox.post.authorName}
                sizeClass="w-9 h-9"
              />
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{lightbox.post.authorName}</p>
                <p className="text-xs text-zinc-400 tabular-nums">
                  {lightbox.post.createdAtFormatted}
                  {lightbox.post.imageUrls.length > 1
                    ? ` · Ảnh ${lightbox.index + 1} / ${lightbox.post.imageUrls.length}`
                    : ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setLightbox(null)}
              aria-label="Đóng xem ảnh"
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Main Image & Nav Arrows */}
          <div
            className="flex-1 flex items-center justify-center relative my-4 min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            {lightbox.post.imageUrls.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightbox((prev) =>
                    prev
                      ? {
                          ...prev,
                          index:
                            (prev.index - 1 + prev.post.imageUrls.length) %
                            prev.post.imageUrls.length,
                        }
                      : null
                  )
                }
                aria-label="Ảnh trước"
                className="absolute left-0 sm:left-2 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={lightbox.post.imageUrls[lightbox.index]}
              alt={lightbox.post.caption || lightbox.post.authorName}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] max-w-full rounded-xl object-contain shadow-2xl"
            />

            {lightbox.post.imageUrls.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightbox((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index + 1) % prev.post.imageUrls.length,
                        }
                      : null
                  )
                }
                aria-label="Ảnh tiếp theo"
                className="absolute right-0 sm:right-2 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Caption Footer */}
          <div
            className="max-w-3xl mx-auto text-center text-sm text-zinc-200"
            onClick={(e) => e.stopPropagation()}
          >
            {lightbox.post.caption && <p className="leading-relaxed">{lightbox.post.caption}</p>}
            {lightbox.post.location && (
              <p className="text-xs text-emerald-400 mt-1 inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {lightbox.post.location}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
