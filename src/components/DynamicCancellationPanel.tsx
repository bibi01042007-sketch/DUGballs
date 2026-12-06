import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { formatVND } from '../data/hubAssets';
import {
  getCancellationPolicy,
  getPolicyTierRows,
  getRefundStatusDisplay,
} from '../data/cancellationPolicy';
import { useFirebase } from '../contexts/FirebaseContext';
import type { AdminSettings, MatchApplication, WithdrawQuote } from '../types/football';

interface PolicyDisclosureProps {
  settings: AdminSettings;
  compact?: boolean;
}

/**
 * Public cancellation policy table displayed before players pay for a match slot.
 */
export const CancellationPolicyDisclosure: React.FC<PolicyDisclosureProps> = ({
  settings,
  compact = false,
}) => {
  const rows = getPolicyTierRows(settings);
  const policy = getCancellationPolicy(settings);

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-slate-50/90 ${
        compact ? 'p-3 space-y-2' : 'p-4 space-y-3'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-zinc-950">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          Chính sách hoàn tiền theo thời gian (công khai trước thanh toán)
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1 text-[11px]">
        {rows.map((row) => (
          <div
            key={row.key}
            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-100"
          >
            <span className="text-slate-600">{row.windowLabel}</span>
            <span
              className={`font-bold tabular-nums ${
                row.refundPercent >= 80
                  ? 'text-emerald-700'
                  : row.refundPercent >= 30
                    ? 'text-amber-700'
                    : 'text-rose-700'
              }`}
            >
              Hoàn {row.refundPercent}%{row.feePercent > 0 ? ` (Phí hủy ${row.feePercent}%)` : ''}
            </span>
          </div>
        ))}
      </div>

      <div className="text-[11px] text-slate-600 leading-relaxed space-y-1">
        <p className="flex items-start gap-1.5">
          <UserCheck className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
          <span>
            <strong className="text-zinc-900">Cơ chế thay thế người chơi:</strong> Khi bạn rút chỗ,
            vị trí trống được mở lại tự động. Nếu có người mới thanh toán thay thế, bạn được hoàn bổ
            sung đạt mức{' '}
            <strong className="text-emerald-700 tabular-nums">
              {policy.replacementRefundPercent}%
            </strong>{' '}
            số tiền đã đóng.
          </span>
        </p>
        <p className="flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
          <span>
            Tiền đăng ký được hệ thống <strong className="text-zinc-900">tạm giữ chờ đối soát</strong>{' '}
            và chỉ chuyển cho chủ đội sau khi trận kết thúc. Nếu chủ đội hủy trận, hoàn{' '}
            <strong className="text-emerald-700">100%</strong>. Thời gian tính theo đồng hồ máy chủ.
          </span>
        </p>
      </div>
    </div>
  );
};

