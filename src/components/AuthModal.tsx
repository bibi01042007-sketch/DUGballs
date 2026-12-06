import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  LogIn,
  Mail,
  Phone,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREAS_LIST, POSITIONS_LIST } from '../data/hubAssets';
import { FIREBASE_PROJECT_ID } from '../firebase';
import { SkillLevel } from '../types/football';
import { validatePhoneOrError } from '../utils/phoneValidation';

interface AuthModalProps {
  isOpen: boolean;
  initialMode: 'login' | 'register';
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode,
  onClose,
  onSuccess,
}) => {
  const {
    signInWithEmail,
    registerWithEmail,
    signInWithGoogle,
    isSigningIn,
    authError,
    clearAuthError,
  } = useFirebase();

  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [error, setError] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);

  // Login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register fields
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState(24);
  const [preferredPosition, setPreferredPosition] = useState(POSITIONS_LIST[4]);
  const [skillLevel, setSkillLevel] = useState<SkillLevel>('Phong trào');
  const [district, setDistrict] = useState(AREAS_LIST[0]);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      clearAuthError();
    }
  }, [isOpen, initialMode, clearAuthError]);

  if (!isOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await signInWithEmail(loginEmail, loginPassword);
      onSuccess('Đăng nhập thành công! Chào mừng quay lại Football Match Hub.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const phoneCheck = validatePhoneOrError(phone);
    if (!phoneCheck.valid) {
      setError(phoneCheck.error || 'Vui lòng nhập số điện thoại hợp lệ (bắt buộc).');
      return;
    }
    try {
      const { needsVerification } = await registerWithEmail({
        displayName,
        email,
        phone: phoneCheck.normalized,
        password,
        age,
        preferredPosition,
        skillLevel,
        district,
      });
      onSuccess(
        needsVerification
          ? 'Đăng ký thành công! Vui lòng kiểm tra hộp thư để xác minh email.'
          : 'Đăng ký tài khoản Football Match Hub thành công!'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng ký tài khoản thất bại.');
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    try {
      await signInWithGoogle();
      onSuccess('Đã đăng nhập bằng tài khoản Google!');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập Google thất bại.');
    }
  };

  const displayError = error || authError;
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
  const showFirebaseConfigGuide = Boolean(
    displayError &&
      (displayError.includes('auth/operation-not-allowed') ||
        displayError.includes('auth/unauthorized-domain') ||
        displayError.includes('auth/popup-blocked') ||
        displayError.includes('auth/popup-closed-by-user') ||
        displayError.includes('auth/cancelled-popup-request') ||
        displayError.includes('auth/internal-error') ||
        displayError.includes('Google') ||
        displayError.includes('Firebase Console'))
  );

  const handleCopyHost = () => {
    if (!currentHost || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(currentHost).then(() => {
      setCopiedHost(true);
      setTimeout(() => setCopiedHost(false), 2000);
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-950 text-white rounded-t-xl">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold">
              {mode === 'login' ? 'Đăng nhập Football Match Hub' : 'Đăng ký tài khoản Player'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Segmented Mode Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                clearAuthError();
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                clearAuthError();
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Đăng ký mới
            </button>
          </div>

          {displayError && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed space-y-2.5">
              <p className="font-medium">{displayError}</p>

              {showFirebaseConfigGuide && (
                <div className="pt-2 border-t border-red-200/80 space-y-2 text-[11px] text-slate-700">
                  <p className="font-semibold text-slate-900">
                    Hướng dẫn xử lý nhanh (Project: {FIREBASE_PROJECT_ID}):
                  </p>
                  <ul className="space-y-1 list-disc pl-4">
                    <li>
                      Mở{' '}
                      <a
                        href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-emerald-700 underline inline-flex items-center gap-0.5"
                      >
                        Firebase Console → Sign-in method
                        <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      để bật <strong>Email/Password</strong> và kiểm tra <strong>Google</strong> đã bật + chọn Support email.
                    </li>
                    <li>
                      Kiểm tra{' '}
                      <a
                        href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-emerald-700 underline inline-flex items-center gap-0.5"
                      >
                        Authorized domains
                        <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      đã có tên miền:
                      {currentHost && (
                        <span className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <code className="px-1.5 py-0.5 bg-white border border-slate-200 rounded font-mono text-[10px] text-slate-800">
                            {currentHost}
                          </code>
                          <button
                            type="button"
                            onClick={handleCopyHost}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded text-[10px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            {copiedHost ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-700" />
                                Đã chép
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                Chép domain
                              </>
                            )}
                          </button>
                        </span>
                      )}
                    </li>
                  </ul>

                  {isEmbeddedIframe && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold text-[11px] transition-colors"
                    >
                      Mở ứng dụng ở tab mới (tránh chặn Popup đăng nhập)
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email đăng nhập
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="player@example.com"
                    className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Mật khẩu
                </label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <button
                type="submit"
                disabled={isSigningIn}
                className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {isSigningIn ? 'Đang đăng nhập...' : 'Đăng nhập bằng Email'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Họ và tên cầu thủ
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Nguyễn Văn An"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Số điện thoại <span className="text-red-600">*</span> (Bắt buộc)
                  </label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0901234567"
                      className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="tenban@gmail.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mật khẩu (≥ 6 ký tự)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tuổi</label>
                  <input
                    type="number"
                    min={14}
                    max={70}
                    value={age}
                    onChange={(e) => setAge(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Vị trí sở trường
                  </label>
                  <select
                    value={preferredPosition}
                    onChange={(e) => setPreferredPosition(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {POSITIONS_LIST.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Trình độ</label>
                  <select
                    value={skillLevel}
                    onChange={(e) => setSkillLevel(e.target.value as SkillLevel)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Mới chơi">Mới chơi</option>
                    <option value="Phong trào">Phong trào</option>
                    <option value="Khá">Khá</option>
                    <option value="Bán chuyên">Bán chuyên</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Khu vực</label>
                  <select
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {AREAS_LIST.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSigningIn}
                className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                {isSigningIn ? 'Đang tạo tài khoản...' : 'Tạo tài khoản Player'}
              </button>
            </form>
          )}

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink mx-3 text-[11px] text-slate-400">Hoặc tiếp tục nhanh</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => void handleGoogleLogin()}
            className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            Đăng nhập nhanh với Google
          </button>
        </div>
      </div>
    </div>
  );
};
