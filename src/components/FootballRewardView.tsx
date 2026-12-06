import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Award,
  CheckCircle2,
  Coins,
  RefreshCw,
  ShieldCheck,
  Trophy,
  XCircle,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { HUB_IMAGES, formatVND } from '../data/hubAssets';
import {
  MatchAttendance,
  RewardTransaction,
  UserRewardWallet,
} from '../types/football';
import { ResilientImage } from './ResilientImage';

interface FootballRewardViewProps {
  rewardWallet: UserRewardWallet | null;
  rewardTransactions: RewardTransaction[];
  leaderboard: UserRewardWallet[];
  onFindMatches: () => void;
  onOpenWallet: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type RewardTab = 'earn' | 'spend' | 'leaderboard';

function formatPoints(pts: number): string {
  const clean = Math.round(pts * 10) / 10;
  return clean.toLocaleString('vi-VN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export const FootballRewardView: React.FC<FootballRewardViewProps> = ({
  rewardWallet,
  rewardTransactions,
  leaderboard,
  onFindMatches,
  onOpenWallet,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, getIdToken } = useFirebase();
  const [tab, setTab] = useState<RewardTab>('earn');
  const [refreshing, setRefreshing] = useState(false);
  const [apiWallet, setApiWallet] = useState<UserRewardWallet | null>(null);
  const [apiTransactions, setApiTransactions] = useState<RewardTransaction[] | null>(null);
  const [apiAttendance, setApiAttendance] = useState<MatchAttendance[]>([]);
  const [apiLeaderboard, setApiLeaderboard] = useState<UserRewardWallet[] | null>(null);

  const loadFromServer = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const lbRes = await fetch('/api/rewards/leaderboard');
        if (lbRes.ok) {
          const lbData = (await lbRes.json()) as { leaderboard?: UserRewardWallet[] };
          if (Array.isArray(lbData.leaderboard)) {
            setApiLeaderboard(lbData.leaderboard);
          }
        }
        if (user) {
          const token = await getIdToken();
          if (token) {
            const meRes = await fetch('/api/rewards/me', {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (meRes.ok) {
              const meData = (await meRes.json()) as {
                rewardWallet?: UserRewardWallet;
                transactions?: RewardTransaction[];
                attendance?: MatchAttendance[];
              };
              if (meData.rewardWallet) setApiWallet(meData.rewardWallet);
              if (Array.isArray(meData.transactions)) setApiTransactions(meData.transactions);
              if (Array.isArray(meData.attendance)) setApiAttendance(meData.attendance);
            }
          }
        } else {
          setApiWallet(null);
          setApiTransactions(null);
          setApiAttendance([]);
        }
      } catch {
        if (!silent) {
          onNotify('Không thể đồng bộ dữ liệu Ví thưởng lúc này.', true);
        }
      } finally {
        if (!silent) setRefreshing(false);
      }
    },
    [user, getIdToken, onNotify]
  );

  useEffect(() => {
    void loadFromServer(true);
  }, [loadFromServer]);

  const effectiveWallet: UserRewardWallet = useMemo(() => {
    if (rewardWallet) return rewardWallet;
    if (apiWallet) return apiWallet;
    return {
      uid: user?.uid || '',
      displayName: profile?.displayName || user?.displayName || 'Cầu thủ',
      avatarUrl: profile?.avatarUrl || '',
      preferredPosition: profile?.preferredPosition || 'Tiền vệ',
      district: profile?.district || '',
      availablePoints: 0,
      totalPointsEarned: 0,
      availableVnd: 0,
      totalEarnedVnd: 0,
      totalSpentVnd: 0,
      completedMatchesCount: 0,
      isPublic: true,
    };
  }, [rewardWallet, apiWallet, user, profile]);

  const mergedTransactions = useMemo(() => {
    if (rewardTransactions.length > 0) return rewardTransactions;
    if (apiTransactions && apiTransactions.length > 0) return apiTransactions;
    return [];
  }, [rewardTransactions, apiTransactions]);

  const earnTransactions = useMemo(
    () => mergedTransactions.filter((t) => t.vndDelta > 0 || t.pointsDelta > 0),
    [mergedTransactions]
  );

  const spendTransactions = useMemo(
    () => mergedTransactions.filter((t) => t.vndDelta < 0 || t.pointsDelta < 0),
    [mergedTransactions]
  );

  const mergedLeaderboard = useMemo(() => {
    const source = leaderboard.length > 0 ? leaderboard : apiLeaderboard || [];
    return [...source]
      .filter((w) => w.completedMatchesCount > 0 || w.totalEarnedVnd > 0)
      .sort((a, b) => {
        if (b.completedMatchesCount !== a.completedMatchesCount) {
          return b.completedMatchesCount - a.completedMatchesCount;
        }
        return b.totalEarnedVnd - a.totalEarnedVnd;
      });
  }, [leaderboard, apiLeaderboard]);

