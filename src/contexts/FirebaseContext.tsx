import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  isUserAccountVerified,
  sanitizeText,
  BLUEPRINT_LIMITS,
} from '../firebase';
import { SkillLevel, UserProfile, WalletSummary } from '../types/football';
import { isValidPhoneNumber, validatePhoneOrError } from '../utils/phoneValidation';

interface RegisterPayload {
  displayName: string;
  email: string;
  phone: string;
  password: string;
  age: number;
  preferredPosition: string;
  skillLevel: SkillLevel;
  district: string;
}

interface FirebaseContextValue {
  user: User | null;
  profile: UserProfile | null;
  wallet: WalletSummary | null;
  authReady: boolean;
  privateInfoLoaded: boolean;
  hasValidPhone: boolean;
  needsPhoneNumber: boolean;
  isSigningIn: boolean;
  authError: string | null;
  isAdminUser: boolean;
  isTeamOwner: boolean;
  isAccountVerified: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (payload: RegisterPayload) => Promise<{ needsVerification: boolean }>;
  saveRequiredPhone: (rawPhone: string) => Promise<string>;
  resendVerificationEmail: () => Promise<void>;
  reloadAuthUser: () => Promise<boolean>;
  getIdToken: () => Promise<string | null>;
  refreshProfileFromServer: () => Promise<void>;
  clearAuthError: () => void;
  logout: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

const BOOTSTRAP_ADMIN_EMAIL = 'bibi01042007@gmail.com';

function translateFirebaseAuthError(
  err: unknown,
  provider: 'email' | 'google' = 'email'
): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/email-already-in-use') {
    return 'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.';
  }
  if (code === 'auth/invalid-email') return 'Địa chỉ email không hợp lệ.';
  if (code === 'auth/weak-password') return 'Mật khẩu phải có ít nhất 6 ký tự.';
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Email hoặc mật khẩu không chính xác.';
  }
  if (code === 'auth/operation-not-allowed') {
    if (provider === 'google') {
      return 'Đăng nhập Google chưa được bật hoặc chưa chọn Email hỗ trợ trong Firebase Console (Authentication → Sign-in method → Google). [auth/operation-not-allowed]';
    }
    return 'Tính năng đăng nhập Email/Mật khẩu chưa được bật trong Firebase Console (Authentication → Sign-in method → Email/Password). [auth/operation-not-allowed]';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Tên miền "${currentHost || 'hiện tại'}" chưa được thêm vào Authorized domains trong Firebase Console (Authentication → Settings → Authorized domains). [auth/unauthorized-domain]`;
  }
  if (code === 'auth/popup-blocked') {
    return 'Trình duyệt hoặc khung nhúng đang chặn cửa sổ bật lên (Popup) đăng nhập Google. Vui lòng cho phép Popup hoặc mở ứng dụng trong tab mới để đăng nhập. [auth/popup-blocked]';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất (hoặc bị chặn bởi trình duyệt/khung nhúng). Hãy thử lại hoặc mở ứng dụng trong tab mới. [auth/popup-closed-by-user]';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'Yêu cầu đăng nhập Google trước đó đã bị hủy. Vui lòng bấm thử lại một lần nữa. [auth/cancelled-popup-request]';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Email này đã được đăng ký bằng phương thức khác. Hãy đăng nhập bằng Email/Mật khẩu hoặc kiểm tra cài đặt tài khoản trong Firebase Console. [auth/account-exists-with-different-credential]';
  }
  if (code === 'auth/network-request-failed') {
    return 'Không thể kết nối tới máy chủ Google/Firebase. Vui lòng kiểm tra mạng hoặc tạm tắt trình chặn quảng cáo rồi thử lại. [auth/network-request-failed]';
  }
  if (code === 'auth/user-disabled') {
    return 'Tài khoản này đã bị vô hiệu hóa trên hệ thống. [auth/user-disabled]';
  }
  if (code === 'auth/too-many-requests') {
    return 'Quá nhiều lần thử. Vui lòng đợi ít phút rồi thử lại. [auth/too-many-requests]';
  }
  if (code) {
    return `${msg || 'Không thể xác thực tài khoản.'} [${code}]`;
  }
  return msg || 'Không thể xác thực tài khoản.';
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [baseProfile, setBaseProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<{ email: string; phone: string } | null>(null);
  const [privateInfoLoaded, setPrivateInfoLoaded] = useState(false);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAdminUser, setIsAdminUser] = useState(false);

  const bootstrapUserDoc = useCallback(
    async (
      firebaseUser: User,
      extra?: Partial<{
        displayName: string;
        phone: string;
        age: number;
        preferredPosition: string;
        skillLevel: SkillLevel;
        district: string;
      }>
    ) => {
      const token = await firebaseUser.getIdToken();
      let backendOk = false;

      try {
        const res = await fetch('/api/auth/bootstrap-profile', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            displayName: extra?.displayName || firebaseUser.displayName || 'Cầu thủ Football Hub',
            phone: extra?.phone || '',
            age: extra?.age || 25,
            preferredPosition: extra?.preferredPosition || 'Tiền vệ trung tâm (CM)',
            skillLevel: extra?.skillLevel || 'Phong trào',
            district: extra?.district || 'Quận 1, TP.HCM',
            avatarUrl: firebaseUser.photoURL || '',
          }),
        });
        if (res.ok) {
          backendOk = true;
        }
      } catch {
        backendOk = false;
      }

      // Client fallback ONLY when backend IAM is pending & account is verified (emailVerified or Facebook OAuth)
      if (!backendOk && isUserAccountVerified(firebaseUser)) {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          await setDoc(userRef, {
            uid: firebaseUser.uid,
            displayName: sanitizeText(
              extra?.displayName || firebaseUser.displayName || 'Cầu thủ Football Hub',
              BLUEPRINT_LIMITS.displayNameMax
            ),
            avatarUrl: String(firebaseUser.photoURL || '').slice(0, 500),
            role: 'PLAYER',
            ownerStatus: 'none',
            age: extra?.age || 25,
            preferredPosition: sanitizeText(
              extra?.preferredPosition || 'Tiền vệ trung tâm (CM)',
              BLUEPRINT_LIMITS.positionMax
            ),
            skillLevel: extra?.skillLevel || 'Phong trào',
            district: sanitizeText(extra?.district || 'Quận 1, TP.HCM', BLUEPRINT_LIMITS.districtMax),
            matchesPlayed: 0,
            isBanned: false,
            walletBalance: 0,
            isPublic: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const privRef = doc(db, 'users', firebaseUser.uid, 'private', 'info');
        const privSnap = await getDoc(privRef);
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            uid: firebaseUser.uid,
            email: sanitizeText(firebaseUser.email || '', 160),
            phone: sanitizeText(extra?.phone || '', 32, ''),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    },
    []
  );

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let unsubPriv: (() => void) | null = null;
    let unsubWallet: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubProfile) unsubProfile();
      if (unsubPriv) unsubPriv();
      if (unsubWallet) unsubWallet();

      setUser(firebaseUser);

      if (!firebaseUser) {
        setBaseProfile(null);
        setPrivateInfo(null);
        setPrivateInfoLoaded(true);
        setWallet(null);
        setIsAdminUser(false);
        setAuthReady(true);
        return;
      }

      setPrivateInfo(null);
      setPrivateInfoLoaded(false);

      try {
        await bootstrapUserDoc(firebaseUser);

        const emailAdmin =
          Boolean(firebaseUser.emailVerified) &&
          firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;

        let adminFlag = emailAdmin;
        if (!adminFlag) {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
            adminFlag = adminSnap.exists();
          } catch {
            adminFlag = false;
          }
        }
        setIsAdminUser(adminFlag);

        unsubProfile = onSnapshot(
          doc(db, 'users', firebaseUser.uid),
          (snap) => {
            if (!snap.exists()) return;
            const d = snap.data();
            const roleVal =
              adminFlag
                ? 'ADMIN'
                : d.role === 'TEAM_OWNER' || d.role === 'ADMIN'
                ? d.role
                : 'PLAYER';
            if (roleVal === 'ADMIN') setIsAdminUser(true);

            const resolvedAvatarUrl =
              typeof d.avatarUrl === 'string'
                ? d.avatarUrl
                : String(firebaseUser.photoURL || '');

            setBaseProfile({
              uid: firebaseUser.uid,
              displayName: String(d.displayName || firebaseUser.displayName || 'Cầu thủ'),
              avatarUrl: resolvedAvatarUrl,
              role: roleVal,
              ownerStatus: (d.ownerStatus as UserProfile['ownerStatus']) || 'none',
              age: Number(d.age || 25),
              preferredPosition: String(d.preferredPosition || 'Tiền vệ trung tâm (CM)'),
              skillLevel: (d.skillLevel as SkillLevel) || 'Phong trào',
              district: String(d.district || 'Quận 1, TP.HCM'),
              matchesPlayed: Number(d.matchesPlayed || 0),
              isBanned: Boolean(d.isBanned),
              banReason: typeof d.banReason === 'string' ? d.banReason : undefined,
              walletBalance: Number(d.walletBalance || 0),
              email: firebaseUser.email || '',
              phone: '',
            });
          },
          () => {
            // Handled cleanly if doc not bootstrapped yet
          }
        );

        unsubPriv = onSnapshot(
          doc(db, 'users', firebaseUser.uid, 'private', 'info'),
          (snap) => {
            setPrivateInfoLoaded(true);
            if (!snap.exists()) {
              setPrivateInfo({ email: firebaseUser.email || '', phone: '' });
              return;
            }
            const pd = snap.data();
            setPrivateInfo({
              email: String(pd.email || firebaseUser.email || ''),
              phone: String(pd.phone || ''),
            });
          },
          () => {
            // Ignore transient private read issue before bootstrap, still unblock loaded state
            setPrivateInfoLoaded(true);
          }
        );

        unsubWallet = onSnapshot(
          doc(db, 'wallets', firebaseUser.uid),
          (snap) => {
            if (!snap.exists()) return;
            const wd = snap.data();
            setWallet({
              uid: firebaseUser.uid,
              availableBalance: Number(wd.availableBalance || 0),
              pendingBalance: Number(wd.pendingBalance || 0),
              totalEarned: Number(wd.totalEarned || 0),
              totalSpent: Number(wd.totalSpent || 0),
            });
          },
          () => {
            // Ignore if wallets doc hasn't been created yet
          }
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Lỗi tải hồ sơ người dùng.');
      } finally {
        setAuthReady(true);
      }
    });

    return () => {
      if (unsubProfile) unsubProfile();
      if (unsubPriv) unsubPriv();
      if (unsubWallet) unsubWallet();
      unsubscribe();
    };
  }, [bootstrapUserDoc]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = translateFirebaseAuthError(err, 'google');
      setAuthError(msg);
      throw new Error(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const msg = translateFirebaseAuthError(err, 'email');
      setAuthError(msg);
      throw new Error(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const registerWithEmail = async (payload: RegisterPayload) => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, payload.email.trim(), payload.password);
      await updateProfile(cred.user, {
        displayName: payload.displayName.trim(),
      });
      await bootstrapUserDoc(cred.user, {
        displayName: payload.displayName.trim(),
        phone: payload.phone.trim(),
        age: payload.age,
        preferredPosition: payload.preferredPosition,
        skillLevel: payload.skillLevel,
        district: payload.district,
      });
      let needsVerification = !cred.user.emailVerified;
      if (needsVerification) {
        try {
          await sendEmailVerification(cred.user);
        } catch {
          needsVerification = true;
        }
      }
      return { needsVerification };
    } catch (err) {
      const msg = translateFirebaseAuthError(err, 'email');
      setAuthError(msg);
      throw new Error(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  };

  const reloadAuthUser = async () => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setUser(auth.currentUser);
    return auth.currentUser.emailVerified;
  };

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  const refreshProfileFromServer = useCallback(async () => {
    if (!auth.currentUser) return;
    await bootstrapUserDoc(auth.currentUser);
  }, [bootstrapUserDoc]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const logout = async () => {
    setAuthError(null);
    await signOut(auth);
  };

  const saveRequiredPhone = useCallback(
    async (rawPhone: string): Promise<string> => {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Vui lòng đăng nhập lại trước khi lưu số điện thoại.');
      }
      const check = validatePhoneOrError(rawPhone);
      if (!check.valid) {
        throw new Error(check.error || 'Số điện thoại không hợp lệ.');
      }
      const normalized = check.normalized;

      // 1. Try server bootstrap endpoint (also works if Admin SDK is active)
      let backendSaved = false;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/auth/bootstrap-profile', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            displayName: baseProfile?.displayName || currentUser.displayName || 'Cầu thủ Football Hub',
            phone: normalized,
            age: baseProfile?.age || 25,
            preferredPosition: baseProfile?.preferredPosition || 'Tiền vệ trung tâm (CM)',
            skillLevel: baseProfile?.skillLevel || 'Phong trào',
            district: baseProfile?.district || 'Quận 1, TP.HCM',
            avatarUrl: baseProfile?.avatarUrl || currentUser.photoURL || '',
          }),
        });
        backendSaved = res.ok;
      } catch {
        backendSaved = false;
      }

      // 2. Direct Firestore client write (authoritative when backend IAM is starter-tier)
      if (isUserAccountVerified(currentUser)) {
        const userRef = doc(db, 'users', currentUser.uid);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
          await setDoc(userRef, {
            uid: currentUser.uid,
            displayName: sanitizeText(
              baseProfile?.displayName || currentUser.displayName || 'Cầu thủ Football Hub',
              BLUEPRINT_LIMITS.displayNameMax
            ),
            avatarUrl: String(baseProfile?.avatarUrl || currentUser.photoURL || '').slice(0, 500),
            role: 'PLAYER',
            ownerStatus: 'none',
            age: baseProfile?.age || 25,
            preferredPosition: sanitizeText(
              baseProfile?.preferredPosition || 'Tiền vệ trung tâm (CM)',
              BLUEPRINT_LIMITS.positionMax
            ),
            skillLevel: baseProfile?.skillLevel || 'Phong trào',
            district: sanitizeText(
              baseProfile?.district || 'Quận 1, TP.HCM',
              BLUEPRINT_LIMITS.districtMax
            ),
            matchesPlayed: 0,
            isBanned: false,
            walletBalance: 0,
            isPublic: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const privRef = doc(db, 'users', currentUser.uid, 'private', 'info');
        const privSnap = await getDoc(privRef);
        const safeEmail = sanitizeText(
          privateInfo?.email || currentUser.email || 'user@footballhub.vn',
          160,
          'user@footballhub.vn'
        );
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            uid: currentUser.uid,
            email: safeEmail,
            phone: normalized,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(privRef, {
            email: safeEmail,
            phone: normalized,
            updatedAt: serverTimestamp(),
          });
        }
      } else if (!backendSaved) {
        throw new Error(
          'Vui lòng xác minh email trong hộp thư rồi bấm "Tôi đã xác minh" để lưu số điện thoại.'
        );
      }

      setPrivateInfo((prev) => ({
        email: prev?.email || currentUser.email || '',
        phone: normalized,
      }));
      setPrivateInfoLoaded(true);
      return normalized;
    },
    [baseProfile, privateInfo]
  );

  const profile: UserProfile | null = baseProfile
    ? {
        ...baseProfile,
        email: privateInfo?.email || baseProfile.email || user?.email || '',
        phone: privateInfo?.phone ?? baseProfile.phone ?? '',
      }
    : user && privateInfo
    ? {
        uid: user.uid,
        displayName: user.displayName || 'Cầu thủ Football Hub',
        avatarUrl: user.photoURL || '',
        role: isAdminUser ? 'ADMIN' : 'PLAYER',
        ownerStatus: isAdminUser ? 'approved' : 'none',
        age: 25,
        preferredPosition: 'Tiền vệ trung tâm (CM)',
        skillLevel: 'Phong trào',
        district: 'Quận 1, TP.HCM',
        matchesPlayed: 0,
        isBanned: false,
        walletBalance: 0,
        email: privateInfo.email || user.email || '',
        phone: privateInfo.phone || '',
      }
    : null;

  const hasValidPhone = Boolean(isValidPhoneNumber(privateInfo?.phone || profile?.phone));
  const needsPhoneNumber = Boolean(authReady && user && privateInfoLoaded && !hasValidPhone);

  const isTeamOwner = Boolean(
    profile && (profile.role === 'TEAM_OWNER' || profile.role === 'ADMIN')
  );
  const isAccountVerified = isUserAccountVerified(user);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        profile,
        wallet,
        authReady,
        privateInfoLoaded,
        hasValidPhone,
        needsPhoneNumber,
        isSigningIn,
        authError,
        isAdminUser,
        isTeamOwner,
        isAccountVerified,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        saveRequiredPhone,
        resendVerificationEmail,
        reloadAuthUser,
        getIdToken,
        refreshProfileFromServer,
        clearAuthError,
        logout,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
