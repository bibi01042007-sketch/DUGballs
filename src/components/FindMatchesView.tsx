import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Columns2,
  Flag,
  Flame,
  Globe,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  PhoneCall,
  Search,
  ShieldCheck,
  Swords,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { addDoc, collection, doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREAS_LIST, HUB_IMAGES, formatVND } from '../data/hubAssets';
import {
  GeoPoint,
  calculateDistanceKm,
  resolveMatchCoordinates,
} from '../data/pitchLocations';
import { BLUEPRINT_LIMITS, db, sanitizeText } from '../firebase';
import {
  AdminSettings,
  FieldType,
  HubMatch,
  HubTeam,
  MatchApplication,
  MatchLineupSlot,
  RewardPaymentSource,
  SkillLevel,
} from '../types/football';
import {
  CancellationPolicyDisclosure,
  PlayerWithdrawManager,
} from './DynamicCancellationPanel';
import { MatchOwnerChatPanel } from './MatchOwnerChatPanel';
import { MatchLocationMap, MatchesMapView } from './PitchMap';
import { ResilientImage } from './ResilientImage';
import { TacticalPitchBoard } from './TacticalPitchBoard';
import { compareUrgentMatches, getMatchTimingInfo } from '../utils/urgentMatch';

interface FindMatchesViewProps {
  matches: HubMatch[];
  teams: HubTeam[];
  myApplications: MatchApplication[];
  lineupSlots?: MatchLineupSlot[];
  settings: AdminSettings;
  initialFilters?: { query: string; area: string; fieldType: FieldType | '' };
  selectedMatch: HubMatch | null;
  walletBalance?: number;
  rewardAvailableVnd?: number;
  onSelectMatch: (match: HubMatch | null) => void;
  onOpenTopup?: () => void;
  onOpenUrgent24h?: () => void;
  onRequireAuth: () => void;
  onPayApplication: (app: MatchApplication) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const FindMatchesView: React.FC<FindMatchesViewProps> = ({
  matches,
  teams,
  myApplications,
  lineupSlots = [],
  settings,
  initialFilters,
  selectedMatch,
  walletBalance = 0,
  rewardAvailableVnd = 0,
  onSelectMatch,
  onOpenTopup,
  onOpenUrgent24h,
  onRequireAuth,
  onPayApplication,
  onNotify,
}) => {
  const { user, profile, isAccountVerified, getIdToken } = useFirebase();
  const [query, setQuery] = useState(initialFilters?.query || '');
  const [area, setArea] = useState(initialFilters?.area || '');
  const [fieldType, setFieldType] = useState<FieldType | ''>(initialFilters?.fieldType || '');
  const [skillLevel, setSkillLevel] = useState<SkillLevel | ''>('');
  const [maxPrice, setMaxPrice] = useState<number>(0);

  const [applyNote, setApplyNote] = useState('');
  const [paymentSource, setPaymentSource] = useState<RewardPaymentSource>('main_wallet');
  const [rewardAmountToUse, setRewardAmountToUse] = useState<number>(0);
  const [applying, setApplying] = useState(false);
  const [showLineup, setShowLineup] = useState(false);
  const [pairingTab, setPairingTab] = useState<'waiting' | 'matched' | 'all'>('waiting');
  const [pairTeamId, setPairTeamId] = useState('');
  const [pairNote, setPairNote] = useState('');
  const [pairingBusyMatchId, setPairingBusyMatchId] = useState<string | null>(null);
  const [unpairingBusy, setUnpairingBusy] = useState(false);
  const [cancellingMatchId, setCancellingMatchId] = useState<string | null>(null);
  const [confirmCancelMatchId, setConfirmCancelMatchId] = useState<string | null>(null);
  const [togglingGuestMatchId, setTogglingGuestMatchId] = useState<string | null>(null);
  const [checkingMembership, setCheckingMembership] = useState(false);
  const [isSelectedMatchMember, setIsSelectedMatchMember] = useState(false);

  const [viewMode, setViewMode] = useState<'split' | 'map' | 'grid'>('split');
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null);
  const [locatingUser, setLocatingUser] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const joinSectionRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollToJoinRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const openMatchAtJoin = useCallback(
    (match: HubMatch) => {
      pendingScrollToJoinRef.current = true;
      onSelectMatch(match);
    },
    [onSelectMatch]
  );

  const myActiveOwnedTeams = useMemo(() => {
    if (!user) return [];
    return teams.filter(
      (t) =>
        t.ownerId === user.uid &&
        !t.id.startsWith('showcase-') &&
        t.status !== 'cancelled' &&
        t.status !== 'cancel_pending'
    );
  }, [teams, user]);

  useEffect(() => {
    if (myActiveOwnedTeams.length === 0) {
      setPairTeamId('');
      return;
    }
    if (!pairTeamId || !myActiveOwnedTeams.some((t) => t.id === pairTeamId)) {
      setPairTeamId(myActiveOwnedTeams[0].id);
    }
  }, [myActiveOwnedTeams, pairTeamId]);

