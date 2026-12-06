import React, { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Landmark,
  PlusCircle,
  QrCode,
  RefreshCw,
  Trash2,
  Upload,
  User,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { formatVND } from '../data/hubAssets';
import {
  BLUEPRINT_LIMITS,
  db,
  sanitizeText,
} from '../firebase';
import {
  AdminSettings,
  AppSection,
  CombineRegistration,
  HubMatch,
  HubNotification,
  MatchApplication,
  PlayerCombineStats,
  PlayerCommunityProfile,
  UserProfile,
  UserRewardWallet,
  WalletTopUpOrder,
  WalletTransaction,
  WithdrawalRequest,
} from '../types/football';
import { getRefundStatusDisplay } from '../data/cancellationPolicy';
import {
  buildCommunityProfileFallback,
  formatPositionBadge,
} from '../data/playerPositions';
import { PlayerWithdrawManager } from './DynamicCancellationPanel';
import { VIETNAM_BANKS } from '../data/vietnamBanks';
import { CommunityProfileEditorTab } from './CommunityProfileEditorTab';
import { PlayerCardCombine } from './PlayerCardCombine';
import { UserAvatar } from './UserAvatar';
import {
  ALLOWED_IMAGE_ACCEPT,
  formatFileSize,
  uploadImageWithProgress,
  validateImageFile,
} from '../services/mediaUpload';
import { validatePhoneOrError } from '../utils/phoneValidation';
import { persistAndSyncUserAvatar } from '../services/avatarSync';

const AUTO_PAYOUT_MIN = 2000;
const AUTO_PAYOUT_MAX = 500000;
const AUTO_PAYOUT_DAILY_LIMIT = 2000000;

const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalRequest['status'], string> = {
  pending: 'Chờ duyệt',
  approved: 'Đang chuyển PayOS',
  paid: 'Đã chuyển về ngân hàng',
  rejected: 'Thất bại / Hoàn ví',
};

interface WalletViewProps {
  transactions: WalletTransaction[];
  orders: WalletTopUpOrder[];
  withdrawals?: WithdrawalRequest[];
  settings?: AdminSettings;
  payosConfigured?: boolean;
  rewardWallet?: UserRewardWallet | null;
  onOpenReward?: () => void;
  onOpenTopup: () => void;
  onRequireAuth: () => void;
  onNotify?: (msg: string, isError?: boolean) => void;
}

export const WalletView: React.FC<WalletViewProps> = ({
  transactions,
  orders,
  withdrawals = [],
  settings,
  payosConfigured = false,
  rewardWallet = null,
  onOpenReward,
  onOpenTopup,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, wallet, getIdToken, refreshProfileFromServer } = useFirebase();
  const [busyOrderCode, setBusyOrderCode] = useState<number | null>(null);
  const [walletMode, setWalletMode] = useState<'transactions' | 'withdraw'>('transactions');
  const [wdAmount, setWdAmount] = useState<number>(50000);
  const [selectedBankCode, setSelectedBankCode] = useState<string>(VIETNAM_BANKS[0].code);
  const [customBankName, setCustomBankName] = useState<string>('');
  const [customBankBin, setCustomBankBin] = useState<string>('');
  const [bankAccountNumber, setBankAccountNumber] = useState<string>('');
  const [accountHolderName, setAccountHolderName] = useState<string>('');
  const [submittingWd, setSubmittingWd] = useState<boolean>(false);
  const [cancellingWdId, setCancellingWdId] = useState<string | null>(null);
  const [syncingWdId, setSyncingWdId] = useState<string | null>(null);

  if (!user) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        <div className="bg-zinc-950 text-white rounded-2xl p-8 border border-emerald-900 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Tài chính cá nhân & Đối soát
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Ví điện tử Football Match Hub
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Đăng nhập để xem số dư khả dụng bằng VNĐ, nạp tiền qua PayOS VietQR hoặc Sandbox, thanh toán trận bóng, mua sắm tại Shop và rút lợi nhuận Chủ đội bóng.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl shrink-0 cursor-pointer"
          >
            Đăng nhập để mở Ví
          </button>
        </div>

        <div className="grid sm:grid-cols-3 gap-5">
          {[
            {
              title: 'Nạp tiền PayOS VietQR',
              desc: 'Tạo mã QR chuyển khoản ngân hàng tự động cộng tiền về ví qua webhook bảo mật.',
            },
            {
              title: 'Thanh toán Trận & Shop',
              desc: 'Thanh toán phí giữ chỗ trận đấu và đơn hàng dụng cụ bóng đá chỉ với 1 chạm.',
            },
            {
              title: 'Hoàn tiền & Rút tiền minh bạch',
              desc: 'Hoàn 100% về ví nếu trận bị hủy. Chủ đội gửi lệnh rút tiền trực tiếp về ngân hàng.',
            },
          ].map((c) => (
            <div key={c.title} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <Wallet className="w-6 h-6 text-emerald-700" />
              <h2 className="text-sm font-extrabold text-zinc-950">{c.title}</h2>
              <p className="text-xs text-slate-600 leading-relaxed">{c.desc}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const available = wallet?.availableBalance ?? profile?.walletBalance ?? 0;
  const pending = wallet?.pendingBalance ?? 0;
  const pendingOrders = orders.filter((o) => o.status === 'PENDING');

  const handleSyncPendingOrder = async (orderCode: number) => {
    setBusyOrderCode(orderCode);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/wallet/orders/${orderCode}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { order?: WalletTopUpOrder; error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể kiểm tra đơn hàng.');
      if (data.order?.status === 'PAID') {
        await refreshProfileFromServer();
        onNotify?.(`Đã xác nhận thanh toán đơn #${orderCode} (${formatVND(data.order.amount)}).`);
      } else {
        onNotify?.(`Đơn #${orderCode} hiện ở trạng thái: ${data.order?.status || 'PENDING'}.`, true);
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Lỗi kiểm tra đơn PayOS.', true);
    } finally {
      setBusyOrderCode(null);
    }
  };

  const handleCancelPendingOrder = async (orderCode: number) => {
    setBusyOrderCode(orderCode);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/wallet/orders/${orderCode}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Không thể hủy đơn.');
      }
      onNotify?.(`Đã hủy đơn thanh toán #${orderCode}.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Lỗi hủy đơn PayOS.', true);
    } finally {
      setBusyOrderCode(null);
    }
  };

  const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
  const dailyUsed = withdrawals.reduce((sum, w) => {
    if (w.status === 'rejected') return sum;
    const ms = w.createdAt ? Date.parse(w.createdAt) : 0;
    if (!Number.isFinite(ms) || ms < cutoff24h) return sum;
    return sum + Number(w.amount || 0);
  }, 0);
  const dailyRemaining = Math.max(0, AUTO_PAYOUT_DAILY_LIMIT - dailyUsed);

  const handleRequestWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    const bankPreset = VIETNAM_BANKS.find((b) => b.code === selectedBankCode);
    const cleanBank = (selectedBankCode === 'CUSTOM' ? customBankName : bankPreset?.name || '').trim();
    const cleanBin = (selectedBankCode === 'CUSTOM' ? customBankBin : bankPreset?.bin || '').trim();
    const cleanAccount = bankAccountNumber.trim();
    const cleanHolder = accountHolderName.trim().toUpperCase();

    if (!Number.isInteger(wdAmount) || wdAmount < AUTO_PAYOUT_MIN || wdAmount > AUTO_PAYOUT_MAX) {
      onNotify?.(
        `Số tiền rút tự động hợp lệ từ ${formatVND(AUTO_PAYOUT_MIN)} đến ${formatVND(AUTO_PAYOUT_MAX)} mỗi lần.`,
        true
      );
      return;
    }
    if (wdAmount > available) {
      onNotify?.('Số dư khả dụng không đủ để thực hiện lệnh rút này.', true);
      return;
    }
    if (wdAmount > dailyRemaining) {
      onNotify?.(`Bạn đã đạt hạn mức rút tự động 24h (còn lại ${formatVND(dailyRemaining)}).`, true);
      return;
    }
    if (cleanBank.length < 2 || !/^\d{6}$/.test(cleanBin) || cleanAccount.length < 4 || cleanHolder.length < 2) {
      onNotify?.('Vui lòng chọn ngân hàng (mã BIN 6 số), nhập Số tài khoản và Tên chủ tài khoản hợp lệ.', true);
      return;
    }

    setSubmittingWd(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/wallet/withdrawals', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          amount: wdAmount,
          bankName: cleanBank,
          bankBin: cleanBin,
          bankAccountNumber: cleanAccount,
          accountHolderName: cleanHolder,
        }),
      });
      const data = (await res.json()) as { error?: string; note?: string; status?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể thực hiện rút tiền tự động.');
      onNotify?.(
        data.note ||
          (data.status === 'paid'
            ? `Đã chuyển khoản tự động ${formatVND(wdAmount)} về ${cleanBank}.`
            : `Đã gửi lệnh chi hộ tự động ${formatVND(wdAmount)} về ${cleanBank}.`)
      );
      setBankAccountNumber('');
      await refreshProfileFromServer();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Lỗi gửi yêu cầu rút tiền.', true);
    } finally {
      setSubmittingWd(false);
    }
  };

  const handleSyncWithdrawalPayout = async (withdrawalId: string) => {
    setSyncingWdId(withdrawalId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/wallet/withdrawals/${withdrawalId}/sync-payout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { error?: string; status?: string; approvalState?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể đồng bộ trạng thái PayOS Payout.');
      if (data.status === 'paid') {
        onNotify?.('PayOS đã xác nhận chuyển tiền thành công về ngân hàng!');
      } else if (data.status === 'rejected') {
        onNotify?.('Giao dịch chi hộ thất bại trên PayOS, hệ thống đã hoàn lại số dư vào ví.', true);
      } else {
        onNotify?.(`PayOS Payout hiện ở trạng thái: ${data.approvalState || 'PROCESSING'}.`);
      }
      await refreshProfileFromServer();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Lỗi đồng bộ PayOS Payout.', true);
    } finally {
      setSyncingWdId(null);
    }
  };

  const handleCancelWithdrawal = async (withdrawalId: string) => {
    setCancellingWdId(withdrawalId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/wallet/withdrawals/${withdrawalId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể hủy lệnh rút tiền.');
      onNotify?.('Đã hủy lệnh rút tiền và hoàn lại số dư vào ví.');
      await refreshProfileFromServer();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Lỗi hủy lệnh rút tiền.', true);
    } finally {
      setCancellingWdId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Tài chính cá nhân & Đối soát
          </p>
          <h1 className="text-3xl font-extrabold text-zinc-950 tracking-tight mt-1">
            Ví điện tử nội bộ
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setWalletMode('withdraw')}
            className={`px-4 py-2.5 text-sm font-semibold rounded-lg inline-flex items-center gap-2 border transition-colors cursor-pointer ${
              walletMode === 'withdraw'
                ? 'bg-zinc-950 text-white border-zinc-950'
                : 'bg-white text-zinc-900 border-slate-300 hover:border-zinc-900'
            }`}
          >
            <ArrowUpRight className="w-4 h-4" />
            Rút tiền
          </button>
          <button
            type="button"
            onClick={onOpenTopup}
            className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            Nạp tiền vào ví
          </button>
        </div>
      </div>

      {/* Balance Cards */}
      <div className="grid sm:grid-cols-3 gap-5">
        <div className="bg-zinc-950 text-white rounded-2xl p-6 border border-emerald-900">
          <span className="text-xs text-emerald-400 font-semibold uppercase tracking-wider">
            Số dư khả dụng
          </span>
          <p className="text-3xl font-black mt-2 tabular-nums">{formatVND(available)}</p>
          <p className="text-xs text-slate-400 mt-2">
            Dùng để thanh toán phí trận đấu, mua sắm hoặc rút về tài khoản ngân hàng.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6">
          <span className="text-xs text-slate-500 font-semibold uppercase tracking-wider">
            Số dư chờ quyết toán
          </span>
          <p className="text-3xl font-black text-zinc-950 mt-2 tabular-nums">
            {formatVND(pending)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Tiền vé cầu thủ đang tạm giữ và tự động cộng khả dụng khi trận hoàn tất.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6">
          <span className="text-xs text-slate-500 font-semibold uppercase tracking-wider">
            Tổng chi tiêu / Thu nhập
          </span>
          <p className="text-lg font-extrabold text-zinc-950 mt-2 tabular-nums">
            Đã chi: {formatVND(wallet?.totalSpent || 0)}
          </p>
          <p className="text-sm font-bold text-emerald-700 mt-1 tabular-nums">
            Đã nhận: {formatVND(wallet?.totalEarned || 0)}
          </p>
        </div>
      </div>

      {/* Football Reward Wallet Quick Card */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
            Ví thưởng Football Reward · Tích điểm đổi tiền
          </p>
          <p className="text-base font-extrabold text-zinc-950 tabular-nums">
            {((rewardWallet?.availableVnd ?? 0) / 1000).toFixed(1)} điểm khả dụng ={' '}
            <span className="text-emerald-700">{formatVND(rewardWallet?.availableVnd ?? 0)}</span>
          </p>
          <p className="text-xs text-slate-600 tabular-nums">
            Đã hoàn thành {rewardWallet?.completedMatchesCount ?? 0} trận · Tích lũy{' '}
            {((rewardWallet?.totalEarnedVnd ?? 0) / 1000).toFixed(1)} điểm · Có thể trừ trực tiếp
            khi thanh toán phí tham gia trận đấu.
          </p>
        </div>
        {onOpenReward && (
          <button
            type="button"
            onClick={onOpenReward}
            className="px-4 py-2.5 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors shrink-0 cursor-pointer"
          >
            Mở Ví thưởng &amp; BXH →
          </button>
        )}
      </div>

      {/* Active Payment Methods Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-zinc-950 uppercase tracking-wider">
            Kênh giao dịch:
          </span>
          <span className="text-slate-700 font-semibold inline-flex items-center gap-1.5">
            <QrCode className="w-3.5 h-3.5 text-emerald-700" />
            PayOS VietQR {payosConfigured ? '(Sẵn sàng)' : '(Chưa kích hoạt)'}
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-slate-700 font-semibold inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-emerald-700" />
            Ví nội bộ VNĐ
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-slate-700 font-semibold inline-flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-emerald-700" />
            Rút tự động PayOS (2.000đ – 500k/lần · 2tr/ngày)
          </span>
          {settings?.sandboxModeEnabled && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="text-amber-800 font-semibold inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-amber-700" />
                VNPay / MoMo Sandbox
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setWalletMode('withdraw')}
            className="text-xs font-bold text-zinc-900 hover:underline whitespace-nowrap cursor-pointer"
          >
            Rút tiền →
          </button>
          <button
            type="button"
            onClick={onOpenTopup}
            className="text-xs font-bold text-emerald-700 hover:underline whitespace-nowrap cursor-pointer"
          >
            Nạp tiền QR →
          </button>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
        <button
          type="button"
          onClick={() => setWalletMode('transactions')}
          className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            walletMode === 'transactions'
              ? 'bg-white text-slate-950 shadow-xs'
              : 'text-slate-600 hover:text-slate-950'
          }`}
        >
          Lịch sử giao dịch ({transactions.length})
        </button>
        <button
          type="button"
          onClick={() => setWalletMode('withdraw')}
          className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            walletMode === 'withdraw'
              ? 'bg-white text-slate-950 shadow-xs'
              : 'text-slate-600 hover:text-slate-950'
          }`}
        >
          Rút tiền về ngân hàng ({withdrawals.length})
        </button>
      </div>

      {/* Pending PayOS Orders */}
      {pendingOrders.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-amber-950 flex items-center gap-2">
            <Clock className="w-4 h-4" />
            Đơn PayOS đang chờ thanh toán ({pendingOrders.length})
          </h2>
          <div className="space-y-2">
            {pendingOrders.map((o) => (
              <div
                key={o.orderCode}
                className="bg-white border border-amber-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono font-bold text-zinc-950">#{o.orderCode}</span>
                  <span className="text-slate-600 ml-2">{o.description}</span>
                  {o.accountNumber && (
                    <span className="text-slate-500 ml-2 font-mono">· STK {o.accountNumber}</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-extrabold text-zinc-950 tabular-nums">
                    {formatVND(o.amount)}
                  </span>
                  <button
                    type="button"
                    disabled={busyOrderCode === o.orderCode}
                    onClick={() => void handleSyncPendingOrder(o.orderCode)}
                    className="px-2.5 py-1 bg-zinc-950 text-white font-semibold rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3 h-3 ${busyOrderCode === o.orderCode ? 'animate-spin' : ''}`} />
                    Kiểm tra
                  </button>
                  {o.checkoutUrl && (
                    <a
                      href={o.checkoutUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 bg-emerald-700 text-white font-semibold rounded-md whitespace-nowrap"
                    >
                      Mở PayOS
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={busyOrderCode === o.orderCode}
                    onClick={() => void handleCancelPendingOrder(o.orderCode)}
                    className="px-2.5 py-1 border border-slate-300 text-slate-700 font-semibold rounded-md whitespace-nowrap"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {walletMode === 'withdraw' ? (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Withdrawal Request Form */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-extrabold text-zinc-950">
                  Rút tiền tự động về ngân hàng
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  2.000đ – 500.000đ/lần · Còn lại 24h: {formatVND(dailyRemaining)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-slate-500">Khả dụng</p>
                <p className="text-sm font-extrabold text-emerald-700 tabular-nums">
                  {formatVND(available)}
                </p>
              </div>
            </div>

            <form onSubmit={handleRequestWithdrawal} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Số tiền muốn rút (VNĐ)
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[20000, 50000, 100000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setWdAmount(amt)}
                      className={`py-1.5 px-2 text-xs font-semibold rounded-lg border transition-colors tabular-nums cursor-pointer ${
                        wdAmount === amt
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-600'
                      }`}
                    >
                      {new Intl.NumberFormat('vi-VN').format(amt)}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={available < AUTO_PAYOUT_MIN || dailyRemaining < AUTO_PAYOUT_MIN}
                    onClick={() =>
                      setWdAmount(
                        Math.min(AUTO_PAYOUT_MAX, dailyRemaining, Math.floor(available))
                      )
                    }
                    className="py-1.5 px-2 text-xs font-semibold rounded-lg border border-slate-300 bg-slate-50 text-zinc-900 hover:border-zinc-900 disabled:opacity-40 cursor-pointer"
                  >
                    Tối đa
                  </button>
                </div>
                <input
                  type="number"
                  min={AUTO_PAYOUT_MIN}
                  max={AUTO_PAYOUT_MAX}
                  step={1}
                  required
                  value={wdAmount}
                  onChange={(e) => setWdAmount(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-semibold border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ngân hàng nhận tiền (Mã BIN NAPAS)
                </label>
                <select
                  value={selectedBankCode}
                  onChange={(e) => setSelectedBankCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                >
                  {VIETNAM_BANKS.map((bank) => (
                    <option key={bank.code} value={bank.code}>
                      {bank.name} ({bank.code} · {bank.bin})
                    </option>
                  ))}
                  <option value="CUSTOM">Ngân hàng khác (Nhập tên & mã BIN 6 số)</option>
                </select>
                {selectedBankCode === 'CUSTOM' && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={customBankName}
                      onChange={(e) => setCustomBankName(e.target.value)}
                      placeholder="Tên ngân hàng (VD: Bac A Bank)"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                    <input
                      type="text"
                      required
                      pattern="\d{6}"
                      maxLength={6}
                      value={customBankBin}
                      onChange={(e) => setCustomBankBin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Mã BIN 6 số (VD: 970409)"
                      className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Số tài khoản ngân hàng nhận
                </label>
                <input
                  type="text"
                  required
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="Nhập chính xác số tài khoản"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên chủ tài khoản (Không dấu)
                </label>
                <input
                  type="text"
                  required
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value.toUpperCase())}
                  placeholder="NGUYEN VAN A"
                  className="w-full px-3.5 py-2.5 text-sm uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                Tiền sẽ được hệ thống chuyển tự động qua PayOS Payout ngay sau khi xác nhận (giới hạn 2.000đ–500.000đ/lần, tối đa 2.000.000đ/24h, giãn cách 30 giây/lệnh). Nếu ngân hàng hoặc PayOS từ chối, số dư sẽ tự động hoàn lại ví ngay lập tức.
              </p>

              <button
                type="submit"
                disabled={submittingWd || available < AUTO_PAYOUT_MIN || dailyRemaining < AUTO_PAYOUT_MIN}
                className="w-full py-2.5 px-4 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ArrowUpRight className="w-4 h-4" />
                {submittingWd
                  ? 'Đang chuyển khoản qua PayOS...'
                  : available < AUTO_PAYOUT_MIN
                  ? 'Số dư khả dụng dưới 2.000đ'
                  : dailyRemaining < AUTO_PAYOUT_MIN
                  ? 'Đã đạt hạn mức rút 24h (2.000.000đ)'
                  : `Rút tự động ${formatVND(Number.isFinite(wdAmount) ? wdAmount : 0)}`}
              </button>
            </form>
          </div>

          {/* Withdrawal History */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-extrabold text-zinc-950">Lịch sử rút tiền tự động</h2>
              <span className="text-xs text-slate-500 tabular-nums">{withdrawals.length} lệnh</span>
            </div>

            {withdrawals.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Bạn chưa gửi yêu cầu rút tiền nào.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {withdrawals.map((w) => {
                  const hasPayosPayout = Boolean(w.adminNote && w.adminNote.includes('PayOS Payout #'));
                  return (
                    <div key={w.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-sm font-bold text-zinc-950 tabular-nums">
                          {formatVND(w.amount)} · {w.bankName}
                        </p>
                        <p className="text-xs text-slate-500">
                          STK: <span className="font-mono text-slate-700">{w.bankAccountNumber}</span>
                          <span aria-hidden="true"> · </span>
                          {w.accountHolderName}
                          <span aria-hidden="true"> · </span>
                          {w.createdAtFormatted || 'Vừa tạo'}
                        </p>
                        {w.adminNote && (
                          <p className="text-xs text-slate-600">Ghi chú: {w.adminNote}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={`text-xs font-bold ${
                            w.status === 'paid'
                              ? 'text-emerald-700'
                              : w.status === 'rejected'
                              ? 'text-red-700'
                              : w.status === 'approved'
                              ? 'text-sky-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {WITHDRAWAL_STATUS_LABELS[w.status] || w.status}
                        </span>
                        {w.status === 'approved' && hasPayosPayout && (
                          <button
                            type="button"
                            disabled={syncingWdId === w.id}
                            onClick={() => void handleSyncWithdrawalPayout(w.id)}
                            className="px-3 py-1.5 text-xs font-semibold border border-slate-300 hover:border-emerald-700 hover:text-emerald-800 text-slate-700 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <RefreshCw className={`w-3 h-3 ${syncingWdId === w.id ? 'animate-spin' : ''}`} />
                            {syncingWdId === w.id ? 'Đang kiểm tra...' : 'Đồng bộ PayOS'}
                          </button>
                        )}
                        {w.status === 'pending' && (
                          <button
                            type="button"
                            disabled={cancellingWdId === w.id}
                            onClick={() => void handleCancelWithdrawal(w.id)}
                            className="px-3 py-1.5 text-xs font-semibold border border-slate-300 hover:border-red-400 hover:text-red-700 text-slate-700 rounded-lg transition-colors cursor-pointer"
                          >
                            {cancellingWdId === w.id ? 'Đang hủy...' : 'Hủy & Hoàn ví'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Transaction Ledger */
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-extrabold text-zinc-950">Lịch sử giao dịch ví</h2>
            <span className="text-xs text-slate-500 tabular-nums">{transactions.length} giao dịch</span>
          </div>

          {transactions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Bạn chưa có giao dịch ví nào.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {transactions.map((tx) => (
                <div key={tx.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-zinc-950">
                      {tx.title}
                      {tx.isSandbox ? ' [SANDBOX]' : ''}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {tx.timestamp} · Mã: <span className="font-mono">{tx.orderCode || tx.id}</span>
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-sm font-extrabold tabular-nums ${
                        tx.amount >= 0 ? 'text-emerald-700' : 'text-zinc-950'
                      }`}
                    >
                      {tx.amount >= 0 ? '+' : ''}
                      {formatVND(tx.amount)}
                    </p>
                    <span className="text-[11px] font-semibold text-slate-500 uppercase">
                      {tx.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface ProfileViewProps {
  myApplications: MatchApplication[];
  matches?: HubMatch[];
  settings?: AdminSettings;
  notifications: HubNotification[];
  combineStats: PlayerCombineStats | null;
  allCombines?: Record<string, PlayerCombineStats>;
  combineRegistrations?: CombineRegistration[];
  allPlayers: UserProfile[];
  communityProfiles?: PlayerCommunityProfile[];
  urgent24hCount?: number;
  onNavigate?: (section: AppSection) => void;
  onPayApplication: (app: MatchApplication) => void;
  onOpenWallet: () => void;
  onOpenTopup: () => void;
  onOpenCombine: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  myApplications,
  matches = [],
  settings = {
    platformFeePercent: 5,
    teamCreationFee: 49000,
    sandboxModeEnabled: true,
    refundHoursBeforeMatch: 6,
    refundTier72hPercent: 100,
    refundTier48hPercent: 80,
    refundTier24hPercent: 60,
    refundTier12hPercent: 30,
    refundTierUnder12hPercent: 0,
    replacementRefundPercent: 90,
  },
  notifications,
  combineStats,
  allCombines = {},
  combineRegistrations = [],
  allPlayers,
  communityProfiles = [],
  urgent24hCount = 0,
  onNavigate,
  onPayApplication,
  onOpenWallet,
  onOpenTopup,
  onOpenCombine,
  onRequireAuth,
  onNotify,
}) => {
  const {
    user,
    profile,
    wallet,
    isAccountVerified,
    resendVerificationEmail,
    reloadAuthUser,
    refreshProfileFromServer,
    saveRequiredPhone,
  } = useFirebase();

  const [profileSubTab, setProfileSubTab] = useState<'account' | 'community_profile'>('account');
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatarUrl ?? '');
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [pendingAvatarPreview, setPendingAvatarPreview] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [confirmRemoveAvatar, setConfirmRemoveAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [expandedWithdrawAppId, setExpandedWithdrawAppId] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const myCommunityProfile: PlayerCommunityProfile | null = user
    ? communityProfiles.find((p) => p.uid === user.uid) ||
      (profile ? buildCommunityProfileFallback(profile) : null)
    : null;

  useEffect(() => {
    if (!profile) return;
    setDisplayName((prev) => prev || profile.displayName || '');
    setPhone((prev) => prev || profile.phone || '');
    setAvatarUrl(profile.avatarUrl ?? '');
  }, [profile?.uid, profile?.avatarUrl, profile?.displayName, profile?.phone]);

  useEffect(() => {
    return () => {
      if (pendingAvatarPreview) {
        URL.revokeObjectURL(pendingAvatarPreview);
      }
    };
  }, [pendingAvatarPreview]);

  if (!user) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        <div className="bg-zinc-950 text-white rounded-2xl p-8 border border-emerald-900 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-xl">
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-400 inline-flex items-center gap-1.5">
              <User className="w-4 h-4" />
              Hồ sơ cầu thủ & Thẻ FIFA Combine
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Hồ sơ cá nhân Football Match Hub
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Đăng nhập để cập nhật ảnh đại diện, vị trí sở trường, theo dõi lịch sử tham gia trận, quản lý Ví và nhận Thẻ chỉ số thực tế sau khi đo Combine tại sân.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <button
              type="button"
              onClick={onRequireAuth}
              className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl cursor-pointer"
            >
              Đăng nhập để mở Hồ sơ
            </button>
            <button
              type="button"
              onClick={onOpenCombine}
              className="px-5 py-3 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-sm font-semibold rounded-xl cursor-pointer"
            >
              Xem lịch Đo chỉ số
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-5">
          {[
            {
              icon: User,
              title: 'Hồ sơ thi đấu chuẩn hóa',
              desc: 'Chủ đội bóng xem tuổi, vị trí sở trường, trình độ và số trận đã tham gia khi duyệt thẻ.',
            },
            {
              icon: Activity,
              title: 'Thẻ cầu thủ Combine thực tế',
              desc: 'Đăng ký đo PAC, SHO, PAS, DRI, DEF, PHY tại sân để nhận huy hiệu Bronze đến Legend.',
            },
            {
              icon: Wallet,
              title: 'Ví & Lịch sử giữ chỗ',
              desc: 'Quản lý số dư, thanh toán trận đã duyệt và nhận thông báo hoàn tiền tự động.',
            },
          ].map((c) => (
            <div key={c.title} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <c.icon className="w-6 h-6 text-emerald-700" />
              <h2 className="text-sm font-extrabold text-zinc-950">{c.title}</h2>
              <p className="text-xs text-slate-600 leading-relaxed">{c.desc}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const clearPendingAvatar = () => {
    if (pendingAvatarPreview) {
      URL.revokeObjectURL(pendingAvatarPreview);
    }
    setPendingAvatarFile(null);
    setPendingAvatarPreview(null);
    setUploadProgress(0);
    if (avatarInputRef.current) {
      avatarInputRef.current.value = '';
    }
  };

  const handleSelectAvatarFile = (file: File) => {
    try {
      validateImageFile(file);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tệp hình ảnh không hợp lệ.', true);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
      return;
    }
    if (pendingAvatarPreview) {
      URL.revokeObjectURL(pendingAvatarPreview);
    }
    setPendingAvatarFile(file);
    setPendingAvatarPreview(URL.createObjectURL(file));
    setConfirmRemoveAvatar(false);
    setUploadProgress(0);
  };

  const handleConfirmAvatarUpload = async () => {
    if (!pendingAvatarFile) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi lưu ảnh đại diện.', true);
      return;
    }
    setUploadingAvatar(true);
    setUploadProgress(5);
    try {
      const previousUrl = profile?.avatarUrl || '';
      const uploaded = await uploadImageWithProgress({
        folder: 'avatars',
        file: pendingAvatarFile,
        onProgress: (pct) => setUploadProgress(pct),
      });
      await persistAndSyncUserAvatar({
        nextAvatarUrl: uploaded.url,
        previousAvatarUrl: previousUrl,
      });
      setAvatarUrl(uploaded.url);
      clearPendingAvatar();
      await refreshProfileFromServer();
      onNotify('Đã tải lên và đồng bộ ảnh đại diện mới thành công!');
    } catch (err) {
      setUploadProgress(0);
      onNotify(err instanceof Error ? err.message : 'Không thể tải ảnh đại diện.', true);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi xóa ảnh đại diện.', true);
      return;
    }
    setRemovingAvatar(true);
    try {
      const previousUrl = profile?.avatarUrl || avatarUrl;
      await persistAndSyncUserAvatar({
        nextAvatarUrl: '',
        previousAvatarUrl: previousUrl,
      });
      clearPendingAvatar();
      setAvatarUrl('');
      setConfirmRemoveAvatar(false);
      await refreshProfileFromServer();
      onNotify('Đã xóa ảnh đại diện và chuyển về ảnh mặc định.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa ảnh đại diện.', true);
    } finally {
      setRemovingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi lưu thay đổi hồ sơ.', true);
      return;
    }
    const phoneCheck = validatePhoneOrError(phone);
    if (!phoneCheck.valid) {
      onNotify(phoneCheck.error || 'Số điện thoại là bắt buộc và phải hợp lệ.', true);
      return;
    }
    setSaving(true);
    try {
      let finalAvatarUrl = avatarUrl;
      const previousUrl = profile?.avatarUrl || '';

      // If user selected a new photo but clicked "Lưu thông tin hồ sơ" directly, upload it cleanly first
      if (pendingAvatarFile) {
        setUploadingAvatar(true);
        const uploaded = await uploadImageWithProgress({
          folder: 'avatars',
          file: pendingAvatarFile,
          onProgress: (pct) => setUploadProgress(pct),
        });
        finalAvatarUrl = uploaded.url;
        setAvatarUrl(uploaded.url);
        clearPendingAvatar();
        setUploadingAvatar(false);
      }

      await updateDoc(doc(db, 'users', user.uid), {
        displayName: sanitizeText(displayName || profile?.displayName || 'Cầu thủ', BLUEPRINT_LIMITS.displayNameMax),
        avatarUrl: finalAvatarUrl,
        isPublic: true,
        updatedAt: serverTimestamp(),
      });

      if (finalAvatarUrl !== previousUrl) {
        await persistAndSyncUserAvatar({
          nextAvatarUrl: finalAvatarUrl,
          previousAvatarUrl: previousUrl,
        });
      }

      await saveRequiredPhone(phoneCheck.normalized);
      setPhone(phoneCheck.normalized);

      await refreshProfileFromServer();
      onNotify('Đã lưu và đồng bộ thông tin tài khoản.');
    } catch (err) {
      setUploadingAvatar(false);
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật hồ sơ.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleCancelPendingApp = async (appId: string) => {
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi hủy đơn.', true);
      return;
    }
    try {
      await updateDoc(doc(db, 'match_applications', appId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      onNotify('Đã hủy yêu cầu tham gia trận đấu.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể hủy đơn.', true);
    }
  };

  const handleMarkNotifRead = async (notifId: string) => {
    if (!isAccountVerified) return;
    try {
      await updateDoc(doc(db, 'notifications', notifId), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore silent read mark failure
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {!isAccountVerified && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
            <span>
              Email <strong>{user.email}</strong> chưa được xác minh. Hãy kiểm tra hộp thư để kích hoạt đầy đủ quyền tạo trận, đánh giá và chỉnh sửa hồ sơ.
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={async () => {
                await resendVerificationEmail();
                onNotify('Đã gửi lại liên kết xác minh tới email của bạn.');
              }}
              className="px-3 py-1.5 bg-white border border-amber-400 text-amber-900 text-xs font-semibold rounded-lg"
            >
              Gửi lại email xác minh
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await reloadAuthUser();
                onNotify(
                  ok ? 'Xác minh email thành công!' : 'Email vẫn chưa được xác nhận.',
                  !ok
                );
              }}
              className="px-3 py-1.5 bg-amber-800 text-white text-xs font-semibold rounded-lg"
            >
              Tôi đã xác minh
            </button>
          </div>
        </div>
      )}

      {/* Unified Profile Section Tabs */}
      <div className="bg-zinc-950 text-white rounded-2xl p-2 flex flex-col sm:flex-row gap-2 border border-emerald-900/60">
        <button
          type="button"
          onClick={() => setProfileSubTab('account')}
          className={`flex-1 px-4 py-3 rounded-xl text-left transition-colors cursor-pointer flex items-center gap-3 ${
            profileSubTab === 'account'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white/5 text-slate-200 hover:bg-white/10'
          }`}
        >
          <User className="w-5 h-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-bold text-sm truncate">Tài khoản, Lịch sử &amp; Chỉ số Combine</p>
            <p
              className={`text-[11px] truncate ${
                profileSubTab === 'account' ? 'text-emerald-100' : 'text-slate-400'
              }`}
            >
              Thông tin tài khoản, ví, đơn đặt sân và thẻ cầu thủ Combine
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setProfileSubTab('community_profile')}
          className={`flex-1 px-4 py-3 rounded-xl text-left transition-colors cursor-pointer flex items-center gap-3 ${
            profileSubTab === 'community_profile'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white/5 text-slate-200 hover:bg-white/10'
          }`}
        >
          <UserCheck className="w-5 h-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-bold text-sm truncate">Hồ sơ cầu thủ cộng đồng</p>
            <p
              className={`text-[11px] truncate ${
                profileSubTab === 'community_profile' ? 'text-emerald-100' : 'text-slate-400'
              }`}
            >
              {myCommunityProfile
                ? `${formatPositionBadge(myCommunityProfile.primaryPosition)} · Vị trí, chân thuận, giờ rảnh & giới thiệu`
                : 'Cập nhật 15 vị trí, chân thuận, khung giờ rảnh & trạng thái tìm đội'}
            </p>
          </div>
        </button>
      </div>

      {profileSubTab === 'community_profile' ? (
        <CommunityProfileEditorTab
          myProfile={myCommunityProfile}
          urgent24hCount={urgent24hCount}
          onNavigate={onNavigate || (() => {})}
          onRequireAuth={onRequireAuth}
          onNotify={onNotify}
        />
      ) : (
        <>
          <div className="grid lg:grid-cols-12 gap-8">
        {/* Left: Edit Player Profile */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
        >
          <div className="space-y-4">
            <div className="flex items-start gap-4">
              <div className="relative shrink-0">
                <UserAvatar
                  src={pendingAvatarPreview || avatarUrl}
                  name={displayName || profile?.displayName || user.displayName || 'Cầu thủ'}
                  sizeClass="w-20 h-20"
                  roundedClass="rounded-2xl"
                  className={pendingAvatarPreview ? 'ring-2 ring-emerald-600 ring-offset-2' : 'border border-slate-200'}
                />
                {pendingAvatarPreview && (
                  <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 bg-emerald-700 text-white text-[10px] font-bold rounded whitespace-nowrap">
                    Xem trước
                  </span>
                )}
              </div>

              <div className="space-y-2 min-w-0 flex-1">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    {profile?.role || 'PLAYER'} · {profile?.matchesPlayed || 0} trận đã đá
                  </p>
                  <h2 className="text-xl font-extrabold text-zinc-950 truncate">
                    {profile?.displayName || user.displayName || 'Cầu thủ'}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-950 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold cursor-pointer transition-colors">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{avatarUrl || pendingAvatarPreview ? 'Đổi ảnh đại diện' : 'Tải ảnh đại diện'}</span>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept={ALLOWED_IMAGE_ACCEPT}
                      className="hidden"
                      disabled={uploadingAvatar || removingAvatar}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleSelectAvatarFile(f);
                      }}
                    />
                  </label>

                  {avatarUrl && !pendingAvatarPreview && !confirmRemoveAvatar && (
                    <button
                      type="button"
                      disabled={uploadingAvatar || removingAvatar}
                      onClick={() => setConfirmRemoveAvatar(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 hover:border-red-300 hover:text-red-700 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa ảnh</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Hỗ trợ JPG, JPEG, PNG, WEBP · Tối đa 10 MB.
                </p>
              </div>
            </div>

            {pendingAvatarFile && pendingAvatarPreview && (
              <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-emerald-950 truncate">
                    Ảnh đã chọn: {pendingAvatarFile.name} ({formatFileSize(pendingAvatarFile.size)})
                  </span>
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={clearPendingAvatar}
                    className="text-slate-500 hover:text-zinc-950 p-1 cursor-pointer"
                    aria-label="Hủy chọn ảnh"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {uploadingAvatar && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-900 tabular-nums">
                      <span>Đang tải ảnh lên hệ thống lưu trữ...</span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <div className="w-full h-2 bg-emerald-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-700 transition-all duration-150"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => void handleConfirmAvatarUpload()}
                    className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAvatar ? `Đang tải (${uploadProgress}%)` : 'Lưu ảnh đại diện'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={clearPendingAvatar}
                    className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Hủy chọn
                  </button>
                </div>
              </div>
            )}

            {confirmRemoveAvatar && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-red-900 font-semibold">
                  Xóa ảnh đại diện hiện tại và dùng ảnh mặc định?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={removingAvatar}
                    onClick={() => void handleRemoveAvatar()}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg cursor-pointer"
                  >
                    {removingAvatar ? 'Đang xóa...' : 'Xác nhận xóa'}
                  </button>
                  <button
                    type="button"
                    disabled={removingAvatar}
                    onClick={() => setConfirmRemoveAvatar(false)}
                    className="px-2.5 py-1.5 bg-white border border-slate-300 text-slate-700 font-semibold rounded-lg cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Họ và tên</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={profile?.displayName}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Số điện thoại <span className="text-red-600">*</span> (Bắt buộc)
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={profile?.phone || '0901234567'}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving || uploadingAvatar}
            className="w-full py-2.5 bg-zinc-950 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {saving ? 'Đang lưu...' : 'Lưu thông tin tài khoản'}
          </button>

          <button
            type="button"
            onClick={() => setProfileSubTab('community_profile')}
            className="w-full py-2 px-3 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold rounded-lg transition-colors cursor-pointer"
          >
            Chỉnh sửa vị trí, tuổi, trình độ &amp; khu vực tại Hồ sơ cầu thủ cộng đồng →
          </button>
        </form>

        {/* Right: Wallet Quick Summary, My Match Applications & Notifications */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-zinc-950 text-white rounded-2xl p-6 border border-emerald-900 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Ví của tôi
              </p>
              <p className="text-2xl font-black mt-1 tabular-nums">
                {formatVND(wallet?.availableBalance ?? profile?.walletBalance ?? 0)}
              </p>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                Chờ quyết toán: {formatVND(wallet?.pendingBalance ?? 0)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onOpenTopup}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Nạp tiền
              </button>
              <button
                type="button"
                onClick={onOpenWallet}
                className="px-4 py-2 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wallet className="w-4 h-4 text-emerald-400" />
                Xem chi tiết Ví
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-extrabold text-zinc-950">
                Lịch sử đăng ký & Thanh toán trận đấu
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {myApplications.length} đơn
              </span>
            </div>

            {myApplications.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Bạn chưa đăng ký tham gia trận đấu nào.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {myApplications.map((a) => {
                  const matchedMatch = matches.find((m) => m.id === a.matchId);
                  const statusDisplay = getRefundStatusDisplay(a);
                  const statusToneClass: Record<typeof statusDisplay.tone, string> = {
                    emerald: 'bg-emerald-100 text-emerald-900',
                    amber: 'bg-amber-100 text-amber-900',
                    sky: 'bg-sky-100 text-sky-900',
                    rose: 'bg-rose-100 text-rose-900',
                    slate: 'bg-slate-100 text-slate-700',
                  };
                  const canOpenWithdraw =
                    (a.status === 'paid' &&
                      a.paymentStatus === 'paid' &&
                      matchedMatch?.status !== 'completed' &&
                      matchedMatch?.status !== 'cancelled') ||
                    a.status === 'withdrawn';
                  const isExpanded = expandedWithdrawAppId === a.id;

                  return (
                    <div key={a.id} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-zinc-950">{a.matchTitle}</p>
                          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {a.teamName} · Đã đóng: {formatVND(a.totalPayable ?? a.ticketPrice)} ·{' '}
                            {a.appliedAtFormatted}
                            {matchedMatch ? ` · Đá lúc ${matchedMatch.startTime} (${matchedMatch.matchDate})` : ''}
                          </p>
                          {a.replacedPlayerName && (
                            <p className="text-[11px] font-semibold text-sky-700 mt-1">
                              Suất thay thế cho {a.replacedPlayerName}
                            </p>
                          )}
                          {a.status === 'withdrawn' && (
                            <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                              Đã hoàn: <strong className="text-emerald-700">{formatVND(a.refundAmount ?? 0)}</strong>
                              {' · '}Phí hủy: <strong className="text-rose-700">{formatVND(a.cancellationFeeAmount ?? 0)}</strong>
                              {a.replacedByPlayerName && (
                                <> · Đã được <strong className="text-sky-700">{a.replacedByPlayerName}</strong> thay thế</>
                              )}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {a.status === 'approved' && a.paymentStatus !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => onPayApplication(a)}
                              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg"
                            >
                              Thanh toán ngay
                            </button>
                          )}
                          {a.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => void handleCancelPendingApp(a.id)}
                              className="px-3 py-1.5 border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold rounded-lg"
                            >
                              Hủy đơn
                            </button>
                          )}
                          {canOpenWithdraw && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedWithdrawAppId((prev) => (prev === a.id ? null : a.id))
                              }
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                                a.status === 'paid'
                                  ? 'border-rose-300 text-rose-800 bg-rose-50 hover:bg-rose-100'
                                  : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50'
                              }`}
                            >
                              {isExpanded
                                ? 'Thu gọn'
                                : a.status === 'paid'
                                  ? 'Tính hoàn tiền / Rút trận'
                                  : 'Chi tiết hoàn tiền'}
                            </button>
                          )}
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded ${statusToneClass[statusDisplay.tone]}`}
                          >
                            {statusDisplay.label}
                          </span>
                        </div>
                      </div>

                      {isExpanded && (
                        <PlayerWithdrawManager
                          application={a}
                          settings={settings}
                          matchStatus={matchedMatch?.status}
                          onWithdrawn={() => setExpandedWithdrawAppId(a.id)}
                          onNotify={onNotify}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
                <Bell className="w-4 h-4 text-emerald-700" />
                Thông báo hệ thống
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {notifications.filter((n) => !n.read).length} chưa đọc
              </span>
            </div>

            {notifications.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">Chưa có thông báo mới.</div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => !n.read && void handleMarkNotifRead(n.id)}
                    className={`p-4 cursor-pointer transition-colors ${
                      n.read ? 'bg-white' : 'bg-emerald-50/60 hover:bg-emerald-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-zinc-950 flex items-center gap-1.5">
                        {n.read && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />}
                        {n.title}
                      </span>
                      <span className="text-slate-500">{n.createdAtFormatted}</span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">{n.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Combine Testing Registration Shortcut */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 inline-flex items-center gap-1.5">
            <Activity className="w-4 h-4" />
            Đăng ký đo chỉ số Combine
          </p>
          {combineRegistrations.length > 0 ? (
            <p className="text-sm font-semibold text-zinc-950">
              Lượt mới nhất: {combineRegistrations[0].sessionTitle} ({combineRegistrations[0].sessionDate}) ·{' '}
              <span className="text-emerald-700">
                {combineRegistrations[0].status === 'measured'
                  ? 'Đã đo xong'
                  : combineRegistrations[0].status === 'registered'
                  ? 'Chờ ra sân đo'
                  : 'Đã hủy'}
              </span>
            </p>
          ) : (
            <p className="text-sm text-slate-600">
              Bạn chưa đăng ký buổi kiểm tra chỉ số nào. Đăng ký để nhận Thẻ FIFA chính thức từ Người đo.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenCombine}
          className="px-4 py-2.5 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors shrink-0 cursor-pointer"
        >
          Mở trang Đăng ký đo chỉ số
        </button>
      </div>

      {/* Player Card & Combine Testing Stats */}
      {profile && (
        <PlayerCardCombine
          playerProfile={profile}
          combineStats={combineStats}
          allPlayers={allPlayers}
          allCombines={allCombines}
          onOpenCombineRegister={onOpenCombine}
          onNotify={onNotify}
        />
      )}
        </>
      )}
    </div>
  );
};
