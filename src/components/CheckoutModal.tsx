import React, { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { formatVND } from '../data/hubAssets';
import {
  AdminSettings,
  MatchApplication,
  PaymentGateway,
  RewardPaymentSource,
  WalletTopUpOrder,
} from '../types/football';
import { CancellationPolicyDisclosure } from './DynamicCancellationPanel';

interface CheckoutModalProps {
  open: boolean;
  mode: 'match_payment' | 'wallet_topup';
  application?: MatchApplication | null;
  settings: AdminSettings;
  payosConfigured: boolean;
  rewardAvailableVnd?: number;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

interface SandboxPendingPayment {
  id: string;
  gateway: 'vnpay_sandbox' | 'momo_sandbox';
  grossAmount: number;
  externalOrderCode: string;
}

const PRESET_TOPUP_AMOUNTS = [50000, 100000, 200000, 500000];

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  open,
  mode,
  application,
  settings,
  payosConfigured,
  rewardAvailableVnd = 0,
  onClose,
  onSuccess,
}) => {
  const { wallet, profile, getIdToken, refreshProfileFromServer } = useFirebase();
  const [gateway, setGateway] = useState<PaymentGateway>(
    mode === 'match_payment' ? 'wallet' : payosConfigured ? 'payos_vietqr' : 'vnpay_sandbox'
  );
  const [paymentSource, setPaymentSource] = useState<RewardPaymentSource>('main_wallet');
  const [rewardAmountToUse, setRewardAmountToUse] = useState<number>(0);
  const [topupAmount, setTopupAmount] = useState<number>(100000);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<WalletTopUpOrder | null>(null);
  const [sandboxPayment, setSandboxPayment] = useState<SandboxPendingPayment | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const handledPaidOrderRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setActiveOrder(null);
      setSandboxPayment(null);
      setSubmitting(false);
      handledPaidOrderRef.current = null;
      return;
    }
    setError(null);
    setActiveOrder(null);
    setSandboxPayment(null);
    handledPaidOrderRef.current = null;
    setPaymentSource('main_wallet');
    setRewardAmountToUse(Math.min(rewardAvailableVnd, application?.ticketPrice ?? 0));
    if (mode === 'match_payment') {
      setGateway('wallet');
    } else {
      setGateway(payosConfigured ? 'payos_vietqr' : 'vnpay_sandbox');
    }
  }, [open, mode, payosConfigured, rewardAvailableVnd, application?.ticketPrice]);

  useEffect(() => {
    if (!activeOrder || activeOrder.status !== 'PENDING') return;
    const updateCountdown = () => {
      const rem = Math.max(0, activeOrder.expiredAt - Math.floor(Date.now() / 1000));
      setSecondsLeft(rem);
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [activeOrder]);

  useEffect(() => {
    if (!open || !activeOrder || activeOrder.status !== 'PENDING') return;
    const orderCode = activeOrder.orderCode;
    const orderAmount = activeOrder.amount;
    let isUnmounted = false;

    const handlePaidTransition = async (paidOrder: Partial<WalletTopUpOrder>) => {
      if (isUnmounted || handledPaidOrderRef.current === orderCode) return;
      handledPaidOrderRef.current = orderCode;
      setActiveOrder((prev) => (prev ? { ...prev, ...paidOrder, status: 'PAID' } : prev));
      await refreshProfileFromServer();
      if (!isUnmounted) {
        onSuccess(
          mode === 'match_payment'
            ? 'Đã xác nhận thanh toán trận bóng qua PayOS VietQR.'
            : `Đã nạp thành công ${formatVND(paidOrder.amount ?? orderAmount)} vào ví.`
        );
      }
    };

    const unsubRealtime = onSnapshot(
      doc(db, 'wallet_orders', String(orderCode)),
      (snap) => {
        if (isUnmounted || !snap.exists()) return;
        const data = snap.data() as Partial<WalletTopUpOrder>;
        if (data.status === 'PAID') {
          void handlePaidTransition(data);
        } else if (data.status === 'CANCELLED' || data.status === 'EXPIRED') {
          setActiveOrder((prev) => (prev ? { ...prev, ...data, status: data.status! } : prev));
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `wallet_orders/${orderCode}`);
        } catch {
          // Keep HTTP polling active if realtime listener encounters transient issue
        }
      }
    );

    const poll = setInterval(async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetch(`/api/wallet/orders/${orderCode}/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { order?: WalletTopUpOrder };
        if (data.order && !isUnmounted) {
          if (data.order.status === 'PAID') {
            await handlePaidTransition(data.order);
          } else {
            setActiveOrder(data.order);
          }
        }
      } catch {
        // Ignore transient polling failure
      }
    }, 3500);

    return () => {
      isUnmounted = true;
      unsubRealtime();
      clearInterval(poll);
    };
  }, [open, activeOrder?.orderCode, activeOrder?.status, activeOrder?.amount, getIdToken, mode, onSuccess, refreshProfileFromServer]);

  if (!open) return null;

  const availableBalance = wallet?.availableBalance ?? profile?.walletBalance ?? 0;
  const ticketPrice = application?.ticketPrice ?? 0;
  const feeRate = application?.platformFeeRate ?? settings.platformFeePercent;

  const safeRewardAvail = Math.max(0, Math.round(rewardAvailableVnd));
  const maxUsableReward = Math.min(safeRewardAvail, ticketPrice);
  const effectiveRewardUsed =
    gateway !== 'wallet' || paymentSource === 'main_wallet'
      ? 0
      : paymentSource === 'reward_wallet'
      ? ticketPrice
      : Math.min(maxUsableReward, Math.max(0, Math.floor(Number(rewardAmountToUse) || 0)));
  const effectiveMainUsed =
    gateway !== 'wallet' ? ticketPrice : Math.max(0, ticketPrice - effectiveRewardUsed);
  const canPayWithSelectedWallet =
    effectiveRewardUsed <= safeRewardAvail && effectiveMainUsed <= availableBalance;

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 1800);
  };

  const handlePayMatch = async () => {
    if (!application) return;
    setError(null);
    setSubmitting(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/applications/${application.id}/pay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          gateway,
          paymentSource: gateway === 'wallet' ? paymentSource : 'main_wallet',
          rewardAmountToUse: gateway === 'wallet' ? effectiveRewardUsed : 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể thanh toán trận đấu.');
      }
      if (gateway === 'wallet') {
        await refreshProfileFromServer();
        const usedReward = Number(data.rewardUsedVnd ?? effectiveRewardUsed ?? 0);
        const usedMain = Number(data.mainWalletUsedVnd ?? effectiveMainUsed ?? 0);
        const breakdown =
          usedReward > 0 && usedMain > 0
            ? `Ví thưởng ${formatVND(usedReward)} + Ví chính ${formatVND(usedMain)}`
            : usedReward > 0
            ? `100% Ví thưởng (${formatVND(usedReward)})`
            : `Ví chính (${formatVND(usedMain)})`;
        onSuccess(`Thanh toán thành công (${breakdown}) cho trận "${application.matchTitle}".`);
        onClose();
        return;
      }
      if (gateway === 'payos_vietqr' && data.order) {
        setActiveOrder(data.order as WalletTopUpOrder);
        return;
      }
      if (data.isSandbox && data.payment) {
        setSandboxPayment(data.payment as SandboxPendingPayment);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi thanh toán.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateTopup = async () => {
    setError(null);
    if (!Number.isInteger(topupAmount) || topupAmount < 2000 || topupAmount > 500000) {
      setError('Số tiền nạp hợp lệ từ 2.000 đ đến 500.000 đ.');
      return;
    }
    setSubmitting(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');

      if (gateway === 'payos_vietqr') {
        const res = await fetch('/api/wallet/topup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ amount: topupAmount }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Không thể tạo đơn PayOS.');
        if (data.order) {
          setActiveOrder(data.order as WalletTopUpOrder);
        }
      } else {
        const res = await fetch('/api/wallet/topup-sandbox', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ amount: topupAmount, gateway }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Không thể tạo giao dịch Sandbox.');
        if (data.payment) {
          setSandboxPayment(data.payment as SandboxPendingPayment);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tạo giao dịch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSandboxConfirm = async (outcome: 'success' | 'failed') => {
    if (!sandboxPayment) return;
    setError(null);
    setSubmitting(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/payments/sandbox/${sandboxPayment.id}/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ outcome }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể xác nhận callback Sandbox.');

      await refreshProfileFromServer();
      if (outcome === 'success') {
        onSuccess(
          mode === 'match_payment'
            ? `[Sandbox] Đã xác nhận thanh toán thử nghiệm ${formatVND(sandboxPayment.grossAmount)}.`
            : `[Sandbox] Đã cộng ${formatVND(sandboxPayment.grossAmount)} vào ví thử nghiệm.`
        );
        onClose();
      } else {
        setSandboxPayment(null);
        setError('Giao dịch Sandbox đã được đánh dấu Thất bại theo phản hồi thử nghiệm.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xác nhận Sandbox.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckPayOSStatus = async () => {
    if (!activeOrder) return;
    setCheckingStatus(true);
    setError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/wallet/orders/${activeOrder.orderCode}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { order?: WalletTopUpOrder; error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể kiểm tra trạng thái đơn PayOS.');
      if (data.order) {
        setActiveOrder(data.order);
        if (data.order.status === 'PAID') {
          if (handledPaidOrderRef.current !== data.order.orderCode) {
            handledPaidOrderRef.current = data.order.orderCode;
            await refreshProfileFromServer();
            onSuccess(
              mode === 'match_payment'
                ? 'Đã xác nhận thanh toán trận bóng qua PayOS VietQR.'
                : `Đã nạp thành công ${formatVND(data.order.amount)} vào ví.`
            );
          }
        } else if (data.order.status === 'CANCELLED' || data.order.status === 'EXPIRED') {
          setError(`Đơn PayOS #${data.order.orderCode} đã chuyển sang trạng thái ${data.order.status}.`);
        } else {
          setError('Hệ thống chưa ghi nhận giao dịch chuyển khoản. Nếu bạn vừa chuyển, vui lòng đợi vài giây rồi kiểm tra lại.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi kiểm tra trạng thái PayOS.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleCancelPayOS = async () => {
    if (!activeOrder) return;
    setSubmitting(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      await fetch(`/api/wallet/orders/${activeOrder.orderCode}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setActiveOrder(null);
    } finally {
      setSubmitting(false);
    }
  };

  const formatCountdown = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden my-6">
        <div className="bg-zinc-950 text-white px-6 py-4 flex items-center justify-between border-b border-emerald-800/60">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold">
              {mode === 'match_payment' ? 'Thanh toán phí tham gia trận' : 'Nạp tiền vào ví nội bộ'}
            </p>
            <h3 className="text-lg font-bold tracking-tight mt-0.5">
              {mode === 'match_payment'
                ? application?.matchTitle || 'Xác nhận giữ chỗ thi đấu'
                : 'Nạp VNĐ qua VietQR hoặc Sandbox'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
              {gateway === 'payos_vietqr' && settings.sandboxModeEnabled && !activeOrder && (
                <button
                  type="button"
                  onClick={() => {
                    setGateway('vnpay_sandbox');
                    setError(null);
                  }}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                >
                  Chuyển sang VNPay Sandbox để thanh toán thử nghiệm ngay →
                </button>
              )}
            </div>
          )}

          {/* Active PayOS VietQR View */}
          {activeOrder && (
            <div className="space-y-4">
              {activeOrder.status === 'PAID' ? (
                <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-lg text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-700 mx-auto" />
                  <h4 className="font-bold text-emerald-950 text-base">Giao dịch đã được xác nhận</h4>
                  <p className="text-sm text-emerald-800 tabular-nums">
                    Số tiền {formatVND(activeOrder.amount)} · Mã đơn #{activeOrder.orderCode}
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs font-medium text-slate-600 bg-slate-50 px-3.5 py-2.5 rounded-lg border border-slate-200">
                    <span className="flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-emerald-700" />
                      Chờ chuyển khoản · Hết hạn sau{' '}
                      <strong className="text-zinc-950 tabular-nums">{formatCountdown(secondsLeft)}</strong>
                    </span>
                    <span className="font-mono text-slate-800">#{activeOrder.orderCode}</span>
                  </div>

                  {activeOrder.qrDataUrl && (
                    <div className="flex flex-col items-center p-4 bg-white border border-slate-200 rounded-lg">
                      <img
                        src={activeOrder.qrDataUrl}
                        alt="Mã QR VietQR PayOS"
                        className="w-56 h-56 object-contain"
                      />
                      <p className="text-xs text-slate-500 mt-2">
                        Quét bằng ứng dụng ngân hàng bất kỳ hỗ trợ VietQR
                      </p>
                    </div>
                  )}

                  <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200 text-sm">
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="text-slate-600">Số tiền cần chuyển</span>
                      <span className="font-bold text-zinc-950 tabular-nums">
                        {formatVND(activeOrder.amount)}
                      </span>
                    </div>
                    {activeOrder.accountName && (
                      <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <span className="text-slate-600">Chủ tài khoản</span>
                        <span className="font-semibold text-zinc-950 text-right">
                          {activeOrder.accountName}
                          {activeOrder.bin ? ` (BIN ${activeOrder.bin})` : ''}
                        </span>
                      </div>
                    )}
                    {activeOrder.accountNumber && (
                      <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <span className="text-slate-600">Số tài khoản</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(activeOrder.accountNumber || '', 'stk')}
                          className="font-mono font-semibold text-zinc-950 flex items-center gap-1.5 hover:text-emerald-700"
                        >
                          {activeOrder.accountNumber}
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <span className="text-slate-600">Nội dung CK</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(activeOrder.description, 'desc')}
                        className="font-mono font-semibold text-emerald-800 flex items-center gap-1.5 hover:text-emerald-600"
                      >
                        {activeOrder.description}
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {copiedText && (
                    <p className="text-xs text-center text-emerald-700 font-medium">
                      Đã sao chép thông tin chuyển khoản.
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() => void handleCheckPayOSStatus()}
                    className="w-full py-2.5 px-4 bg-zinc-950 hover:bg-zinc-800 disabled:bg-slate-400 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                    {checkingStatus ? 'Đang kiểm tra với PayOS...' : 'Tôi đã chuyển khoản · Kiểm tra ngay'}
                  </button>

                  <div className="flex items-center gap-3">
                    {activeOrder.checkoutUrl && (
                      <a
                        href={activeOrder.checkoutUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 text-center py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
                      >
                        Mở trang PayOS
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleCancelPayOS}
                      disabled={submitting}
                      className="px-4 py-2.5 border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-semibold rounded-lg whitespace-nowrap"
                    >
                      Hủy đơn
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Explicit Sandbox Gateway Simulator */}
          {!activeOrder && sandboxPayment && (
            <div className="space-y-4">
              <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
                  [SANDBOX TEST MODE] · Cổng thử nghiệm{' '}
                  {sandboxPayment.gateway === 'vnpay_sandbox' ? 'VNPay Sandbox' : 'MoMo Sandbox'}
                </div>
                <p className="text-xs text-amber-800 leading-relaxed">
                  Đây là giao dịch mô phỏng ở trạng thái <strong>PENDING</strong>. Giao dịch không trừ tiền thật và chỉ hoàn tất khi bạn xác nhận kết quả callback bên dưới.
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200 text-sm">
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Mã giao dịch Sandbox</span>
                  <span className="font-mono font-semibold text-zinc-950">
                    {sandboxPayment.externalOrderCode}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Số tiền mô phỏng</span>
                  <span className="font-bold text-zinc-950 tabular-nums">
                    {formatVND(sandboxPayment.grossAmount)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Trạng thái hiện tại</span>
                  <span className="font-semibold text-amber-700">Chờ callback xác nhận</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSandboxConfirm('failed')}
                  className="py-2.5 px-4 border border-red-300 text-red-700 hover:bg-red-50 text-sm font-semibold rounded-lg transition-colors"
                >
                  Giả lập Thất bại
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSandboxConfirm('success')}
                  className="py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  {submitting ? 'Đang xử lý...' : 'Xác nhận Thanh toán (Sandbox)'}
                </button>
              </div>
            </div>
          )}

          {/* Initial Selection View */}
          {!activeOrder && !sandboxPayment && (
            <>
              {mode === 'match_payment' && application ? (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Giá tham gia trận</span>
                    <span className="font-semibold text-zinc-950 tabular-nums">
                      {formatVND(ticketPrice)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Tạm giữ chờ đối soát ({application.teamName})</span>
                    <span className="text-emerald-800 font-medium tabular-nums">
                      {formatVND(ticketPrice)} (100%)
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>Phí giao dịch website</span>
                    <span className="text-right">
                      {feeRate}% lợi nhuận sau tiền sân (chỉ tính sau khi trận hoàn thành)
                    </span>
                  </div>
                  <div className="pt-2.5 border-t border-slate-200 flex justify-between items-baseline">
                    <span className="font-bold text-zinc-950">Tổng số tiền cần trả</span>
                    <span className="text-xl font-extrabold text-emerald-700 tabular-nums">
                      {formatVND(ticketPrice)}
                    </span>
                  </div>
                  <div className="pt-2">
                    <CancellationPolicyDisclosure settings={settings} compact />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-zinc-900">
                    Chọn hoặc nhập số tiền muốn nạp (2.000đ – 500.000đ)
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {PRESET_TOPUP_AMOUNTS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setTopupAmount(amt)}
                        className={`py-2 px-2 text-xs font-semibold rounded-lg border transition-colors tabular-nums ${
                          topupAmount === amt
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-600'
                        }`}
                      >
                        {new Intl.NumberFormat('vi-VN').format(amt)}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={2000}
                    max={500000}
                    step={1}
                    value={topupAmount}
                    onChange={(e) => setTopupAmount(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
              )}

              {/* Gateway Options */}
              <div className="space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Phương thức thanh toán
                </p>

                {mode === 'match_payment' && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setGateway('wallet')}
                      className={`w-full p-3.5 rounded-lg border text-left flex items-center justify-between transition-colors ${
                        gateway === 'wallet'
                          ? 'border-emerald-700 bg-emerald-50/70'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <Wallet className="w-5 h-5 text-emerald-700 shrink-0" />
                        <div>
                          <p className="text-sm font-semibold text-zinc-950">
                            Ví tài khoản &amp; Ví thưởng Football Reward
                          </p>
                          <p className="text-xs text-slate-600 tabular-nums">
                            Ví chính: {formatVND(availableBalance)} · Ví thưởng:{' '}
                            {(safeRewardAvail / 1000).toFixed(1)} điểm ({formatVND(safeRewardAvail)})
                          </p>
                        </div>
                      </div>
                      {!canPayWithSelectedWallet && gateway === 'wallet' && (
                        <span className="text-xs font-semibold text-red-600">Không đủ số dư</span>
                      )}
                    </button>

                    {gateway === 'wallet' && ticketPrice > 0 && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPaymentSource('main_wallet')}
                            className={`py-1.5 px-2 rounded-md border font-semibold transition-colors ${
                              paymentSource === 'main_wallet'
                                ? 'bg-zinc-950 text-white border-zinc-950'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            Ví chính
                          </button>
                          <button
                            type="button"
                            disabled={safeRewardAvail <= 0}
                            onClick={() => {
                              setPaymentSource('combined');
                              setRewardAmountToUse(maxUsableReward);
                            }}
                            className={`py-1.5 px-2 rounded-md border font-semibold transition-colors disabled:opacity-50 ${
                              paymentSource === 'combined'
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            Kết hợp thưởng
                          </button>
                          <button
                            type="button"
                            disabled={safeRewardAvail < ticketPrice}
                            onClick={() => setPaymentSource('reward_wallet')}
                            className={`py-1.5 px-2 rounded-md border font-semibold transition-colors disabled:opacity-50 ${
                              paymentSource === 'reward_wallet'
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            Ví thưởng 100%
                          </button>
                        </div>
                        {paymentSource === 'combined' && safeRewardAvail > 0 && (
                          <div className="flex items-center gap-2">
                            <span className="text-slate-600">Dùng từ ví thưởng:</span>
                            <input
                              type="number"
                              min={0}
                              max={maxUsableReward}
                              step={100}
                              value={rewardAmountToUse}
                              onChange={(e) =>
                                setRewardAmountToUse(
                                  Math.max(0, Math.min(maxUsableReward, Math.floor(Number(e.target.value) || 0)))
                                )
                              }
                              className="w-28 px-2 py-1 border border-slate-300 rounded-md font-bold tabular-nums bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => setRewardAmountToUse(maxUsableReward)}
                              className="text-emerald-700 font-bold hover:underline"
                            >
                              Tối đa
                            </button>
                          </div>
                        )}
                        <p className="text-[11px] text-slate-600 tabular-nums">
                          Trừ Ví thưởng: <strong className="text-emerald-800">{formatVND(effectiveRewardUsed)}</strong> · Trừ Ví chính:{' '}
                          <strong className="text-zinc-950">{formatVND(effectiveMainUsed)}</strong>
                        </p>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setGateway('payos_vietqr');
                    setError(null);
                  }}
                  className={`w-full p-3.5 rounded-lg border text-left flex items-center justify-between transition-colors ${
                    gateway === 'payos_vietqr'
                      ? 'border-emerald-700 bg-emerald-50/70'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <QrCode className="w-5 h-5 text-emerald-700 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-zinc-950">Chuyển khoản PayOS VietQR</p>
                      <p className="text-xs text-slate-600">
                        {payosConfigured
                          ? 'Xác nhận tự động qua Webhook ngân hàng 24/7'
                          : 'Chưa cấu hình PAYOS_* trên máy chủ (dùng Sandbox bên dưới để test)'}
                      </p>
                    </div>
                  </div>
                </button>

                {settings.sandboxModeEnabled && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setGateway('vnpay_sandbox');
                        setError(null);
                      }}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        gateway === 'vnpay_sandbox'
                          ? 'border-emerald-700 bg-emerald-50/70'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-zinc-950">
                        <CreditCard className="w-4 h-4 text-emerald-700" />
                        VNPay Sandbox
                      </div>
                      <p className="text-[11px] text-amber-700 font-medium mt-0.5">
                        [Chế độ thử nghiệm]
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setGateway('momo_sandbox')}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        gateway === 'momo_sandbox'
                          ? 'border-emerald-700 bg-emerald-50/70'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-zinc-950">
                        <CreditCard className="w-4 h-4 text-emerald-700" />
                        MoMo Sandbox
                      </div>
                      <p className="text-[11px] text-amber-700 font-medium mt-0.5">
                        [Chế độ thử nghiệm]
                      </p>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  Giao dịch được xác thực máy chủ
                </div>
                <button
                  type="button"
                  disabled={
                    submitting ||
                    (mode === 'match_payment' && gateway === 'wallet' && !canPayWithSelectedWallet)
                  }
                  onClick={mode === 'match_payment' ? handlePayMatch : handleCreateTopup}
                  className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  {submitting
                    ? 'Đang khởi tạo...'
                    : mode === 'match_payment'
                    ? `Thanh toán ${formatVND(ticketPrice)}`
                    : `Tạo đơn nạp ${formatVND(topupAmount)}`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