  const requestUserLocation = useCallback(() => {
    if (!navigator.geolocation) {
      onNotify('Trình duyệt của bạn không hỗ trợ định vị GPS.', true);
      return;
    }
    setLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setLocatingUser(false);
        onNotify('Đã cập nhật vị trí hiện tại để tính khoảng cách tới sân bóng.');
      },
      () => {
        setLocatingUser(false);
        onNotify('Không thể truy cập vị trí. Hãy kiểm tra quyền định vị của trình duyệt.', true);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, [onNotify]);

  const closeMatchDetail = useCallback(() => {
    onSelectMatch(null);
    setReportOpen(false);
    setShowLineup(false);
  }, [onSelectMatch]);

  useEffect(() => {
    if (!selectedMatch) return;
    if (pendingScrollToJoinRef.current) {
      pendingScrollToJoinRef.current = false;
      requestAnimationFrame(() => {
        joinSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMatchDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedMatch, closeMatchDetail]);

  useEffect(() => {
    if (!selectedMatch || !user || selectedMatch.allowGuestPlayers !== false) {
      setIsSelectedMatchMember(false);
      setCheckingMembership(false);
      return;
    }
    if (
      selectedMatch.ownerId === user.uid ||
      (selectedMatch.opponentOwnerId && selectedMatch.opponentOwnerId === user.uid)
    ) {
      setIsSelectedMatchMember(true);
      setCheckingMembership(false);
      return;
    }

    let active = true;
    setCheckingMembership(true);
    const checkTeamMembership = async () => {
      try {
        const checks = [getDoc(doc(db, 'teams', selectedMatch.teamId, 'members', user.uid))];
        if (selectedMatch.opponentTeamId) {
          checks.push(getDoc(doc(db, 'teams', selectedMatch.opponentTeamId, 'members', user.uid)));
        }
        const results = await Promise.all(checks);
        if (!active) return;
        setIsSelectedMatchMember(results.some((snap) => snap.exists()));
      } catch {
        if (!active) return;
        setIsSelectedMatchMember(false);
      } finally {
        if (active) setCheckingMembership(false);
      }
    };
    void checkTeamMembership();
    return () => {
      active = false;
    };
  }, [
    selectedMatch?.id,
    selectedMatch?.teamId,
    selectedMatch?.opponentTeamId,
    selectedMatch?.ownerId,
    selectedMatch?.opponentOwnerId,
    selectedMatch?.allowGuestPlayers,
    user?.uid,
  ]);

  const baseFilteredMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return matches.filter((m) => {
      if (m.status === 'cancelled') return false;
      if (q) {
        const hay = `${m.title} ${m.teamName} ${m.opponentTeamName || ''} ${m.pitchAddress} ${m.area}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (area && m.area !== area) return false;
      if (fieldType && m.fieldType !== fieldType) return false;
      if (skillLevel && m.skillLevel !== skillLevel) return false;
      if (maxPrice > 0 && m.pricePerPlayer > maxPrice) return false;
      return true;
    });
  }, [matches, query, area, fieldType, skillLevel, maxPrice]);

  const waitingMatchesCount = useMemo(
    () =>
      baseFilteredMatches.filter(
        (m) => m.status === 'open' && (!m.pairingStatus || m.pairingStatus === 'waiting_opponent')
      ).length,
    [baseFilteredMatches]
  );

  const isPlayNowMatch = useCallback(
    (m: HubMatch) =>
      m.pairingStatus === 'matched' &&
      m.status === 'open' &&
      m.allowGuestPlayers !== false &&
      m.slotsFilled < m.slotsNeeded,
    []
  );

  const playNowMatchesCount = useMemo(
    () => baseFilteredMatches.filter(isPlayNowMatch).length,
    [baseFilteredMatches, isPlayNowMatch]
  );

  const activeUrgentCount = useMemo(
    () => matches.filter((m) => getMatchTimingInfo(m, nowMs).isActiveUrgent24h).length,
    [matches, nowMs]
  );

  const filteredMatches = useMemo(() => {
    let list: HubMatch[];
    if (pairingTab === 'waiting') {
      list = baseFilteredMatches.filter(
        (m) => m.status === 'open' && (!m.pairingStatus || m.pairingStatus === 'waiting_opponent')
      );
    } else if (pairingTab === 'matched') {
      list = baseFilteredMatches.filter(isPlayNowMatch);
    } else {
      list = baseFilteredMatches;
    }

    // Automatically promote active Urgent 24H matches to the top of the list
    const urgentOnes = list
      .filter((m) => getMatchTimingInfo(m, nowMs).isActiveUrgent24h)
      .sort((a, b) => compareUrgentMatches(a, b, nowMs));
    if (urgentOnes.length === 0) return list;
    const urgentIds = new Set(urgentOnes.map((m) => m.id));
    const regularOnes = list.filter((m) => !urgentIds.has(m.id));
    return [...urgentOnes, ...regularOnes];
  }, [baseFilteredMatches, pairingTab, isPlayNowMatch, nowMs]);

  const activeAppForMatch = useMemo(() => {
    if (!selectedMatch) return null;
    return (
      myApplications.find(
        (a) =>
          a.matchId === selectedMatch.id &&
          ['pending', 'approved', 'paid'].includes(a.status)
      ) || null
    );
  }, [myApplications, selectedMatch]);

  const latestWithdrawnAppForMatch = useMemo(() => {
    if (!selectedMatch) return null;
    return (
      myApplications.find(
        (a) => a.matchId === selectedMatch.id && a.status === 'withdrawn'
      ) || null
    );
  }, [myApplications, selectedMatch]);

  const matchTeam = useMemo(() => {
    if (!selectedMatch) return null;
    return teams.find((t) => t.id === selectedMatch.teamId) || null;
  }, [teams, selectedMatch]);

  const computeJoinPaymentSplit = useCallback(
    (pricePerPlayer: number) => {
      const safePrice = Math.max(0, Math.round(pricePerPlayer));
      const safeReward = Math.max(0, Math.round(rewardAvailableVnd));
      if (safePrice <= 0 || paymentSource === 'main_wallet') {
        return {
          rewardUsedVnd: 0,
          mainWalletUsedVnd: safePrice,
          canAfford: walletBalance >= safePrice,
          shortfallMain: Math.max(0, safePrice - walletBalance),
          shortfallReward: 0,
        };
      }
      if (paymentSource === 'reward_wallet') {
        return {
          rewardUsedVnd: safePrice,
          mainWalletUsedVnd: 0,
          canAfford: safeReward >= safePrice,
          shortfallMain: 0,
          shortfallReward: Math.max(0, safePrice - safeReward),
        };
      }
      const clampedReward = Math.min(
        safeReward,
        safePrice,
        Math.max(0, Math.floor(Number(rewardAmountToUse) || 0))
      );
      const mainNeeded = Math.max(0, safePrice - clampedReward);
      return {
        rewardUsedVnd: clampedReward,
        mainWalletUsedVnd: mainNeeded,
        canAfford: walletBalance >= mainNeeded && clampedReward <= safeReward,
        shortfallMain: Math.max(0, mainNeeded - walletBalance),
        shortfallReward: 0,
      };
    },
    [paymentSource, rewardAmountToUse, rewardAvailableVnd, walletBalance]
  );

  useEffect(() => {
    if (!selectedMatch) return;
    setPaymentSource('main_wallet');
    setRewardAmountToUse(Math.min(rewardAvailableVnd, selectedMatch.pricePerPlayer));
  }, [selectedMatch?.id, rewardAvailableVnd, selectedMatch?.pricePerPlayer]);

  const handleApply = async (match: HubMatch) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (match.id.startsWith('showcase-')) {
      onNotify(
        'Đây là trận đấu mẫu minh họa. Hãy tạo đội và tạo trận thật ở mục Tạo trận để trải nghiệm quy trình đầy đủ.',
        true
      );
      return;
    }
    const split = computeJoinPaymentSplit(match.pricePerPlayer);
    if (match.pricePerPlayer > 0 && !split.canAfford) {
      if (split.shortfallReward > 0) {
        onNotify(
          `Số dư Ví thưởng hiện có ${formatVND(rewardAvailableVnd)}, chưa đủ thanh toán 100% (${formatVND(match.pricePerPlayer)}). Hãy chọn Kết hợp Ví thưởng + Ví chính.`,
          true
        );
      } else {
        onNotify(
          `Số dư ví chính hiện có ${formatVND(walletBalance)}, cần thêm ${formatVND(split.shortfallMain)} để hoàn tất thanh toán.`,
          true
        );
      }
      return;
    }
    setApplying(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          note: applyNote.trim(),
          paymentSource,
          rewardAmountToUse: split.rewardUsedVnd,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể tham gia trận và thanh toán tự động.');
      setApplyNote('');
      const charged = Number(data.chargedAmount ?? match.pricePerPlayer ?? 0);
      const rewardSpent = Number(data.rewardUsedVnd ?? split.rewardUsedVnd ?? 0);
      const mainSpent = Number(data.mainWalletUsedVnd ?? split.mainWalletUsedVnd ?? 0);
      const remainingBal = Number(data.balanceAfter ?? Math.max(0, walletBalance - mainSpent));
      if (charged <= 0) {
        onNotify('Tham gia trận và giữ chỗ thành công!');
      } else if (rewardSpent > 0 && mainSpent > 0) {
        onNotify(
          `Tham gia thành công! Trừ ${formatVND(rewardSpent)} từ Ví thưởng + ${formatVND(mainSpent)} từ Ví chính (Ví chính còn ${formatVND(remainingBal)}).`
        );
      } else if (rewardSpent > 0) {
        onNotify(`Tham gia thành công! Đã thanh toán 100% bằng Ví thưởng (${formatVND(rewardSpent)}).`);
      } else {
        onNotify(
          `Tham gia trận thành công! Đã tự động trừ ${formatVND(mainSpent)} từ ví chính (số dư còn lại: ${formatVND(remainingBal)}).`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi tham gia trận đấu.', true);
    } finally {
      setApplying(false);
    }
  };

  const handlePairTeam = async (
    match: HubMatch,
    overrideTeam?: HubTeam,
    openDetailAfter = false
  ) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi xác nhận ghép trận.', true);
      return;
    }
    if (match.id.startsWith('showcase-')) {
      onNotify(
        'Đây là trận đấu mẫu minh họa. Hãy chọn trận thật do các chủ đội đăng để xác nhận ghép trận và chat thống nhất sân.',
        true
      );
      return;
    }
    const eligibleTeams = myActiveOwnedTeams.filter((t) => t.id !== match.teamId);
    const chosenTeam =
      overrideTeam ||
      eligibleTeams.find((t) => t.id === pairTeamId) ||
      eligibleTeams[0];
    if (!chosenTeam) {
      onNotify('Vui lòng chọn đội bóng đang hoạt động do bạn làm chủ để xác nhận ghép trận.', true);
      return;
    }

    const myOwnerName = sanitizeText(profile?.displayName || user.displayName || 'Chủ đội', 80);
    setPairingBusyMatchId(match.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/pair-team`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          opponentTeamId: chosenTeam.id,
          note: openDetailAfter ? '' : pairNote.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data?.code === 'FIRESTORE_IAM_REQUIRED') {
          await updateDoc(doc(db, 'matches', match.id), {
            pairingStatus: 'matched',
            opponentTeamId: chosenTeam.id,
            opponentTeamName: sanitizeText(chosenTeam.name, BLUEPRINT_LIMITS.teamNameMax),
            opponentOwnerId: user.uid,
            opponentOwnerName: myOwnerName,
            matchedAt: serverTimestamp(),
            pitchBookingStatus: 'pending_booking',
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể xác nhận ghép trận lúc này.');
        }
      }
      setPairNote('');
      const updatedMatch: HubMatch = {
        ...match,
        pairingStatus: 'matched',
        opponentTeamId: chosenTeam.id,
        opponentTeamName: chosenTeam.name,
        opponentOwnerId: user.uid,
        opponentOwnerName: myOwnerName,
        pitchBookingStatus: 'pending_booking',
      };
      if (openDetailAfter || (selectedMatch && selectedMatch.id === match.id)) {
        onSelectMatch(updatedMatch);
      }
      onNotify(
        `Đã xác nhận ghép trận: ${match.teamName} vs ${chosenTeam.name}! Hãy trao đổi trong khung chat để thống nhất sân trước khi chủ đội chủ nhà đặt sân.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xác nhận ghép trận.', true);
    } finally {
      setPairingBusyMatchId(null);
    }
  };

  const handleUnpairTeam = async (match: HubMatch) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setUnpairingBusy(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/unpair-team`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data?.code === 'FIRESTORE_IAM_REQUIRED') {
          await updateDoc(doc(db, 'matches', match.id), {
            pairingStatus: 'waiting_opponent',
            opponentTeamId: '',
            opponentTeamName: '',
            opponentOwnerId: '',
            opponentOwnerName: '',
            matchedAt: null,
            pitchBookingStatus: 'pending_booking',
            pitchBookingNote: '',
            pitchBookedAt: null,
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể hủy ghép kèo lúc này.');
        }
      }
      onNotify('Đã hủy ghép kèo. Trận đấu đã quay lại mục Trận đang ghép.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi hủy ghép kèo.', true);
    } finally {
      setUnpairingBusy(false);
    }
  };

  const handleCancelMatchSearch = async (match: HubMatch) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (match.id.startsWith('showcase-')) {
      onNotify('Đây là trận đấu mẫu minh họa.', true);
      return;
    }
    setCancellingMatchId(match.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 503 &&
          data?.code === 'FIRESTORE_IAM_REQUIRED' &&
          match.slotsFilled === 0
        ) {
          await updateDoc(doc(db, 'matches', match.id), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể hủy tìm trận lúc này.');
        }
      }
      setConfirmCancelMatchId(null);
      if (selectedMatch && selectedMatch.id === match.id) {
        closeMatchDetail();
      }
      const refundedCount = Number(data?.refundedCount || 0);
      onNotify(
        refundedCount > 0
          ? `Đã hủy tìm trận và hoàn tiền 100% cho ${refundedCount} cầu thủ đã tham gia.`
          : 'Đã hủy tìm trận thành công. Trận đấu đã được gỡ khỏi danh sách đang ghép.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi hủy tìm trận.', true);
    } finally {
      setCancellingMatchId(null);
    }
  };

  const handleToggleGuestAccess = async (match: HubMatch) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (match.id.startsWith('showcase-')) {
      onNotify('Đây là trận đấu mẫu minh họa.', true);
      return;
    }
    const nextAllow = match.allowGuestPlayers === false;
    setTogglingGuestMatchId(match.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/guest-access`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ allowGuestPlayers: nextAllow }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data?.code === 'FIRESTORE_IAM_REQUIRED') {
          await updateDoc(doc(db, 'matches', match.id), {
            allowGuestPlayers: nextAllow,
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể cập nhật chế độ khách vãn lai.');
        }
      }
      if (selectedMatch && selectedMatch.id === match.id) {
        onSelectMatch({ ...selectedMatch, allowGuestPlayers: nextAllow });
      }
      onNotify(
        nextAllow
          ? 'Đã mở cho khách vãn lai tham gia trận đấu này.'
          : 'Đã tắt khách vãn lai. Trận đấu chuyển sang chế độ Đá nội bộ (chỉ thành viên trong đội được tham gia).'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật chế độ tham gia.', true);
    } finally {
      setTogglingGuestMatchId(null);
    }
  };

  const handleReportMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedMatch) {
      onRequireAuth();
      return;
    }
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi gửi báo cáo.', true);
      return;
    }
    if (reportReason.trim().length < 5) {
      onNotify('Vui lòng mô tả lý do báo cáo ít nhất 5 ký tự.', true);
      return;
    }
    setReporting(true);
    try {
      await addDoc(collection(db, 'reports'), {
        reporterUid: user.uid,
        reporterName: sanitizeText(profile?.displayName || user.displayName || 'Cầu thủ', 80),
        targetType: 'match',
        targetId: selectedMatch.id,
        targetLabel: sanitizeText(selectedMatch.title, 120),
        reason: sanitizeText(reportReason, BLUEPRINT_LIMITS.reportReasonMax),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReportOpen(false);
      setReportReason('');
      onNotify('Đã gửi báo cáo vi phạm tới Quản trị viên.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi báo cáo.', true);
    } finally {
      setReporting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Kho trận phong trào toàn hệ thống
          </p>
          <h1 className="text-3xl font-extrabold text-zinc-950 tracking-tight mt-1">
            Tìm trận bóng phù hợp
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {onOpenUrgent24h && (
            <button
              type="button"
              onClick={onOpenUrgent24h}
              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Flame className="w-3.5 h-3.5" />
              GẤP 24H
              {activeUrgentCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-white/20 text-[11px] tabular-nums">
                  {activeUrgentCount}
                </span>
              )}
            </button>
          )}
          <p className="text-sm text-slate-600 tabular-nums">
            Đang hiển thị <strong className="text-zinc-950">{filteredMatches.length}</strong> trận đấu
          </p>
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === 'split'
                  ? 'bg-zinc-950 text-white'
                  : 'text-slate-600 hover:text-zinc-950'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Bản đồ &amp; Thẻ
            </button>
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === 'map'
                  ? 'bg-zinc-950 text-white'
                  : 'text-slate-600 hover:text-zinc-950'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              Bản đồ sân
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-zinc-950 text-white'
                  : 'text-slate-600 hover:text-zinc-950'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Danh sách
            </button>
          </div>
        </div>
      </div>

      {/* Pairing Status Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 gap-1">
          <button
            type="button"
            onClick={() => setPairingTab('waiting')}
            className={`px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              pairingTab === 'waiting'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Swords className="w-3.5 h-3.5" />
            Trận đang ghép
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                pairingTab === 'waiting'
                  ? 'bg-white/20 text-white'
                  : 'bg-emerald-50 text-emerald-800'
              }`}
            >
              {waitingMatchesCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPairingTab('matched')}
            className={`px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              pairingTab === 'matched'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            Trận đã ghép
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                pairingTab === 'matched'
                  ? 'bg-white/20 text-white'
                  : 'bg-emerald-50 text-emerald-800'
              }`}
            >
              {playNowMatchesCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPairingTab('all')}
            className={`px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              pairingTab === 'all'
                ? 'bg-zinc-950 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            Tất cả
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                pairingTab === 'all'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {baseFilteredMatches.length}
            </span>
          </button>
        </div>
        <p className="text-xs text-slate-500">
          {pairingTab === 'matched' ? (
            <>
              Mục <strong className="text-emerald-800">Trận đã ghép</strong> dành cho cầu vãn lai tham gia các trận đã ghép đủ 2 đội, còn chỗ trống và tự động trừ ví.
            </>
          ) : pairingTab === 'waiting' ? (
            <>
              Trận do Chủ đội mới tạo sẽ tự động vào mục <strong className="text-zinc-900">Trận đang ghép</strong> để đội khác bắt kèo hoặc cầu thủ đăng ký đá.
            </>
          ) : (
            <>
              Hiển thị tất cả trận đang ghép, <strong className="text-emerald-800">Trận đã ghép</strong> và trận nội bộ trên toàn hệ thống.
            </>
          )}
        </p>
      </div>

      {pairingTab === 'matched' && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0 mt-0.5">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-extrabold text-emerald-950">
                Trận đã ghép · Dành cho cầu vãn lai tham gia trận đã chốt đủ 2 đội
              </p>
              <p className="text-xs text-emerald-900/80 mt-0.5">
                Tất cả các trận bên dưới đã chốt đối thủ, đang mở đón khách vãn lai và vẫn còn suất trống — bấm <strong>Tham gia</strong> để giữ chỗ lập tức (không cần chủ đội duyệt).
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded bg-white border border-emerald-200 text-xs font-bold text-emerald-800 tabular-nums shrink-0">
            {playNowMatchesCount} trận còn chỗ
          </span>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên trận, đội bóng, địa chỉ sân..."
            className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
          />
        </div>

        <select
          value={area}
          onChange={(e) => setArea(e.target.value)}
          className="px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
        >
          <option value="">Tất cả khu vực</option>
          {AREAS_LIST.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>

        <select
          value={fieldType}
          onChange={(e) => setFieldType(e.target.value as FieldType | '')}
          className="px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
        >
          <option value="">Tất cả loại sân</option>
          <option value="5v5">Sân 5 người (5v5)</option>
          <option value="7v7">Sân 7 người (7v7)</option>
          <option value="11v11">Sân 11 người (11v11)</option>
        </select>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={skillLevel}
            onChange={(e) => setSkillLevel(e.target.value as SkillLevel | '')}
            className="px-2.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
          >
            <option value="">Trình độ</option>
            <option value="Mới chơi">Mới chơi</option>
            <option value="Phong trào">Phong trào</option>
            <option value="Khá">Khá</option>
            <option value="Bán chuyên">Bán chuyên</option>
          </select>

          <select
            value={maxPrice}
            onChange={(e) => setMaxPrice(Number(e.target.value))}
            className="px-2.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
          >
            <option value={0}>Mọi mức giá</option>
            <option value={70000}>≤ 70.000đ</option>
            <option value={100000}>≤ 100.000đ</option>
            <option value={150000}>≤ 150.000đ</option>
          </select>
        </div>
      </div>

      {/* Interactive Pitch Map */}
      {(viewMode === 'map' || viewMode === 'split') && filteredMatches.length > 0 && (
        <MatchesMapView
          matches={filteredMatches}
          userLocation={userLocation}
          onRequestLocation={requestUserLocation}
          locatingUser={locatingUser}
          onSelectMatch={onSelectMatch}
        />
      )}

      {/* Match Cards Grid */}
      {filteredMatches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <p className="text-base font-bold text-zinc-950">
            {pairingTab === 'matched'
              ? 'Chưa có trận đã ghép nào đang mở cho cầu vãn lai'
              : 'Không tìm thấy trận đấu phù hợp'}
          </p>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            {pairingTab === 'matched'
              ? 'Hiện chưa có trận đã ghép đủ 2 đội nào còn chỗ trống và mở khách vãn lai theo bộ lọc này. Bạn có thể nới lỏng bộ lọc hoặc xem thêm các trận đang mở đăng ký ở mục Trận đang ghép.'
              : 'Thử nới lỏng bộ lọc khu vực hoặc mức giá để xem thêm trận đang mở.'}
          </p>
          {pairingTab === 'matched' && waitingMatchesCount > 0 && (
            <button
              type="button"
              onClick={() => setPairingTab('waiting')}
              className="mt-1 px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
            >
              Xem Trận đang ghép ({waitingMatchesCount})
            </button>
          )}
        </div>
      ) : viewMode !== 'map' ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredMatches.map((match) => {
            const remaining = Math.max(0, match.slotsNeeded - match.slotsFilled);
            const app = myApplications.find(
              (a) => a.matchId === match.id && ['pending', 'approved', 'paid'].includes(a.status)
            );
            const coords = resolveMatchCoordinates(match);
            const distKm = userLocation ? calculateDistanceKm(userLocation, coords) : null;
            const isGuestOpen = match.allowGuestPlayers !== false;
            const isWaitingOpponent =
              match.status === 'open' &&
              (!match.pairingStatus || match.pairingStatus === 'waiting_opponent');
            const isMatched =
              match.pairingStatus === 'matched' && Boolean(match.opponentTeamName);
            const eligiblePairTeams = myActiveOwnedTeams.filter((t) => t.id !== match.teamId);
            const canOuterConfirmPair = Boolean(
              user &&
                user.uid !== match.ownerId &&
                isWaitingOpponent &&
                eligiblePairTeams.length > 0
            );
            const isOneOfMatchedOwners = Boolean(
              user &&
                isMatched &&
                (user.uid === match.ownerId || user.uid === match.opponentOwnerId)
            );
            const canToggleGuest =
              user?.uid === match.ownerId &&
              (match.status === 'open' || match.status === 'full') &&
              !match.id.startsWith('showcase-');
            const urgentTiming = getMatchTimingInfo(match, nowMs);
            return (
              <div
                key={match.id}
                onClick={() => onSelectMatch(match)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectMatch(match);
                  }
                }}
                className={`bg-white border rounded-xl overflow-hidden flex flex-col hover:shadow-md transition-all cursor-pointer text-left ${
                  urgentTiming.isActiveUrgent24h
                    ? 'border-orange-300 hover:border-red-500'
                    : 'border-slate-200 hover:border-emerald-700'
                }`}
              >
                <div className="aspect-[4/3] relative bg-zinc-900">
                  <ResilientImage
                    src={match.pitchImageUrl || HUB_IMAGES.pitchTurf}
                    alt={match.title}
                    title={match.teamName}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="bg-zinc-950/90 text-white text-xs font-bold px-2.5 py-1 rounded">
                      {match.fieldType}
                    </span>
                    {urgentTiming.isActiveUrgent24h && (
                      <span className="inline-flex items-center gap-1 bg-red-600 text-white text-[11px] font-extrabold px-2 py-1 rounded">
                        <Flame className="w-3 h-3" />
                        GẤP 24H · Còn {urgentTiming.remainingText}
                      </span>
                    )}
                  </div>
                  <div
                    className={`absolute top-3 right-3 text-white text-xs font-bold px-2.5 py-1 rounded tabular-nums ${
                      match.status === 'full'
                        ? 'bg-slate-800'
                        : match.status === 'completed'
                        ? 'bg-zinc-950'
                        : urgentTiming.isActiveUrgent24h
                        ? 'bg-orange-600'
                        : 'bg-emerald-700'
                    }`}
                  >
                    {match.status === 'full'
                      ? 'Đã đủ người'
                      : match.status === 'completed'
                      ? 'Đã hoàn thành'
                      : `Còn ${remaining}/${match.slotsNeeded} chỗ`}
                  </div>
                  <div
                    className={`absolute bottom-3 left-3 inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold ${
                      isGuestOpen
                        ? 'bg-emerald-700/95 text-white'
                        : 'bg-zinc-950/90 text-slate-100'
                    }`}
                  >
                    {isGuestOpen ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                    {isGuestOpen ? 'Mở khách vãn lai' : 'Đá nội bộ'}
                  </div>
                  {isMatched && (
                    <div
                      className={`absolute bottom-3 right-3 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold ${
                        match.pitchBookingStatus === 'booked'
                          ? 'bg-emerald-600/95 text-white'
                          : 'bg-amber-400/95 text-zinc-950'
                      }`}
                    >
                      {match.pitchBookingStatus === 'booked' ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          Đã đặt sân
                        </>
                      ) : (
                        <>
                          <PhoneCall className="w-3 h-3" />
                          Chờ đặt sân
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                      <span className="text-emerald-800 truncate">
                        {match.teamName} · {match.skillLevel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 ${
                          isMatched && isGuestOpen && match.status === 'open' && remaining > 0
                            ? 'bg-emerald-100 text-emerald-900'
                            : isMatched
                            ? 'bg-zinc-900 text-white'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {isMatched
                          ? isGuestOpen && match.status === 'open' && remaining > 0
                            ? 'Trận đã ghép · Còn chỗ'
                            : 'Trận đã ghép'
                          : 'Chờ đội ghép'}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-zinc-900 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate">{match.teamName}</span>
                      <span className="text-[10px] font-black text-emerald-700 uppercase shrink-0">VS</span>
                      <span
                        className={`truncate text-right ${
                          isMatched
                            ? 'text-zinc-950'
                            : 'text-amber-700 italic font-semibold'
                        }`}
                      >
                        {isMatched ? match.opponentTeamName : 'Đang chờ đội ghép'}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-zinc-950 line-clamp-2">{match.title}</h3>
                    <div className="text-xs text-slate-600 space-y-1">
                      <p className="flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span className="tabular-nums">
                          {match.matchDate} · {match.startTime} - {match.endTime}
                        </span>
                      </p>
                      <p className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                        <span className="line-clamp-1">
                          {match.pitchAddress}
                          {distKm !== null ? ` · ~${distKm.toFixed(1)} km` : ''}
                        </span>
                      </p>
                      {match.pitchPhone && (
                        <p className="flex items-center gap-2 text-emerald-800 font-semibold tabular-nums">
                          <PhoneCall className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>SĐT sân: {match.pitchPhone}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {canToggleGuest && (
                    <button
                      type="button"
                      disabled={togglingGuestMatchId === match.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleGuestAccess(match);
                      }}
                      className={`w-full px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 border transition-colors cursor-pointer disabled:opacity-50 ${
                        isGuestOpen
                          ? 'bg-emerald-50 hover:bg-slate-100 border-emerald-200 text-emerald-900'
                          : 'bg-zinc-950 hover:bg-emerald-700 border-zinc-950 text-white'
                      }`}
                    >
                      {isGuestOpen ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                      {togglingGuestMatchId === match.id
                        ? 'Đang cập nhật...'
                        : isGuestOpen
                        ? 'Tắt khách vãn lai (Về đá nội bộ)'
                        : 'Mở cho khách vãn lai tham gia'}
                    </button>
                  )}

                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="block text-[11px] text-slate-500">Phí / người</span>
                        <span className="text-base font-extrabold text-emerald-700 tabular-nums">
                          {formatVND(match.pricePerPlayer)}
                        </span>
                      </div>

                      {!canOuterConfirmPair && (
                        <div
                          className="flex items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isOneOfMatchedOwners ? (
                            <button
                              type="button"
                              onClick={() => onSelectMatch(match)}
                              className="px-3.5 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              Chat chốt sân
                            </button>
                          ) : app ? (
                            <button
                              type="button"
                              onClick={() => openMatchAtJoin(match)}
                              className="px-3.5 py-2 bg-emerald-100 text-emerald-900 text-xs font-bold rounded-lg cursor-pointer"
                            >
                              {app.status === 'paid'
                                ? 'Đã giữ chỗ'
                                : app.status === 'approved'
                                ? 'Thanh toán ngay'
                                : 'Đã gửi đơn'}
                            </button>
                          ) : user?.uid === match.ownerId &&
                            isWaitingOpponent &&
                            !match.id.startsWith('showcase-') ? (
                            confirmCancelMatchId === match.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={cancellingMatchId === match.id}
                                  onClick={() => void handleCancelMatchSearch(match)}
                                  className="px-2.5 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
                                >
                                  {cancellingMatchId === match.id ? 'Đang hủy...' : 'Xác nhận hủy'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelMatchId(null)}
                                  className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                                >
                                  Không
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmCancelMatchId(match.id)}
                                className="px-3.5 py-2 border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-bold rounded-lg transition-colors cursor-pointer"
                              >
                                Hủy tìm trận
                              </button>
                            )
                          ) : isGuestOpen &&
                            match.status === 'open' &&
                            remaining > 0 &&
                            user?.uid !== match.ownerId ? (
                            <button
                              type="button"
                              onClick={() => openMatchAtJoin(match)}
                              className={`px-4 py-2 text-white text-xs font-bold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                                isMatched
                                  ? 'bg-emerald-700 hover:bg-emerald-800'
                                  : 'bg-zinc-950 hover:bg-emerald-700'
                              }`}
                            >
                              {isMatched ? (
                                <>
                                  <Zap className="w-3.5 h-3.5" />
                                  Tham gia
                                </>
                              ) : (
                                'Tham gia'
                              )}
                            </button>
                          ) : null}
                        </div>
                      )}
                    </div>

                    {canOuterConfirmPair && (
                      <div
                        className={`grid gap-2 ${
                          (isGuestOpen && match.status === 'open' && remaining > 0) || app
                            ? 'grid-cols-2'
                            : 'grid-cols-1'
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {app ? (
                          <button
                            type="button"
                            onClick={() => openMatchAtJoin(match)}
                            className="px-3 py-2 bg-emerald-100 text-emerald-900 text-xs font-bold rounded-lg cursor-pointer text-center"
                          >
                            {app.status === 'paid'
                              ? 'Đã giữ chỗ'
                              : app.status === 'approved'
                              ? 'Thanh toán ngay'
                              : 'Đã gửi đơn'}
                          </button>
                        ) : isGuestOpen && match.status === 'open' && remaining > 0 ? (
                          <button
                            type="button"
                            onClick={() => openMatchAtJoin(match)}
                            className="px-3 py-2 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer text-center"
                          >
                            Tham gia trận
                          </button>
                        ) : null}

                        <button
                          type="button"
                          disabled={pairingBusyMatchId === match.id}
                          onClick={() => void handlePairTeam(match, eligiblePairTeams[0], true)}
                          className="px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Swords className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {pairingBusyMatchId === match.id
                              ? 'Đang ghép...'
                              : 'Ghép trận với đội nhà'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Match Detail Modal */}
      {selectedMatch && (
        <div
          onClick={closeMatchDetail}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl border border-slate-200 my-6 flex flex-col max-h-[90vh]"
          >
            <div className="bg-zinc-950 text-white px-5 py-3 flex items-center justify-between border-b border-white/10 shrink-0">
              <span className="text-xs font-bold text-emerald-400 truncate pr-3">
                Chi tiết trận đấu · {selectedMatch.teamName}
              </span>
              <button
                type="button"
                onClick={closeMatchDetail}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-lg transition-colors shrink-0 cursor-pointer"
                aria-label="Thoát chi tiết trận"
              >
                <X className="w-4 h-4" />
                Thoát
              </button>
            </div>

            <div className="overflow-y-auto flex-1">
              <div className="relative aspect-[16/9] bg-zinc-950">
                <ResilientImage
                  src={selectedMatch.pitchImageUrl || HUB_IMAGES.pitchTurf}
                  alt={selectedMatch.title}
                  title={selectedMatch.teamName}
                  className="w-full h-full object-cover"
                />
                <div className="absolute bottom-4 left-4 bg-zinc-950/90 text-white px-3 py-1.5 rounded-lg text-xs font-bold">
                  {selectedMatch.fieldType} · {selectedMatch.skillLevel} · {selectedMatch.ageRange}
                </div>
              </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Đội tổ chức: {selectedMatch.teamName} ({selectedMatch.ownerName})
                  </p>
                  <h2 className="text-xl font-extrabold text-zinc-950 mt-1">
                    {selectedMatch.title}
                  </h2>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500 block">Phí tham gia</span>
                  <span className="text-2xl font-black text-emerald-700 tabular-nums">
                    {formatVND(selectedMatch.pricePerPlayer)}
                  </span>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-sm bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="flex items-start gap-2.5">
                  <Calendar className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-zinc-950 tabular-nums">
                      {selectedMatch.matchDate} · {selectedMatch.startTime} - {selectedMatch.endTime}
                    </p>
                    <p className="text-xs text-slate-500">{selectedMatch.area}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-zinc-950 tabular-nums">
                      Đã tham gia {selectedMatch.slotsFilled}/{selectedMatch.slotsNeeded} cầu thủ
                    </p>
                    <p className="text-xs text-slate-500">
                      Còn lại {Math.max(0, selectedMatch.slotsNeeded - selectedMatch.slotsFilled)} vị trí
                    </p>
                  </div>
                </div>
                <div className="sm:col-span-2 flex flex-col gap-2 pt-2 border-t border-slate-200">
                  <div className="flex items-start gap-2.5">
                    <MapPin className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                    <p className="text-slate-700">{selectedMatch.pitchAddress}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-700">
                      <PhoneCall className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        <strong>SĐT sân bóng:</strong>{' '}
                        {selectedMatch.pitchPhone ? (
                          <a
                            href={`tel:${selectedMatch.pitchPhone}`}
                            className="font-bold text-emerald-800 underline hover:text-emerald-950 tabular-nums"
                          >
                            {selectedMatch.pitchPhone}
                          </a>
                        ) : (
                          <span className="text-slate-500">Liên hệ chủ trận</span>
                        )}
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                      Người đặt sân: {selectedMatch.ownerName} (Người tạo tìm trận)
                    </span>
                  </div>
                </div>
              </div>

              {/* Team vs Team Matchmaking Panel */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-zinc-950">
                    <Swords className="w-4 h-4 text-emerald-700" />
                    Trạng thái ghép đội (Đội vs Đội)
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded text-xs font-bold ${
                      selectedMatch.pairingStatus === 'matched'
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {selectedMatch.pairingStatus === 'matched'
                      ? 'Đã ghép kèo'
                      : 'Trận đang ghép · Chờ đối thủ'}
                  </span>
                </div>

                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-500">Đội chủ nhà</p>
                    <p className="text-sm font-extrabold text-zinc-950 truncate">
                      {selectedMatch.teamName}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {selectedMatch.ownerName}
                    </p>
                  </div>
                  <span className="px-2 py-1 rounded bg-zinc-950 text-emerald-400 text-xs font-black">
                    VS
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-500">Đội ghép kèo</p>
                    {selectedMatch.pairingStatus === 'matched' && selectedMatch.opponentTeamName ? (
                      <>
                        <p className="text-sm font-extrabold text-emerald-800 truncate">
                          {selectedMatch.opponentTeamName}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {selectedMatch.opponentOwnerName || 'Chủ đội đối thủ'}
                        </p>
                      </>
                    ) : (
                      <p className="text-sm font-bold text-amber-700">Đang chờ đội nhận kèo</p>
                    )}
                  </div>
                </div>

                {selectedMatch.pairingStatus === 'matched' ? (
                  (user?.uid === selectedMatch.ownerId ||
                    user?.uid === selectedMatch.opponentOwnerId) &&
                  selectedMatch.status !== 'completed' &&
                  selectedMatch.status !== 'cancelled' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <p className="text-xs text-slate-600">
                        Hai đội đã chốt kèo. Nếu thay đổi kế hoạch, bạn có thể hủy ghép để đưa trận về lại danh sách chờ.
                      </p>
                      <button
                        type="button"
                        disabled={unpairingBusy}
                        onClick={() => void handleUnpairTeam(selectedMatch)}
                        className="px-3.5 py-2 border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50 text-xs font-bold rounded-lg cursor-pointer"
                      >
                        {unpairingBusy ? 'Đang hủy ghép...' : 'Hủy ghép kèo'}
                      </button>
                    </div>
                  ) : null
                ) : selectedMatch.status !== 'open' ? (
                  <p className="text-xs text-slate-500">
                    Trận đấu hiện không còn mở để nhận ghép đội.
                  </p>
                ) : selectedMatch.ownerId === user?.uid ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <p className="text-xs text-slate-600 flex-1 min-w-[200px]">
                      Trận của bạn đang hiển thị ở mục <strong>Trận đang ghép</strong>. Khi có đội bóng khác xác nhận ghép trận, bạn sẽ nhận thông báo ngay.
                    </p>
                    {!selectedMatch.id.startsWith('showcase-') &&
                      (confirmCancelMatchId === selectedMatch.id ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={cancellingMatchId === selectedMatch.id}
                            onClick={() => void handleCancelMatchSearch(selectedMatch)}
                            className="px-3 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
                          >
                            {cancellingMatchId === selectedMatch.id
                              ? 'Đang hủy...'
                              : 'Xác nhận hủy tìm trận'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelMatchId(null)}
                            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                          >
                            Giữ lại
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCancelMatchId(selectedMatch.id)}
                          className="px-3.5 py-2 border border-red-300 text-red-700 hover:bg-red-50 text-xs font-bold rounded-lg shrink-0 cursor-pointer"
                        >
                          Hủy tìm trận
                        </button>
                      ))}
                  </div>
                ) : myActiveOwnedTeams.filter((t) => t.id !== selectedMatch.teamId).length > 0 ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Chọn đội bóng của bạn
                        </label>
                        <select
                          value={pairTeamId}
                          onChange={(e) => setPairTeamId(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                        >
                          {myActiveOwnedTeams
                            .filter((t) => t.id !== selectedMatch.teamId)
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name} ({t.area})
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Lời nhắn gửi đội chủ nhà (tuỳ chọn)
                        </label>
                        <input
                          type="text"
                          value={pairNote}
                          onChange={(e) => setPairNote(e.target.value)}
                          maxLength={180}
                          placeholder="VD: Đội mình mặc áo trắng, chốt đá 7v7 nhé!"
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pairingBusyMatchId === selectedMatch.id}
                      onClick={() => void handlePairTeam(selectedMatch)}
                      className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Swords className="w-4 h-4" />
                      {pairingBusyMatchId === selectedMatch.id
                        ? 'Đang ghép trận...'
                        : 'Ghép trận với đội nhà'}
                    </button>
                    <p className="text-[11px] text-slate-500">
                      Sau khi bạn xác nhận ghép trận, hai chủ đội sẽ mở khung chat riêng để thống nhất
                      sân bóng và chủ đội tạo trận (<strong>{selectedMatch.ownerName}</strong>) sẽ
                      liên hệ sân bóng đặt sân.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600">
                    Bạn là chủ đội bóng muốn bắt kèo? Tạo đội đang hoạt động trong mục{' '}
                    <strong>Chủ đội</strong> để xác nhận ghép trận và chat thống nhất sân trực tiếp.{' '}
                    {selectedMatch.allowGuestPlayers === false
                      ? 'Trận hiện ở chế độ đá nội bộ nên chỉ thành viên trong đội được đăng ký tham gia.'
                      : 'Cầu thủ tự do có thể bấm tham gia ngay bên dưới (tự động trừ ví, không cần chờ duyệt).'}
                  </p>
                )}
              </div>

              {/* Two-Owner Pitch Negotiation Chat & Booking Responsibility */}
              <MatchOwnerChatPanel
                match={selectedMatch}
                onMatchUpdated={(patch) =>
                  onSelectMatch({ ...selectedMatch, ...patch })
                }
                onNotify={onNotify}
              />

              {/* Guest Access / Internal Match Mode Panel */}
              <div
                className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 ${
                  selectedMatch.allowGuestPlayers === false
                    ? 'bg-slate-50 border-slate-300'
                    : 'bg-emerald-50/70 border-emerald-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      selectedMatch.allowGuestPlayers === false
                        ? 'bg-zinc-950 text-white'
                        : 'bg-emerald-700 text-white'
                    }`}
                  >
                    {selectedMatch.allowGuestPlayers === false ? (
                      <Lock className="w-4 h-4" />
                    ) : (
                      <Globe className="w-4 h-4" />
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-zinc-950">
                      {selectedMatch.allowGuestPlayers === false
                        ? 'Chế độ Đá nội bộ'
                        : 'Đang mở cho khách vãn lai tham gia'}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {selectedMatch.allowGuestPlayers === false
                        ? `Chỉ thành viên chính thức của ${selectedMatch.teamName}${
                            selectedMatch.opponentTeamName ? ` và ${selectedMatch.opponentTeamName}` : ''
                          } mới được đăng ký tham gia trận này.`
                        : 'Cầu thủ tự do bên ngoài đội có thể tham gia ngay và tự động trừ ví, không cần chủ đội xác nhận.'}
                    </p>
                  </div>
                </div>
                {selectedMatch.ownerId === user?.uid &&
                  (selectedMatch.status === 'open' || selectedMatch.status === 'full') &&
                  !selectedMatch.id.startsWith('showcase-') && (
                    <button
                      type="button"
                      disabled={togglingGuestMatchId === selectedMatch.id}
                      onClick={() => void handleToggleGuestAccess(selectedMatch)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                        selectedMatch.allowGuestPlayers === false
                          ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                          : 'bg-white hover:bg-slate-100 border border-slate-300 text-zinc-900'
                      }`}
                    >
                      {selectedMatch.allowGuestPlayers === false ? (
                        <Globe className="w-3.5 h-3.5" />
                      ) : (
                        <Lock className="w-3.5 h-3.5" />
                      )}
                      {togglingGuestMatchId === selectedMatch.id
                        ? 'Đang cập nhật...'
                        : selectedMatch.allowGuestPlayers === false
                        ? 'Mở cho khách vãn lai'
                        : 'Chuyển về đá nội bộ'}
                    </button>
                  )}
              </div>

              <MatchLocationMap
                match={selectedMatch}
                userLocation={userLocation}
                onRequestLocation={requestUserLocation}
              />

              {(selectedMatch.description || selectedMatch.specialRequirements) && (
                <div className="space-y-2 text-sm">
                  {selectedMatch.description && (
                    <p className="text-slate-700 leading-relaxed">{selectedMatch.description}</p>
                  )}
                  {selectedMatch.specialRequirements && (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-950">
                      <strong>Yêu cầu đặc biệt:</strong> {selectedMatch.specialRequirements}
                    </div>
                  )}
                </div>
              )}

              {/* Transparent Fee Breakdown & Public Dynamic Cancellation Policy */}
              <div className="border border-slate-200 rounded-xl p-4 text-xs space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-zinc-950 text-sm mb-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    Minh bạch chi phí & Chính sách hoàn tiền
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Phí tham gia trận (đã gồm phí nền tảng {settings.platformFeePercent}%)</span>
                    <span className="font-semibold text-zinc-950 tabular-nums">
                      {formatVND(selectedMatch.pricePerPlayer)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Cơ chế giữ tiền đối soát</span>
                    <span className="font-semibold text-emerald-800">
                      Hệ thống tạm giữ tới khi trận kết thúc
                    </span>
                  </div>
                  {matchTeam && (
                    <div className="flex justify-between text-slate-600">
                      <span>Độ uy tín đội {matchTeam.name}</span>
                      <span className="font-semibold text-zinc-950 tabular-nums">
                        {matchTeam.stars.toFixed(1)}/5 ({matchTeam.reviewCount} đánh giá)
                      </span>
                    </div>
                  )}
                </div>
                <CancellationPolicyDisclosure settings={settings} compact />
              </div>

              {/* 2D Tactical Lineup Preview */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowLineup((v) => !v)}
                  className="w-full px-4 py-3 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-bold text-zinc-950 cursor-pointer"
                >
                  <span>
                    Đội hình dự kiến trên sân 2D ({lineupSlots.filter((s) => s.matchId === selectedMatch.id).length} vị trí)
                  </span>
                  <span className="text-emerald-700">{showLineup ? 'Thu gọn' : 'Xem sơ đồ →'}</span>
                </button>
                {showLineup && (
                  <div className="p-4 border-t border-slate-200 bg-white">
                    <TacticalPitchBoard
                      match={selectedMatch}
                      slots={lineupSlots}
                      readOnly
                      onNotify={onNotify}
                    />
                  </div>
                )}
              </div>

              {/* Application Action Area */}
              <div ref={joinSectionRef} className="space-y-3">
              {!activeAppForMatch && latestWithdrawnAppForMatch && (
                <PlayerWithdrawManager
                  application={latestWithdrawnAppForMatch}
                  settings={settings}
                  matchStatus={selectedMatch.status}
                  onReportDispute={() => setReportOpen(true)}
                  onNotify={onNotify}
                />
              )}
              {activeAppForMatch ? (
                <div className="space-y-3">
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-emerald-950">
                        {activeAppForMatch.status === 'paid'
                          ? 'Bạn đã thanh toán & giữ chỗ thành công!'
                          : activeAppForMatch.status === 'approved'
                          ? 'Chủ đội đã CHẤP NHẬN yêu cầu của bạn!'
                          : 'Đơn đăng ký đang chờ chủ đội duyệt'}
                      </p>
                      <p className="text-xs text-emerald-800 mt-0.5">
                        {activeAppForMatch.status === 'approved'
                          ? 'Vui lòng hoàn tất thanh toán để xác nhận suất ra sân.'
                          : activeAppForMatch.status === 'paid'
                          ? activeAppForMatch.replacedPlayerName
                            ? `Bạn đã đăng ký thay thế chỗ trống của ${activeAppForMatch.replacedPlayerName}. Tiền đang được tạm giữ chờ đối soát.`
                            : 'Tiền đã được ghi nhận chờ đối soát. Bạn có thể theo dõi tỷ lệ hoàn tiền hoặc rút chỗ bên dưới.'
                          : 'Bạn sẽ nhận được thông báo ngay khi chủ đội lướt duyệt thẻ.'}
                      </p>
                    </div>
                    {activeAppForMatch.status === 'approved' && (
                      <button
                        type="button"
                        onClick={() => onPayApplication(activeAppForMatch)}
                        className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
                      >
                        Thanh toán {formatVND(activeAppForMatch.ticketPrice)}
                      </button>
                    )}
                  </div>
                  {activeAppForMatch.status === 'paid' && (
                    <PlayerWithdrawManager
                      application={activeAppForMatch}
                      settings={settings}
                      matchStatus={selectedMatch.status}
                      onWithdrawn={() =>
                        onSelectMatch({
                          ...selectedMatch,
                          slotsFilled: Math.max(0, selectedMatch.slotsFilled - 1),
                          status: selectedMatch.status === 'full' ? 'open' : selectedMatch.status,
                        })
                      }
                      onReportDispute={() => setReportOpen(true)}
                      onNotify={onNotify}
                    />
                  )}
                </div>
              ) : selectedMatch.ownerId === user?.uid ? (
                <div className="p-3.5 bg-slate-100 rounded-lg text-xs text-slate-700 font-medium">
                  Bạn là chủ đội bóng tổ chức trận đấu này. Cầu thủ tham gia sẽ tự động trừ ví và giữ chỗ ngay (không cần bạn xác nhận). Bạn có thể bật/tắt chế độ khách vãn lai ở khung trên hoặc xem danh sách người tham gia tại mục{' '}
                  <strong>Chủ đội</strong>.
                </div>
              ) : selectedMatch.status !== 'open' ||
                selectedMatch.slotsFilled >= selectedMatch.slotsNeeded ? (
                <div className="p-3.5 bg-slate-100 rounded-lg text-xs text-slate-700 font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-slate-600" />
                  Trận đấu hiện không còn nhận thêm cầu thủ.
                </div>
              ) : selectedMatch.allowGuestPlayers === false && checkingMembership ? (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 font-medium">
                  Đang kiểm tra tư cách thành viên đội bóng...
                </div>
              ) : selectedMatch.allowGuestPlayers === false && !isSelectedMatchMember ? (
                <div className="space-y-3">
                  <div className="p-4 bg-slate-100 border border-slate-300 rounded-xl flex items-start gap-3">
                    <Lock className="w-5 h-5 text-zinc-900 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-sm font-extrabold text-zinc-950">
                        Trận đá nội bộ — Chỉ dành cho thành viên đội
                      </p>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        Chủ đội chưa mở chế độ khách vãn lai cho trận này. Chỉ thành viên của{' '}
                        <strong>{selectedMatch.teamName}</strong>
                        {selectedMatch.opponentTeamName ? (
                          <>
                            {' '}
                            và <strong>{selectedMatch.opponentTeamName}</strong>
                          </>
                        ) : null}{' '}
                        mới có thể đăng ký tham gia. Hãy gia nhập đội bóng hoặc chờ chủ đội mở chế độ khách vãn lai.
                      </p>
                      {!user && (
                        <button
                          type="button"
                          onClick={onRequireAuth}
                          className="mt-2 inline-flex items-center px-3.5 py-1.5 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                        >
                          Đăng nhập để kiểm tra thành viên đội
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <button
                      type="button"
                      onClick={() => setReportOpen((v) => !v)}
                      className="text-xs font-semibold text-slate-500 hover:text-red-600 inline-flex items-center gap-1"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Báo cáo trận vi phạm
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {selectedMatch.allowGuestPlayers === false && isSelectedMatchMember && (
                    <div className="px-3.5 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                      Bạn là thành viên đội — đủ điều kiện tham gia trận đá nội bộ này.
                    </div>
                  )}

                  {/* Payment source & Football Reward selector */}
                  {(() => {
                    const split = computeJoinPaymentSplit(selectedMatch.pricePerPlayer);
                    const rewardPointsAvail = Math.round(rewardAvailableVnd) / 1000;
                    const maxUsableReward = Math.min(rewardAvailableVnd, selectedMatch.pricePerPlayer);
                    return (
                      <div className="space-y-3">
                        <div
                          className={`p-3.5 rounded-xl border text-xs space-y-3 ${
                            user && selectedMatch.pricePerPlayer > 0 && !split.canAfford
                              ? 'bg-amber-50 border-amber-300 text-amber-950'
                              : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <Wallet
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  user && selectedMatch.pricePerPlayer > 0 && !split.canAfford
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }`}
                              />
                              <div className="space-y-0.5">
                                <p className="font-bold text-zinc-950">
                                  {selectedMatch.pricePerPlayer > 0
                                    ? `Phí giữ chỗ: ${formatVND(selectedMatch.pricePerPlayer)} · Hỗ trợ Ví chính & Ví thưởng`
                                    : 'Trận đấu miễn phí — giữ chỗ ngay lập tức'}
                                </p>
                                {user ? (
                                  <p className="tabular-nums text-slate-600">
                                    Ví chính:{' '}
                                    <strong className="text-zinc-950">{formatVND(walletBalance)}</strong>
                                    {' · '}Ví thưởng:{' '}
                                    <strong className="text-emerald-800">
                                      {rewardPointsAvail.toFixed(1)} điểm ({formatVND(rewardAvailableVnd)})
                                    </strong>
                                  </p>
                                ) : (
                                  <p>Đăng nhập để kiểm tra số dư ví và tham gia trận ngay.</p>
                                )}
                              </div>
                            </div>
                            {user &&
                              selectedMatch.pricePerPlayer > 0 &&
                              split.shortfallMain > 0 &&
                              onOpenTopup && (
                                <button
                                  type="button"
                                  onClick={onOpenTopup}
                                  className="px-3.5 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0"
                                >
                                  Nạp thêm ví chính
                                </button>
                              )}
                          </div>

                          {user && selectedMatch.pricePerPlayer > 0 && (
                            <div className="pt-2.5 border-t border-slate-200/80 space-y-2.5">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <button
                                  type="button"
                                  onClick={() => setPaymentSource('main_wallet')}
                                  className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                                    paymentSource === 'main_wallet'
                                      ? 'bg-zinc-950 text-white border-zinc-950'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                                  }`}
                                >
                                  <p className="font-bold text-[11px]">Ví chính 100%</p>
                                  <p
                                    className={`text-[11px] tabular-nums mt-0.5 ${
                                      paymentSource === 'main_wallet' ? 'text-slate-300' : 'text-slate-500'
                                    }`}
                                  >
                                    Trừ {formatVND(selectedMatch.pricePerPlayer)}
                                  </p>
                                </button>

                                <button
                                  type="button"
                                  disabled={rewardAvailableVnd <= 0}
                                  onClick={() => {
                                    setPaymentSource('combined');
                                    setRewardAmountToUse(maxUsableReward);
                                  }}
                                  className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                    paymentSource === 'combined'
                                      ? 'bg-emerald-700 text-white border-emerald-700'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-500'
                                  }`}
                                >
                                  <p className="font-bold text-[11px]">Kết hợp Ví thưởng</p>
                                  <p
                                    className={`text-[11px] tabular-nums mt-0.5 ${
                                      paymentSource === 'combined' ? 'text-emerald-100' : 'text-slate-500'
                                    }`}
                                  >
                                    {rewardAvailableVnd > 0
                                      ? `Dùng tới ${formatVND(maxUsableReward)}`
                                      : 'Chưa có tiền thưởng'}
                                  </p>
                                </button>

                                <button
                                  type="button"
                                  disabled={rewardAvailableVnd < selectedMatch.pricePerPlayer}
                                  onClick={() => setPaymentSource('reward_wallet')}
                                  className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                    paymentSource === 'reward_wallet'
                                      ? 'bg-emerald-700 text-white border-emerald-700'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-500'
                                  }`}
                                >
                                  <p className="font-bold text-[11px]">Ví thưởng 100%</p>
                                  <p
                                    className={`text-[11px] tabular-nums mt-0.5 ${
                                      paymentSource === 'reward_wallet' ? 'text-emerald-100' : 'text-slate-500'
                                    }`}
                                  >
                                    {rewardAvailableVnd >= selectedMatch.pricePerPlayer
                                      ? 'Đủ thanh toán toàn bộ'
                                      : `Cần ${formatVND(selectedMatch.pricePerPlayer)}`}
                                  </p>
                                </button>
                              </div>

                              {paymentSource === 'combined' && rewardAvailableVnd > 0 && (
                                <div className="flex flex-wrap items-center gap-2 bg-white border border-emerald-200 rounded-lg p-2.5">
                                  <label className="text-[11px] font-semibold text-slate-700 shrink-0">
                                    Tiền thưởng muốn dùng (đ):
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={maxUsableReward}
                                    step={100}
                                    value={rewardAmountToUse}
                                    onChange={(e) => {
                                      const v = Math.max(0, Math.min(maxUsableReward, Math.floor(Number(e.target.value) || 0)));
                                      setRewardAmountToUse(v);
                                    }}
                                    className="w-28 px-2.5 py-1 text-xs font-bold tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-700"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setRewardAmountToUse(maxUsableReward)}
                                    className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded-md cursor-pointer"
                                  >
                                    Dùng tối đa ({formatVND(maxUsableReward)})
                                  </button>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                                <span className="text-slate-600">
                                  Dự kiến trừ:{' '}
                                  <strong className="text-emerald-800">
                                    Ví thưởng {formatVND(split.rewardUsedVnd)}
                                  </strong>
                                  {' + '}
                                  <strong className="text-zinc-950">
                                    Ví chính {formatVND(split.mainWalletUsedVnd)}
                                  </strong>
                                </span>
                                <span className="text-emerald-800 font-semibold">
                                  Hoàn thành trận & có mặt: +0,1 điểm (+100 đ)
                                </span>
                              </div>
                            </div>
                          )}
                        </div>

                        <input
                          type="text"
                          value={applyNote}
                          onChange={(e) => setApplyNote(e.target.value)}
                          maxLength={200}
                          placeholder="Ghi chú gửi chủ đội (VD: Đá tốt cánh phải, đúng giờ, mang đủ 2 màu áo)..."
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => setReportOpen((v) => !v)}
                            className="text-xs font-semibold text-slate-500 hover:text-red-600 inline-flex items-center gap-1"
                          >
                            <Flag className="w-3.5 h-3.5" />
                            Báo cáo trận vi phạm
                          </button>
                          <button
                            type="button"
                            disabled={
                              applying ||
                              (Boolean(user) && selectedMatch.pricePerPlayer > 0 && !split.canAfford)
                            }
                            onClick={() => handleApply(selectedMatch)}
                            className="px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {selectedMatch.pairingStatus === 'matched' &&
                              selectedMatch.allowGuestPlayers !== false && (
                                <Zap className="w-4 h-4 shrink-0" />
                              )}
                            {applying
                              ? 'Đang trừ ví & giữ chỗ...'
                              : selectedMatch.pairingStatus === 'matched' &&
                                selectedMatch.allowGuestPlayers !== false
                              ? selectedMatch.pricePerPlayer > 0
                                ? `Tham gia trận đã ghép (-${formatVND(selectedMatch.pricePerPlayer)})`
                                : 'Tham gia trận đã ghép'
                              : selectedMatch.pricePerPlayer > 0
                              ? `Tham gia trận (-${formatVND(selectedMatch.pricePerPlayer)})`
                              : 'Tham gia trận ngay'}
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
              </div>

              {reportOpen && (
                <form
                  onSubmit={handleReportMatch}
                  className="p-4 bg-red-50 border border-red-200 rounded-xl space-y-3"
                >
                  <label className="block text-xs font-bold text-red-900">
                    Mô tả vấn đề hoặc tranh chấp về trận đấu này
                  </label>
                  <textarea
                    rows={2}
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="VD: Thu tiền sai thực tế, thông tin sân không chính xác..."
                    className="w-full px-3 py-2 text-sm border border-red-200 rounded-lg bg-white focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReportOpen(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={reporting}
                      className="px-4 py-1.5 bg-red-700 text-white text-xs font-semibold rounded-lg"
                    >
                      {reporting ? 'Đang gửi...' : 'Gửi báo cáo'}
                    </button>
                  </div>
                </form>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end">
                <button
                  type="button"
                  onClick={closeMatchDetail}
                  className="px-5 py-2.5 border border-slate-300 hover:bg-slate-100 text-zinc-950 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Thoát chi tiết trận
                </button>
              </div>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