interface PlayerWithdrawManagerProps {
  application: MatchApplication;
  settings: AdminSettings;
  matchStatus?: string;
  onWithdrawn?: () => void;
  onReportDispute?: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

/**
 * Player-facing withdrawal & server-time refund calculator panel for a paid or withdrawn match slot.
 */
export const PlayerWithdrawManager: React.FC<PlayerWithdrawManagerProps> = ({
  application,
  settings,
  matchStatus,
  onWithdrawn,
  onReportDispute,
  onNotify,
}) => {
  const { getIdToken, refreshProfileFromServer } = useFirebase();
  const [quote, setQuote] = useState<WithdrawQuote | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isPaidActive = application.status === 'paid' && application.paymentStatus === 'paid';
  const isWithdrawn = application.status === 'withdrawn';
  const isMatchActive = matchStatus !== 'completed' && matchStatus !== 'cancelled';

  const fetchQuote = useCallback(async () => {
    if (!isPaidActive) return;
    setLoadingQuote(true);
    setQuoteError('');
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/applications/${application.id}/withdraw-quote`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Không thể tải mức hoàn tiền từ máy chủ.');
      }
      setQuote(json.quote as WithdrawQuote);
    } catch (err) {
      setQuoteError(err instanceof Error ? err.message : 'Lỗi tải mức hoàn tiền.');
    } finally {
      setLoadingQuote(false);
    }
  }, [application.id, getIdToken, isPaidActive]);

  useEffect(() => {
    if (isPaidActive && isMatchActive) {
      void fetchQuote();
    }
  }, [fetchQuote, isPaidActive, isMatchActive]);

  const handleConfirmWithdraw = async () => {
    setSubmitting(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/applications/${application.id}/withdraw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Không thể xử lý yêu cầu rút khỏi trận.');
      }
      await refreshProfileFromServer();
      setConfirmOpen(false);
      setReason('');
      onNotify(
        json.refundAmount > 0
          ? `Đã rút khỏi trận và hoàn ${formatVND(json.refundAmount)} (${json.refundPercent}%) về ví. Vị trí trống đã mở lại.`
          : 'Đã rút khỏi trận và mở lại chỗ trống. Nếu có người thay thế thanh toán, hệ thống sẽ tự động hoàn bổ sung cho bạn.'
      );
      onWithdrawn?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi rút khỏi trận.', true);
    } finally {
      setSubmitting(false);
    }
  };

  const statusInfo = getRefundStatusDisplay(application);
  const badgeClasses: Record<typeof statusInfo.tone, string> = {
    emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    sky: 'bg-sky-50 text-sky-800 border-sky-200',
    rose: 'bg-rose-50 text-rose-800 border-rose-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
  };

  const paidAmount = application.totalPayable ?? application.ticketPrice;

  if (isWithdrawn) {
    const refunded = application.refundAmount ?? 0;
    const feeDeducted = application.cancellationFeeAmount ?? Math.max(0, paidAmount - refunded);
    const policy = getCancellationPolicy(settings);

    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-zinc-950">
            Trạng thái rút khỏi trận & hoàn tiền
          </span>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${badgeClasses[statusInfo.tone]}`}
          >
            {statusInfo.label}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
            <p className="text-[11px] text-slate-500">Đã thanh toán</p>
            <p className="font-bold text-zinc-950 tabular-nums mt-0.5">{formatVND(paidAmount)}</p>
          </div>
          <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-100">
            <p className="text-[11px] text-emerald-800">Đã hoàn về ví</p>
            <p className="font-bold text-emerald-800 tabular-nums mt-0.5">{formatVND(refunded)}</p>
          </div>
          <div className="p-2.5 rounded-lg bg-rose-50/70 border border-rose-100">
            <p className="text-[11px] text-rose-800">Phí hủy khấu trừ</p>
            <p className="font-bold text-rose-800 tabular-nums mt-0.5">{formatVND(feeDeducted)}</p>
          </div>
        </div>

        <div className="text-xs text-slate-600 space-y-1">
          {typeof application.refundPercent === 'number' && (
            <p>
              Mức hoàn ban đầu theo giờ máy chủ:{' '}
              <strong className="text-zinc-900">{application.refundPercent}%</strong>
              {typeof application.hoursBeforeMatchAtWithdraw === 'number' && (
                <> (rút trước trận {application.hoursBeforeMatchAtWithdraw} giờ)</>
              )}
              {application.withdrawnAtFormatted && <> · lúc {application.withdrawnAtFormatted}</>}
            </p>
          )}
          {application.replacementStatus === 'replaced' && application.replacedByPlayerName && (
            <p className="text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 font-medium">
              <strong>{application.replacedByPlayerName}</strong> đã đăng ký thay thế chỗ trống của
              bạn
              {application.replacedAtFormatted ? ` (${application.replacedAtFormatted})` : ''}.
              {(application.replacementRefundAmount || 0) > 0 && (
                <>
                  {' '}
                  Hệ thống đã hoàn bổ sung{' '}
                  <strong className="tabular-nums">
                    +{formatVND(application.replacementRefundAmount || 0)}
                  </strong>
                  .
                </>
              )}
            </p>
          )}
          {application.replacementStatus === 'waiting_replacement' && (
            <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Vị trí trống đang mở cho người chơi mới. Khi có người thay thế thanh toán thành công,
              bạn sẽ tự động nhận hoàn bổ sung đạt mức{' '}
              <strong className="tabular-nums">{policy.replacementRefundPercent}%</strong> (tổng{' '}
              <strong className="tabular-nums">
                {formatVND(Math.round((paidAmount * policy.replacementRefundPercent) / 100))}
              </strong>
              ).
            </p>
          )}
        </div>

        {onReportDispute && (
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={onReportDispute}
              className="text-xs font-semibold text-slate-600 hover:text-rose-700 underline underline-offset-2"
            >
              Khiếu nại / báo cáo tranh chấp hoàn tiền
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!isPaidActive) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-extrabold text-zinc-950">
            Quản lý chỗ đã giữ & Hoàn tiền linh hoạt
          </p>
          <p className="text-[11px] text-slate-500">
            Tiền đang được hệ thống tạm giữ chờ đối soát · tính giờ theo máy chủ
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${badgeClasses[statusInfo.tone]}`}
          >
            {statusInfo.label}
          </span>
          {isMatchActive && (
            <button
              type="button"
              onClick={() => void fetchQuote()}
              disabled={loadingQuote}
              title="Cập nhật lại theo giờ máy chủ"
              className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-zinc-900 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingQuote ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {loadingQuote && !quote ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
          Đang tính tỷ lệ hoàn tiền theo đồng hồ máy chủ...
        </div>
      ) : quoteError ? (
        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
          {quoteError}
        </div>
      ) : quote ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
              <p className="text-[11px] text-slate-500">Đã thanh toán</p>
              <p className="font-extrabold text-zinc-950 tabular-nums mt-0.5">
                {formatVND(quote.paidAmount)}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
              <p className="text-[11px] text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3 text-emerald-700" /> Còn lại trước trận
              </p>
              <p className="font-extrabold text-zinc-950 mt-0.5">{quote.remainingFormatted}</p>
            </div>
            <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-100">
              <p className="text-[11px] text-emerald-800">
                Hoàn hiện tại ({quote.refundPercent}%)
              </p>
              <p className="font-extrabold text-emerald-800 tabular-nums mt-0.5">
                {formatVND(quote.refundAmount)}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-rose-50/70 border border-rose-100">
              <p className="text-[11px] text-rose-800">Phí hủy khấu trừ</p>
              <p className="font-extrabold text-rose-800 tabular-nums mt-0.5">
                {formatVND(quote.cancellationFeeAmount)}
              </p>
            </div>
          </div>

          <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-1">
            <p>
              Mốc áp dụng hiện tại: <strong className="text-zinc-900">{quote.tierLabel}</strong> →
              Hoàn <strong className="text-emerald-700">{quote.refundPercent}%</strong>.
            </p>
            {quote.potentialReplacementBonus > 0 && (
              <p className="text-sky-800">
                Nếu bạn rút bây giờ và có người mới đăng ký thay chỗ trống, bạn được hoàn bổ sung
                thêm{' '}
                <strong className="tabular-nums">
                  +{formatVND(quote.potentialReplacementBonus)}
                </strong>{' '}
                (tổng đạt {quote.replacementRefundPercent}%).
              </p>
            )}
          </div>

          {!quote.canWithdraw ? (
            <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{quote.blockedReason || 'Hiện không thể rút khỏi trận đấu này.'}</span>
            </div>
          ) : !confirmOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold transition-colors"
              >
                <XCircle className="w-4 h-4" />
                Yêu cầu rút khỏi trận
              </button>
              {onReportDispute && (
                <button
                  type="button"
                  onClick={onReportDispute}
                  className="text-xs font-semibold text-slate-500 hover:text-zinc-900 underline underline-offset-2"
                >
                  Báo cáo tranh chấp
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5 space-y-3">
              <div className="flex items-start gap-2 text-xs text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-extrabold">Xác nhận rút khỏi trận & mở lại chỗ trống?</p>
                  <p className="mt-0.5 text-rose-800">
                    Bạn sẽ được hoàn ngay{' '}
                    <strong className="tabular-nums">{formatVND(quote.refundAmount)}</strong> (
                    {quote.refundPercent}%), khấu trừ phí hủy{' '}
                    <strong className="tabular-nums">
                      {formatVND(quote.cancellationFeeAmount)}
                    </strong>
                    . Thao tác này không thể hoàn tác.
                  </p>
                </div>
              </div>

              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={200}
                placeholder="Lý do rút khỏi trận (không bắt buộc, VD: Bận việc đột xuất)..."
                className="w-full px-3 py-2 text-xs bg-white border border-rose-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/30"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirmWithdraw()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Đang xử lý hoàn tiền...' : 'Xác nhận rút khỏi trận'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setConfirmOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  Hủy bỏ
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
};
