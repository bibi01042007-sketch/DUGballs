import type { AdminSettings, MatchApplication } from '../types/football';

export interface CancellationPolicyConfig {
  refundTier72hPercent: number;
  refundTier48hPercent: number;
  refundTier24hPercent: number;
  refundTier12hPercent: number;
  refundTierUnder12hPercent: number;
  replacementRefundPercent: number;
}

export const DEFAULT_CANCELLATION_POLICY: CancellationPolicyConfig = {
  refundTier72hPercent: 100,
  refundTier48hPercent: 80,
  refundTier24hPercent: 60,
  refundTier12hPercent: 30,
  refundTierUnder12hPercent: 0,
  replacementRefundPercent: 90,
};

export function getCancellationPolicy(settings?: Partial<AdminSettings> | null): CancellationPolicyConfig {
  const clamp = (val: unknown, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
  };
  return {
    refundTier72hPercent: clamp(
      settings?.refundTier72hPercent,
      DEFAULT_CANCELLATION_POLICY.refundTier72hPercent
    ),
    refundTier48hPercent: clamp(
      settings?.refundTier48hPercent,
      DEFAULT_CANCELLATION_POLICY.refundTier48hPercent
    ),
    refundTier24hPercent: clamp(
      settings?.refundTier24hPercent,
      DEFAULT_CANCELLATION_POLICY.refundTier24hPercent
    ),
    refundTier12hPercent: clamp(
      settings?.refundTier12hPercent,
      DEFAULT_CANCELLATION_POLICY.refundTier12hPercent
    ),
    refundTierUnder12hPercent: clamp(
      settings?.refundTierUnder12hPercent,
      DEFAULT_CANCELLATION_POLICY.refundTierUnder12hPercent
    ),
    replacementRefundPercent: clamp(
      settings?.replacementRefundPercent,
      DEFAULT_CANCELLATION_POLICY.replacementRefundPercent
    ),
  };
}

export interface PolicyTierRow {
  key: keyof CancellationPolicyConfig;
  windowLabel: string;
  shortLabel: string;
  refundPercent: number;
  feePercent: number;
}

export function getPolicyTierRows(settings?: Partial<AdminSettings> | null): PolicyTierRow[] {
  const p = getCancellationPolicy(settings);
  return [
    {
      key: 'refundTier72hPercent',
      windowLabel: 'Còn từ 72 giờ trở lên',
      shortLabel: '≥ 72h',
      refundPercent: p.refundTier72hPercent,
      feePercent: 100 - p.refundTier72hPercent,
    },
    {
      key: 'refundTier48hPercent',
      windowLabel: 'Còn từ 48 đến dưới 72 giờ',
      shortLabel: '48h – 72h',
      refundPercent: p.refundTier48hPercent,
      feePercent: 100 - p.refundTier48hPercent,
    },
    {
      key: 'refundTier24hPercent',
      windowLabel: 'Còn từ 24 đến dưới 48 giờ',
      shortLabel: '24h – 48h',
      refundPercent: p.refundTier24hPercent,
      feePercent: 100 - p.refundTier24hPercent,
    },
    {
      key: 'refundTier12hPercent',
      windowLabel: 'Còn từ 12 đến dưới 24 giờ',
      shortLabel: '12h – 24h',
      refundPercent: p.refundTier12hPercent,
      feePercent: 100 - p.refundTier12hPercent,
    },
    {
      key: 'refundTierUnder12hPercent',
      windowLabel: 'Còn dưới 12 giờ trước trận',
      shortLabel: '< 12h',
      refundPercent: p.refundTierUnder12hPercent,
      feePercent: 100 - p.refundTierUnder12hPercent,
    },
  ];
}

export function getRefundStatusDisplay(app: Pick<MatchApplication, 'status' | 'refundStatus' | 'replacementStatus' | 'refundPercent'>): {
  label: string;
  tone: 'emerald' | 'amber' | 'sky' | 'rose' | 'slate';
} {
  if (app.status === 'paid') {
    return { label: 'Đã xác nhận giữ chỗ', tone: 'emerald' };
  }
  if (app.status === 'refunded') {
    return { label: 'Đã hoàn 100% (Chủ đội hủy trận)', tone: 'sky' };
  }
  if (app.status === 'withdrawn') {
    if (app.replacementStatus === 'replaced' || app.refundStatus === 'replaced_refunded') {
      return { label: 'Đã có người thay · Hoàn bổ sung', tone: 'sky' };
    }
    if (app.replacementStatus === 'waiting_replacement' || app.refundStatus === 'waiting_replacement') {
      return {
        label:
          typeof app.refundPercent === 'number' && app.refundPercent > 0
            ? `Đã hoàn ${app.refundPercent}% · Chờ người thay`
            : 'Chờ người thay thế để hoàn tiền',
        tone: 'amber',
      };
    }
    if (app.refundStatus === 'completed') {
      return {
        label:
          typeof app.refundPercent === 'number'
            ? `Đã rút · Hoàn ${app.refundPercent}%`
            : 'Đã rút · Đã hoàn tiền',
        tone: 'emerald',
      };
    }
    return { label: 'Đã rút · Không hoàn thông thường', tone: 'rose' };
  }
  if (app.status === 'cancelled') {
    return { label: 'Đã hủy', tone: 'slate' };
  }
  if (app.status === 'rejected') {
    return { label: 'Từ chối', tone: 'rose' };
  }
  if (app.status === 'approved') {
    return { label: 'Chờ thanh toán', tone: 'amber' };
  }
  return { label: 'Đang xử lý', tone: 'slate' };
}
