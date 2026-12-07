import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc } from 'firebase/firestore';
import {
  AlertTriangle,
  Award,
  Banknote,
  Ban,
  Bell,
  CheckCircle2,
  Copy,
  QrCode,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShoppingBag,
  Sliders,
  Trash2,
  Users,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { formatVND } from '../data/hubAssets';
import { db } from '../firebase';
import {
  DEFAULT_TEAM_CREATION_FEE,
  getTeamCreationRefRatioPercent,
} from '../utils/feeCalculator';
import {
  AdminHubOverview,
  AdminRewardOverview,
  AdminWalletUserSummary,
  HubTeam,
  ShopProduct,
  UserRewardWallet,
  UserRole,
  WithdrawalRequest,
} from '../types/football';
import { AdminWithdrawalQrModal } from './AdminWithdrawalQrModal';

interface AdminHubViewProps {
  teams?: HubTeam[];
  shopProducts?: ShopProduct[];
  onNotify: (msg: string, isError?: boolean) => void;
}

type AdminTab =
  | 'users'
  | 'teams_shop'
  | 'matches_reports'
  | 'team_cancels'
  | 'finance'
  | 'rewards'
  | 'settings';

export const AdminHubView: React.FC<AdminHubViewProps> = ({
  teams: liveTeams = [],
  shopProducts: liveShopProducts = [],
  onNotify,
}) => {
  const { isAdminUser, getIdToken, refreshProfileFromServer } = useFirebase();
  const [tab, setTab] = useState<AdminTab>('users');
  const [data, setData] = useState<AdminHubOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [qrWithdrawal, setQrWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [processingWdId, setProcessingWdId] = useState<string | null>(null);

  // Settings form
  const [feePercent, setFeePercent] = useState(5);
  const [teamCreationFee, setTeamCreationFee] = useState(DEFAULT_TEAM_CREATION_FEE);
  const [sandboxEnabled, setSandboxEnabled] = useState(true);
  const [refundHours, setRefundHours] = useState(6);
  const [refundTier72h, setRefundTier72h] = useState(100);
  const [refundTier48h, setRefundTier48h] = useState(80);
  const [refundTier24h, setRefundTier24h] = useState(60);
  const [refundTier12h, setRefundTier12h] = useState(30);
  const [refundTierUnder12h, setRefundTierUnder12h] = useState(0);
  const [replacementRefundPercent, setReplacementRefundPercent] = useState(90);
  const [savingSettings, setSavingSettings] = useState(false);

  // Adjust balance modal state
  const [adjustTarget, setAdjustTarget] = useState<AdminWalletUserSummary | null>(null);
  const [adjustDelta, setAdjustDelta] = useState(50000);
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Team cancellation review notes
  const [cancelNotes, setCancelNotes] = useState<Record<string, string>>({});
  const [reviewingCancelId, setReviewingCancelId] = useState<string | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [testingPayos, setTestingPayos] = useState(false);
  const [payosTestResult, setPayosTestResult] = useState<{
    status: string;
    message: string;
  } | null>(null);
  const [confirmDeleteTeamId, setConfirmDeleteTeamId] = useState<string | null>(null);
  const [deletingTeamId, setDeletingTeamId] = useState<string | null>(null);
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [teamSearch, setTeamSearch] = useState('');
  const [productSearch, setProductSearch] = useState('');

  // Football Reward Admin state
  const [rewardOverview, setRewardOverview] = useState<AdminRewardOverview | null>(null);
  const [rewardWalletSearch, setRewardWalletSearch] = useState('');
  const [rewardTxFilter, setRewardTxFilter] = useState<
    'all' | 'match_earn' | 'match_spend' | 'admin_adjust'
  >('all');
  const [rewardAdjustTarget, setRewardAdjustTarget] = useState<
    (UserRewardWallet & { email?: string }) | null
  >(null);
  const [rewardAdjustPoints, setRewardAdjustPoints] = useState<number>(0.1);
  const [rewardAdjustReason, setRewardAdjustReason] = useState('');
  const [adjustingReward, setAdjustingReward] = useState(false);

  const mergedTeams = useMemo(() => {
    const map = new Map<string, HubTeam>();
    for (const t of liveTeams) map.set(t.id, t);
    for (const t of data?.teams || []) map.set(t.id, t);
    return Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }, [liveTeams, data?.teams]);

  const mergedProducts = useMemo(() => {
    const map = new Map<string, ShopProduct>();
    for (const p of liveShopProducts) map.set(p.id, p);
    for (const p of data?.shopProducts || []) map.set(p.id, p);
    return Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }, [liveShopProducts, data?.shopProducts]);

  const loadOverview = useCallback(async () => {
    if (!isAdminUser) return;
    setLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const [res, rewardRes] = await Promise.all([
        fetch('/api/admin/hub-overview', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/admin/rewards/overview', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Không thể tải dữ liệu Admin.');
      }
      const json = (await res.json()) as AdminHubOverview;
      setData(json);
      setFeePercent(json.settings.platformFeePercent);
      setTeamCreationFee(json.settings.teamCreationFee ?? DEFAULT_TEAM_CREATION_FEE);
      setSandboxEnabled(json.settings.sandboxModeEnabled);
      setRefundHours(json.settings.refundHoursBeforeMatch);
      setRefundTier72h(json.settings.refundTier72hPercent ?? 100);
      setRefundTier48h(json.settings.refundTier48hPercent ?? 80);
      setRefundTier24h(json.settings.refundTier24hPercent ?? 60);
      setRefundTier12h(json.settings.refundTier12hPercent ?? 30);
      setRefundTierUnder12h(json.settings.refundTierUnder12hPercent ?? 0);
      setReplacementRefundPercent(json.settings.replacementRefundPercent ?? 90);

      if (rewardRes.ok) {
        const rewardJson = (await rewardRes.json()) as AdminRewardOverview;
        setRewardOverview(rewardJson);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi tải dữ liệu quản trị.', true);
    } finally {
      setLoading(false);
    }
  }, [isAdminUser, getIdToken, onNotify]);

  const handleAdjustReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rewardAdjustTarget) return;
    setAdjustingReward(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/admin/rewards/adjust', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid: rewardAdjustTarget.uid,
          pointsDelta: rewardAdjustPoints,
          reason: rewardAdjustReason.trim(),
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Không thể điều chỉnh điểm thưởng.');
      onNotify(
        `Đã điều chỉnh ${rewardAdjustPoints > 0 ? '+' : ''}${rewardAdjustPoints.toFixed(1)} điểm (${formatVND(Number(out.vndDelta || 0))}) cho ${rewardAdjustTarget.displayName}.`
      );
      setRewardAdjustTarget(null);
      setRewardAdjustReason('');
      setRewardAdjustPoints(0.1);
      void loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi điều chỉnh điểm Football Reward.', true);
    } finally {
      setAdjustingReward(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  if (!isAdminUser) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-3">
        <ShieldAlert className="w-12 h-12 text-red-600 mx-auto" />
        <h1 className="text-2xl font-extrabold text-zinc-950">Khu vực dành riêng cho Quản trị viên</h1>
        <p className="text-sm text-slate-600">
          Tài khoản hiện tại không có quyền quản trị hệ thống Football Match Hub.
        </p>
      </div>
    );
  }

  const handleManageUser = async (
    targetUid: string,
    payload: { role?: UserRole; isBanned?: boolean; banReason?: string }
  ) => {
    const token = await getIdToken();
    if (!token) return;
    const res = await fetch(`/api/admin/users/${targetUid}/manage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      onNotify(json.error || 'Không thể cập nhật tài khoản.', true);
      return;
    }
    onNotify('Đã cập nhật trạng thái tài khoản.');
    void loadOverview();
  };

  const handleProcessWithdrawal = async (
    withdrawalId: string,
    status: 'approved' | 'paid' | 'rejected'
  ) => {
    const token = await getIdToken();
    if (!token) return;
    setProcessingWdId(withdrawalId);
    try {
      const res = await fetch(`/api/admin/withdrawals/${withdrawalId}/process`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          status,
          adminNote:
            status === 'paid'
              ? 'Admin đã quét mã QR ngân hàng & chuyển khoản thành công'
              : status === 'rejected'
              ? 'Admin từ chối & hoàn tiền về ví'
              : `Admin xử lý: ${status}`,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || 'Không thể xử lý yêu cầu rút tiền.', true);
        return;
      }
      onNotify(
        status === 'paid'
          ? 'Đã xác nhận chuyển khoản thành công cho người rút tiền!'
          : status === 'rejected'
          ? 'Đã từ chối yêu cầu và hoàn tiền về ví người dùng.'
          : `Đã cập nhật lệnh rút tiền sang trạng thái ${status}.`
      );
      if (qrWithdrawal?.id === withdrawalId) {
        setQrWithdrawal(null);
      }
      await Promise.all([loadOverview(), refreshProfileFromServer()]);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Lỗi kết nối khi xử lý yêu cầu rút tiền.',
        true
      );
    } finally {
      setProcessingWdId(null);
    }
  };

  const handleResolveReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    const token = await getIdToken();
    if (!token) return;
    const res = await fetch(`/api/admin/reports/${reportId}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        status,
        adminResolution: status === 'resolved' ? 'Đã xử lý theo quy định' : 'Không đủ cơ sở vi phạm',
      }),
    });
    if (res.ok) {
      onNotify('Đã cập nhật trạng thái báo cáo tranh chấp.');
      void loadOverview();
    }
  };

  const handleCancelMatch = async (matchId: string) => {
    const token = await getIdToken();
    if (!token) return;
    const res = await fetch(`/api/matches/${matchId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (!res.ok) {
      onNotify(json.error || 'Không thể hủy trận.', true);
      return;
    }
    onNotify(`Admin đã hủy trận và hoàn tiền cho ${json.refundedCount || 0} cầu thủ.`);
    void loadOverview();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          platformFeePercent: Number(feePercent),
          teamCreationFee: Number(teamCreationFee),
          sandboxModeEnabled: sandboxEnabled,
          refundHoursBeforeMatch: Number(refundHours),
          refundTier72hPercent: Number(refundTier72h),
          refundTier48hPercent: Number(refundTier48h),
          refundTier24hPercent: Number(refundTier24h),
          refundTier12hPercent: Number(refundTier12h),
          refundTierUnder12hPercent: Number(refundTierUnder12h),
          replacementRefundPercent: Number(replacementRefundPercent),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu cấu hình.');
      onNotify('Đã lưu cấu hình phí nền tảng & hoàn tiền.');
      void loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu cài đặt.', true);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjusting(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/admin/wallet/adjust', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid: adjustTarget.uid,
          delta: Number(adjustDelta),
          reason: adjustReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Không thể điều chỉnh số dư.');
      onNotify(`Đã điều chỉnh số dư cho ${adjustTarget.displayName}.`);
      setAdjustTarget(null);
      setAdjustReason('');
      void loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi điều chỉnh số dư.', true);
    } finally {
      setAdjusting(false);
    }
  };

  const handleSyncPayOS = async (orderCode: number) => {
    const token = await getIdToken();
    if (!token) return;
    const res = await fetch('/api/admin/wallet/sync-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orderCode }),
    });
    if (res.ok) {
      onNotify(`Đã đồng bộ trạng thái đơn #${orderCode}.`);
      void loadOverview();
    }
  };

  const handleReviewTeamCancel = async (requestId: string, decision: 'approve' | 'reject') => {
    setReviewingCancelId(requestId);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/admin/team-cancellations/${requestId}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          decision,
          adminNote: (cancelNotes[requestId] || '').trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'Không thể xét duyệt yêu cầu hủy đội.', true);
        return;
      }
      onNotify(
        decision === 'approve'
          ? 'Đã duyệt hủy đội bóng (không hoàn tiền theo quy định).'
          : 'Đã từ chối yêu cầu hủy đội bóng.'
      );
      void loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xét duyệt hủy đội.', true);
    } finally {
      setReviewingCancelId(null);
    }
  };

  const handleAdminDeleteTeam = async (teamId: string, teamName: string) => {
    setDeletingTeamId(teamId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/admin/teams/${teamId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { error?: string; code?: string };
      if (!res.ok) {
        if (res.status === 503 && json.code === 'FIRESTORE_IAM_REQUIRED') {
          await deleteDoc(doc(db, 'teams', teamId, 'private', 'contact')).catch(() => {});
          await deleteDoc(doc(db, 'teams', teamId));
        } else {
          throw new Error(json.error || 'Không thể xóa đội bóng.');
        }
      }
      setData((prev) =>
        prev ? { ...prev, teams: (prev.teams || []).filter((t) => t.id !== teamId) } : prev
      );
      setConfirmDeleteTeamId(null);
      onNotify(`Admin đã xóa đội bóng "${teamName}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xóa đội bóng.', true);
    } finally {
      setDeletingTeamId(null);
    }
  };

  const handleAdminDeleteProduct = async (productId: string, productTitle: string) => {
    setDeletingProductId(productId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/admin/shop/products/${productId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { error?: string; code?: string };
      if (!res.ok) {
        if (res.status === 503 && json.code === 'FIRESTORE_IAM_REQUIRED') {
          await deleteDoc(doc(db, 'shop_products', productId));
        } else {
          throw new Error(json.error || 'Không thể xóa mặt hàng.');
        }
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              shopProducts: (prev.shopProducts || []).filter((p) => p.id !== productId),
            }
          : prev
      );
      setConfirmDeleteProductId(null);
      onNotify(`Admin đã xóa mặt hàng "${productTitle}" khỏi Shop.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xóa mặt hàng.', true);
    } finally {
      setDeletingProductId(null);
    }
  };

  const filteredAdminTeams = mergedTeams.filter((t) => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return true;
    return `${t.name} ${t.shortCode} ${t.ownerName} ${t.area}`.toLowerCase().includes(q);
  });

  const filteredAdminProducts = mergedProducts.filter((p) => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return true;
    return `${p.title} ${p.category} ${p.sellerName} ${p.area}`.toLowerCase().includes(q);
  });

  const pendingWithdrawals = useMemo(
    () => (data?.withdrawals || []).filter((w) => w.status === 'pending'),
    [data?.withdrawals]
  );
  const pendingWithdrawalsTotal = useMemo(
    () => pendingWithdrawals.reduce((sum, w) => sum + Number(w.amount || 0), 0),
    [pendingWithdrawals]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Quản trị viên nền tảng Football Match Hub
          </p>
          <h1 className="text-3xl font-extrabold text-zinc-950 tracking-tight mt-1">
            Bảng điều khiển Admin
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'users', label: `Người dùng (${data?.users.length || 0})`, icon: Users },
              {
                id: 'teams_shop',
                label: `Đội & Shop (${mergedTeams.length + mergedProducts.length})`,
                icon: ShoppingBag,
              },
              {
                id: 'matches_reports',
                label: `Trận & Báo cáo (${data?.reports.filter((r) => r.status === 'open').length || 0})`,
                icon: AlertTriangle,
              },
              {
                id: 'team_cancels',
                label: `Hủy đội (${(data?.teamCancellationRequests || []).filter((c) => c.status === 'pending').length})`,
                icon: ShieldAlert,
              },
              {
                id: 'finance',
                label: `Giao dịch & Rút tiền (${data?.withdrawals.filter((w) => w.status === 'pending').length || 0})`,
                icon: Banknote,
              },
              {
                id: 'rewards',
                label: `Football Reward (${(rewardOverview?.summary.totalPointsIssued ?? 0).toFixed(1)}đ)`,
                icon: Award,
              },
              { id: 'settings', label: 'Phí nền tảng', icon: Settings },
            ] as { id: AdminTab; label: string; icon: React.ElementType }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
                tab === t.id
                  ? 'bg-zinc-950 text-white'
                  : 'bg-white border border-slate-300 text-slate-700 hover:border-emerald-700'
              }`}
            >
              <t.icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
        </div>
      </div>

      {pendingWithdrawals.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-extrabold text-amber-950">
                Có {pendingWithdrawals.length} yêu cầu rút tiền đang chờ Admin chuyển khoản (Tổng{' '}
                <span className="tabular-nums">{formatVND(pendingWithdrawalsTotal)}</span>)
              </p>
              <p className="text-xs text-amber-900">
                Mới nhất: <span className="font-bold">{pendingWithdrawals[0].ownerName}</span> rút{' '}
                <span className="font-bold tabular-nums">
                  {formatVND(pendingWithdrawals[0].amount)}
                </span>{' '}
                về {pendingWithdrawals[0].bankName} (STK{' '}
                <span className="font-mono font-semibold">
                  {pendingWithdrawals[0].bankAccountNumber}
                </span>
                ). Quét mã QR ngân hàng để chuyển tiền rồi xác nhận đã chuyển.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setQrWithdrawal(pendingWithdrawals[0])}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <QrCode className="w-4 h-4" />
              Mở mã QR chuyển ngay
            </button>
            {tab !== 'finance' && (
              <button
                type="button"
                onClick={() => setTab('finance')}
                className="px-3.5 py-2 bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                Xem tất cả ({pendingWithdrawals.length})
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Tài khoản</th>
                  <th className="px-4 py-3">Vai trò</th>
                  <th className="px-4 py-3">Số dư khả dụng</th>
                  <th className="px-4 py-3">Chờ quyết toán</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.users || []).map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-bold text-zinc-950">{u.displayName}</p>
                      <p className="text-slate-500">
                        {u.email || u.uid} · {u.phone || 'Chưa có SĐT'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={u.role}
                        onChange={(e) =>
                          void handleManageUser(u.uid, { role: e.target.value as UserRole })
                        }
                        className="px-2 py-1 border border-slate-300 rounded bg-white font-semibold"
                      >
                        <option value="PLAYER">PLAYER</option>
                        <option value="TEAM_OWNER">TEAM_OWNER</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 font-bold text-emerald-700 tabular-nums">
                      {formatVND(u.walletBalance)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-700 tabular-nums">
                      {formatVND(u.pendingBalance)}
                    </td>
                    <td className="px-4 py-3">
                      {u.isBanned ? (
                        <span className="text-red-700 font-bold">Đã khóa</span>
                      ) : (
                        <span className="text-emerald-700 font-semibold">Hoạt động</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setAdjustTarget(u)}
                        className="px-2.5 py-1 border border-slate-300 rounded font-semibold hover:border-emerald-700"
                      >
                        Điều chỉnh ví
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleManageUser(u.uid, {
                            isBanned: !u.isBanned,
                            banReason: u.isBanned ? '' : 'Vi phạm quy định cộng đồng',
                          })
                        }
                        className={`px-2.5 py-1 rounded font-semibold inline-flex items-center gap-1 ${
                          u.isBanned
                            ? 'bg-emerald-700 text-white'
                            : 'bg-red-50 text-red-700 border border-red-200'
                        }`}
                      >
                        <Ban className="w-3 h-3" />
                        {u.isBanned ? 'Mở khóa' : 'Khóa'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'teams_shop' && (
        <div className="grid lg:grid-cols-2 gap-6">
          {/* Teams Management */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-zinc-950 inline-flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-700" />
                  Quản lý Đội bóng ({filteredAdminTeams.length})
                </h2>
                <span className="text-[11px] text-slate-500">Quyền Admin xóa trực tiếp</span>
              </div>
              <input
                type="text"
                value={teamSearch}
                onChange={(e) => setTeamSearch(e.target.value)}
                placeholder="Tìm tên đội, mã đội, chủ đội, khu vực..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />
            </div>
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {filteredAdminTeams.map((t) => (
                <div key={t.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-zinc-950 truncate">
                      {t.name}{' '}
                      <span className="font-mono text-emerald-700">({t.shortCode})</span>
                    </p>
                    <p className="text-slate-500 mt-0.5 truncate">
                      Chủ đội: {t.ownerName} · {t.area} · {t.memberCount ?? 1} thành viên
                      {t.status && t.status !== 'active' ? ` · ${t.status}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {confirmDeleteTeamId === t.id ? (
                      <>
                        <button
                          type="button"
                          disabled={deletingTeamId === t.id}
                          onClick={() => void handleAdminDeleteTeam(t.id, t.name)}
                          className="px-2.5 py-1.5 bg-red-700 hover:bg-red-800 disabled:bg-slate-400 text-white font-bold rounded-lg cursor-pointer"
                        >
                          {deletingTeamId === t.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTeamId(null)}
                          className="px-2.5 py-1.5 border border-slate-300 text-slate-700 font-semibold rounded-lg cursor-pointer"
                        >
                          Hủy
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTeamId(t.id)}
                        className="px-3 py-1.5 border border-red-300 text-red-700 hover:bg-red-50 font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Xóa đội
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {filteredAdminTeams.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500">
                  Không có đội bóng nào trên hệ thống.
                </div>
              )}
            </div>
          </div>

          {/* Shop Products Management */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-zinc-950 inline-flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-emerald-700" />
                  Quản lý Mặt hàng Shop ({filteredAdminProducts.length})
                </h2>
                <span className="text-[11px] text-slate-500">Quyền Admin gỡ mặt hàng</span>
              </div>
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Tìm tên mặt hàng, danh mục, người bán..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />
            </div>
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {filteredAdminProducts.map((p) => (
                <div key={p.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-zinc-950 truncate">{p.title}</p>
                    <p className="text-slate-500 mt-0.5 truncate tabular-nums">
                      {p.category} · {formatVND(p.price)} · Tồn: {p.stock} · Người bán: {p.sellerName}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {confirmDeleteProductId === p.id ? (
                      <>
                        <button
                          type="button"
                          disabled={deletingProductId === p.id}
                          onClick={() => void handleAdminDeleteProduct(p.id, p.title)}
                          className="px-2.5 py-1.5 bg-red-700 hover:bg-red-800 disabled:bg-slate-400 text-white font-bold rounded-lg cursor-pointer"
                        >
                          {deletingProductId === p.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProductId(null)}
                          className="px-2.5 py-1.5 border border-slate-300 text-slate-700 font-semibold rounded-lg cursor-pointer"
                        >
                          Hủy
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteProductId(p.id)}
                        className="px-3 py-1.5 border border-red-300 text-red-700 hover:bg-red-50 font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Xóa hàng
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {filteredAdminProducts.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500">
                  Không có mặt hàng nào đang đăng bán.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'matches_reports' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 font-bold text-sm text-zinc-950">
              Báo cáo & Tranh chấp ({data?.reports.length || 0})
            </div>
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {(data?.reports || []).map((r) => (
                <div key={r.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-zinc-950">{r.targetLabel}</span>
                    <span className="uppercase font-bold text-slate-600">{r.status}</span>
                  </div>
                  <p className="text-slate-700">{r.reason}</p>
                  <p className="text-slate-500">
                    Người báo cáo: {r.reporterName} · {r.createdAtFormatted}
                  </p>
                  {r.status === 'open' && (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleResolveReport(r.id, 'resolved')}
                        className="px-3 py-1 bg-emerald-700 text-white font-semibold rounded"
                      >
                        Đánh dấu đã xử lý
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveReport(r.id, 'dismissed')}
                        className="px-3 py-1 border border-slate-300 text-slate-700 font-semibold rounded"
                      >
                        Bỏ qua
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {(!data || data.reports.length === 0) && (
                <div className="p-8 text-center text-xs text-slate-500">Chưa có báo cáo tranh chấp nào.</div>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 font-bold text-sm text-zinc-950">
              Quản lý trận đấu ({data?.matches.length || 0})
            </div>
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {(data?.matches || []).map((m) => (
                <div key={m.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-zinc-950">{m.title}</p>
                    <p className="text-slate-500 mt-0.5 tabular-nums">
                      {m.teamName} · {m.matchDate} · {m.slotsFilled}/{m.slotsNeeded} chỗ ·{' '}
                      <strong>{m.status}</strong>
                    </p>
                  </div>
                  {(m.status === 'open' || m.status === 'full') && (
                    <button
                      type="button"
                      onClick={() => void handleCancelMatch(m.id)}
                      className="px-3 py-1.5 border border-red-300 text-red-700 hover:bg-red-50 font-semibold rounded-lg shrink-0"
                    >
                      Hủy & Hoàn tiền
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'team_cancels' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm text-zinc-950">
                Yêu cầu hủy / giải thể đội bóng ({data?.teamCancellationRequests?.length || 0})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chính sách bắt buộc: Yêu cầu hủy đội phải có lý do rõ ràng, được Admin duyệt và KHÔNG hoàn tiền.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {(data?.teamCancellationRequests || []).map((reqItem) => (
              <div key={reqItem.id} className="p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold text-zinc-950">
                      {reqItem.teamName} ({reqItem.shortCode})
                    </p>
                    <p className="text-slate-500 mt-0.5">
                      Chủ đội: {reqItem.ownerName} · Gửi lúc {reqItem.createdAtFormatted}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded bg-red-50 text-red-700 border border-red-200 font-bold">
                      Không hoàn tiền
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded font-bold uppercase ${
                        reqItem.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-900'
                          : reqItem.status === 'rejected'
                          ? 'bg-slate-100 text-slate-700'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {reqItem.status === 'approved'
                        ? 'Đã duyệt hủy'
                        : reqItem.status === 'rejected'
                        ? 'Đã từ chối'
                        : 'Chờ duyệt'}
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-800">
                  <strong>Lý do hủy đội:</strong> {reqItem.reason}
                </div>

                {reqItem.status === 'pending' ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={cancelNotes[reqItem.id] || ''}
                      onChange={(e) =>
                        setCancelNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                      }
                      placeholder="Ghi chú của Admin (tùy chọn)..."
                      className="flex-1 min-w-[200px] px-3 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                    <button
                      type="button"
                      disabled={reviewingCancelId === reqItem.id}
                      onClick={() => void handleReviewTeamCancel(reqItem.id, 'approve')}
                      className="px-4 py-2 bg-red-700 hover:bg-red-800 text-white font-bold rounded-lg cursor-pointer"
                    >
                      {reviewingCancelId === reqItem.id
                        ? 'Đang xử lý...'
                        : 'Duyệt hủy đội (Không hoàn tiền)'}
                    </button>
                    <button
                      type="button"
                      disabled={reviewingCancelId === reqItem.id}
                      onClick={() => void handleReviewTeamCancel(reqItem.id, 'reject')}
                      className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold rounded-lg cursor-pointer"
                    >
                      Từ chối
                    </button>
                  </div>
                ) : (
                  reqItem.adminNote && (
                    <p className="text-slate-500">
                      Ghi chú Admin ({reqItem.adminEmail || 'Admin'}): {reqItem.adminNote}
                    </p>
                  )
                )}
              </div>
            ))}
            {(!data || !data.teamCancellationRequests || data.teamCancellationRequests.length === 0) && (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có yêu cầu hủy đội bóng nào.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'finance' && (
        <div className="space-y-6">
          {/* Website Revenue & Fee Management Dashboard */}
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-zinc-950 text-white rounded-2xl p-5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  Tổng doanh thu Website
                </p>
                <p className="text-2xl font-extrabold mt-2 tabular-nums">
                  {formatVND(data?.websiteRevenueSummary?.totalWebsiteRevenue || 0)}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Phí mở đội + Phí {feePercent}% lợi nhuận trận
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-slate-500">
                  Phí thành lập đội bóng (1 lần)
                </p>
                <p className="text-2xl font-extrabold text-zinc-950 mt-2 tabular-nums">
                  {formatVND(data?.websiteRevenueSummary?.teamCreationFeeRevenue || 0)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {data?.websiteRevenueSummary?.teamCreationCount || 0} đội ·{' '}
                  {formatVND(teamCreationFee)}/đội · Không phí tháng
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-slate-500">
                  Phí giao dịch trận đấu ({feePercent}% lợi nhuận)
                </p>
                <p className="text-2xl font-extrabold text-emerald-700 mt-2 tabular-nums">
                  {formatVND(data?.websiteRevenueSummary?.matchProfitFeeRevenue || 0)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {data?.websiteRevenueSummary?.completedMatchesSettledCount || 0} trận hoàn thành · 0 đ nếu lợi nhuận ≤ 0
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-slate-500">
                  Phí dịch vụ khác (Gia nhập / Shop)
                </p>
                <p className="text-2xl font-extrabold text-zinc-950 mt-2 tabular-nums">
                  {formatVND(data?.websiteRevenueSummary?.otherFeeRevenue || 0)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Đã đối soát tự động trên hệ thống
                </p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-zinc-950">
                    Bảng quyết toán phí 5% lợi nhuận các trận đã hoàn thành (
                    {data?.websiteRevenueSummary?.recentSettlements.length || 0})
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Công thức: Lợi nhuận = Tổng thu − Chi phí sân · Phí website = max(0, Lợi nhuận) × {feePercent}% · Chủ đội nhận = Lợi nhuận − Phí website
                  </p>
                </div>
              </div>
              {!data?.websiteRevenueSummary?.recentSettlements ||
              data.websiteRevenueSummary.recentSettlements.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">
                  Chưa có trận đấu nào hoàn thành và quyết toán phí lợi nhuận.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Trận đấu</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Tổng thu</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Thuê sân</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Lợi nhuận</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Phí web</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Chủ đội nhận</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {data.websiteRevenueSummary.recentSettlements.map((cm) => (
                        <tr key={cm.id}>
                          <td className="px-4 py-3">
                            <p className="font-bold text-zinc-950">{cm.matchTitle}</p>
                            <p className="text-[11px] text-slate-500">
                              {cm.teamName || 'Đội bóng'} · {cm.completedAtFormatted}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-zinc-950">
                            {formatVND(cm.totalCollected || 0)}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-600">
                            {formatVND(cm.pitchRentalFee || 0)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-semibold ${
                              (cm.teamProfit || 0) > 0 ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {formatVND(cm.teamProfit || 0)}
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-amber-800">
                            {formatVND(cm.platformFeeAmount || 0)}{' '}
                            <span className="text-[10px] font-normal text-slate-500">
                              ({cm.platformFeeRate ?? 5}%)
                            </span>
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-extrabold ${
                              (cm.ownerReceives || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatVND(cm.ownerReceives || 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm text-zinc-950">
                Yêu cầu rút tiền về ngân hàng ({data?.withdrawals.length || 0})
              </span>
              <span className="text-[11px] font-semibold text-emerald-800 inline-flex items-center gap-1">
                <QrCode className="w-3.5 h-3.5" />
                Hỗ trợ tạo mã VietQR ngân hàng để Admin quét chuyển khoản nhanh
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {(data?.withdrawals || []).map((w) => {
                const isActionable = w.status === 'pending' || w.status === 'approved';
                const isBusy = processingWdId === w.id;
                return (
                  <div
                    key={w.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-zinc-950 tabular-nums">
                        {w.ownerName} · <span className="text-emerald-700">{formatVND(w.amount)}</span>
                      </p>
                      <p className="text-slate-600 mt-0.5">
                        {w.bankName}
                        {w.bankBin ? ` (BIN ${w.bankBin})` : ''} · STK:{' '}
                        <span className="font-mono font-semibold text-zinc-900">
                          {w.bankAccountNumber}
                        </span>{' '}
                        · {w.accountHolderName} · {w.createdAtFormatted}
                      </p>
                      {w.adminNote && (
                        <p className="text-slate-500 mt-0.5">Ghi chú: {w.adminNote}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setQrWithdrawal(w)}
                        className={`px-3 py-1.5 font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          isActionable
                            ? 'bg-zinc-950 hover:bg-emerald-700 text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        {isActionable ? 'Mã QR chuyển tiền' : 'Xem mã QR'}
                      </button>
                      {isActionable ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleProcessWithdrawal(w.id, 'paid')}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            Đã chuyển khoản
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleProcessWithdrawal(w.id, 'rejected')}
                            className="px-3 py-1.5 border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50 font-semibold rounded-lg cursor-pointer"
                          >
                            {isBusy ? 'Đang xử lý...' : 'Từ chối & Hoàn ví'}
                          </button>
                        </>
                      ) : (
                        <span
                          className={`px-2.5 py-1 rounded font-bold uppercase text-[11px] ${
                            w.status === 'paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {w.status === 'paid' ? 'Đã chuyển' : 'Từ chối'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {(!data || data.withdrawals.length === 0) && (
                <div className="p-6 text-xs text-slate-500">Chưa có yêu cầu rút tiền nào.</div>
              )}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 font-bold text-sm text-zinc-950">
                Đơn PayOS VietQR ({data?.orders.length || 0})
              </div>
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {(data?.orders || []).map((o) => (
                  <div key={o.orderCode} className="p-4 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-zinc-950 tabular-nums">
                        #{o.orderCode} · {formatVND(o.amount)}
                      </p>
                      <p className="text-slate-500">
                        {o.userDisplayName} · {o.status} · {o.createdAtFormatted}
                      </p>
                    </div>
                    {o.status === 'PENDING' && (
                      <button
                        type="button"
                        onClick={() => void handleSyncPayOS(o.orderCode)}
                        className="px-2.5 py-1 border border-slate-300 rounded font-semibold"
                      >
                        Đồng bộ PayOS
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 font-bold text-sm text-zinc-950">
                Nhật ký điều chỉnh số dư ({data?.adjustments.length || 0})
              </div>
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {(data?.adjustments || []).map((a) => (
                  <div key={a.id} className="p-4 text-xs space-y-1">
                    <div className="flex justify-between font-bold">
                      <span>{a.targetName}</span>
                      <span className={a.delta >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                        {a.delta >= 0 ? '+' : ''}
                        {formatVND(a.delta)}
                      </span>
                    </div>
                    <p className="text-slate-600">Lý do: {a.reason}</p>
                    <p className="text-slate-400">
                      Bởi {a.adminEmail} · {a.createdAtFormatted}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
          >
            <div className="flex items-center gap-2 text-zinc-950 font-extrabold text-lg">
              <Sliders className="w-5 h-5 text-emerald-700" />
              Cấu hình Phí dịch vụ & Hoàn tiền
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Phí giao dịch trận đấu trên lợi nhuận thực tế sau tiền thuê sân (%)
              </label>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                value={feePercent}
                onChange={(e) => setFeePercent(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Mặc định 5%. Chỉ tính sau khi trận đấu hoàn thành; nếu lợi nhuận (Tổng thu − Tiền sân) ≤ 0 thì phí bằng 0 đ.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Phí thành lập đội bóng cố định — thanh toán 1 lần (VNĐ)
              </label>
              <input
                type="number"
                min={0}
                max={10000000}
                step={1000}
                value={teamCreationFee}
                onChange={(e) => setTeamCreationFee(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Mặc định 49.000 đ (thanh toán 1 lần, không phí duy trì hằng tháng · tham chiếu{' '}
                {getTeamCreationRefRatioPercent(teamCreationFee)}% trên mốc 1.000.000 VNĐ).
              </p>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-3">
              <div>
                <h3 className="text-sm font-extrabold text-zinc-950">
                  Chính sách hoàn tiền giảm dần theo thời gian (Dynamic Cancellation Fee)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Áp dụng tự động theo đồng hồ máy chủ khi cầu thủ rút khỏi trận đã thanh toán.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Còn từ 72 giờ trở lên (% hoàn)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={refundTier72h}
                    onChange={(e) => setRefundTier72h(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Từ 48 đến dưới 72 giờ (% hoàn)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={refundTier48h}
                    onChange={(e) => setRefundTier48h(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Từ 24 đến dưới 48 giờ (% hoàn)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={refundTier24h}
                    onChange={(e) => setRefundTier24h(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Từ 12 đến dưới 24 giờ (% hoàn)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={refundTier12h}
                    onChange={(e) => setRefundTier12h(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Còn dưới 12 giờ (% hoàn thông thường)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={refundTierUnder12h}
                    onChange={(e) => setRefundTierUnder12h(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-emerald-800 mb-1">
                    Hoàn tổng khi có người thay thế (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={replacementRefundPercent}
                    onChange={(e) => setReplacementRefundPercent(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-emerald-300 bg-emerald-50/40 rounded-lg tabular-nums font-semibold"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Khi cầu thủ mới đăng ký và thanh toán thay chỗ trống, hệ thống tự động hoàn bổ sung cho người rút trước đó đạt mức{' '}
                <strong className="text-zinc-900">{replacementRefundPercent}%</strong> số tiền đã đóng.
              </p>
            </div>

            <label className="flex items-center gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={sandboxEnabled}
                onChange={(e) => setSandboxEnabled(e.target.checked)}
                className="w-4 h-4 accent-emerald-700"
              />
              <span className="text-sm font-medium text-zinc-900">
                Bật chế độ thanh toán thử nghiệm VNPay / MoMo Sandbox
              </span>
            </label>

            <button
              type="submit"
              disabled={savingSettings}
              className="px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold rounded-lg"
            >
              {savingSettings ? 'Đang lưu...' : 'Lưu cấu hình hệ thống'}
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-zinc-950 font-extrabold text-lg">
                <QrCode className="w-5 h-5 text-emerald-700" />
                Cổng thanh toán PayOS VietQR
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap ${
                  data?.payosConfigured
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {data?.payosConfigured ? 'Đã kết nối máy chủ' : 'Chưa cấu hình Secrets'}
              </span>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Các khóa bảo mật (<code className="font-mono text-zinc-900">PAYOS_CLIENT_ID</code>,{' '}
              <code className="font-mono text-zinc-900">PAYOS_API_KEY</code>,{' '}
              <code className="font-mono text-zinc-900">PAYOS_CHECKSUM_KEY</code>) được lưu an toàn trong biến môi trường máy chủ và không hiển thị ở frontend.
            </p>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                PayOS Webhook URL (Dán vào Kênh thanh toán trên PayOS Portal)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/api/payos/webhook`
                      : '/api/payos/webhook'
                  }
                  className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-zinc-900"
                />
                <button
                  type="button"
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/api/payos/webhook`
                        : '/api/payos/webhook';
                    navigator.clipboard.writeText(url);
                    setCopiedWebhook(true);
                    setTimeout(() => setCopiedWebhook(false), 2000);
                  }}
                  className="px-3.5 py-2 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedWebhook ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-600 space-y-1">
              <p className="font-bold text-zinc-950">Phương thức thanh toán đang kích hoạt:</p>
              <p>• Ví điện tử nội bộ (VNĐ) — Nạp tiền, trả vé trận, gia nhập đội, mua Shop.</p>
              <p>
                • PayOS VietQR (Thu hộ) —{' '}
                {data?.payosConfigured
                  ? 'Sẵn sàng tạo mã QR chuyển khoản & đối soát Webhook HMAC-SHA256.'
                  : 'Đang chờ khai báo PAYOS_* trong Settings → Secrets.'}
              </p>
              <p>
                • Rút tiền về ngân hàng — Gửi thông báo cho Admin và tạo mã VietQR ngân hàng để Admin quét chuyển khoản thủ công.
              </p>
              <p>
                • VNPay / MoMo Sandbox —{' '}
                {sandboxEnabled ? 'Đang bật để kiểm thử callback.' : 'Đang tắt.'}
              </p>
            </div>

            <div className="pt-1 space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={testingPayos}
                  onClick={async () => {
                    setTestingPayos(true);
                    try {
                      const token = await getIdToken();
                      if (!token) return;
                      const res = await fetch('/api/admin/payos-test', {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                      });
                      const json = (await res.json()) as { status?: string; message?: string };
                      setPayosTestResult({
                        status: json.status || 'unknown',
                        message: json.message || 'Không rõ trạng thái.',
                      });
                    } catch {
                      setPayosTestResult({
                        status: 'network_error',
                        message: 'Không thể gọi API kiểm tra PayOS.',
                      });
                    } finally {
                      setTestingPayos(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingPayos ? 'animate-spin' : ''}`} />
                  {testingPayos ? 'Đang kiểm tra...' : 'Kiểm tra Kênh thu hộ PayOS'}
                </button>
              </div>

              {payosTestResult && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    payosTestResult.status === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  {payosTestResult.message}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'rewards' && (
        <div className="space-y-6">
          {/* Reward System KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <div className="bg-zinc-950 text-white border border-emerald-900 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-emerald-400 font-bold">
                Tổng điểm đã phát hành
              </p>
              <p className="text-2xl font-black mt-1">
                {(rewardOverview?.summary.totalPointsIssued ?? 0).toFixed(1)}{' '}
                <span className="text-xs font-semibold text-slate-400">điểm</span>
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Giá trị: {formatVND(rewardOverview?.summary.totalVndIssued ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                Tiền thưởng chưa sử dụng
              </p>
              <p className="text-2xl font-black text-emerald-700 mt-1">
                {formatVND(rewardOverview?.summary.totalUnusedVnd ?? 0)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Tương đương {(rewardOverview?.summary.totalUnusedPoints ?? 0).toFixed(1)} điểm khả dụng
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                Tiền thưởng đã sử dụng
              </p>
              <p className="text-2xl font-black text-zinc-950 mt-1">
                {formatVND(rewardOverview?.summary.totalSpentVnd ?? 0)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Tương đương {(rewardOverview?.summary.totalSpentPoints ?? 0).toFixed(1)} điểm
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                Trận hoàn thành &amp; người dùng
              </p>
              <p className="text-2xl font-black text-zinc-950 mt-1">
                {rewardOverview?.summary.totalCompletedMatchesCount ?? 0}{' '}
                <span className="text-xs font-semibold text-slate-500">trận</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {rewardOverview?.summary.activeRewardUsersCount ?? 0} tài khoản đã có điểm thưởng
              </p>
            </div>
          </div>

          {/* User Reward Wallets + Dispute Point Adjustment */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-zinc-950">
                  Danh sách Ví thưởng người dùng ({rewardOverview?.wallets.length ?? 0})
                </h2>
                <p className="text-xs text-slate-500">
                  Hỗ trợ điều chỉnh điểm thủ công khi có tranh chấp, bắt buộc nhập lý do &amp; lưu nhật ký không âm.
                </p>
              </div>
              <input
                type="text"
                value={rewardWalletSearch}
                onChange={(e) => setRewardWalletSearch(e.target.value)}
                placeholder="Tìm theo tên hoặc email..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Người chơi</th>
                    <th className="py-3 px-4 text-right">Trận hoàn thành</th>
                    <th className="py-3 px-4 text-right">Tổng điểm tích lũy</th>
                    <th className="py-3 px-4 text-right">Khả dụng (Điểm / VNĐ)</th>
                    <th className="py-3 px-4 text-right">Đã sử dụng</th>
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {(rewardOverview?.wallets || [])
                    .filter((w) => {
                      const q = rewardWalletSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        w.displayName.toLowerCase().includes(q) ||
                        (w.email || '').toLowerCase().includes(q) ||
                        w.uid.toLowerCase().includes(q)
                      );
                    })
                    .slice(0, 60)
                    .map((w) => (
                      <tr key={w.uid} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <p className="font-bold text-zinc-950">{w.displayName}</p>
                          <p className="text-[11px] text-slate-500">{w.email || w.uid}</p>
                        </td>
                        <td className="py-3 px-4 text-right font-semibold">
                          {w.completedMatchesCount} trận
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-zinc-950">
                          {w.totalPointsEarned.toFixed(1)} điểm ({formatVND(w.totalEarnedVnd)})
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700">
                          {w.availablePoints.toFixed(1)} điểm ({formatVND(w.availableVnd)})
                        </td>
                        <td className="py-3 px-4 text-right text-slate-600">
                          {formatVND(w.totalSpentVnd)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setRewardAdjustTarget(w);
                              setRewardAdjustPoints(0.1);
                              setRewardAdjustReason('');
                            }}
                            className="px-3 py-1.5 bg-zinc-950 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg transition-colors cursor-pointer"
                          >
                            Điều chỉnh điểm
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Reward Transactions Audit Log */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-zinc-950">
                  Lịch sử cộng &amp; trừ điểm toàn hệ thống ({rewardOverview?.transactions.length ?? 0})
                </h2>
                <p className="text-xs text-slate-500">
                  Mọi giao dịch cộng điểm trận, trừ tiền thưởng và điều chỉnh tranh chấp đều được lưu nhật ký bất biến.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'match_earn', label: 'Cộng từ trận' },
                    { id: 'match_spend', label: 'Dùng thanh toán' },
                    { id: 'admin_adjust', label: 'Admin điều chỉnh' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setRewardTxFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                      rewardTxFilter === f.id
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Thời gian</th>
                    <th className="py-3 px-4">Người chơi</th>
                    <th className="py-3 px-4">Loại &amp; Lý do</th>
                    <th className="py-3 px-4 text-right">Biến động</th>
                    <th className="py-3 px-4 text-right">Số dư sau</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {(rewardOverview?.transactions || [])
                    .filter((tx) => rewardTxFilter === 'all' || tx.type === rewardTxFilter)
                    .map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap text-slate-500">
                          {tx.createdAtFormatted || '—'}
                        </td>
                        <td className="py-3 px-4 font-bold text-zinc-950 whitespace-nowrap">
                          {tx.displayName || tx.uid}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-zinc-900">
                            {tx.type === 'match_earn'
                              ? 'Cộng thưởng hoàn thành trận'
                              : tx.type === 'match_spend'
                              ? 'Sử dụng tiền thưởng trả phí trận'
                              : `Admin điều chỉnh (${tx.adminEmail || tx.adminUid || 'Admin'})`}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {tx.reason || tx.matchTitle || '—'}
                          </p>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-extrabold whitespace-nowrap ${
                            tx.vndDelta >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {tx.pointsDelta >= 0 ? '+' : ''}
                          {tx.pointsDelta.toFixed(1)} điểm ({tx.vndDelta >= 0 ? '+' : ''}
                          {formatVND(tx.vndDelta)})
                        </td>
                        <td className="py-3 px-4 text-right text-slate-700 whitespace-nowrap">
                          {tx.balancePointsAfter.toFixed(1)} điểm ({formatVND(tx.balanceVndAfter)})
                        </td>
                      </tr>
                    ))}
                  {(rewardOverview?.transactions || []).filter(
                    (tx) => rewardTxFilter === 'all' || tx.type === rewardTxFilter
                  ).length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        Chưa có lịch sử giao dịch điểm thưởng phù hợp.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Completed Matches Reward Audit Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-extrabold text-zinc-950">
                Trận đấu hoàn thành đã phát hành thưởng ({rewardOverview?.completedMatches.length ?? 0})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Thời gian hoàn tất</th>
                    <th className="py-3 px-4">Trận đấu</th>
                    <th className="py-3 px-4 text-right">Có mặt / Đã trả phí</th>
                    <th className="py-3 px-4 text-right">Vắng mặt</th>
                    <th className="py-3 px-4 text-right">Điểm &amp; Tiền đã phát</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {(rewardOverview?.completedMatches || []).map((cm) => (
                    <tr key={cm.id}>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-500">
                        {cm.completedAtFormatted || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-bold text-zinc-950">{cm.matchTitle}</p>
                        <p className="text-[11px] text-slate-500">{cm.teamName || cm.matchId}</p>
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-emerald-700">
                        {cm.presentPlayersCount}/{cm.paidPlayersCount}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-600">
                        {cm.absentPlayersCount}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-zinc-950 whitespace-nowrap">
                        +{cm.totalPointsIssued.toFixed(1)} điểm ({formatVND(cm.totalVndIssued)})
                      </td>
                    </tr>
                  ))}
                  {(rewardOverview?.completedMatches || []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        Chưa có trận đấu nào hoàn thành và phát hành điểm thưởng.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Adjust Reward Points Modal (Dispute Resolution) */}
      {rewardAdjustTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustReward}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                Xử lý tranh chấp Football Reward
              </p>
              <h3 className="text-lg font-extrabold text-zinc-950 mt-0.5">
                Điều chỉnh điểm: {rewardAdjustTarget.displayName}
              </h3>
              <p className="text-xs text-slate-500 tabular-nums mt-1">
                Số dư thưởng hiện tại:{' '}
                <strong className="text-emerald-700">
                  {rewardAdjustTarget.availablePoints.toFixed(1)} điểm (
                  {formatVND(rewardAdjustTarget.availableVnd)})
                </strong>
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Số điểm tăng / giảm (bước 0,1 điểm · 1 điểm = 1.000 đ · dùng số âm để trừ)
              </label>
              <input
                type="number"
                required
                step="0.1"
                value={rewardAdjustPoints}
                onChange={(e) => setRewardAdjustPoints(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 text-sm font-bold border border-slate-300 rounded-lg tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Quy đổi: {rewardAdjustPoints >= 0 ? '+' : ''}
                {formatVND(Math.round((Number(rewardAdjustPoints) || 0) * 1000))} · Số dư dự kiến:{' '}
                <strong
                  className={
                    rewardAdjustTarget.availableVnd +
                      Math.round((Number(rewardAdjustPoints) || 0) * 1000) <
                    0
                      ? 'text-red-600'
                      : 'text-emerald-700'
                  }
                >
                  {formatVND(
                    rewardAdjustTarget.availableVnd +
                      Math.round((Number(rewardAdjustPoints) || 0) * 1000)
                  )}
                </strong>
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Lý do điều chỉnh tranh chấp (bắt buộc lưu nhật ký)
              </label>
              <input
                type="text"
                required
                minLength={4}
                maxLength={240}
                value={rewardAdjustReason}
                onChange={(e) => setRewardAdjustReason(e.target.value)}
                placeholder="VD: Bổ sung điểm do chủ đội điểm danh nhầm trận ngày 12/05"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRewardAdjustTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={
                  adjustingReward ||
                  Math.round((Number(rewardAdjustPoints) || 0) * 1000) === 0 ||
                  rewardAdjustTarget.availableVnd +
                    Math.round((Number(rewardAdjustPoints) || 0) * 1000) <
                    0
                }
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                {adjustingReward ? 'Đang lưu...' : 'Xác nhận điều chỉnh'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Adjust Balance Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustBalance}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-extrabold text-zinc-950">
              Điều chỉnh số dư ví: {adjustTarget.displayName}
            </h3>
            <p className="text-xs text-slate-500 tabular-nums">
              Số dư hiện tại: {formatVND(adjustTarget.walletBalance)}
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Số tiền tăng / giảm (VNĐ, dùng số âm để trừ)
              </label>
              <input
                type="number"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Lý do điều chỉnh (bắt buộc lưu nhật ký)
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="VD: Hoàn tiền bổ sung hoặc điều chỉnh sai sót giao dịch"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={adjusting}
                className="px-5 py-2 bg-emerald-700 text-white text-xs font-bold rounded-lg"
              >
                {adjusting ? 'Đang lưu...' : 'Xác nhận điều chỉnh'}
              </button>
            </div>
          </form>
        </div>
      )}
      <AdminWithdrawalQrModal
        withdrawal={qrWithdrawal}
        processing={Boolean(qrWithdrawal && processingWdId === qrWithdrawal.id)}
        onClose={() => setQrWithdrawal(null)}
        onMarkPaid={(id) => handleProcessWithdrawal(id, 'paid')}
        onReject={(id) => handleProcessWithdrawal(id, 'rejected')}
        onNotify={onNotify}
      />
    </div>
  );
};
