import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Coins,
  Crosshair,
  Flame,
  MapPin,
  Navigation,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREAS_LIST, formatVND } from '../data/hubAssets';
import {
  GeoPoint,
  calculateDistanceKm,
  getAreaCoordinates,
  resolveMatchCoordinates,
} from '../data/pitchLocations';
import type {
  AdminSettings,
  FieldType,
  HubMatch,
  MatchApplication,
  RewardPaymentSource,
} from '../types/football';
import {
  compareUrgentMatches,
  formatFieldTypeVi,
  getMatchTimingInfo,
} from '../utils/urgentMatch';
import { CancellationPolicyDisclosure } from './DynamicCancellationPanel';

interface UrgentMatchesViewProps {
  matches: HubMatch[];
  myApplications: MatchApplication[];
  settings: AdminSettings;
  walletBalance: number;
  rewardAvailableVnd: number;
  isTeamOwner: boolean;
  onOpenMatchDetail: (match: HubMatch) => void;
  onOpenTopup: () => void;
  onGoOwnerSchedule: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const UrgentMatchesView: React.FC<UrgentMatchesViewProps> = ({
  matches,
  myApplications,
  settings,
  walletBalance,
  rewardAvailableVnd,
  isTeamOwner,
  onOpenMatchDetail,
  onOpenTopup,
  onGoOwnerSchedule,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, getIdToken, refreshProfileFromServer } = useFirebase();

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [maxDistanceKm, setMaxDistanceKm] = useState<number>(0);
  const [maxHoursRemaining, setMaxHoursRemaining] = useState<number>(24);
  const [fieldTypeFilter, setFieldTypeFilter] = useState<FieldType | ''>('');
  const [maxPriceFilter, setMaxPriceFilter] = useState<number>(-1);
  const [sortBy, setSortBy] = useState<'priority' | 'distance'>('priority');

  // Location & Server-synced clock
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [syncing, setSyncing] = useState(false);

  // Fast Join & Payment Modal state
  const [joinTargetMatchId, setJoinTargetMatchId] = useState<string | null>(null);
  const [joinNote, setJoinNote] = useState('');
  const [paymentSource, setPaymentSource] = useState<RewardPaymentSource>('main_wallet');
  const [rewardAmountToUse, setRewardAmountToUse] = useState<number>(0);
  const [submittingJoin, setSubmittingJoin] = useState(false);

  const syncServerUrgentFeed = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/matches/urgent-24h');
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
          setServerOffsetMs(data.serverNowMs - Date.now());
        }
      }
    } catch {
      // Non-fatal fallback to local clock
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void syncServerUrgentFeed();
  }, [syncServerUrgentFeed]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const effectiveNowMs = nowMs + serverOffsetMs;

  const referencePoint = useMemo<GeoPoint>(() => {
    if (userLocation) return userLocation;
    return getAreaCoordinates(profile?.district || 'Quận 1');
  }, [userLocation, profile?.district]);

  const requestGpsLocation = useCallback(() => {
    if (!navigator.geolocation) {
      onNotify('Trình duyệt của bạn không hỗ trợ định vị GPS.', true);
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setLocating(false);
        onNotify('Đã cập nhật vị trí GPS để tính khoảng cách chính xác tới sân.');
      },
      () => {
        setLocating(false);
        onNotify(
          'Không lấy được tọa độ GPS. Hệ thống đang tính khoảng cách theo khu vực trong hồ sơ của bạn.',
          true
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, [onNotify]);

  // All active qualifying Urgent 24H matches (strictly open, missing players, <= 24h)
  const allQualifyingUrgent = useMemo(() => {
    return matches
      .map((m) => {
        const timing = getMatchTimingInfo(m, effectiveNowMs);
        const coords = resolveMatchCoordinates(m);
        const distanceKm = calculateDistanceKm(referencePoint, coords);
        return { match: m, timing, distanceKm };
      })
      .filter(({ timing }) => timing.isActiveUrgent24h)
      .sort((a, b) => compareUrgentMatches(a.match, b.match, effectiveNowMs));
  }, [matches, effectiveNowMs, referencePoint]);

  const totalOpenSlotsAcrossUrgent = useMemo(
    () => allQualifyingUrgent.reduce((sum, item) => sum + item.timing.missingSlots, 0),
    [allQualifyingUrgent]
  );

  // Filtered & sorted display list
  const filteredUrgent = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allQualifyingUrgent.filter(({ match, timing, distanceKm }) => {
      if (q) {
        const hay = `${match.title} ${match.teamName} ${match.pitchAddress} ${match.area} ${match.urgentNote || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (areaFilter && match.area !== areaFilter) return false;
      if (maxDistanceKm > 0 && distanceKm > maxDistanceKm) return false;
      if (maxHoursRemaining > 0 && timing.hoursRemaining > maxHoursRemaining) return false;
      if (fieldTypeFilter && match.fieldType !== fieldTypeFilter) return false;
      if (maxPriceFilter >= 0 && match.pricePerPlayer > maxPriceFilter) return false;
      return true;
    });

    if (sortBy === 'distance') {
      return [...list].sort(
        (a, b) => a.distanceKm - b.distanceKm || a.timing.diffMs - b.timing.diffMs
      );
    }
    return list;
  }, [
    allQualifyingUrgent,
    searchQuery,
    areaFilter,
    maxDistanceKm,
    maxHoursRemaining,
    fieldTypeFilter,
    maxPriceFilter,
    sortBy,
  ]);

  const activeApplicationByMatch = useMemo(() => {
    const map = new Map<string, MatchApplication>();
    myApplications.forEach((app) => {
      if (app.status === 'paid' || app.status === 'approved' || app.status === 'pending') {
        map.set(app.matchId, app);
      }
    });
    return map;
  }, [myApplications]);

  const joinTargetItem = useMemo(() => {
    if (!joinTargetMatchId) return null;
    const found = allQualifyingUrgent.find((item) => item.match.id === joinTargetMatchId);
    if (found) return found;
    // Fallback if match just became full while modal was open
    const raw = matches.find((m) => m.id === joinTargetMatchId);
    if (!raw) return null;
    return {
      match: raw,
      timing: getMatchTimingInfo(raw, effectiveNowMs),
      distanceKm: calculateDistanceKm(referencePoint, resolveMatchCoordinates(raw)),
    };
  }, [joinTargetMatchId, allQualifyingUrgent, matches, effectiveNowMs, referencePoint]);

  const openFastJoinModal = (match: HubMatch) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const timing = getMatchTimingInfo(match, effectiveNowMs);
    if (!timing.isActiveUrgent24h || timing.missingSlots <= 0) {
      onNotify('Trận đấu này vừa đủ người hoặc đã hết hạn đăng ký gấp 24H.', true);
      return;
    }
    if (match.ownerId === user.uid) {
      onNotify('Đây là trận do bạn tổ chức.', true);
      return;
    }
    if (activeApplicationByMatch.has(match.id)) {
      onNotify('Bạn đã đăng ký giữ chỗ cho trận đấu này rồi.');
      return;
    }

    setJoinTargetMatchId(match.id);
    setJoinNote('');
    if (match.pricePerPlayer > 0 && rewardAvailableVnd > 0) {
      if (rewardAvailableVnd >= match.pricePerPlayer) {
        setPaymentSource('reward_wallet');
        setRewardAmountToUse(match.pricePerPlayer);
      } else {
        setPaymentSource('combined');
        setRewardAmountToUse(rewardAvailableVnd);
      }
    } else {
      setPaymentSource('main_wallet');
      setRewardAmountToUse(0);
    }
  };

  const resetFilters = () => {
    setSearchQuery('');
    setAreaFilter('');
    setMaxDistanceKm(0);
    setMaxHoursRemaining(24);
    setFieldTypeFilter('');
    setMaxPriceFilter(-1);
    setSortBy('priority');
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    Boolean(areaFilter) ||
    maxDistanceKm > 0 ||
    maxHoursRemaining < 24 ||
    Boolean(fieldTypeFilter) ||
    maxPriceFilter >= 0;

  const handleConfirmFastJoin = async () => {
    if (!joinTargetItem) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    const targetMatch = joinTargetItem.match;
    const timing = joinTargetItem.timing;
    if (targetMatch.status !== 'open' || timing.missingSlots <= 0) {
      onNotify('Rất tiếc! Vị trí trống cuối cùng vừa có người giữ chỗ.', true);
      setJoinTargetMatchId(null);
      return;
    }

    setSubmittingJoin(true);
    try {
      const token = await getIdToken();
      if (!token) {
        onNotify('Vui lòng đăng nhập lại để thanh toán giữ chỗ.', true);
        return;
      }

      const ticketPrice = Math.max(0, Math.round(targetMatch.pricePerPlayer || 0));
      const plannedRewardUse =
        ticketPrice === 0
          ? 0
          : paymentSource === 'reward_wallet'
          ? ticketPrice
          : paymentSource === 'combined'
          ? Math.min(ticketPrice, rewardAvailableVnd, Math.max(0, Math.round(rewardAmountToUse)))
          : 0;

      const res = await fetch(`/api/matches/${targetMatch.id}/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          note: joinNote.trim(),
          paymentSource,
          rewardAmountToUse: plannedRewardUse,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotify(data.error || 'Không thể thanh toán & giữ chỗ. Vui lòng thử lại.', true);
        return;
      }

      await refreshProfileFromServer();
      setJoinTargetMatchId(null);
      setJoinNote('');
      const usedReward = Number(data.rewardUsedVnd || 0);
      const usedMain = Number(data.mainWalletUsedVnd || 0);
      const filledNow = Number(data.slotsFilled || targetMatch.slotsFilled + 1);
      const isNowFull = data.matchStatus === 'full';
      const paymentBreakdown =
        usedReward > 0 && usedMain > 0
          ? ` (Ví thưởng ${formatVND(usedReward)} + Ví chính ${formatVND(usedMain)})`
          : usedReward > 0
          ? ` bằng Ví thưởng (${formatVND(usedReward)})`
          : ticketPrice > 0
          ? ` (${formatVND(ticketPrice)})`
          : '';
      onNotify(
        `Giữ chỗ thành công trận "${targetMatch.title}"${paymentBreakdown}! Đã cập nhật ${filledNow}/${targetMatch.slotsNeeded} cầu thủ${
          isNowFull ? ' — trận đã đủ người và tự động đóng đăng ký.' : '.'
        }`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi kết nối khi đăng ký trận gấp.', true);
    } finally {
      setSubmittingJoin(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* High-Speed Urgent 24H Hero Banner */}
      <section className="bg-zinc-950 text-white rounded-2xl p-6 sm:p-8 border border-zinc-800">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-red-600 text-white text-xs font-extrabold tracking-wide uppercase">
              <Flame className="w-3.5 h-3.5" />
              GẤP 24H · TUYỂN NGƯỜI CẤP TỐC
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              TÌM TRẬN GẤP 24H
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Danh sách trận bóng sắp diễn ra trong vòng 24 giờ tới đang thiếu cầu thủ. Nhấn{' '}
              <strong className="text-white">Tham gia ngay</strong> để thanh toán và giữ chỗ tức thì
              — hệ thống tự động đóng ngay khi đủ người.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0 tabular-nums">
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3">
              <span className="text-[11px] text-zinc-400 block">Trận đang thiếu</span>
              <strong className="text-xl font-extrabold text-orange-400">
                {allQualifyingUrgent.length}
              </strong>
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3">
              <span className="text-[11px] text-zinc-400 block">Chỗ trống ngay</span>
              <strong className="text-xl font-extrabold text-red-400">
                {totalOpenSlotsAcrossUrgent}
              </strong>
            </div>
            <div className="col-span-2 sm:col-span-1 bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 flex flex-col justify-between">
              <span className="text-[11px] text-zinc-400 block">Mốc khoảng cách</span>
              <span className="text-xs font-bold text-white truncate">
                {userLocation ? 'GPS thực tế' : profile?.district || 'Quận 1'}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={locating}
              onClick={requestGpsLocation}
              className="px-3.5 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5" />
              {locating
                ? 'Đang lấy tọa độ GPS...'
                : userLocation
                ? 'Cập nhật lại vị trí GPS'
                : 'Định vị khoảng cách của tôi'}
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncServerUrgentFeed()}
              className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Đồng bộ giờ máy chủ
            </button>
          </div>

          {isTeamOwner && (
            <button
              type="button"
              onClick={onGoOwnerSchedule}
              className="px-3.5 py-2 rounded-lg bg-white text-zinc-950 hover:bg-zinc-100 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 text-red-600" />
              Bật GẤP 24H cho trận đội bạn
            </button>
          )}
        </div>
      </section>

      {/* Search & Multi-Facet Filter Bar */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên đội bóng, địa điểm sân, tên trận..."
              className="w-full pl-10 pr-4 py-2.5 border border-slate-200 rounded-xl text-sm text-zinc-950 focus:outline-none focus:border-orange-500"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <SlidersHorizontal className="w-4 h-4 text-slate-500 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'priority' | 'distance')}
              className="px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-zinc-900 bg-slate-50 cursor-pointer"
            >
              <option value="priority">Ưu tiên sắp đá &amp; thiếu nhiều</option>
              <option value="distance">Gần vị trí của tôi nhất</option>
            </select>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-600 cursor-pointer"
              >
                Xóa lọc
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {/* Khu vực */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 block mb-1">Khu vực</label>
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-zinc-900 bg-white"
            >
              <option value="">Tất cả khu vực</option>
              {AREAS_LIST.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          {/* Khoảng cách */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 block mb-1">Khoảng cách</label>
            <select
              value={maxDistanceKm}
              onChange={(e) => setMaxDistanceKm(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-zinc-900 bg-white"
            >
              <option value={0}>Mọi khoảng cách</option>
              <option value={3}>Trong vòng 3 km</option>
              <option value={5}>Trong vòng 5 km</option>
              <option value={10}>Trong vòng 10 km</option>
              <option value={20}>Trong vòng 20 km</option>
            </select>
          </div>

          {/* Thời gian còn lại */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 block mb-1">Thời gian</label>
            <select
              value={maxHoursRemaining}
              onChange={(e) => setMaxHoursRemaining(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-zinc-900 bg-white"
            >
              <option value={24}>Trong 24 giờ tới</option>
              <option value={12}>Trong 12 giờ tới</option>
              <option value={6}>Sắp đá (≤ 6 giờ)</option>
              <option value={2}>Cực gấp (≤ 2 giờ)</option>
            </select>
          </div>

          {/* Loại sân */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 block mb-1">Loại sân</label>
            <select
              value={fieldTypeFilter}
              onChange={(e) => setFieldTypeFilter(e.target.value as FieldType | '')}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-zinc-900 bg-white"
            >
              <option value="">Sân 5 · 7 · 11</option>
              <option value="5v5">Sân 5 người</option>
              <option value="7v7">Sân 7 người</option>
              <option value="11v11">Sân 11 người</option>
            </select>
          </div>

          {/* Mức giá */}
          <div className="col-span-2 sm:col-span-1">
            <label className="text-[11px] font-bold text-slate-500 block mb-1">Mức giá</label>
            <select
              value={maxPriceFilter}
              onChange={(e) => setMaxPriceFilter(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-zinc-900 bg-white"
            >
              <option value={-1}>Mọi mức giá</option>
              <option value={0}>Miễn phí (0 đ)</option>
              <option value={50000}>≤ 50.000 đ</option>
              <option value={100000}>≤ 100.000 đ</option>
              <option value={150000}>≤ 150.000 đ</option>
              <option value={200000}>≤ 200.000 đ</option>
            </select>
          </div>
        </div>
      </section>

      {/* Results Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="font-semibold tabular-nums">
          Hiển thị <strong className="text-zinc-950">{filteredUrgent.length}</strong> trận GẤP 24H
          phù hợp (chỉ gồm trận còn thiếu người trong vòng 24 giờ tới).
        </span>
        <span className="text-[11px] text-slate-500">
          Trận đủ người sẽ tự động đóng và ẩn khỏi danh sách này theo thời gian thực.
        </span>
      </div>

      {/* Match Cards Grid */}
      {filteredUrgent.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-orange-50 border border-orange-200 text-orange-600 flex items-center justify-center mx-auto">
            <Flame className="w-6 h-6" />
          </div>
          <h2 className="text-base font-extrabold text-zinc-950">
            {allQualifyingUrgent.length === 0
              ? 'Hiện chưa có trận nào đang bật GẤP 24H thiếu người'
              : 'Không tìm thấy trận GẤP 24H khớp với bộ lọc hiện tại'}
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            {allQualifyingUrgent.length === 0
              ? 'Khi chủ đội bóng bật chế độ GẤP 24H cho trận sắp đá trong vòng 24 giờ và còn thiếu vị trí, trận sẽ xuất hiện ngay tại đây và gửi thông báo tới cầu thủ gần khu vực.'
              : 'Thử nới rộng khoảng cách, khu vực hoặc khung thời gian để xem thêm các trận đang thiếu người.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-4 py-2 rounded-lg bg-zinc-950 text-white text-xs font-bold cursor-pointer"
              >
                Xem toàn bộ trận GẤP 24H ({allQualifyingUrgent.length})
              </button>
            )}
            {isTeamOwner && (
              <button
                type="button"
                onClick={onGoOwnerSchedule}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                Mở quản lý trận &amp; Bật GẤP 24H
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredUrgent.map(({ match, timing, distanceKm }) => {
            const existingApp = activeApplicationByMatch.get(match.id);
            const isOwner = Boolean(user && match.ownerId === user.uid);
            const isVeryUrgent = timing.hoursRemaining <= 2;
            const isUnder6h = timing.hoursRemaining <= 6;
            const fillPct =
              match.slotsNeeded > 0
                ? Math.min(100, Math.round((match.slotsFilled / match.slotsNeeded) * 100))
                : 0;
            const slotStatusLabel =
              timing.missingSlots <= 2
                ? `Sắp đầy · Chỉ còn ${timing.missingSlots} chỗ`
                : `Còn ${timing.missingSlots} chỗ trống`;

            return (
              <article
                key={match.id}
                className={`bg-white rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isVeryUrgent
                    ? 'border-red-300 hover:border-red-400'
                    : 'border-orange-200 hover:border-orange-400'
                }`}
              >
                <div className="space-y-3.5">
                  {/* Top Row: GẤP 24H Tag + Live Countdown */}
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-extrabold tracking-wide text-white ${
                        isVeryUrgent ? 'bg-red-600' : 'bg-orange-600'
                      }`}
                    >
                      <Flame className="w-3 h-3" />
                      GẤP 24H
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-extrabold tabular-nums ${
                        isVeryUrgent
                          ? 'text-red-600'
                          : isUnder6h
                          ? 'text-orange-600'
                          : 'text-zinc-800'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      Còn {timing.remainingText}
                    </span>
                  </div>

                  {/* Team Name & Match Title */}
                  <div>
                    <p className="text-xs font-bold text-orange-700">
                      {match.teamName} · {formatFieldTypeVi(match.fieldType)} ({match.fieldType})
                    </p>
                    <h2 className="text-base font-extrabold text-zinc-950 mt-0.5 line-clamp-2">
                      {match.title}
                    </h2>
                  </div>

                  {/* Key Logistics */}
                  <div className="space-y-1.5 text-xs text-slate-600">
                    <div className="flex items-start gap-2">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        <strong className="text-zinc-900">{match.area}</strong> · {match.pitchAddress}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <strong className="text-zinc-900">{match.matchDate}</strong> ·{' '}
                        {match.startTime} - {match.endTime}
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-zinc-900 tabular-nums shrink-0">
                        <Navigation className="w-3 h-3 text-orange-600" />
                        ~{distanceKm.toFixed(1)} km
                      </span>
                    </div>
                  </div>

                  {match.urgentNote && (
                    <div className="text-xs text-orange-950 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2">
                      {match.urgentNote}
                    </div>
                  )}

                  {/* Missing Slots Progress & Availability Status */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 tabular-nums">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-red-600">
                        <Users className="w-3.5 h-3.5" />
                        Thiếu {timing.missingSlots} người
                      </span>
                      <span className="text-[11px] font-bold text-slate-700">
                        {match.slotsFilled}/{match.slotsNeeded} đã giữ chỗ
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isVeryUrgent ? 'bg-red-600' : 'bg-orange-500'
                        }`}
                        style={{ width: `${fillPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span
                        className={`font-bold ${
                          timing.missingSlots <= 2 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {slotStatusLabel}
                      </span>
                      <span className="text-slate-500">Trình độ: {match.skillLevel}</span>
                    </div>
                  </div>
                </div>

                {/* Price & Fast CTA Row */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div className="tabular-nums">
                    <span className="text-[11px] text-slate-500 block">Giá tham gia</span>
                    <strong className="text-base font-extrabold text-zinc-950">
                      {match.pricePerPlayer > 0 ? formatVND(match.pricePerPlayer) : 'Miễn phí'}
                    </strong>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenMatchDetail(match)}
                      className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Chi tiết
                    </button>

                    {existingApp ? (
                      <span className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Đã giữ chỗ
                      </span>
                    ) : isOwner ? (
                      <button
                        type="button"
                        onClick={onGoOwnerSchedule}
                        className="px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer"
                      >
                        Quản lý
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openFastJoinModal(match)}
                        className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        Tham gia ngay
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Fast Join & Payment Modal */}
      {joinTargetItem &&
        (() => {
          const m = joinTargetItem.match;
          const t = joinTargetItem.timing;
          const ticketPrice = Math.max(0, Math.round(m.pricePerPlayer || 0));
          const maxRewardForMatch = Math.min(ticketPrice, rewardAvailableVnd);
          const plannedRewardUse =
            ticketPrice === 0
              ? 0
              : paymentSource === 'reward_wallet'
              ? ticketPrice
              : paymentSource === 'combined'
              ? Math.min(maxRewardForMatch, Math.max(0, Math.round(rewardAmountToUse)))
              : 0;
          const plannedMainUse = Math.max(0, ticketPrice - plannedRewardUse);
          const rewardShortfall =
            paymentSource === 'reward_wallet' && rewardAvailableVnd < ticketPrice;
          const mainShortfall = plannedMainUse > walletBalance;
          const isMatchClosedNow = m.status !== 'open' || t.missingSlots <= 0;

          return (
            <div
              className="fixed inset-0 z-50 bg-zinc-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
              role="dialog"
              aria-modal="true"
            >
              <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 text-white text-[11px] font-extrabold">
                      <Flame className="w-3 h-3" />
                      GẤP 24H · GIỮ CHỖ NGAY
                    </span>
                    <h3 className="text-lg font-extrabold text-zinc-950 mt-1">{m.title}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {m.teamName} · {formatFieldTypeVi(m.fieldType)} · {m.matchDate} ({m.startTime}-
                      {m.endTime})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setJoinTargetMatchId(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-zinc-950 hover:bg-slate-100 cursor-pointer"
                    aria-label="Đóng"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Live Slot & Countdown Summary */}
                <div className="grid grid-cols-3 gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs tabular-nums">
                  <div>
                    <span className="text-slate-500 block">Còn trống</span>
                    <strong className="text-red-600 font-extrabold">
                      {t.missingSlots} chỗ ({m.slotsFilled}/{m.slotsNeeded})
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Bắt đầu sau</span>
                    <strong className="text-zinc-950">{t.remainingText}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Phí tham gia</span>
                    <strong className="text-emerald-700 font-extrabold">
                      {ticketPrice > 0 ? formatVND(ticketPrice) : 'Miễn phí'}
                    </strong>
                  </div>
                </div>

                {isMatchClosedNow && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Trận đấu này vừa đủ người hoặc đã đóng đăng ký.
                  </div>
                )}

                {/* Payment Wallet Selector */}
                {ticketPrice > 0 && !isMatchClosedNow && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-zinc-950">Chọn nguồn thanh toán</span>
                      <span className="text-slate-500 tabular-nums">
                        Ví chính: <strong className="text-zinc-950">{formatVND(walletBalance)}</strong>
                        {' · '}Ví thưởng:{' '}
                        <strong className="text-emerald-700">{formatVND(rewardAvailableVnd)}</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentSource('main_wallet');
                          setRewardAmountToUse(0);
                        }}
                        className={`p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                          paymentSource === 'main_wallet'
                            ? 'bg-zinc-950 text-white border-zinc-950'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Wallet className="w-4 h-4 mb-1" />
                        <span className="font-bold block">Ví chính</span>
                      </button>

                      <button
                        type="button"
                        disabled={rewardAvailableVnd <= 0}
                        onClick={() => {
                          setPaymentSource('combined');
                          setRewardAmountToUse(maxRewardForMatch);
                        }}
                        className={`p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          paymentSource === 'combined'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Coins className="w-4 h-4 mb-1" />
                        <span className="font-bold block">Kết hợp thưởng</span>
                      </button>

                      <button
                        type="button"
                        disabled={rewardAvailableVnd < ticketPrice}
                        onClick={() => {
                          setPaymentSource('reward_wallet');
                          setRewardAmountToUse(ticketPrice);
                        }}
                        className={`p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          paymentSource === 'reward_wallet'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Coins className="w-4 h-4 mb-1" />
                        <span className="font-bold block">100% Ví thưởng</span>
                      </button>
                    </div>

                    {paymentSource === 'combined' && maxRewardForMatch > 0 && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-emerald-950">
                            Dùng tiền Ví thưởng (tối đa {formatVND(maxRewardForMatch)}):
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={maxRewardForMatch}
                            step={100}
                            value={plannedRewardUse}
                            onChange={(e) =>
                              setRewardAmountToUse(
                                Math.max(0, Math.min(maxRewardForMatch, Math.round(Number(e.target.value) || 0)))
                              )
                            }
                            className="w-28 px-2 py-1 border border-emerald-300 bg-white rounded-lg text-right font-bold tabular-nums"
                          />
                        </div>
                        <p className="text-[11px] text-emerald-800 tabular-nums">
                          Trừ Ví thưởng: <strong>{formatVND(plannedRewardUse)}</strong> · Trừ Ví
                          chính: <strong>{formatVND(plannedMainUse)}</strong>
                        </p>
                      </div>
                    )}

                    {(mainShortfall || rewardShortfall) && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-center justify-between gap-3">
                        <span className="tabular-nums">
                          {rewardShortfall
                            ? `Ví thưởng chưa đủ (${formatVND(rewardAvailableVnd)} / ${formatVND(ticketPrice)}).`
                            : `Ví chính cần thêm ${formatVND(plannedMainUse - walletBalance)} để giữ chỗ.`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setJoinTargetMatchId(null);
                            onOpenTopup();
                          }}
                          className="px-3 py-1.5 rounded-lg bg-zinc-950 text-white font-bold shrink-0 cursor-pointer"
                        >
                          Nạp thêm ví
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Optional Player Note */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Ghi chú cho chủ đội (vị trí sở trường, số áo...)
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={joinNote}
                    onChange={(e) => setJoinNote(e.target.value)}
                    placeholder="VD: Mình đá hậu vệ cánh hoặc tiền vệ, có mặt đúng giờ..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs text-zinc-950"
                  />
                </div>

                {/* Public Cancellation & Escrow Policy Disclosure */}
                <CancellationPolicyDisclosure settings={settings} compact />

                <p className="text-[11px] text-slate-500">
                  Lưu ý Football Reward: Bạn chỉ được cộng +0,1 điểm thưởng khi có mặt thi đấu thực
                  tế và được chủ đội xác nhận hoàn thành trận đấu.
                </p>

                {/* Modal Actions */}
                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setJoinTargetMatchId(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    disabled={
                      submittingJoin || isMatchClosedNow || mainShortfall || rewardShortfall
                    }
                    onClick={() => void handleConfirmFastJoin()}
                    className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Zap className="w-4 h-4" />
                    {submittingJoin
                      ? 'Đang thanh toán & giữ chỗ...'
                      : ticketPrice > 0
                      ? `Thanh toán ${formatVND(ticketPrice)} & Giữ chỗ`
                      : 'Xác nhận giữ chỗ ngay'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
};