  const myRankIndex = useMemo(() => {
    if (!user) return -1;
    return mergedLeaderboard.findIndex((item) => item.uid === user.uid);
  }, [mergedLeaderboard, user]);

  // Progress toward next 1.0 point (10 matches = 1.000 đ)
  const matchesIntoCurrentTen = effectiveWallet.completedMatchesCount % 10;
  const progressPercent =
    effectiveWallet.completedMatchesCount > 0 && matchesIntoCurrentTen === 0
      ? 100
      : matchesIntoCurrentTen * 10;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Hero Banner */}
      <div className="bg-zinc-950 text-white rounded-2xl border border-emerald-900/70 p-6 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">
              Football Reward · Tích điểm đổi tiền thi đấu
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Ví thưởng Football Reward
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Mỗi trận hoàn thành có mặt thực tế bạn nhận{' '}
              <strong className="text-emerald-400">+0,1 điểm (100 VNĐ)</strong>. Tích lũy để thanh
              toán một phần hoặc 100% phí tham gia các trận đấu tiếp theo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadFromServer(false)}
              disabled={refreshing}
              className="px-3.5 py-2.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
            <button
              type="button"
              onClick={onOpenWallet}
              className="px-3.5 py-2.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Xem Ví chính
            </button>
            <button
              type="button"
              onClick={onFindMatches}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Coins className="w-4 h-4" />
              Dùng thưởng tham gia trận
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        {user ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
            <div className="bg-white/5 border border-white/10 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Tổng điểm tích lũy
              </p>
              <p className="text-2xl font-extrabold text-white mt-1 tabular-nums">
                {formatPoints(effectiveWallet.totalPointsEarned)}{' '}
                <span className="text-xs font-semibold text-slate-400">điểm</span>
              </p>
              <p className="text-xs text-slate-400 mt-1 tabular-nums">
                Quy đổi tổng: {formatVND(effectiveWallet.totalEarnedVnd)}
              </p>
            </div>

            <div className="bg-emerald-950/60 border border-emerald-700/60 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-emerald-300 font-semibold">
                Tiền thưởng khả dụng
              </p>
              <p className="text-2xl font-extrabold text-emerald-400 mt-1 tabular-nums">
                {formatVND(effectiveWallet.availableVnd)}
              </p>
              <p className="text-xs text-emerald-200/80 mt-1 tabular-nums">
                Tương đương {formatPoints(effectiveWallet.availablePoints)} điểm khả dụng
              </p>
            </div>

            <div className="bg-white/5 border border-white/10 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Tổng trận hoàn thành
              </p>
              <p className="text-2xl font-extrabold text-white mt-1 tabular-nums">
                {effectiveWallet.completedMatchesCount}{' '}
                <span className="text-xs font-semibold text-slate-400">trận</span>
              </p>
              <p className="text-xs text-slate-400 mt-1 tabular-nums">
                {myRankIndex >= 0
                  ? `Hạng #${myRankIndex + 1} người chơi tích cực`
                  : 'Hoàn thành trận đầu tiên để lên BXH'}
              </p>
            </div>

            <div className="bg-white/5 border border-white/10 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Tiền thưởng đã dùng
              </p>
              <p className="text-2xl font-extrabold text-white mt-1 tabular-nums">
                {formatVND(effectiveWallet.totalSpentVnd)}
              </p>
              <p className="text-xs text-slate-400 mt-1 tabular-nums">
                Mốc 10 trận hiện tại: {matchesIntoCurrentTen}/10 ({progressPercent}%)
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-white/5 border border-white/15 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm text-slate-200">
              Đăng nhập để xem số dư điểm thưởng cá nhân, lịch sử tích lũy và sử dụng tiền thưởng
              khi thanh toán phí trận đấu.
            </div>
            <button
              type="button"
              onClick={onRequireAuth}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg shrink-0 cursor-pointer"
            >
              Đăng nhập xem Ví thưởng
            </button>
          </div>
        )}
      </div>

      {/* Conversion Rate & Strict Eligibility Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-700" />
              Tỷ lệ quy đổi điểm thưởng minh bạch
            </h2>
            <span className="text-xs font-semibold text-emerald-800 tabular-nums">
              1 điểm = 1.000 VNĐ
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-slate-500">1 trận hoàn thành</p>
              <p className="font-extrabold text-zinc-950 mt-1">0,1 điểm</p>
              <p className="text-emerald-700 font-bold mt-0.5">= 100 VNĐ</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-slate-500">10 trận hoàn thành</p>
              <p className="font-extrabold text-zinc-950 mt-1">1,0 điểm</p>
              <p className="text-emerald-700 font-bold mt-0.5">= 1.000 VNĐ</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-slate-500">50 trận hoàn thành</p>
              <p className="font-extrabold text-zinc-950 mt-1">5,0 điểm</p>
              <p className="text-emerald-700 font-bold mt-0.5">= 5.000 VNĐ</p>
            </div>
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
              <p className="text-emerald-900">100 trận hoàn thành</p>
              <p className="font-extrabold text-emerald-950 mt-1">10,0 điểm</p>
              <p className="text-emerald-700 font-bold mt-0.5">= 10.000 VNĐ</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
          <h2 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            Điều kiện nhận &amp; sử dụng điểm thưởng
          </h2>
          <ul className="space-y-1.5 text-xs text-slate-600 leading-relaxed">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span>Đăng ký tham gia thành công và đã thanh toán phí trận đấu.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span>Chủ đội xác nhận trận hoàn thành và điểm danh có mặt thực tế.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span>Mỗi tài khoản chỉ nhận thưởng 1 lần/trận; người rút hoặc vắng mặt không nhận điểm.</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Main Segmented Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="border-b border-slate-200 px-4 sm:px-6 pt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('earn')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
              tab === 'earn'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-zinc-950'
            }`}
          >
            Lịch sử nhận điểm ({earnTransactions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('spend')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
              tab === 'spend'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-zinc-950'
            }`}
          >
            Lịch sử sử dụng tiền thưởng ({spendTransactions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('leaderboard')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'leaderboard'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-zinc-950'
            }`}
          >
            <Trophy className="w-4 h-4" />
            Bảng xếp hạng người chơi tích cực ({mergedLeaderboard.length})
          </button>
        </div>

        {/* Tab 1: Point Earning History */}
        {tab === 'earn' && (
          <div className="p-4 sm:p-6 space-y-6">
            {!user ? (
              <div className="text-center py-10 space-y-3">
                <p className="text-sm text-slate-600">
                  Đăng nhập để xem lịch sử cộng điểm thưởng từ các trận đấu của bạn.
                </p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  Đăng nhập ngay
                </button>
              </div>
            ) : earnTransactions.length === 0 ? (
              <div className="text-center py-10 space-y-3">
                <Coins className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-zinc-950">Chưa có lịch sử nhận điểm thưởng</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Hãy đăng ký, thanh toán phí trận và tham gia đầy đủ. Khi chủ đội xác nhận hoàn
                  thành trận và điểm danh có mặt, +0,1 điểm (+100 đ) sẽ được cộng tự động.
                </p>
                <button
                  type="button"
                  onClick={onFindMatches}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  Tìm trận tham gia ngay
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {earnTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                        <ArrowDownLeft className="w-4 h-4 text-emerald-700" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-zinc-950 truncate">
                          {tx.type === 'admin_adjust'
                            ? 'Điều chỉnh cộng điểm từ Quản trị viên'
                            : tx.matchTitle || 'Hoàn thành trận đấu'}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {tx.reason || 'Xác nhận hoàn thành trận & có mặt'}
                          {tx.createdAtFormatted ? ` · ${tx.createdAtFormatted}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="text-left sm:text-right shrink-0 tabular-nums">
                      <p className="text-sm font-extrabold text-emerald-700">
                        +{formatPoints(tx.pointsDelta)} điểm (+{formatVND(tx.vndDelta)})
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Số dư sau: {formatPoints(tx.balancePointsAfter)} điểm (
                        {formatVND(tx.balanceVndAfter)})
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Attendance Audit Trail for Player */}
            {user && apiAttendance.length > 0 && (
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Kết quả điểm danh các trận đã hoàn tất ({apiAttendance.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {apiAttendance.slice(0, 8).map((att) => (
                    <div
                      key={att.id}
                      className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-zinc-950 truncate">{att.matchTitle}</p>
                        <p className="text-slate-500 mt-0.5">
                          {att.confirmedAtFormatted || 'Đã xác nhận'}
                        </p>
                      </div>
                      {att.status === 'present' && att.rewardGranted ? (
                        <span className="text-emerald-700 font-bold shrink-0 inline-flex items-center gap-1 tabular-nums">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Có mặt (+0,1đ)
                        </span>
                      ) : att.status === 'withdrawn' ? (
                        <span className="text-slate-500 font-semibold shrink-0 inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" />
                          Đã rút (0đ)
                        </span>
                      ) : (
                        <span className="text-red-600 font-semibold shrink-0 inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" />
                          Vắng mặt (0đ)
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Spending History */}
        {tab === 'spend' && (
          <div className="p-4 sm:p-6">
            {!user ? (
              <div className="text-center py-10 space-y-3">
                <p className="text-sm text-slate-600">
                  Đăng nhập để xem lịch sử sử dụng tiền thưởng khi thanh toán phí trận đấu.
                </p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  Đăng nhập ngay
                </button>
              </div>
            ) : spendTransactions.length === 0 ? (
              <div className="text-center py-10 space-y-3">
                <ArrowUpRight className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-zinc-950">Chưa có giao dịch sử dụng tiền thưởng</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Khi tham gia trận đấu, bạn có thể chọn dùng tiền từ Ví thưởng (một phần hoặc 100%)
                  ngay ở bước thanh toán giữ chỗ.
                </p>
                <button
                  type="button"
                  onClick={onFindMatches}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  Tìm trận để áp dụng tiền thưởng
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {spendTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                        <ArrowUpRight className="w-4 h-4 text-zinc-700" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-zinc-950 truncate">
                          {tx.type === 'admin_adjust'
                            ? 'Điều chỉnh trừ điểm từ Quản trị viên'
                            : tx.matchTitle || 'Thanh toán phí tham gia trận'}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {tx.reason || 'Trừ tiền thưởng khi đăng ký trận đấu'}
                          {tx.createdAtFormatted ? ` · ${tx.createdAtFormatted}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="text-left sm:text-right shrink-0 tabular-nums">
                      <p className="text-sm font-extrabold text-red-700">
                        {formatPoints(tx.pointsDelta)} điểm ({formatVND(tx.vndDelta)})
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Số dư sau: {formatPoints(tx.balancePointsAfter)} điểm (
                        {formatVND(tx.balanceVndAfter)})
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Active Players Leaderboard */}
        {tab === 'leaderboard' && (
          <div className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-zinc-950">
                  Bảng xếp hạng người chơi tích cực nhất
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Xếp hạng theo số trận hoàn thành có mặt thực tế và tổng điểm Football Reward đã tích lũy.
                </p>
              </div>
              {user && myRankIndex >= 0 && (
                <span className="text-xs font-bold text-emerald-800 tabular-nums">
                  Thứ hạng của bạn: #{myRankIndex + 1} / {mergedLeaderboard.length}
                </span>
              )}
            </div>

            {mergedLeaderboard.length === 0 ? (
              <div className="text-center py-10 space-y-2">
                <Trophy className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-zinc-950">Chưa có cầu thủ nào trên bảng xếp hạng</p>
                <p className="text-xs text-slate-500">
                  Bảng xếp hạng sẽ tự động cập nhật khi có trận đấu được chủ đội xác nhận hoàn thành và điểm danh.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pr-3 font-bold">Hạng</th>
                      <th className="py-2.5 px-3 font-bold">Cầu thủ</th>
                      <th className="py-2.5 px-3 font-bold text-right">Trận hoàn thành</th>
                      <th className="py-2.5 px-3 font-bold text-right">Tổng điểm</th>
                      <th className="py-2.5 pl-3 font-bold text-right">Giá trị thưởng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {mergedLeaderboard.map((player, idx) => {
                      const rank = idx + 1;
                      const isMe = Boolean(user && player.uid === user.uid);
                      return (
                        <tr
                          key={player.uid}
                          className={
                            isMe
                              ? 'bg-emerald-50/70'
                              : rank <= 3
                              ? 'bg-slate-50/60'
                              : 'hover:bg-slate-50/60'
                          }
                        >
                          <td className="py-3 pr-3 font-extrabold whitespace-nowrap">
                            <span
                              className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-black ${
                                rank === 1
                                  ? 'bg-amber-400 text-zinc-950'
                                  : rank === 2
                                  ? 'bg-slate-300 text-zinc-950'
                                  : rank === 3
                                  ? 'bg-amber-700 text-white'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {rank}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ResilientImage
                                src={player.avatarUrl || HUB_IMAGES.playerStriker}
                                alt={player.displayName}
                                className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
                                fallbackClassName="w-8 h-8 rounded-lg shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="font-bold text-zinc-950 truncate">
                                  {player.displayName}
                                  {isMe ? ' (Bạn)' : ''}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {player.preferredPosition || 'Cầu thủ'}
                                  {player.district ? ` · ${player.district}` : ''}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold text-zinc-950 whitespace-nowrap">
                            {player.completedMatchesCount} trận
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                            {formatPoints(player.totalPointsEarned)} điểm
                          </td>
                          <td className="py-3 pl-3 text-right font-semibold text-slate-700 whitespace-nowrap">
                            {formatVND(player.totalEarnedVnd)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
