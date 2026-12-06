import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LogOut,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { validatePhoneOrError } from '../utils/phoneValidation';

interface PhoneRequiredGateModalProps {
  onSuccess: (msg: string) => void;
}

export const PhoneRequiredGateModal: React.FC<PhoneRequiredGateModalProps> = ({
  onSuccess,
}) => {
  const {
    user,
    profile,
    isAccountVerified,
    needsPhoneNumber,
    saveRequiredPhone,
    resendVerificationEmail,
    reloadAuthUser,
    logout,
  } = useFirebase();

  const [phoneInput, setPhoneInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);

  if (!needsPhoneNumber || !user) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validatePhoneOrError(phoneInput);
    if (!check.valid) {
      setError(check.error || 'Số điện thoại không hợp lệ.');
      return;
    }

    setSaving(true);
    try {
      await saveRequiredPhone(check.normalized);
      onSuccess('Đã lưu số điện thoại thành công! Bạn đã có thể tham gia đầy đủ mọi hoạt động.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể lưu số điện thoại. Vui lòng thử lại.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    setVerifyingEmail(true);
    setError(null);
    try {
      const ok = await reloadAuthUser();
      if (!ok) {
        setError('Email vẫn chưa được xác minh. Vui lòng kiểm tra hộp thư (kể cả mục Spam).');
      } else {
        onSuccess('Xác minh email thành công! Giờ bạn có thể lưu số điện thoại.');
      }
    } finally {
      setVerifyingEmail(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-zinc-950/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Bắt buộc cập nhật số điện thoại"
    >
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-emerald-900/20 overflow-hidden my-auto">
        {/* Top Banner */}
        <div className="bg-zinc-950 text-white px-6 py-5 border-b border-emerald-900/50">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[11px] font-extrabold uppercase tracking-wider mb-3">
            <ShieldCheck className="w-3.5 h-3.5" />
            Bước bắt buộc
          </div>
          <h2 className="text-xl font-black tracking-tight">
            Cập nhật số điện thoại để tiếp tục
          </h2>
          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
            Xin chào <strong className="text-white">{profile?.displayName || user.displayName || 'bạn'}</strong>. Điền số điện thoại là bắt buộc trước khi bạn tham gia trận đấu, tạo hoặc gia nhập đội bóng, đăng ký Combine hay sử dụng các tính năng cộng đồng.
          </p>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {!isAccountVerified && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Email <strong>{user.email}</strong> chưa được xác minh. Nếu không lưu được trực tiếp, vui lòng xác minh email trước.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await resendVerificationEmail();
                    onSuccess('Đã gửi lại email xác minh.');
                  }}
                  className="px-2.5 py-1.5 bg-white border border-amber-400 text-amber-900 font-bold rounded-lg cursor-pointer"
                >
                  Gửi lại email
                </button>
                <button
                  type="button"
                  disabled={verifyingEmail}
                  onClick={() => void handleCheckEmailVerified()}
                  className="px-2.5 py-1.5 bg-amber-800 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {verifyingEmail ? 'Đang kiểm tra...' : 'Tôi đã xác minh'}
                </button>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="mandatory-phone-input"
              className="block text-xs font-extrabold text-zinc-800 mb-1.5"
            >
              Số điện thoại liên hệ <span className="text-red-600">*</span>
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-emerald-700 absolute left-3.5 top-3" />
              <input
                id="mandatory-phone-input"
                type="tel"
                inputMode="tel"
                autoFocus
                required
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="VD: 0901234567"
                className="w-full pl-10 pr-4 py-2.5 text-sm font-semibold border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 tabular-nums"
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
              Số điện thoại được bảo mật trong dữ liệu riêng tư tài khoản, dùng để chủ sân/chủ đội liên hệ xác nhận kèo bóng và hỗ trợ hoàn tiền khi cần.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-extrabold rounded-xl inline-flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? 'Đang lưu số điện thoại...' : 'Xác nhận & Tiếp tục'}
          </button>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span className="truncate max-w-[230px]">
              {user.email || profile?.displayName || user.displayName}
            </span>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1 font-bold text-slate-600 hover:text-red-600 cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Đăng xuất
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
