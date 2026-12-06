import { updateProfile } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, isUserAccountVerified } from '../firebase';
import { deleteUploadedImage, isOwnedUploadedImageUrl } from './mediaUpload';

/**
 * Persists a user's avatar URL (or empty string to reset to default avatar)
 * across Firestore user profile, Firebase Auth profile, and the user's own
 * Social activity posts, and cleans up any replaced server-stored avatar file.
 */
export async function persistAndSyncUserAvatar(params: {
  nextAvatarUrl: string;
  previousAvatarUrl?: string | null;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Vui lòng đăng nhập để cập nhật ảnh đại diện.');
  }
  if (!isUserAccountVerified(currentUser)) {
    throw new Error('Vui lòng xác minh email trước khi lưu ảnh đại diện mới.');
  }

  const cleanNext = (params.nextAvatarUrl || '').trim().slice(0, 500);
  const cleanPrev = (params.previousAvatarUrl || '').trim();

  // 1. Persist avatarUrl in primary users/{uid} document
  await updateDoc(doc(db, 'users', currentUser.uid), {
    avatarUrl: cleanNext,
    updatedAt: serverTimestamp(),
  });

  // 2. Keep Firebase Auth photoURL synchronized
  try {
    await updateProfile(currentUser, {
      photoURL: cleanNext || '',
    });
  } catch {
    // Non-fatal: Firestore users/{uid} is the authoritative source
  }

  // 3. Synchronize authorAvatarUrl across the user's own Social activity posts
  try {
    const postsSnap = await getDocs(
      query(collection(db, 'social_posts'), where('authorUid', '==', currentUser.uid))
    );
    if (!postsSnap.empty) {
      const batch = writeBatch(db);
      let count = 0;
      postsSnap.forEach((postDoc) => {
        if (count < 400) {
          batch.update(postDoc.ref, {
            authorAvatarUrl: cleanNext,
            updatedAt: serverTimestamp(),
          });
          count += 1;
        }
      });
      if (count > 0) {
        await batch.commit();
      }
    }
  } catch {
    // Non-fatal: feed also resolves live avatar from publicUsers map
  }

  // 4. Clean up previous owned uploaded avatar file if replaced or removed
  if (cleanPrev && cleanPrev !== cleanNext && isOwnedUploadedImageUrl(cleanPrev)) {
    void deleteUploadedImage(cleanPrev);
  }
}
