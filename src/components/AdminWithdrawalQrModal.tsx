import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  QrCode,
  X,
} from 'lucide-react';
import { formatVND } from '../data/hubAssets';
import { VIETNAM_BANKS } from '../data/vietnamBanks';
import type { WithdrawalRequest } from '../types/football';
import {
  buildVietQrPayload,
  buildWithdrawalTransferMemo,
  cleanBankAccountNumber,
  resolveWithdrawalBankInfo,
} from '../utils/vietqr';

interface AdminWithdrawalQrModalProps {
  withdrawal: WithdrawalRequest | null;
  processing?: boolean;
  onClose: () => void;
  onMarkPaid: (withdrawalId: string) => Promise<void> | void;
  onReject: (withdrawalId: string) => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const AdminWithdrawalQrModal: React.FC<AdminWithdrawalQrModalProps> = ({
  withdrawal,
  processing = false,
  onClose,
  onMarkPaid,
  onReject,
  onNotify,
}) => {
  const [selectedBin, setSelectedBin] = useState('');
  const [transferMemo, setTransferMemo] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  const resolvedBank = useMemo(() => {
    if (!withdrawal) return { bin: null as string | null, displayBankName: '' };
    return resolveWithdrawalBankInfo(withdrawal.bankName, withdrawal.bankBin);
  }, [withdrawal]);

  useEffect(() => {
    if (!withdrawal) {
      setSelectedBin('');
      setTransferMemo('');
      setQrDataUrl(null);
      setQrError(null);
      return;
    }
    setSelectedBin(resolvedBank.bin || '');
    setTransferMemo(buildWithdrawalTransferMemo(withdrawal.id, withdrawal.ownerName));
  }, [withdrawal, resolvedBank.bin]);

  const activeBin = selectedBin || resolvedBank.bin || '';
  const cleanAccount = withdrawal ? cleanBankAccountNumber(withdrawal.bankAccountNumber) : '';
  const activeBankLabel = useMemo(() => {
    if (!withdrawal) return '';
    const matched = VIETNAM_BANKS.find((b) => b.bin === activeBin);
    return matched ? `${matched.name} (${matched.code})` : withdrawal.bankName;
  }, [withdrawal, activeBin]);

  const vietQrPayload = useMemo(() => {
    if (!withdrawal || !activeBin) return null;
    return buildVietQrPayload({
      bankBin: activeBin,
      accountNumber: cleanAccount,
      amount: withdrawal.amount,
      description: transferMemo,
    });
  }, [withdrawal, activeBin, cleanAccount, transferMemo]);

  useEffect(() => {
    let cancelled = false;
    if (!vietQrPayload) {
      setQrDataUrl(null);
      return;
    }
    setQrError(null);
    QRCode.toDataURL(vietQrPayload, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#09090b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrError('Không thể tạo ảnh QR cho yêu cầu này.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [vietQrPayload]);

  if (!withdrawal) return null;

  const isActionable = withdrawal.status === 'pending' || withdrawal.status === 'approved';

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`Đã sao chép ${label}: ${value}`);
    } catch {
      onNotify(`Không thể sao chép ${label} tự động.`, true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-zinc-950 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                Mã QR ngân hàng chuyển tiền cho người rút
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                Chuẩn VietQR NAPAS 247 · Quét bằng mọi ứng dụng ngân hàng tại Việt Nam
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 grid grid-cols-1 md:grid-cols-[260px_1fr] gap-5">
          {/* Left: Scannable VietQR Code */}
          <div className="flex flex-col items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
            <div className="w-full flex items-center justify-between text-[11px] font-bold">
              <span className="text-emerald-800 uppercase tracking-wider">VietQR · NAPAS 247</span>
              {activeBin && (
                <span className="font-mono text-slate-500">BIN {activeBin}</span>
              )}
            </div>

            {qrDataUrl ? (
              <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
                <img
                  src={qrDataUrl}
                  alt={`Mã QR chuyển khoản ${activeBankLabel} - ${cleanAccount}`}
                  className="w-52 h-52 object-contain"
                />
              </div>
            ) : (
              <div className="w-52 h-52 rounded-xl border border-dashed border-amber-300 bg-amber-50 flex flex-col items-center justify-center text-center p-4 gap-2">
                <AlertTriangle className="w-6 h-6 text-amber-600" />
                <p className="text-xs font-bold text-amber-950">
                  {qrError || 'Chưa xác định mã BIN ngân hàng'}
                </p>
                <p className="text-[11px] text-amber-800">
                  Chọn đúng ngân hàng ở danh sách bên cạnh để tạo mã VietQR ngay.
                </p>
              </div>
            )}

            <div className="w-full space-y-2 text-center">
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Quét mã để tự động điền <strong>Ngân hàng</strong>, <strong>Số tài khoản</strong>,{' '}
                <strong>Số tiền</strong> và <strong>Nội dung</strong>.
              </p>
              {qrDataUrl && (
                <a
                  href={qrDataUrl}
                  download={`vietqr-${cleanAccount}-${withdrawal.amount}.png`}
                  className="w-full py-2 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold text-zinc-900 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  Tải ảnh QR (.png)
                </a>
              )}
            </div>
          </div>

          {/* Right: Transfer Details + Copy Controls */}
          <div className="space-y-3.5 text-xs">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                  Số tiền cần chuyển
                </p>
                <p className="text-2xl font-black text-emerald-700 tabular-nums mt-0.5">
                  {formatVND(withdrawal.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('số tiền', String(withdrawal.amount))}
                className="px-2.5 py-1.5 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 font-bold rounded-lg inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy
              </button>
            </div>

            {/* Bank selector fallback or override */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Ngân hàng thụ hưởng
              </label>
              {resolvedBank.bin ? (
                <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                  <span className="font-bold text-zinc-950 inline-flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    {activeBankLabel}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">BIN: {activeBin}</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-[11px] text-amber-800 font-semibold">
                    Tên ngân hàng gốc: <strong>{withdrawal.bankName}</strong> — chọn ngân hàng để gắn mã BIN VietQR:
                  </p>
                  <select
                    value={selectedBin}
                    onChange={(e) => setSelectedBin(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs font-semibold"
                  >
                    <option value="">-- Chọn ngân hàng thụ hưởng --</option>
                    {VIETNAM_BANKS.map((b) => (
                      <option key={b.bin} value={b.bin}>
                        {b.name} ({b.code}) — BIN {b.bin}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Account Number */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Số tài khoản</p>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="font-mono text-sm font-extrabold text-zinc-950 break-all">
                    {withdrawal.bankAccountNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('số tài khoản', cleanAccount)}
                    className="p-1 text-slate-500 hover:text-emerald-700 cursor-pointer shrink-0"
                    title="Sao chép số tài khoản"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-500">Chủ tài khoản</p>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="font-extrabold text-zinc-950 uppercase truncate">
                    {withdrawal.accountHolderName}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('tên chủ tài khoản', withdrawal.accountHolderName)}
                    className="p-1 text-slate-500 hover:text-emerald-700 cursor-pointer shrink-0"
                    title="Sao chép tên chủ tài khoản"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Editable Transfer Description */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Nội dung chuyển khoản (tự cập nhật vào mã QR)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={transferMemo}
                  onChange={(e) => setTransferMemo(e.target.value)}
                  maxLength={50}
                  className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy('nội dung chuyển khoản', transferMemo)}
                  className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </button>
              </div>
            </div>

            {/* Meta Info */}
            <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-0.5">
              <p>
                Người yêu cầu: <strong className="text-zinc-900">{withdrawal.ownerName}</strong> · Mã lệnh:{' '}
                <span className="font-mono text-zinc-800">{withdrawal.id}</span>
              </p>
              {withdrawal.createdAtFormatted && (
                <p>Thời gian tạo: {withdrawal.createdAtFormatted}</p>
              )}
              {withdrawal.adminNote && <p>Ghi chú: {withdrawal.adminNote}</p>}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold">
            Trạng thái:{' '}
            <span
              className={
                withdrawal.status === 'paid'
                  ? 'text-emerald-700'
                  : withdrawal.status === 'rejected'
                  ? 'text-red-700'
                  : 'text-amber-700'
              }
            >
              {withdrawal.status === 'paid'
                ? 'Đã chuyển khoản'
                : withdrawal.status === 'rejected'
                ? 'Đã từ chối & hoàn ví'
                : 'Đang chờ chuyển khoản'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isActionable && (
              <>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => void onReject(withdrawal.id)}
                  className="px-3.5 py-2 border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50 text-xs font-bold rounded-lg cursor-pointer"
                >
                  {processing ? 'Đang xử lý...' : 'Từ chối & Hoàn ví'}
                </button>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => void onMarkPaid(withdrawal.id)}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {processing ? 'Đang cập nhật...' : 'Xác nhận đã chuyển khoản'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
