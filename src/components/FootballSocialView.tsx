import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Bell,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Flame,
  Filter,
  Lock,
  MapPin,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Shuffle,
  Star,
  Unlock,
  Upload,
  Users,
  Wallet,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREAS_LIST, PITCH_PRESET_OPTIONS, formatVND } from '../data/hubAssets';
import type { AdminSettings, FieldType } from '../types/football';
import type {
  SocialMatch,
  SocialMatchDetailResponse,
  SocialMatchStatus,
  SocialOrganizerDashboardResponse,
  SocialPlayerProfileResponse,
  SocialPosition,
  SocialSkillLevel,
  SocialTeamSide,
  SocialTimeSlotFilter,
} from '../types/social';
import { calculateMatchFeeBreakdown } from '../utils/feeCalculator';
import {
  SOCIAL_FIELD_DEFAULT_PLAYERS,
  SOCIAL_POSITIONS,
  SOCIAL_SKILL_LEVELS,
  SOCIAL_STATUS_META,
  formatCountdownRemaining,
  getSocialTimeSlot,
} from '../utils/socialTeamBalancer';
import {
  ALL_BOOKING_LEAD_RULES,
  getBookingLeadTimeRule,
  getSuggestedMatchSchedule,
  validateMatchBookingLeadTime,
  validatePitchPhoneOrError,
} from '../utils/matchBookingRules';
import {
  ALLOWED_IMAGE_ACCEPT,
  uploadImageWithProgress,
  validateImageFile,
} from '../services/mediaUpload';
import { ResilientImage } from './ResilientImage';
import { SocialActivityFeed } from './SocialActivityFeed';
import { UserAvatar } from './UserAvatar';

interface FootballSocialViewProps {
  settings: AdminSettings;
  mode?: 'discover' | 'organizer';
  userAvatarMap?: Record<string, string>;
  onOpenSocialCreator?: () => void;
  onOpenSocialDiscover?: () => void;
  onOpenWallet: () => void;
  onOpenTopup: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type SocialSubTab = 'discover' | 'feed' | 'organizer' | 'create' | 'profile';

function getTodayIsoDate(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getDefaultDeadlineIso(dateStr: string, startTime: string): string {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTodayIsoDate();
  const [hh, mm] = (startTime || '19:30').split(':').map(Number);
  const d = new Date(`${safeDate}T${String(hh || 19).padStart(2, '0')}:${String(mm || 0).padStart(2, '0')}:00`);
  if (Number.isNaN(d.getTime())) return `${safeDate}T18:30`;
  const dl = new Date(d.getTime() - 60 * 60 * 1000);
  const y = dl.getFullYear();
  const m = String(dl.getMonth() + 1).padStart(2, '0');
  const day = String(dl.getDate()).padStart(2, '0');
  const h = String(dl.getHours()).padStart(2, '0');
  const min = String(dl.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${h}:${min}`;
}

function mapUserSkillToSocial(skill?: string): SocialSkillLevel {
  if (skill === 'Người mới' || skill === 'Mới chơi') return 'Người mới';
  if (skill === 'Khá') return 'Khá';
  if (skill === 'Giỏi' || skill === 'Bán chuyên') return 'Giỏi';
  return 'Trung bình';
}

function mapUserPosToSocial(pos?: string): SocialPosition {
  const s = String(pos || '');
  if (/thủ môn|gk/i.test(s)) return 'Thủ môn';
  if (/hậu vệ|trung vệ|cb|lb|rb|fixo/i.test(s)) return 'Hậu vệ';
  if (/tiền đạo|cánh|st|lw|rw|pivot/i.test(s)) return 'Tiền đạo';
  return 'Tiền vệ';
}

function fieldTypeLabel(ft: FieldType): string {
  if (ft === '5v5') return 'Sân 5';
  if (ft === '11v11') return 'Sân 11';
  return 'Sân 7';
}

function statusStyleClass(status: SocialMatchStatus): string {
  const tone = SOCIAL_STATUS_META[status]?.tone || 'slate';
  if (tone === 'emerald') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (tone === 'amber') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (tone === 'sky') return 'bg-sky-50 text-sky-800 border-sky-200';
  if (tone === 'rose') return 'bg-rose-50 text-rose-800 border-rose-200';
  return 'bg-zinc-100 text-zinc-700 border-zinc-200';
}

function formatDateDisplay(raw: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-');
    return `${d}/${m}/${y}`;
  }
  return raw || '--/--/----';
}

export const FootballSocialView: React.FC<FootballSocialViewProps> = ({
  settings,
  mode = 'discover',
  userAvatarMap,
  onOpenSocialCreator,
  onOpenSocialDiscover,
  onOpenWallet,
  onOpenTopup,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, wallet, isAdminUser, isTeamOwner, getIdToken, refreshProfileFromServer } =
    useFirebase();

  const [activeTab, setActiveTab] = useState<SocialSubTab>(
    mode === 'organizer' ? 'create' : 'discover'
  );
  useEffect(() => {
    setActiveTab(mode === 'organizer' ? 'create' : 'discover');
  }, [mode]);
  const [matches, setMatches] = useState<SocialMatch[]>([]);
  const [loadingMatches, setLoadingMatches] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 7-Criterion Discovery Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterArea, setFilterArea] = useState('all');
  const [filterDate, setFilterDate] = useState('');
  const [filterTimeSlot, setFilterTimeSlot] = useState<SocialTimeSlotFilter>('all');
  const [filterFieldType, setFilterFieldType] = useState<'all' | FieldType>('all');
  const [filterMaxPrice, setFilterMaxPrice] = useState<string>('all');
  const [filterSkill, setFilterSkill] = useState<'all' | SocialSkillLevel>('all');
  const [filterPosition, setFilterPosition] = useState<'all' | SocialPosition>('all');
  const [showFiltersMobile, setShowFiltersMobile] = useState(false);

  // Selected Match Detail Modal State
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [matchDetail, setMatchDetail] = useState<SocialMatchDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Join form inside Detail Modal
  const [joinPosition, setJoinPosition] = useState<SocialPosition>(
    mapUserPosToSocial(profile?.preferredPosition)
  );
  const [joinSkill, setJoinSkill] = useState<SocialSkillLevel>(
    mapUserSkillToSocial(profile?.skillLevel)
  );
  const [joinNote, setJoinNote] = useState('');
  const [joiningMatch, setJoiningMatch] = useState(false);
  const [confirmWithdrawOpen, setConfirmWithdrawOpen] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  // Review form inside Detail Modal
  const [reviewOrgRating, setReviewOrgRating] = useState(5);
  const [reviewPitchRating, setReviewPitchRating] = useState(5);
  const [reviewMatchRating, setReviewMatchRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Organizer Dashboard State
  const [orgDashboard, setOrgDashboard] = useState<SocialOrganizerDashboardResponse | null>(null);
  const [loadingOrg, setLoadingOrg] = useState(false);
  const [enablingOrg, setEnablingOrg] = useState(false);
  const [managingMatchId, setManagingMatchId] = useState<string | null>(null);
  const [managedDetail, setManagedDetail] = useState<SocialMatchDetailResponse | null>(null);
  const [loadingManaged, setLoadingManaged] = useState(false);
  const [draftTeamAssignments, setDraftTeamAssignments] = useState<Record<string, SocialTeamSide>>({});
  const [teamEditDirty, setTeamEditDirty] = useState(false);
  const [savingTeams, setSavingTeams] = useState(false);
  const [splittingTeams, setSplittingTeams] = useState(false);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, boolean>>({});
  const [completePitchCost, setCompletePitchCost] = useState<string>('');
  const [completingMatch, setCompletingMatch] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('Thời tiết xấu / sân bảo trì đột xuất');
  const [cancellingMatch, setCancellingMatch] = useState(false);

  // Player Social Profile State
  const [socialProfile, setSocialProfile] = useState<SocialPlayerProfileResponse | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Create / Edit Social Match Form (14 fields)
  const initialSocialSchedule = useMemo(() => getSuggestedMatchSchedule('7v7'), []);
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formImageUrl, setFormImageUrl] = useState(PITCH_PRESET_OPTIONS[0].url);
  const [formPitchName, setFormPitchName] = useState('');
  const [formPitchAddress, setFormPitchAddress] = useState('');
  const [formPitchPhone, setFormPitchPhone] = useState('');
  const [formArea, setFormArea] = useState(AREAS_LIST[0]);
  const [formFieldType, setFormFieldType] = useState<FieldType>('7v7');
  const [formMatchDate, setFormMatchDate] = useState(initialSocialSchedule.matchDate);
  const [formStartTime, setFormStartTime] = useState(initialSocialSchedule.startTime);
  const [formEndTime, setFormEndTime] = useState(initialSocialSchedule.endTime);
  const [formMaxPlayers, setFormMaxPlayers] = useState<number>(14);
  const [formPricePerPlayer, setFormPricePerPlayer] = useState<number>(80000);
  const [formPitchRentalCost, setFormPitchRentalCost] = useState<number>(600000);
  const [formSkillLevel, setFormSkillLevel] = useState<SocialSkillLevel>('Trung bình');
  const [formPositionsNeeded, setFormPositionsNeeded] = useState<SocialPosition[]>([
    ...SOCIAL_POSITIONS,
  ]);
  const [formDescription, setFormDescription] = useState('');
  const [formDeadline, setFormDeadline] = useState(
    getDefaultDeadlineIso(initialSocialSchedule.matchDate, initialSocialSchedule.startTime)
  );
  const [formFreeRefundHours, setFormFreeRefundHours] = useState<number>(12);
  const [formCancellationPolicy, setFormCancellationPolicy] = useState(
    'Hoàn 100% phí nếu hủy trước giờ thi đấu ít nhất 12 giờ. Chủ trận hủy trận sẽ tự động hoàn 100% về ví.'
  );
  const [formUrgentMode, setFormUrgentMode] = useState(false);
  const [submittingMatch, setSubmittingMatch] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverUploadPct, setCoverUploadPct] = useState(0);

  const canOrganize = Boolean(
    isAdminUser || isTeamOwner || profile?.isSocialOrganizer || orgDashboard?.canOrganize
  );

  // Live 30s ticker for countdown timers
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (profile) {
      setJoinPosition(mapUserPosToSocial(profile.preferredPosition));
      setJoinSkill(mapUserSkillToSocial(profile.skillLevel));
    }
  }, [profile]);

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const userUid = user?.uid || null;

  const apiFetch = useCallback(
    async <T,>(url: string, init?: RequestInit, authRequired = false): Promise<T> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...((init?.headers as Record<string, string>) || {}),
      };
      if (userUid) {
        const token = await getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } else if (authRequired) {
        throw new Error('AUTH_REQUIRED');
      }
      const res = await fetch(url, { ...init, headers });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Máy chủ trả về phản hồi không hợp lệ. Vui lòng thử lại sau giây lát.');
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data !== 'object') {
        const err = new Error(
          (data && typeof data === 'object' && 'error' in data && String(data.error)) ||
            'Yêu cầu thất bại.'
        ) as Error & { code?: string };
        err.code = data && typeof data === 'object' && 'code' in data ? String(data.code) : undefined;
        throw err;
      }
      return data as T;
    },
    [userUid, getIdToken]
  );

  const loadMatches = useCallback(async () => {
    setLoadingMatches(true);
    try {
      const data = await apiFetch<{ matches?: SocialMatch[] }>('/api/social/matches');
      setMatches(Array.isArray(data?.matches) ? data.matches : []);
    } catch (err) {
      onNotifyRef.current(
        err instanceof Error ? err.message : 'Không thể tải danh sách Football Social.',
        'error'
      );
    } finally {
      setLoadingMatches(false);
    }
  }, [apiFetch]);

  const loadMatchDetail = useCallback(
    async (matchId: string) => {
      setLoadingDetail(true);
      try {
        const data = await apiFetch<SocialMatchDetailResponse>(
          `/api/social/matches/${encodeURIComponent(matchId)}`
        );
        if (!data?.match) {
          throw new Error('Không tìm thấy dữ liệu chi tiết trận đấu.');
        }
        setMatchDetail({
          ...data,
          teams: Array.isArray(data.teams) ? data.teams : [],
          teamMembers: Array.isArray(data.teamMembers) ? data.teamMembers : [],
          reviews: Array.isArray(data.reviews) ? data.reviews : [],
          organizerStats: data.organizerStats || {
            avgOrganizerRating: 0,
            avgPitchRating: 0,
            avgMatchRating: 0,
            reviewCount: 0,
          },
        });
      } catch (err) {
        setMatchDetail(null);
        onNotifyRef.current(
          err instanceof Error ? err.message : 'Không thể tải chi tiết trận đấu.',
          'error'
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [apiFetch]
  );

  const loadOrgDashboard = useCallback(async () => {
    if (!userUid) return;
    setLoadingOrg(true);
    try {
      const data = await apiFetch<SocialOrganizerDashboardResponse>(
        '/api/social/organizer/dashboard',
        undefined,
        true
      );
      if (!data?.metrics || !Array.isArray(data.matches)) {
        throw new Error('Dữ liệu Dashboard Chủ trận không hợp lệ.');
      }
      setOrgDashboard(data);
      if (data.matches.length > 0) {
        setManagingMatchId((prev) => prev || data.matches[0].id);
      }
    } catch (err) {
      if ((err as Error).message !== 'AUTH_REQUIRED') {
        onNotifyRef.current(
          err instanceof Error ? err.message : 'Không thể tải Dashboard Chủ trận.',
          'error'
        );
      }
    } finally {
      setLoadingOrg(false);
    }
  }, [userUid, apiFetch]);

  const loadManagedMatchDetail = useCallback(
    async (matchId: string) => {
      if (!userUid) return;
      setLoadingManaged(true);
      try {
        const data = await apiFetch<SocialMatchDetailResponse>(
          `/api/social/matches/${encodeURIComponent(matchId)}`,
          undefined,
          true
        );
        if (!data?.match) {
          throw new Error('Không tìm thấy dữ liệu quản lý trận đấu.');
        }
        setManagedDetail({
          ...data,
          teams: Array.isArray(data.teams) ? data.teams : [],
          teamMembers: Array.isArray(data.teamMembers) ? data.teamMembers : [],
          reviews: Array.isArray(data.reviews) ? data.reviews : [],
          registrations: Array.isArray(data.registrations) ? data.registrations : [],
          attendance: Array.isArray(data.attendance) ? data.attendance : [],
          payments: Array.isArray(data.payments) ? data.payments : [],
        });
        const confirmed = (data.registrations || []).filter(
          (r) => r.registrationStatus === 'confirmed' && r.paymentStatus === 'paid'
        );
        const nextAssignments: Record<string, SocialTeamSide> = {};
        const nextAtt: Record<string, boolean> = {};
        const existingAttMap = new Map(
          (data.attendance || []).map((a) => [a.playerUid, a.present])
        );
        confirmed.forEach((r, idx) => {
          nextAssignments[r.playerUid] =
            r.assignedTeam === 'B' ? 'B' : r.assignedTeam === 'A' ? 'A' : idx % 2 === 0 ? 'A' : 'B';
          nextAtt[r.playerUid] = existingAttMap.has(r.playerUid)
            ? Boolean(existingAttMap.get(r.playerUid))
            : true;
        });
        setDraftTeamAssignments(nextAssignments);
        setTeamEditDirty(false);
        setAttendanceMap(nextAtt);
        setCompletePitchCost(String(data.match.pitchRentalCost || 0));
      } catch (err) {
        onNotifyRef.current(
          err instanceof Error ? err.message : 'Không thể tải dữ liệu quản lý trận.',
          'error'
        );
      } finally {
        setLoadingManaged(false);
      }
    },
    [userUid, apiFetch]
  );

  const loadSocialProfile = useCallback(async () => {
    if (!userUid) return;
    setLoadingProfile(true);
    try {
      const data = await apiFetch<SocialPlayerProfileResponse>('/api/social/profile', undefined, true);
      if (!data?.points) {
        throw new Error('Dữ liệu hồ sơ Football Social không hợp lệ.');
      }
      setSocialProfile({
        ...data,
        registrations: Array.isArray(data.registrations) ? data.registrations : [],
        payments: Array.isArray(data.payments) ? data.payments : [],
        notifications: Array.isArray(data.notifications) ? data.notifications : [],
      });
    } catch (err) {
      if ((err as Error).message !== 'AUTH_REQUIRED') {
        onNotifyRef.current(
          err instanceof Error ? err.message : 'Không thể tải hồ sơ Football Social.',
          'error'
        );
      }
    } finally {
      setLoadingProfile(false);
    }
  }, [userUid, apiFetch]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    if (selectedMatchId) {
      void loadMatchDetail(selectedMatchId);
      setConfirmWithdrawOpen(false);
    } else {
      setMatchDetail(null);
    }
  }, [selectedMatchId, loadMatchDetail]);

  useEffect(() => {
    if (activeTab === 'organizer' && userUid) {
      void loadOrgDashboard();
    }
    if (activeTab === 'profile' && userUid) {
      void loadSocialProfile();
    }
  }, [activeTab, userUid, loadOrgDashboard, loadSocialProfile]);

  useEffect(() => {
    if (activeTab === 'organizer' && managingMatchId && userUid) {
      void loadManagedMatchDetail(managingMatchId);
    }
  }, [activeTab, managingMatchId, userUid, loadManagedMatchDetail]);

  // Also load notification badge on login
  useEffect(() => {
    if (userUid) {
      void loadSocialProfile();
    } else {
      setSocialProfile(null);
      setOrgDashboard(null);
    }
  }, [userUid, loadSocialProfile]);

  // Urgent Spotlight matches
  const urgentMatches = useMemo(
    () => matches.filter((m) => m.urgentMode && m.registeredCount < m.maxPlayers && !m.registrationClosed),
    [matches]
  );

  // Filtered discovery matches
  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${m.title} ${m.pitchName} ${m.pitchAddress} ${m.area} ${m.organizerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterArea !== 'all' && m.area !== filterArea) return false;
      if (filterDate && m.matchDate !== filterDate) return false;
      if (filterTimeSlot !== 'all' && getSocialTimeSlot(m.startTime) !== filterTimeSlot) return false;
      if (filterFieldType !== 'all' && m.fieldType !== filterFieldType) return false;
      if (filterMaxPrice !== 'all') {
        const cap = Number(filterMaxPrice);
        if (Number.isFinite(cap) && m.pricePerPlayer > cap) return false;
      }
      if (filterSkill !== 'all' && m.skillLevel !== filterSkill) return false;
      if (filterPosition !== 'all' && !m.positionsNeeded.includes(filterPosition)) return false;
      return true;
    });
  }, [
    matches,
    searchQuery,
    filterArea,
    filterDate,
    filterTimeSlot,
    filterFieldType,
    filterMaxPrice,
    filterSkill,
    filterPosition,
  ]);

  const availableAreas = useMemo(() => {
    const set = new Set<string>(AREAS_LIST);
    matches.forEach((m) => {
      if (m.area) set.add(m.area);
    });
    return Array.from(set);
  }, [matches]);

  const resetFilters = () => {
    setSearchQuery('');
    setFilterArea('all');
    setFilterDate('');
    setFilterTimeSlot('all');
    setFilterFieldType('all');
    setFilterMaxPrice('all');
    setFilterSkill('all');
    setFilterPosition('all');
  };

  const handleEnableOrganizer = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setEnablingOrg(true);
    try {
      await apiFetch('/api/social/organizer/enable', { method: 'POST' }, true);
      await refreshProfileFromServer();
      await loadOrgDashboard();
      onNotify('Đã kích hoạt quyền Chủ trận Football Social thành công!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể kích hoạt quyền chủ trận.', 'error');
    } finally {
      setEnablingOrg(false);
    }
  };

  const resetCreateForm = () => {
    const suggested = getSuggestedMatchSchedule('7v7');
    setEditingMatchId(null);
    setFormTitle('');
    setFormImageUrl(PITCH_PRESET_OPTIONS[0].url);
    setFormPitchName('');
    setFormPitchAddress('');
    setFormPitchPhone('');
    setFormArea(AREAS_LIST[0]);
    setFormMatchDate(suggested.matchDate);
    setFormStartTime(suggested.startTime);
    setFormEndTime(suggested.endTime);
    setFormFieldType('7v7');
    setFormMaxPlayers(14);
    setFormPricePerPlayer(80000);
    setFormPitchRentalCost(600000);
    setFormSkillLevel('Trung bình');
    setFormPositionsNeeded([...SOCIAL_POSITIONS]);
    setFormDescription('');
    setFormDeadline(getDefaultDeadlineIso(suggested.matchDate, suggested.startTime));
    setFormFreeRefundHours(12);
    setFormCancellationPolicy(
      'Hoàn 100% phí nếu hủy trước giờ thi đấu ít nhất 12 giờ. Chủ trận hủy trận sẽ tự động hoàn 100% về ví.'
    );
    setFormUrgentMode(false);
  };

  const startEditMatch = (m: SocialMatch) => {
    setEditingMatchId(m.id);
    setFormTitle(m.title);
    setFormImageUrl(m.imageUrl || PITCH_PRESET_OPTIONS[0].url);
    setFormPitchName(m.pitchName);
    setFormPitchAddress(m.pitchAddress);
    setFormPitchPhone(m.pitchPhone || '');
    setFormArea(m.area || AREAS_LIST[0]);
    setFormMatchDate(m.matchDate);
    setFormStartTime(m.startTime);
    setFormEndTime(m.endTime);
    setFormFieldType(m.fieldType);
    setFormMaxPlayers(m.maxPlayers);
    setFormPricePerPlayer(m.pricePerPlayer);
    setFormPitchRentalCost(m.pitchRentalCost || 0);
    setFormSkillLevel(m.skillLevel);
    setFormPositionsNeeded(m.positionsNeeded.length > 0 ? m.positionsNeeded : [...SOCIAL_POSITIONS]);
    setFormDescription(m.description || '');
    setFormDeadline(m.registrationDeadline || getDefaultDeadlineIso(m.matchDate, m.startTime));
    setFormFreeRefundHours(m.freeRefundHoursBeforeMatch ?? 12);
    setFormCancellationPolicy(m.cancellationPolicy || '');
    setFormUrgentMode(m.urgentMode);
    setActiveTab('create');
  };

  const toggleFormPosition = (pos: SocialPosition) => {
    setFormPositionsNeeded((prev) =>
      prev.includes(pos) ? (prev.length > 1 ? prev.filter((p) => p !== pos) : prev) : [...prev, pos]
    );
  };

  const handleSubmitMatchForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!canOrganize) {
      onNotify('Vui lòng kích hoạt quyền Chủ trận Social trước khi tạo trận.', 'info');
      return;
    }

    const pitchPhoneCheck = validatePitchPhoneOrError(formPitchPhone);
    if (!pitchPhoneCheck.valid) {
      onNotify(pitchPhoneCheck.error || 'Vui lòng nhập số điện thoại sân bóng hợp lệ (bắt buộc).', 'error');
      return;
    }

    if (!editingMatchId) {
      const leadCheck = validateMatchBookingLeadTime(formFieldType, formMatchDate, formStartTime);
      if (!leadCheck.valid) {
        onNotify(
          leadCheck.error || 'Thời gian thi đấu chưa đáp ứng quy định đặt sân trước.',
          'error'
        );
        return;
      }
    }

    setSubmittingMatch(true);
    try {
      const payload = {
        title: formTitle.trim(),
        imageUrl: formImageUrl.trim(),
        pitchName: formPitchName.trim(),
        pitchAddress: formPitchAddress.trim(),
        pitchPhone: pitchPhoneCheck.normalized,
        area: formArea,
        matchDate: formMatchDate,
        startTime: formStartTime,
        endTime: formEndTime,
        fieldType: formFieldType,
        maxPlayers: Number(formMaxPlayers),
        pricePerPlayer: Number(formPricePerPlayer),
        pitchRentalCost: Number(formPitchRentalCost),
        skillLevel: formSkillLevel,
        positionsNeeded: formPositionsNeeded,
        description: formDescription.trim(),
        registrationDeadline: formDeadline,
        freeRefundHoursBeforeMatch: Number(formFreeRefundHours),
        cancellationPolicy: formCancellationPolicy.trim(),
        urgentMode: formUrgentMode,
      };

      if (editingMatchId) {
        await apiFetch(`/api/social/matches/${encodeURIComponent(editingMatchId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }, true);
        onNotify('Đã cập nhật thông tin trận Football Social!', 'success');
        setManagingMatchId(editingMatchId);
      } else {
        const created = await apiFetch<{ match: SocialMatch }>('/api/social/matches', {
          method: 'POST',
          body: JSON.stringify(payload),
        }, true);
        onNotify('Đã đăng công khai trận Football Social thành công!', 'success');
        setManagingMatchId(created.match.id);
      }
      resetCreateForm();
      await Promise.all([loadMatches(), loadOrgDashboard()]);
      setActiveTab('organizer');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu trận đấu.', 'error');
    } finally {
      setSubmittingMatch(false);
    }
  };

  const handleJoinMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!selectedMatchId) return;
    setJoiningMatch(true);
    try {
      const res = await apiFetch<{ ok: boolean; autoSplitTriggered: boolean; assignedTeam: string }>(
        `/api/social/matches/${encodeURIComponent(selectedMatchId)}/register`,
        {
          method: 'POST',
          body: JSON.stringify({
            position: joinPosition,
            skillLevel: joinSkill,
            note: joinNote.trim(),
          }),
        },
        true
      );
      if (res.autoSplitTriggered) {
        onNotify(
          `Đăng ký & thanh toán thành công! Trận đã đủ người và hệ thống vừa tự động chia bạn vào Đội ${res.assignedTeam}.`,
          'success'
        );
      } else {
        onNotify('Đăng ký & thanh toán giữ chỗ Football Social thành công!', 'success');
      }
      setJoinNote('');
      await Promise.all([loadMatches(), loadMatchDetail(selectedMatchId), loadSocialProfile()]);
    } catch (err) {
      const eObj = err as Error & { code?: string };
      onNotify(eObj.message || 'Không thể đăng ký tham gia trận.', 'error');
    } finally {
      setJoiningMatch(false);
    }
  };

  const handleWithdrawMatch = async () => {
    if (!user || !selectedMatchId) return;
    setWithdrawing(true);
    try {
      const res = await apiFetch<{ ok: boolean; refundAmount: number }>(
        `/api/social/matches/${encodeURIComponent(selectedMatchId)}/withdraw`,
        { method: 'POST' },
        true
      );
      onNotify(
        res.refundAmount > 0
          ? `Đã rút khỏi trận và hoàn ${formatVND(res.refundAmount)} về ví chính.`
          : 'Đã rút khỏi trận đấu (quá thời hạn hoàn tiền miễn phí).',
        'info'
      );
      setConfirmWithdrawOpen(false);
      await Promise.all([loadMatches(), loadMatchDetail(selectedMatchId), loadSocialProfile()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể rút khỏi trận.', 'error');
    } finally {
      setWithdrawing(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedMatchId) return;
    setSubmittingReview(true);
    try {
      await apiFetch(
        `/api/social/matches/${encodeURIComponent(selectedMatchId)}/reviews`,
        {
          method: 'POST',
          body: JSON.stringify({
            organizerRating: reviewOrgRating,
            pitchRating: reviewPitchRating,
            matchRating: reviewMatchRating,
            comment: reviewComment.trim(),
          }),
        },
        true
      );
      onNotify('Cảm ơn bạn đã gửi đánh giá trận Football Social!', 'success');
      setReviewComment('');
      await Promise.all([loadMatchDetail(selectedMatchId), loadSocialProfile()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi đánh giá.', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleOrganizerPatch = async (matchId: string, patch: Record<string, unknown>, okMsg: string) => {
    try {
      await apiFetch(
        `/api/social/matches/${encodeURIComponent(matchId)}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
        true
      );
      onNotify(okMsg, 'success');
      await Promise.all([loadMatches(), loadOrgDashboard(), loadManagedMatchDetail(matchId)]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái trận.', 'error');
    }
  };

  const handleAutoSplit = async (matchId: string) => {
    setSplittingTeams(true);
    try {
      await apiFetch(`/api/social/matches/${encodeURIComponent(matchId)}/auto-split`, {
        method: 'POST',
      }, true);
      onNotify('Đã tự động chia đội cân bằng Đội A & Đội B và gửi thông báo tới tất cả cầu thủ!', 'success');
      await Promise.all([loadMatches(), loadOrgDashboard(), loadManagedMatchDetail(matchId)]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể chia đội tự động.', 'error');
    } finally {
      setSplittingTeams(false);
    }
  };

  const handleSaveManualTeams = async (matchId: string) => {
    setSavingTeams(true);
    try {
      await apiFetch(
        `/api/social/matches/${encodeURIComponent(matchId)}/teams`,
        {
          method: 'PATCH',
          body: JSON.stringify({ assignments: draftTeamAssignments }),
        },
        true
      );
      onNotify('Đã lưu điều chỉnh đội hình Đội A & Đội B và thông báo tới cầu thủ!', 'success');
      setTeamEditDirty(false);
      await Promise.all([loadMatches(), loadOrgDashboard(), loadManagedMatchDetail(matchId)]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu đội hình.', 'error');
    } finally {
      setSavingTeams(false);
    }
  };

  const handleCompleteMatch = async (matchId: string) => {
    setCompletingMatch(true);
    try {
      const presentUids = Object.entries(attendanceMap)
        .filter(([, present]) => present)
        .map(([uid]) => uid);
      await apiFetch(
        `/api/social/matches/${encodeURIComponent(matchId)}/complete`,
        {
          method: 'POST',
          body: JSON.stringify({
            presentUids,
            pitchRentalCost: Math.max(0, Number(completePitchCost) || 0),
          }),
        },
        true
      );
      onNotify('Trận đấu đã hoàn thành! Đã cộng điểm Social cho cầu thủ có mặt và đối soát thu nhập.', 'success');
      await Promise.all([loadMatches(), loadOrgDashboard(), loadManagedMatchDetail(matchId), loadSocialProfile()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xác nhận hoàn thành trận.', 'error');
    } finally {
      setCompletingMatch(false);
    }
  };

  const handleCancelMatch = async (matchId: string) => {
    setCancellingMatch(true);
    try {
      const res = await apiFetch<{ ok: boolean; refundedPlayersCount: number; totalRefunded: number }>(
        `/api/social/matches/${encodeURIComponent(matchId)}/cancel`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: cancelReason.trim() }),
        },
        true
      );
      onNotify(
        `Đã hủy trận và hoàn tiền 100% (${formatVND(res.totalRefunded)}) cho ${res.refundedPlayersCount} cầu thủ.`,
        'info'
      );
      setCancelModalOpen(false);
      await Promise.all([loadMatches(), loadOrgDashboard(), loadManagedMatchDetail(matchId), loadSocialProfile()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể hủy trận đấu.', 'error');
    } finally {
      setCancellingMatch(false);
    }
  };

  const handleMarkNotificationsRead = async () => {
    if (!user) return;
    try {
      await apiFetch('/api/social/notifications/read', { method: 'POST' }, true);
      await loadSocialProfile();
    } catch {
      // silent
    }
  };

  // Live financial preview for Create/Edit form
  const formFeePreview = useMemo(() => {
    const maxCollected = Math.max(0, Number(formMaxPlayers) || 0) * Math.max(0, Number(formPricePerPlayer) || 0);
    return calculateMatchFeeBreakdown({
      totalCollected: maxCollected,
      pitchRentalFee: Math.max(0, Number(formPitchRentalCost) || 0),
      platformFeeRate: settings.platformFeePercent,
    });
  }, [formMaxPlayers, formPricePerPlayer, formPitchRentalCost, settings.platformFeePercent]);

  const unreadCount = socialProfile?.unreadNotificationCount || 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* SofaScore-Inspired Athletic Header Banner */}
      <section className="bg-zinc-950 text-white rounded-2xl border border-zinc-800 overflow-hidden">
        <div className="px-5 sm:px-8 py-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-widest">
              <Zap className="w-3.5 h-3.5" />
              <span>
                {mode === 'organizer'
                  ? 'Không gian Chủ trận · Đá bóng cộng đồng'
                  : 'Hệ thống đá bóng cộng đồng độc lập'}
              </span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-black tracking-tight text-white">
              {mode === 'organizer' ? 'TẠO & QUẢN LÝ TRẬN SOCIAL' : 'FOOTBALL SOCIAL'}
            </h1>
            <p className="text-sm text-zinc-400 max-w-2xl">
              {mode === 'organizer'
                ? 'Tạo trận cộng đồng 5/7/11 người, bật Tìm người gấp, tự động chia đội cân bằng Đội A & Đội B, điểm danh và đối soát thu nhập minh bạch.'
                : 'Đăng ký cá nhân, thanh toán giữ chỗ minh bạch và tự động chia đội cân bằng Đội A vs Đội B theo trình độ & vị trí ngay khi đủ người.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">Trận đang mở</p>
              <p className="text-xl font-black text-emerald-400 tabular-nums">
                {matches.filter((m) => m.status === 'recruiting' || m.status === 'almost_full').length}
              </p>
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">Tìm gấp</p>
              <p className="text-xl font-black text-amber-400 tabular-nums">{urgentMatches.length}</p>
            </div>
            {mode === 'organizer' ? (
              onOpenSocialDiscover && (
                <button
                  type="button"
                  onClick={onOpenSocialDiscover}
                  className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  <span>Xem trang Tìm trận Social</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (onOpenSocialCreator) {
                    onOpenSocialCreator();
                    return;
                  }
                  if (!user) {
                    onRequireAuth();
                    return;
                  }
                  resetCreateForm();
                  setActiveTab('create');
                }}
                className="px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tạo trận Social</span>
              </button>
            )}
          </div>
        </div>

        {/* Clean Athletic Sub-Navigation Bar */}
        <div className="border-t border-zinc-800 bg-zinc-900/70 px-4 sm:px-8 flex items-center gap-1 overflow-x-auto">
          {(mode === 'organizer'
            ? [
                {
                  id: 'create' as const,
                  label: editingMatchId ? 'Chỉnh sửa trận Social' : 'Tạo trận Social',
                  icon: Plus,
                },
                { id: 'organizer' as const, label: 'Dashboard Chủ trận', icon: Shield },
              ]
            : [
                { id: 'discover' as const, label: 'Tìm trận Social', icon: Search },
                { id: 'feed' as const, label: 'Ảnh hoạt động', icon: Camera },
                { id: 'profile' as const, label: 'Điểm & Hồ sơ Social', icon: Award },
              ]
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-3.5 text-sm font-bold whitespace-nowrap border-b-2 transition-colors inline-flex items-center gap-2 cursor-pointer ${
                  active
                    ? 'border-emerald-500 text-white'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {tab.id === 'profile' && unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-zinc-950 text-[10px] font-black tabular-nums leading-none">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* =================================================================== */}
      {/* TAB: FOOTBALL ACTIVITY PHOTO FEED                                   */}
      {/* =================================================================== */}
      {activeTab === 'feed' && (
        <SocialActivityFeed
          userAvatarMap={userAvatarMap}
          onRequireAuth={onRequireAuth}
          onNotify={onNotify}
        />
      )}

      {/* =================================================================== */}
      {/* TAB 1: DISCOVER FOOTBALL SOCIAL MATCHES                             */}
      {/* =================================================================== */}
      {activeTab === 'discover' && (
        <div className="space-y-6">
          {/* URGENT MODE SPOTLIGHT STRIP */}
          {urgentMatches.length > 0 && (
            <section className="bg-zinc-950 text-white rounded-2xl border border-emerald-500/40 p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400">
                    <Flame className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-base font-black tracking-tight text-white">
                      TÌM NGƯỜI GẤP · VÀO SÂN NGAY
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Các trận Social đang thiếu vài suất cuối — đăng ký & giữ chỗ ngay lập tức
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold text-amber-400 tabular-nums">
                  {urgentMatches.length} trận ưu tiên
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {urgentMatches.slice(0, 3).map((m) => {
                  const missing = Math.max(0, m.maxPlayers - m.registeredCount);
                  const pct = Math.min(100, Math.round((m.registeredCount / Math.max(1, m.maxPlayers)) * 100));
                  return (
                    <div
                      key={m.id}
                      className="bg-zinc-900 border border-zinc-800 hover:border-emerald-500/60 rounded-xl p-4 flex flex-col justify-between gap-3 transition-colors"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-black text-amber-400 uppercase tracking-wider inline-flex items-center gap-1">
                            <Flame className="w-3.5 h-3.5" /> Thiếu {missing} người
                          </span>
                          <span className="font-bold text-emerald-400 tabular-nums">
                            {formatCountdownRemaining(m.matchStartTimestamp, nowMs)}
                          </span>
                        </div>
                        <h3 className="font-bold text-white text-sm line-clamp-1">{m.title}</h3>
                        <p className="text-xs text-zinc-400 line-clamp-1 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>{m.pitchName} · {m.area}</span>
                        </p>
                        <div className="flex items-center justify-between text-xs text-zinc-300 tabular-nums">
                          <span>{formatDateDisplay(m.matchDate)} · {m.startTime}–{m.endTime}</span>
                          <span className="font-black text-white">{formatVND(m.pricePerPlayer)}</span>
                        </div>
                        <div className="space-y-1">
                          <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[11px] text-zinc-400 tabular-nums">
                            <span>Đã đăng ký: {m.registeredCount}/{m.maxPlayers}</span>
                            <span>{fieldTypeLabel(m.fieldType)} · {m.skillLevel}</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedMatchId(m.id)}
                        className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase tracking-wider transition-colors cursor-pointer"
                      >
                        THAM GIA NGAY
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 7-CRITERION FILTER BAR */}
          <section className="bg-white rounded-2xl border border-zinc-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm theo tên trận, sân bóng, khu vực hoặc chủ trận..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-sm focus:bg-white focus:outline-none focus:border-emerald-600"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowFiltersMobile((v) => !v)}
                  className="lg:hidden px-3.5 py-2.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>Bộ lọc</span>
                </button>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3.5 py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-100 text-xs font-bold text-zinc-700 cursor-pointer"
                >
                  Xóa lọc
                </button>
                <button
                  type="button"
                  onClick={() => void loadMatches()}
                  className="px-3.5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingMatches ? 'animate-spin' : ''}`} />
                  <span>Làm mới</span>
                </button>
              </div>
            </div>

            <div
              className={`${
                showFiltersMobile ? 'grid' : 'hidden lg:grid'
              } grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3`}
            >
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Khu vực
                </label>
                <select
                  value={filterArea}
                  onChange={(e) => setFilterArea(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                >
                  <option value="all">Tất cả khu vực</option>
                  {availableAreas.map((area) => (
                    <option key={area} value={area}>
                      {area}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Ngày thi đấu
                </label>
                <input
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Khung giờ
                </label>
                <select
                  value={filterTimeSlot}
                  onChange={(e) => setFilterTimeSlot(e.target.value as SocialTimeSlotFilter)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                >
                  <option value="all">Mọi khung giờ</option>
                  <option value="morning">Sáng (trước 12h)</option>
                  <option value="afternoon">Chiều (12h–17h)</option>
                  <option value="evening">Tối (từ 17h)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Loại sân
                </label>
                <select
                  value={filterFieldType}
                  onChange={(e) => setFilterFieldType(e.target.value as 'all' | FieldType)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                >
                  <option value="all">Sân 5 / 7 / 11</option>
                  <option value="5v5">Sân 5 người</option>
                  <option value="7v7">Sân 7 người</option>
                  <option value="11v11">Sân 11 người</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Mức giá tối đa
                </label>
                <select
                  value={filterMaxPrice}
                  onChange={(e) => setFilterMaxPrice(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                >
                  <option value="all">Mọi mức giá</option>
                  <option value="50000">Dưới 50.000 đ</option>
                  <option value="80000">Dưới 80.000 đ</option>
                  <option value="120000">Dưới 120.000 đ</option>
                  <option value="200000">Dưới 200.000 đ</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Trình độ
                </label>
                <select
                  value={filterSkill}
                  onChange={(e) => setFilterSkill(e.target.value as 'all' | SocialSkillLevel)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                >
                  <option value="all">Mọi trình độ</option>
                  {SOCIAL_SKILL_LEVELS.map((sk) => (
                    <option key={sk} value={sk}>
                      {sk}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                  Vị trí tuyển
                </label>
                <select
                  value={filterPosition}
                  onChange={(e) => setFilterPosition(e.target.value as 'all' | SocialPosition)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900"
                >
                  <option value="all">Mọi vị trí</option>
                  {SOCIAL_POSITIONS.map((pos) => (
                    <option key={pos} value={pos}>
                      {pos}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* SOCIAL MATCHES GRID */}
          <div className="flex items-center justify-between text-xs text-zinc-500 px-1">
            <span>
              Hiển thị <strong className="text-zinc-950 tabular-nums">{filteredMatches.length}</strong> trận Football Social
            </span>
            <span>Ưu tiên hiển thị trận Tìm người gấp lên đầu danh sách</span>
          </div>

          {loadingMatches ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {[1, 2, 3].map((n) => (
                <div key={n} className="bg-white rounded-2xl border border-zinc-200 h-96 animate-pulse" />
              ))}
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-500 mx-auto flex items-center justify-center">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-zinc-950">
                Chưa có trận Football Social nào khớp bộ lọc
              </h3>
              <p className="text-sm text-zinc-500 max-w-md mx-auto">
                Hãy mở rộng bộ lọc hoặc tự tạo một trận Football Social mới để rủ cộng đồng ra sân ngay hôm nay.
              </p>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-4 py-2 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
                >
                  Xóa bộ lọc
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenSocialCreator) {
                      onOpenSocialCreator();
                      return;
                    }
                    if (!user) onRequireAuth();
                    else {
                      resetCreateForm();
                      setActiveTab('create');
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  Tạo trận Social đầu tiên
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredMatches.map((m) => {
                const remaining = Math.max(0, m.maxPlayers - m.registeredCount);
                const pct = Math.min(100, Math.round((m.registeredCount / Math.max(1, m.maxPlayers)) * 100));
                const canJoinNow =
                  !m.registrationClosed &&
                  remaining > 0 &&
                  m.status !== 'completed' &&
                  m.status !== 'cancelled' &&
                  m.status !== 'in_progress' &&
                  nowMs < m.registrationDeadlineMs;

                return (
                  <article
                    key={m.id}
                    className={`bg-white rounded-2xl border overflow-hidden flex flex-col justify-between transition-all hover:shadow-md ${
                      m.urgentMode ? 'border-amber-400 ring-1 ring-amber-400/40' : 'border-zinc-200'
                    }`}
                  >
                    <div>
                      {/* Pitch Cover Image */}
                      <div className="relative h-44 bg-zinc-900 overflow-hidden">
                        <ResilientImage
                          src={m.imageUrl}
                          alt={m.title}
                          title={m.pitchName}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/85 via-zinc-950/20 to-transparent" />
                        <div className="absolute top-3 left-3 flex items-center gap-2">
                          <span className="px-2.5 py-1 rounded-md bg-zinc-950/90 text-white text-[11px] font-black tracking-wide">
                            {fieldTypeLabel(m.fieldType)}
                          </span>
                          {m.urgentMode && (
                            <span className="px-2.5 py-1 rounded-md bg-amber-500 text-zinc-950 text-[11px] font-black uppercase tracking-wide inline-flex items-center gap-1">
                              <Flame className="w-3 h-3" /> Gấp · Thiếu {remaining}
                            </span>
                          )}
                        </div>
                        <div className="absolute top-3 right-3">
                          <span
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-bold ${statusStyleClass(
                              m.status
                            )}`}
                          >
                            {SOCIAL_STATUS_META[m.status]?.label || m.status}
                          </span>
                        </div>
                        <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2 text-white">
                          <div className="min-w-0">
                            <p className="text-[11px] text-zinc-300 font-medium truncate">
                              Chủ trận: {m.organizerName}
                            </p>
                            <h3 className="font-bold text-base leading-snug line-clamp-1">
                              {m.title}
                            </h3>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-lg font-black text-emerald-400 tabular-nums leading-none">
                              {formatVND(m.pricePerPlayer)}
                            </p>
                            <p className="text-[10px] text-zinc-300">/ cầu thủ</p>
                          </div>
                        </div>
                      </div>

                      {/* Structured Match Facts */}
                      <div className="p-4 space-y-3">
                        <div className="space-y-1.5 text-xs text-zinc-600">
                          <div className="flex items-start gap-2">
                            <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span className="line-clamp-2">
                              <strong className="text-zinc-900">{m.pitchName}</strong> — {m.pitchAddress}
                            </span>
                          </div>
                          {m.pitchPhone && (
                            <div className="flex items-center gap-2 text-emerald-800 font-semibold tabular-nums">
                              <PhoneCall className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>SĐT sân: {m.pitchPhone}</span>
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 tabular-nums">
                              <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                              {formatDateDisplay(m.matchDate)} · {m.startTime}–{m.endTime}
                            </span>
                            <span className="text-[11px] font-bold text-zinc-500">
                              {m.skillLevel}
                            </span>
                          </div>
                        </div>

                        {/* Needed Positions */}
                        <div className="flex items-center justify-between text-[11px] text-zinc-500 border-t border-zinc-100 pt-2.5">
                          <span>Vị trí tuyển:</span>
                          <span className="font-semibold text-zinc-800 truncate max-w-[68%] text-right">
                            {m.positionsNeeded.join(', ')}
                          </span>
                        </div>

                        {/* Recruitment Progress Bar */}
                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span className="font-bold text-zinc-900">
                              Đã đăng ký: {m.registeredCount}/{m.maxPlayers}
                            </span>
                            <span
                              className={`font-bold ${
                                remaining === 0 ? 'text-sky-700' : 'text-emerald-700'
                              }`}
                            >
                              {remaining === 0 ? 'Đã đủ chỗ' : `Còn ${remaining} chỗ trống`}
                            </span>
                          </div>
                          <div className="h-2 w-full bg-zinc-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                remaining === 0
                                  ? 'bg-sky-600'
                                  : pct >= 75
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="px-4 pb-4 pt-1">
                      <button
                        type="button"
                        onClick={() => setSelectedMatchId(m.id)}
                        className={`w-full py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors cursor-pointer ${
                          canJoinNow
                            ? 'bg-zinc-950 hover:bg-emerald-700 text-white'
                            : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-900'
                        }`}
                      >
                        {canJoinNow
                          ? 'THAM GIA NGAY'
                          : m.status === 'teams_assigned' || m.status === 'upcoming' || m.status === 'in_progress'
                          ? 'XEM ĐỘI HÌNH ĐỘI A / ĐỘI B'
                          : 'XEM CHI TIẾT TRẬN'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: ORGANIZER DASHBOARD                                          */}
      {/* =================================================================== */}
      {activeTab === 'organizer' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
              <Shield className="w-10 h-10 text-emerald-600 mx-auto" />
              <h2 className="text-lg font-black text-zinc-950">Đăng nhập để truy cập Dashboard Chủ trận</h2>
              <p className="text-sm text-zinc-500 max-w-md mx-auto">
                Quản lý danh sách cầu thủ, chia đội tự động cân bằng Đội A & Đội B, điểm danh và đối soát thu nhập minh bạch.
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
              >
                Đăng nhập ngay
              </button>
            </div>
          ) : !canOrganize ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-8 sm:p-10 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 mx-auto flex items-center justify-center">
                <Shield className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-black text-zinc-950">Trở thành Chủ trận Football Social</h2>
                <p className="text-sm text-zinc-600 max-w-lg mx-auto">
                  Kích hoạt quyền tổ chức trận cộng đồng để tạo trận sân 5/7/11, bật Tìm người gấp, sử dụng hệ thống chia đội cân bằng tự động và quản lý doanh thu minh bạch.
                </p>
              </div>
              <button
                type="button"
                disabled={enablingOrg}
                onClick={() => void handleEnableOrganizer()}
                className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
              >
                {enablingOrg ? 'Đang kích hoạt...' : 'Kích hoạt quyền Chủ trận Social miễn phí'}
              </button>
            </div>
          ) : (
            <>
              {/* 7 KPI Metric Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
                {[
                  { label: 'Tổng trận đã tạo', val: String(orgDashboard?.metrics?.totalCreated ?? 0), tone: 'text-zinc-950' },
                  { label: 'Đang tuyển người', val: String(orgDashboard?.metrics?.recruitingCount ?? 0), tone: 'text-emerald-700' },
                  { label: 'Đủ người / Chia đội', val: String(orgDashboard?.metrics?.fullOrAssignedCount ?? 0), tone: 'text-sky-700' },
                  { label: 'Tổng cầu thủ ĐK', val: String(orgDashboard?.metrics?.totalRegisteredPlayers ?? 0), tone: 'text-zinc-950' },
                  { label: 'Tổng doanh thu', val: formatVND(orgDashboard?.metrics?.totalRevenue ?? 0), tone: 'text-zinc-950' },
                  { label: 'Phí dịch vụ', val: formatVND(orgDashboard?.metrics?.totalPlatformFee ?? 0), tone: 'text-amber-700' },
                  { label: 'Thu nhập thực nhận', val: formatVND(orgDashboard?.metrics?.totalNetIncome ?? 0), tone: 'text-emerald-700' },
                ].map((kpi) => (
                  <div key={kpi.label} className="bg-white rounded-xl border border-zinc-200 p-3.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 truncate">
                      {kpi.label}
                    </p>
                    <p className={`text-lg font-black tabular-nums mt-1 ${kpi.tone}`}>{kpi.val}</p>
                  </div>
                ))}
              </div>

              {loadingOrg ? (
                <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center text-sm text-zinc-500">
                  Đang tải dữ liệu Dashboard Chủ trận...
                </div>
              ) : !orgDashboard?.matches || orgDashboard.matches.length === 0 ? (
                <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
                  <h3 className="text-base font-bold text-zinc-950">Bạn chưa tổ chức trận Football Social nào</h3>
                  <p className="text-sm text-zinc-500">
                    Tạo trận đầu tiên để bắt đầu tuyển cầu thủ và trải nghiệm hệ thống chia đội cân bằng tự động.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      resetCreateForm();
                      setActiveTab('create');
                    }}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
                  >
                    Tạo trận Social ngay
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left: Organizer Match List */}
                  <div className="lg:col-span-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-black uppercase tracking-wider text-zinc-500">
                        Danh sách trận của bạn ({orgDashboard.matches.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          resetCreateForm();
                          setActiveTab('create');
                        }}
                        className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        + Tạo trận mới
                      </button>
                    </div>
                    <div className="space-y-2.5">
                      {orgDashboard.matches.map((m) => {
                        const selected = managingMatchId === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setManagingMatchId(m.id)}
                            className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                              selected
                                ? 'bg-zinc-950 text-white border-zinc-950 shadow-sm'
                                : 'bg-white text-zinc-900 border-zinc-200 hover:border-zinc-400'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold uppercase tracking-wider opacity-75">
                                {fieldTypeLabel(m.fieldType)} · {formatDateDisplay(m.matchDate)}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                  selected
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : statusStyleClass(m.status)
                                }`}
                              >
                                {SOCIAL_STATUS_META[m.status]?.shortLabel || m.status}
                              </span>
                            </div>
                            <p className="font-bold text-sm mt-1 line-clamp-1">{m.title}</p>
                            <div className="mt-2 flex items-center justify-between text-xs tabular-nums">
                              <span className={selected ? 'text-zinc-300' : 'text-zinc-500'}>
                                {m.registeredCount}/{m.maxPlayers} cầu thủ
                              </span>
                              <span className={selected ? 'text-emerald-400 font-bold' : 'text-emerald-700 font-bold'}>
                                {formatVND(m.estimatedRevenue)}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right: Selected Match Management Console */}
                  <div className="lg:col-span-8">
                    {loadingManaged || !managedDetail ? (
                      <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center text-sm text-zinc-500">
                        Đang tải bảng điều khiển trận đấu...
                      </div>
                    ) : (
                      <div className="space-y-5">
                        {/* Match Control Header */}
                        <div className="bg-white rounded-2xl border border-zinc-200 p-5 space-y-4">
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`px-2.5 py-0.5 rounded border text-xs font-bold ${statusStyleClass(
                                    managedDetail.match.status
                                  )}`}
                                >
                                  {SOCIAL_STATUS_META[managedDetail.match.status]?.label}
                                </span>
                                {managedDetail.match.urgentMode && (
                                  <span className="px-2.5 py-0.5 rounded bg-amber-100 text-amber-900 text-xs font-black inline-flex items-center gap-1">
                                    <Flame className="w-3 h-3" /> Đang bật Tìm người gấp
                                  </span>
                                )}
                                {managedDetail.match.registrationClosed && (
                                  <span className="px-2.5 py-0.5 rounded bg-zinc-100 text-zinc-700 text-xs font-bold inline-flex items-center gap-1">
                                    <Lock className="w-3 h-3" /> Đã đóng đăng ký
                                  </span>
                                )}
                              </div>
                              <h2 className="text-lg font-black text-zinc-950 mt-2">
                                {managedDetail.match.title}
                              </h2>
                              <p className="text-xs text-zinc-500 mt-0.5">
                                {managedDetail.match.pitchName} · {formatDateDisplay(managedDetail.match.matchDate)}{' '}
                                ({managedDetail.match.startTime}–{managedDetail.match.endTime}) ·{' '}
                                <strong className="text-zinc-800 tabular-nums">
                                  {managedDetail.match.registeredCount}/{managedDetail.match.maxPlayers} cầu thủ
                                </strong>
                              </p>
                            </div>
                          </div>

                          {/* Action Toolbar */}
                          {managedDetail.match.status !== 'completed' &&
                            managedDetail.match.status !== 'cancelled' && (
                              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100">
                                <button
                                  type="button"
                                  onClick={() => startEditMatch(managedDetail.match)}
                                  className="px-3 py-2 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" /> Chỉnh sửa
                                </button>

                                {managedDetail.match.registeredCount < managedDetail.match.maxPlayers && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleOrganizerPatch(
                                        managedDetail.match.id,
                                        { urgentMode: !managedDetail.match.urgentMode },
                                        managedDetail.match.urgentMode
                                          ? 'Đã tắt chế độ Tìm người gấp.'
                                          : 'Đã bật chế độ Tìm người gấp & đẩy trận lên đầu danh sách!'
                                      )
                                    }
                                    className={`px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                                      managedDetail.match.urgentMode
                                        ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                                        : 'bg-zinc-950 text-white hover:bg-zinc-800'
                                    }`}
                                  >
                                    <Flame className="w-3.5 h-3.5" />
                                    {managedDetail.match.urgentMode ? 'Tắt Tìm gấp' : 'Bật Tìm người gấp'}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleOrganizerPatch(
                                      managedDetail.match.id,
                                      { registrationClosed: !managedDetail.match.registrationClosed },
                                      managedDetail.match.registrationClosed
                                        ? 'Đã mở lại đăng ký.'
                                        : 'Đã đóng đăng ký trận đấu.'
                                    )
                                  }
                                  className="px-3 py-2 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  {managedDetail.match.registrationClosed ? (
                                    <>
                                      <Unlock className="w-3.5 h-3.5" /> Mở đăng ký
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="w-3.5 h-3.5" /> Đóng đăng ký
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleOrganizerPatch(
                                      managedDetail.match.id,
                                      {
                                        status:
                                          managedDetail.match.status === 'upcoming'
                                            ? 'in_progress'
                                            : 'upcoming',
                                      },
                                      managedDetail.match.status === 'upcoming'
                                        ? 'Đã chuyển trạng thái sang Đang diễn ra.'
                                        : 'Đã chuyển trạng thái sang Đang chờ thi đấu.'
                                    )
                                  }
                                  className="px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-xs font-bold text-sky-800 cursor-pointer"
                                >
                                  {managedDetail.match.status === 'upcoming'
                                    ? 'Bắt đầu trận (Đang diễn ra)'
                                    : 'Đánh dấu Chờ thi đấu'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setCancelModalOpen(true)}
                                  className="ml-auto px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <XCircle className="w-3.5 h-3.5" /> Hủy trận & Hoàn 100%
                                </button>
                              </div>
                            )}

                          {/* Inline Cancel Confirmation */}
                          {cancelModalOpen && (
                            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-3">
                              <div className="flex items-start gap-2.5 text-rose-900">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                <div className="text-xs space-y-1">
                                  <p className="font-bold">Xác nhận hủy trận Football Social?</p>
                                  <p>
                                    Hệ thống sẽ tự động hoàn 100% phí về ví cho tất cả cầu thủ đã thanh toán và gửi thông báo hủy trận.
                                  </p>
                                </div>
                              </div>
                              <input
                                type="text"
                                value={cancelReason}
                                onChange={(e) => setCancelReason(e.target.value)}
                                placeholder="Lý do hủy trận gửi đến cầu thủ..."
                                className="w-full px-3 py-2 rounded-lg border border-rose-200 bg-white text-xs"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setCancelModalOpen(false)}
                                  className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs font-bold text-zinc-700 cursor-pointer"
                                >
                                  Đóng
                                </button>
                                <button
                                  type="button"
                                  disabled={cancellingMatch}
                                  onClick={() => void handleCancelMatch(managedDetail.match.id)}
                                  className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                                >
                                  {cancellingMatch ? 'Đang hoàn tiền...' : 'Xác nhận hủy & Hoàn 100%'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* AUTO TEAM SPLIT & MANUAL LINEUP EDITOR */}
                        <div className="bg-white rounded-2xl border border-zinc-200 p-5 space-y-4">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-black text-zinc-950 uppercase tracking-wide">
                                Chia đội cân bằng · Đội A vs Đội B
                              </h3>
                              <p className="text-xs text-zinc-500">
                                Tự động cân bằng quân số, trình độ, vị trí & ưu tiên mỗi đội ít nhất 1 Thủ môn. Chủ trận có thể đổi đội thủ công bên dưới.
                              </p>
                            </div>
                            {managedDetail.match.status !== 'completed' &&
                              managedDetail.match.status !== 'cancelled' && (
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    disabled={splittingTeams}
                                    onClick={() => void handleAutoSplit(managedDetail.match.id)}
                                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <Shuffle className="w-3.5 h-3.5" />
                                    {splittingTeams ? 'Đang chia...' : 'Chia đội tự động'}
                                  </button>
                                  {teamEditDirty && (
                                    <button
                                      type="button"
                                      disabled={savingTeams}
                                      onClick={() => void handleSaveManualTeams(managedDetail.match.id)}
                                      className="px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                                    >
                                      {savingTeams ? 'Đang lưu...' : 'Lưu điều chỉnh'}
                                    </button>
                                  )}
                                </div>
                              )}
                          </div>

                          {(() => {
                            const confirmedRegs = (managedDetail.registrations || []).filter(
                              (r) => r.registrationStatus === 'confirmed' && r.paymentStatus === 'paid'
                            );
                            if (confirmedRegs.length === 0) {
                              return (
                                <p className="text-xs text-zinc-500 bg-zinc-50 rounded-xl p-4 text-center">
                                  Chưa có cầu thủ nào thanh toán giữ chỗ cho trận này.
                                </p>
                              );
                            }

                            const listA = confirmedRegs.filter((r) => (draftTeamAssignments[r.playerUid] || 'A') === 'A');
                            const listB = confirmedRegs.filter((r) => draftTeamAssignments[r.playerUid] === 'B');

                            return (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {(['A', 'B'] as const).map((side) => {
                                  const roster = side === 'A' ? listA : listB;
                                  const teamSummary = managedDetail.teams.find((t) => t.side === side);
                                  const hasGK = roster.some((p) => p.position === 'Thủ môn');
                                  return (
                                    <div
                                      key={side}
                                      className={`rounded-xl border p-3.5 space-y-2.5 ${
                                        side === 'A'
                                          ? 'bg-zinc-950 text-white border-zinc-800'
                                          : 'bg-zinc-50 text-zinc-950 border-zinc-200'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between pb-2 border-b border-current/10">
                                        <div>
                                          <h4 className="font-black text-sm">
                                            {side === 'A' ? 'ĐỘI A · Áo Đen / Xanh lá' : 'ĐỘI B · Áo Trắng'}
                                          </h4>
                                          <p className="text-[11px] opacity-75 tabular-nums">
                                            {roster.length} cầu thủ
                                            {teamSummary ? ` · Trình độ TB: ${teamSummary.avgSkillScore.toFixed(2)}/4` : ''}
                                          </p>
                                        </div>
                                        <span
                                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                            hasGK
                                              ? 'bg-emerald-500/20 text-emerald-400'
                                              : 'bg-amber-500/20 text-amber-500'
                                          }`}
                                        >
                                          {hasGK ? 'Có Thủ môn' : 'Chưa có GK'}
                                        </span>
                                      </div>

                                      <div className="space-y-1.5">
                                        {roster.map((p) => (
                                          <div
                                            key={p.playerUid}
                                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs ${
                                              side === 'A' ? 'bg-zinc-900' : 'bg-white border border-zinc-200'
                                            }`}
                                          >
                                            <div className="min-w-0">
                                              <p className="font-bold truncate">{p.playerName}</p>
                                              <p className="text-[11px] opacity-75">
                                                {p.position} · {p.skillLevel}
                                              </p>
                                            </div>
                                            {managedDetail.match.status !== 'completed' &&
                                              managedDetail.match.status !== 'cancelled' && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setDraftTeamAssignments((prev) => ({
                                                      ...prev,
                                                      [p.playerUid]: side === 'A' ? 'B' : 'A',
                                                    }));
                                                    setTeamEditDirty(true);
                                                  }}
                                                  title={`Chuyển sang Đội ${side === 'A' ? 'B' : 'A'}`}
                                                  className={`px-2 py-1 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                                                    side === 'A'
                                                      ? 'bg-zinc-800 hover:bg-emerald-600 text-zinc-200'
                                                      : 'bg-zinc-100 hover:bg-zinc-950 hover:text-white text-zinc-700'
                                                  }`}
                                                >
                                                  <ArrowLeftRight className="w-3 h-3" />
                                                  <span>Đội {side === 'A' ? 'B' : 'A'}</span>
                                                </button>
                                              )}
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>

                        {/* REGISTERED PLAYERS, ATTENDANCE & COMPLETION SETTLEMENT */}
                        <div className="bg-white rounded-2xl border border-zinc-200 p-5 space-y-4">
                          <h3 className="text-sm font-black text-zinc-950 uppercase tracking-wide">
                            Danh sách đăng ký, Điểm danh & Đối soát hoàn thành
                          </h3>

                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="border-b border-zinc-200 text-zinc-500 uppercase text-[11px]">
                                  <th className="py-2 pr-3">Cầu thủ</th>
                                  <th className="py-2 pr-3">Vị trí / Trình độ</th>
                                  <th className="py-2 pr-3">Thanh toán</th>
                                  <th className="py-2 pr-3">Đội</th>
                                  <th className="py-2 text-right">Điểm danh</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100">
                                {(managedDetail.registrations || []).map((reg) => {
                                  const isActivePaid =
                                    reg.registrationStatus === 'confirmed' && reg.paymentStatus === 'paid';
                                  return (
                                    <tr key={reg.id}>
                                      <td className="py-2.5 pr-3 font-bold text-zinc-900">
                                        {reg.playerName}
                                      </td>
                                      <td className="py-2.5 pr-3 text-zinc-600">
                                        {reg.position} · {reg.skillLevel}
                                      </td>
                                      <td className="py-2.5 pr-3 tabular-nums">
                                        <span className="font-bold text-zinc-900">
                                          {formatVND(reg.amountPaid)}
                                        </span>{' '}
                                        <span
                                          className={`text-[10px] font-bold ${
                                            reg.paymentStatus === 'refunded'
                                              ? 'text-rose-600'
                                              : 'text-emerald-700'
                                          }`}
                                        >
                                          ({reg.paymentStatus === 'refunded' ? 'Đã hoàn' : 'Đã thanh toán'})
                                        </span>
                                      </td>
                                      <td className="py-2.5 pr-3 font-bold text-zinc-700">
                                        {reg.assignedTeam ? `Đội ${reg.assignedTeam}` : '—'}
                                      </td>
                                      <td className="py-2.5 text-right">
                                        {isActivePaid ? (
                                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-zinc-800">
                                            <input
                                              type="checkbox"
                                              disabled={managedDetail.match.status === 'completed'}
                                              checked={Boolean(attendanceMap[reg.playerUid])}
                                              onChange={(e) =>
                                                setAttendanceMap((prev) => ({
                                                  ...prev,
                                                  [reg.playerUid]: e.target.checked,
                                                }))
                                              }
                                              className="rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500"
                                            />
                                            <span>Có mặt</span>
                                          </label>
                                        ) : (
                                          <span className="text-zinc-400">Đã rút / hủy</span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          {/* Transparent Fee Breakdown & Confirm Complete */}
                          {managedDetail.financialPreview && (
                            <div className="bg-zinc-50 rounded-xl border border-zinc-200 p-4 space-y-3">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <span className="text-xs font-black uppercase tracking-wider text-zinc-700">
                                  Minh bạch tài chính & Phí nền tảng ({settings.platformFeePercent}% lợi nhuận)
                                </span>
                                {managedDetail.match.status !== 'completed' &&
                                  managedDetail.match.status !== 'cancelled' && (
                                    <div className="flex items-center gap-2 text-xs">
                                      <label className="text-zinc-600 font-semibold">Tiền sân thực tế:</label>
                                      <input
                                        type="number"
                                        min={0}
                                        step={10000}
                                        value={completePitchCost}
                                        onChange={(e) => setCompletePitchCost(e.target.value)}
                                        className="w-32 px-2.5 py-1 rounded-lg border border-zinc-300 bg-white font-bold tabular-nums text-right"
                                      />
                                    </div>
                                  )}
                              </div>

                              {(() => {
                                const liveBreakdown = calculateMatchFeeBreakdown({
                                  totalCollected: managedDetail.financialPreview!.totalCollected,
                                  pitchRentalFee:
                                    managedDetail.match.status === 'completed'
                                      ? managedDetail.match.pitchRentalCost
                                      : Math.max(0, Number(completePitchCost) || 0),
                                  platformFeeRate: settings.platformFeePercent,
                                });
                                return (
                                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs tabular-nums">
                                    <div>
                                      <p className="text-zinc-500">Tổng cầu thủ đóng</p>
                                      <p className="font-black text-zinc-950">{formatVND(liveBreakdown.totalCollected)}</p>
                                    </div>
                                    <div>
                                      <p className="text-zinc-500">Chi phí thuê sân</p>
                                      <p className="font-bold text-zinc-800">{formatVND(liveBreakdown.pitchRentalFee)}</p>
                                    </div>
                                    <div>
                                      <p className="text-zinc-500">Lợi nhuận chủ trận</p>
                                      <p className="font-bold text-zinc-900">{formatVND(liveBreakdown.teamProfit)}</p>
                                    </div>
                                    <div>
                                      <p className="text-zinc-500">Phí website ({liveBreakdown.platformFeeRate}%)</p>
                                      <p className="font-bold text-amber-700">{formatVND(liveBreakdown.platformFee)}</p>
                                    </div>
                                    <div>
                                      <p className="text-zinc-500">Giải ngân về ví</p>
                                      <p className="font-black text-emerald-700">{formatVND(liveBreakdown.ownerWalletPayout)}</p>
                                    </div>
                                  </div>
                                );
                              })()}

                              {managedDetail.match.status !== 'completed' &&
                                managedDetail.match.status !== 'cancelled' && (
                                  <div className="pt-2 flex justify-end">
                                    <button
                                      type="button"
                                      disabled={completingMatch}
                                      onClick={() => void handleCompleteMatch(managedDetail.match.id)}
                                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer"
                                    >
                                      <CheckCircle2 className="w-4 h-4" />
                                      {completingMatch
                                        ? 'Đang đối soát...'
                                        : 'Xác nhận hoàn thành · Cộng +10 điểm & Giải ngân'}
                                    </button>
                                  </div>
                                )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: CREATE / EDIT SOCIAL MATCH (ALL 13 FIELDS)                   */}
      {/* =================================================================== */}
      {activeTab === 'create' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
              <h2 className="text-lg font-black text-zinc-950">Đăng nhập để tạo trận Football Social</h2>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-5 py-2.5 rounded-xl bg-zinc-950 text-white text-sm font-bold cursor-pointer"
              >
                Đăng nhập ngay
              </button>
            </div>
          ) : !canOrganize ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-4">
              <h2 className="text-lg font-black text-zinc-950">Kích hoạt quyền Chủ trận Social trước khi tạo trận</h2>
              <p className="text-sm text-zinc-500 max-w-md mx-auto">
                Quyền Chủ trận Social hoàn toàn miễn phí và cho phép bạn đăng trận cộng đồng, chia đội tự động & quản lý cầu thủ.
              </p>
              <button
                type="button"
                disabled={enablingOrg}
                onClick={() => void handleEnableOrganizer()}
                className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
              >
                {enablingOrg ? 'Đang kích hoạt...' : 'Kích hoạt ngay'}
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmitMatchForm} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 bg-white rounded-2xl border border-zinc-200 p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
                  <div>
                    <h2 className="text-lg font-black text-zinc-950">
                      {editingMatchId ? 'Chỉnh sửa trận Football Social' : 'Tạo trận Football Social mới'}
                    </h2>
                    <p className="text-xs text-zinc-500">
                      Điền đủ thông tin để cầu thủ tự do đăng ký cá nhân, thanh toán giữ chỗ và tự động chia đội.
                    </p>
                  </div>
                  {editingMatchId && (
                    <button
                      type="button"
                      onClick={resetCreateForm}
                      className="text-xs font-bold text-zinc-500 hover:text-zinc-900 cursor-pointer"
                    >
                      Hủy chỉnh sửa
                    </button>
                  )}
                </div>

                {/* 1. Tên trận đấu */}
                <div>
                  <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                    1. Tên trận đấu *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={140}
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="VD: Football Social Sân 7 Chảo Lửa · Tối Thứ 5 vui vẻ"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-emerald-600"
                  />
                </div>

                {/* 2. Hình ảnh trận đấu */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-zinc-800">
                    2. Hình ảnh sân bóng / trận đấu
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {PITCH_PRESET_OPTIONS.map((opt) => (
                      <button
                        key={opt.url}
                        type="button"
                        onClick={() => setFormImageUrl(opt.url)}
                        className={`relative h-20 rounded-xl overflow-hidden border-2 transition-all cursor-pointer ${
                          formImageUrl === opt.url ? 'border-emerald-600 ring-2 ring-emerald-500/30' : 'border-zinc-200'
                        }`}
                      >
                        <ResilientImage src={opt.url} alt={opt.label} className="w-full h-full object-cover" />
                        <span className="absolute inset-x-0 bottom-0 bg-zinc-950/75 text-[10px] text-white px-1.5 py-0.5 truncate">
                          {opt.label}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition-colors shrink-0">
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {uploadingCover ? `Đang tải (${coverUploadPct}%)` : 'Tải ảnh từ thiết bị'}
                      </span>
                      <input
                        type="file"
                        accept={ALLOWED_IMAGE_ACCEPT}
                        disabled={uploadingCover}
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          if (!user) {
                            onRequireAuth();
                            return;
                          }
                          try {
                            validateImageFile(f);
                            setUploadingCover(true);
                            setCoverUploadPct(5);
                            const uploaded = await uploadImageWithProgress({
                              folder: 'pitches',
                              file: f,
                              onProgress: (pct) => setCoverUploadPct(pct),
                            });
                            setFormImageUrl(uploaded.url);
                            onNotify('Đã tải ảnh sân bóng lên hệ thống lưu trữ!', 'success');
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : 'Không thể tải ảnh sân bóng.',
                              'error'
                            );
                          } finally {
                            setUploadingCover(false);
                            setCoverUploadPct(0);
                          }
                        }}
                      />
                    </label>
                    <input
                      type="text"
                      value={formImageUrl}
                      onChange={(e) => setFormImageUrl(e.target.value)}
                      placeholder="Hoặc dán đường dẫn ảnh HTTPS..."
                      className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl border border-zinc-200 text-xs text-zinc-700"
                    />
                  </div>
                </div>

                {/* Quy định người đặt sân & thời gian đặt sân trước */}
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <PhoneCall className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs text-amber-950">
                      <p className="font-extrabold">
                        Người tạo tìm trận là người chịu trách nhiệm đặt sân &amp; bắt buộc điền SĐT sân
                      </p>
                      <p className="text-amber-900 leading-relaxed">
                        Bạn (người tạo trận) sẽ trực tiếp liên hệ sân bóng để đặt sân và phải nhập đúng
                        số điện thoại sân bóng khi tạo trận.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    {ALL_BOOKING_LEAD_RULES.map((rule) => {
                      const isActive = rule.fieldType === formFieldType;
                      return (
                        <div
                          key={rule.fieldType}
                          className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                            isActive
                              ? 'bg-emerald-700 text-white border-emerald-700 font-bold'
                              : 'bg-white text-zinc-700 border-amber-200 font-semibold'
                          }`}
                        >
                          <span>{rule.fieldLabel}</span>
                          <span className="tabular-nums">Đặt trước ≥ {rule.leadLabel}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Địa điểm & sân bóng */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      3a. Tên sân bóng *
                    </label>
                    <input
                      type="text"
                      required
                      value={formPitchName}
                      onChange={(e) => setFormPitchName(e.target.value)}
                      placeholder="VD: Sân bóng Chảo Lửa"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      3b. Khu vực *
                    </label>
                    <select
                      value={formArea}
                      onChange={(e) => setFormArea(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"
                    >
                      {AREAS_LIST.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      3c. Địa chỉ cụ thể *
                    </label>
                    <input
                      type="text"
                      required
                      value={formPitchAddress}
                      onChange={(e) => setFormPitchAddress(e.target.value)}
                      placeholder="VD: 30 Phan Thúc Duyện, Phường 4, Quận Tân Bình, TP.HCM"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      3d. Số điện thoại sân bóng * <span className="text-red-600">(Bắt buộc)</span>
                    </label>
                    <div className="relative">
                      <PhoneCall className="w-4 h-4 text-emerald-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="tel"
                        required
                        value={formPitchPhone}
                        onChange={(e) => setFormPitchPhone(e.target.value)}
                        maxLength={24}
                        placeholder="VD: 0901234567 hoặc 02838123456"
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* 4 & 5. Ngày thi đấu + Giờ bắt đầu & kết thúc */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      4. Ngày thi đấu *
                    </label>
                    <input
                      type="date"
                      required
                      min={
                        !editingMatchId
                          ? validateMatchBookingLeadTime(formFieldType, formMatchDate, formStartTime, nowMs)
                              .earliestDateIso
                          : undefined
                      }
                      value={formMatchDate}
                      onChange={(e) => {
                        setFormMatchDate(e.target.value);
                        setFormDeadline(getDefaultDeadlineIso(e.target.value, formStartTime));
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      5a. Giờ bắt đầu *
                    </label>
                    <input
                      type="time"
                      required
                      value={formStartTime}
                      onChange={(e) => {
                        setFormStartTime(e.target.value);
                        setFormDeadline(getDefaultDeadlineIso(formMatchDate, e.target.value));
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      5b. Giờ kết thúc *
                    </label>
                    <input
                      type="time"
                      required
                      value={formEndTime}
                      onChange={(e) => setFormEndTime(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                </div>

                {!editingMatchId && (() => {
                  const leadCheck = validateMatchBookingLeadTime(
                    formFieldType,
                    formMatchDate,
                    formStartTime,
                    nowMs
                  );
                  const rule = getBookingLeadTimeRule(formFieldType);
                  return (
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                        leadCheck.valid
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        {leadCheck.valid ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <span className="leading-relaxed">
                          {leadCheck.valid ? (
                            <>
                              <strong>Đạt quy định đặt sân:</strong> {rule.shortRule} (sớm nhất từ{' '}
                              <strong className="tabular-nums">{leadCheck.earliestDateTimeLabel}</strong>).
                            </>
                          ) : (
                            <strong>{leadCheck.error}</strong>
                          )}
                        </span>
                      </div>
                      {!leadCheck.valid && (
                        <button
                          type="button"
                          onClick={() => {
                            const suggested = getSuggestedMatchSchedule(formFieldType);
                            setFormMatchDate(suggested.matchDate);
                            setFormStartTime(suggested.startTime);
                            setFormEndTime(suggested.endTime);
                            setFormDeadline(
                              getDefaultDeadlineIso(suggested.matchDate, suggested.startTime)
                            );
                          }}
                          className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-lg shrink-0 cursor-pointer"
                        >
                          Chọn giờ hợp lệ sớm nhất
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* 6, 7, 8, 9. Loại sân, Tổng số cầu thủ, Giá/người, Trình độ */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      6. Loại sân *
                    </label>
                    <select
                      value={formFieldType}
                      onChange={(e) => {
                        const ft = e.target.value as FieldType;
                        setFormFieldType(ft);
                        setFormMaxPlayers(SOCIAL_FIELD_DEFAULT_PLAYERS[ft]);
                        if (!editingMatchId) {
                          const check = validateMatchBookingLeadTime(ft, formMatchDate, formStartTime);
                          if (!check.valid) {
                            const suggested = getSuggestedMatchSchedule(ft);
                            setFormMatchDate(suggested.matchDate);
                            setFormStartTime(suggested.startTime);
                            setFormEndTime(suggested.endTime);
                            setFormDeadline(
                              getDefaultDeadlineIso(suggested.matchDate, suggested.startTime)
                            );
                          }
                        }
                      }}
                      className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"
                    >
                      <option value="5v5">Sân 5 (10 cầu thủ · đặt trước ≥ 8 tiếng)</option>
                      <option value="7v7">Sân 7 (14 cầu thủ · đặt trước ≥ 2 ngày)</option>
                      <option value="11v11">Sân 11 (22 cầu thủ · đặt trước ≥ 5 ngày)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      7. Tổng cầu thủ (2 đội) *
                    </label>
                    <input
                      type="number"
                      min={4}
                      max={30}
                      required
                      value={formMaxPlayers}
                      onChange={(e) => setFormMaxPlayers(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      8. Giá tiền / người (VNĐ) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={5000}
                      required
                      value={formPricePerPlayer}
                      onChange={(e) => setFormPricePerPlayer(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      9. Trình độ *
                    </label>
                    <select
                      value={formSkillLevel}
                      onChange={(e) => setFormSkillLevel(e.target.value as SocialSkillLevel)}
                      className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"
                    >
                      {SOCIAL_SKILL_LEVELS.map((sk) => (
                        <option key={sk} value={sk}>
                          {sk}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Chi phí thuê sân dự kiến + Thời hạn đăng ký */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      Chi phí thuê sân dự kiến (VNĐ · dùng để tính phí 5% trên lợi nhuận)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={10000}
                      value={formPitchRentalCost}
                      onChange={(e) => setFormPitchRentalCost(Number(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      12. Thời hạn đăng ký *
                    </label>
                    <input
                      type="datetime-local"
                      required
                      value={formDeadline}
                      onChange={(e) => setFormDeadline(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                </div>

                {/* 10. Vị trí cần tuyển */}
                <div>
                  <label className="block text-xs font-bold text-zinc-800 mb-2">
                    10. Vị trí cần tuyển *
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {SOCIAL_POSITIONS.map((pos) => {
                      const active = formPositionsNeeded.includes(pos);
                      return (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => toggleFormPosition(pos)}
                          className={`px-3 py-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            active
                              ? 'bg-zinc-950 text-white border-zinc-950'
                              : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                          }`}
                        >
                          {active && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                          <span>{pos}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 11. Mô tả trận đấu */}
                <div>
                  <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                    11. Mô tả trận đấu
                  </label>
                  <textarea
                    rows={3}
                    maxLength={1500}
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    placeholder="Nước suối, áo tập chia 2 đội, lưu ý giày đinh TF, văn hóa đá đẹp không vào bóng nguy hiểm..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                  />
                </div>

                {/* 13. Chính sách hủy và hoàn tiền */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      13a. Hoàn 100% trước trận (giờ)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={168}
                      value={formFreeRefundHours}
                      onChange={(e) => setFormFreeRefundHours(Number(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-zinc-800 mb-1.5">
                      13b. Nội dung chính sách hủy & hoàn tiền *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={600}
                      value={formCancellationPolicy}
                      onChange={(e) => setFormCancellationPolicy(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                </div>

                {/* Urgent toggle */}
                <label className="flex items-center gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formUrgentMode}
                    onChange={(e) => setFormUrgentMode(e.target.checked)}
                    className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                  />
                  <div className="text-xs">
                    <span className="font-black text-amber-950">Bật chế độ TÌM NGƯỜI GẤP ngay khi đăng</span>
                    <p className="text-amber-800">
                      Trận sẽ được ghim nổi bật ở đầu trang Football Social cho đến khi đủ người hoặc hết hạn.
                    </p>
                  </div>
                </label>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      resetCreateForm();
                      setActiveTab(mode === 'organizer' ? 'organizer' : 'discover');
                    }}
                    className="px-4 py-2.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={submittingMatch}
                    className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-black cursor-pointer"
                  >
                    {submittingMatch
                      ? 'Đang lưu...'
                      : editingMatchId
                      ? 'Lưu thay đổi trận Social'
                      : 'Đăng công khai trận Football Social'}
                  </button>
                </div>
              </div>

              {/* Sticky Preview Sidebar */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-zinc-950 text-white rounded-2xl border border-zinc-800 p-5 space-y-4 sticky top-20">
                  <p className="text-[11px] font-black uppercase tracking-widest text-emerald-400">
                    Dự toán minh bạch khi đủ {formMaxPlayers} cầu thủ
                  </p>
                  <div className="space-y-2.5 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Chia đội tự động</span>
                      <span className="font-bold text-white">
                        Đội A ({Math.ceil(formMaxPlayers / 2)}) vs Đội B ({Math.floor(formMaxPlayers / 2)})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Tổng tiền người chơi đóng</span>
                      <span className="font-bold text-white">{formatVND(formFeePreview.totalCollected)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Chi phí thuê sân</span>
                      <span className="font-bold text-zinc-300">{formatVND(formFeePreview.pitchRentalFee)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Lợi nhuận dự kiến</span>
                      <span className="font-bold text-white">{formatVND(formFeePreview.teamProfit)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Phí website ({formFeePreview.platformFeeRate}%)</span>
                      <span className="font-bold text-amber-400">{formatVND(formFeePreview.platformFee)}</span>
                    </div>
                    <div className="pt-2.5 border-t border-zinc-800 flex justify-between text-sm">
                      <span className="font-bold text-zinc-300">Chủ trận thực nhận</span>
                      <span className="font-black text-emerald-400">{formatVND(formFeePreview.ownerReceives)}</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Phí dịch vụ chỉ áp dụng sau khi trận đấu hoàn thành và chỉ tính trên lợi nhuận dương sau khi trừ tiền sân.
                  </p>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: PLAYER SOCIAL PROFILE, POINTS, HISTORY & NOTIFICATIONS       */}
      {/* =================================================================== */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
              <Award className="w-10 h-10 text-emerald-600 mx-auto" />
              <h2 className="text-lg font-black text-zinc-950">Đăng nhập để xem Điểm & Hồ sơ Football Social</h2>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-5 py-2.5 rounded-xl bg-zinc-950 text-white text-sm font-bold cursor-pointer"
              >
                Đăng nhập ngay
              </button>
            </div>
          ) : loadingProfile && !socialProfile ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center text-sm text-zinc-500">
              Đang tải hồ sơ Football Social...
            </div>
          ) : (
            <>
              {/* Social Points Hero Card */}
              <div className="bg-zinc-950 text-white rounded-2xl border border-zinc-800 p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="space-y-1">
                  <p className="text-xs font-bold uppercase tracking-widest text-emerald-400">
                    {socialProfile?.points?.rankTier || 'Tân binh Social'}
                  </p>
                  <h2 className="text-2xl font-black">
                    {socialProfile?.points?.displayName || profile?.displayName || 'Cầu thủ Social'}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Hoàn thành mỗi trận Football Social có điểm danh để tích lũy +10 điểm Social & nâng hạng cộng đồng.
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Điểm Social', val: String(socialProfile?.points?.totalPoints ?? 0), color: 'text-emerald-400' },
                    { label: 'Trận hoàn thành', val: String(socialProfile?.points?.completedMatches ?? 0), color: 'text-white' },
                    { label: 'Trận đã tổ chức', val: String(socialProfile?.points?.organizedMatches ?? 0), color: 'text-white' },
                    { label: 'Đánh giá đã gửi', val: String(socialProfile?.points?.reviewsSubmitted ?? 0), color: 'text-amber-400' },
                  ].map((s) => (
                    <div key={s.label} className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-center">
                      <p className={`text-xl font-black tabular-nums ${s.color}`}>{s.val}</p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">{s.label}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Joined Social Matches */}
                <div className="lg:col-span-7 bg-white rounded-2xl border border-zinc-200 p-5 space-y-4">
                  <h3 className="text-sm font-black text-zinc-950 uppercase tracking-wide">
                    Lịch sử tham gia Football Social ({socialProfile?.registrations?.length || 0})
                  </h3>
                  {!socialProfile?.registrations || socialProfile.registrations.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-6 text-center">
                      Bạn chưa đăng ký trận Football Social nào.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {socialProfile.registrations.map((reg) => (
                        <div
                          key={reg.id}
                          className="p-3.5 rounded-xl border border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-zinc-950">
                                {reg.match?.title || reg.matchTitle || 'Trận Football Social'}
                              </span>
                              {reg.assignedTeam && (
                                <span className="px-2 py-0.5 rounded bg-zinc-950 text-emerald-400 text-[10px] font-black">
                                  ĐỘI {reg.assignedTeam}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-500">
                              {reg.match
                                ? `${reg.match.pitchName} · ${formatDateDisplay(reg.match.matchDate)} (${reg.match.startTime})`
                                : ''}{' '}
                              · Vị trí: <strong className="text-zinc-800">{reg.position}</strong> ·{' '}
                              <span className="tabular-nums font-semibold">{formatVND(reg.amountPaid)}</span>
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                reg.registrationStatus === 'confirmed'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {reg.registrationStatus === 'confirmed'
                                ? 'Đã xác nhận'
                                : reg.registrationStatus === 'cancelled_by_organizer'
                                ? 'Trận đã hủy'
                                : 'Đã rút'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedMatchId(reg.matchId)}
                              className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                            >
                              Chi tiết
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Notifications & Payment Ledger */}
                <div className="lg:col-span-5 space-y-5">
                  <div className="bg-white rounded-2xl border border-zinc-200 p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-black text-zinc-950 uppercase tracking-wide inline-flex items-center gap-1.5">
                        <Bell className="w-4 h-4 text-emerald-600" /> Thông báo Social
                      </h3>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkNotificationsRead()}
                          className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Đánh dấu đã đọc ({unreadCount})
                        </button>
                      )}
                    </div>
                    {!socialProfile?.notifications || socialProfile.notifications.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4 text-center">Chưa có thông báo nào.</p>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {socialProfile.notifications.map((n) => (
                          <div
                            key={n.id}
                            onClick={() => {
                              if (n.matchId) setSelectedMatchId(n.matchId);
                            }}
                            className={`p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                              n.read
                                ? 'bg-white border-zinc-100 text-zinc-600'
                                : 'bg-emerald-50/70 border-emerald-200 text-zinc-900'
                            }`}
                          >
                            <p className="font-bold text-zinc-950">{n.title}</p>
                            <p className="mt-0.5 leading-relaxed">{n.message}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl border border-zinc-200 p-5 space-y-3">
                    <h3 className="text-sm font-black text-zinc-950 uppercase tracking-wide inline-flex items-center gap-1.5">
                      <Wallet className="w-4 h-4 text-emerald-600" /> Lịch sử thanh toán Social
                    </h3>
                    {!socialProfile?.payments || socialProfile.payments.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4 text-center">Chưa có giao dịch Social.</p>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {socialProfile.payments.map((p) => {
                          const isCredit = p.type !== 'registration_payment';
                          return (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2 py-2 border-b border-zinc-100 last:border-0 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-zinc-900 truncate">
                                  {p.description || p.matchTitle}
                                </p>
                                <p className="text-[11px] text-zinc-500">
                                  {p.status === 'refunded'
                                    ? 'Hoàn tiền'
                                    : p.status === 'settled'
                                    ? 'Đối soát'
                                    : 'Thanh toán'}
                                </p>
                              </div>
                              <span
                                className={`font-black tabular-nums shrink-0 ${
                                  isCredit ? 'text-emerald-700' : 'text-zinc-950'
                                }`}
                              >
                                {isCredit ? '+' : '-'}
                                {formatVND(p.netAmount || p.amount)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MATCH DETAIL, JOIN & PAYMENT, TEAM A/B LINEUP & REVIEWS MODAL       */}
      {/* =================================================================== */}
      {selectedMatchId && (
        <div className="fixed inset-0 z-50 bg-zinc-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-zinc-200 w-full max-w-4xl max-h-[92vh] overflow-y-auto shadow-2xl">
            {loadingDetail || !matchDetail?.match ? (
              <div className="p-10 text-center space-y-4">
                <p className="text-sm text-zinc-500">
                  {loadingDetail
                    ? 'Đang tải chi tiết trận Football Social...'
                    : 'Không thể tải chi tiết trận Football Social.'}
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedMatchId(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-950 text-white text-xs font-bold cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            ) : (
              <>
                {/* Modal Cover */}
                <div className="relative h-52 bg-zinc-950">
                  <ResilientImage
                    src={matchDetail.match.imageUrl}
                    alt={matchDetail.match.title}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/40 to-transparent" />
                  <button
                    type="button"
                    onClick={() => setSelectedMatchId(null)}
                    aria-label="Đóng"
                    className="absolute top-3 right-3 w-9 h-9 rounded-full bg-zinc-950/80 hover:bg-zinc-900 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                  <div className="absolute bottom-4 left-5 right-5 text-white flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="px-2.5 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-black">
                          {fieldTypeLabel(matchDetail.match.fieldType)}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded border text-[11px] font-bold ${statusStyleClass(
                            matchDetail.match.status
                          )}`}
                        >
                          {SOCIAL_STATUS_META[matchDetail.match.status]?.label}
                        </span>
                        {matchDetail.match.urgentMode && (
                          <span className="px-2.5 py-0.5 rounded bg-amber-500 text-zinc-950 text-[11px] font-black">
                            TÌM NGƯỜI GẤP
                          </span>
                        )}
                      </div>
                      <h2 className="text-xl font-black leading-tight">{matchDetail.match.title}</h2>
                      <p className="text-xs text-zinc-300 mt-1">
                        Chủ trận: <strong className="text-white">{matchDetail.match.organizerName}</strong>
                        {matchDetail.organizerStats.reviewCount > 0 && (
                          <span className="ml-2 text-amber-400 font-bold tabular-nums">
                            ★ {matchDetail.organizerStats.avgOrganizerRating.toFixed(1)} ({matchDetail.organizerStats.reviewCount} đánh giá)
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="text-left sm:text-right shrink-0">
                      <p className="text-2xl font-black text-emerald-400 tabular-nums">
                        {formatVND(matchDetail.match.pricePerPlayer)}
                      </p>
                      <p className="text-[11px] text-zinc-300">phí tham gia / cầu thủ</p>
                    </div>
                  </div>
                </div>

                {/* Modal Body */}
                <div className="p-5 sm:p-6 space-y-6">
                  {/* Match Key Info Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1">
                      <p className="text-zinc-500 font-bold uppercase text-[10px]">Địa điểm sân bóng</p>
                      <p className="font-bold text-zinc-950">{matchDetail.match.pitchName}</p>
                      <p className="text-zinc-600">{matchDetail.match.pitchAddress}</p>
                      {matchDetail.match.pitchPhone && (
                        <p className="text-emerald-800 font-bold inline-flex items-center gap-1 tabular-nums pt-0.5">
                          <PhoneCall className="w-3 h-3 shrink-0" />
                          <span>SĐT sân:</span>
                          <a
                            href={`tel:${matchDetail.match.pitchPhone}`}
                            className="underline hover:text-emerald-950"
                          >
                            {matchDetail.match.pitchPhone}
                          </a>
                        </p>
                      )}
                      <p className="text-[11px] text-amber-800 font-semibold">
                        Người đặt sân: {matchDetail.match.organizerName} (Người tạo tìm trận)
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1">
                      <p className="text-zinc-500 font-bold uppercase text-[10px]">Thời gian & Hạn đăng ký</p>
                      <p className="font-bold text-zinc-950 tabular-nums">
                        {formatDateDisplay(matchDetail.match.matchDate)} · {matchDetail.match.startTime}–
                        {matchDetail.match.endTime}
                      </p>
                      <p className="text-emerald-700 font-semibold tabular-nums inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatCountdownRemaining(matchDetail.match.matchStartTimestamp, nowMs)}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1">
                      <p className="text-zinc-500 font-bold uppercase text-[10px]">Trình độ & Quân số</p>
                      <p className="font-bold text-zinc-950 tabular-nums">
                        {matchDetail.match.registeredCount}/{matchDetail.match.maxPlayers} cầu thủ ·{' '}
                        {matchDetail.match.skillLevel}
                      </p>
                      <p className="text-zinc-600">
                        Cần: {matchDetail.match.positionsNeeded.join(', ')}
                      </p>
                    </div>
                  </div>

                  {/* Description & Cancellation Policy */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1">
                      <h4 className="font-black uppercase tracking-wider text-zinc-500 text-[11px]">
                        Mô tả trận đấu
                      </h4>
                      <p className="text-zinc-700 leading-relaxed whitespace-pre-line">
                        {matchDetail.match.description || 'Trận giao hữu cộng đồng Football Social văn minh, đúng giờ.'}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <h4 className="font-black uppercase tracking-wider text-zinc-500 text-[11px]">
                        Chính sách hủy & hoàn tiền
                      </h4>
                      <p className="text-zinc-700 leading-relaxed">
                        {matchDetail.match.cancellationPolicy}
                      </p>
                    </div>
                  </div>

                  {/* REGISTRATION / MY SPOT PANEL */}
                  {matchDetail.myRegistration &&
                  matchDetail.myRegistration.registrationStatus === 'confirmed' ? (
                    <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="text-sm font-black text-emerald-950 inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            Bạn đã xác nhận giữ chỗ & thanh toán thành công!
                          </p>
                          <p className="text-xs text-emerald-800">
                            Vị trí: <strong>{matchDetail.myRegistration.position}</strong> · Trình độ:{' '}
                            <strong>{matchDetail.myRegistration.skillLevel}</strong> · Đã đóng:{' '}
                            <strong className="tabular-nums">
                              {formatVND(matchDetail.myRegistration.amountPaid)}
                            </strong>
                            {matchDetail.myRegistration.assignedTeam && (
                              <span className="ml-2 px-2 py-0.5 rounded bg-zinc-950 text-emerald-400 font-black">
                                ĐỘI {matchDetail.myRegistration.assignedTeam}
                              </span>
                            )}
                          </p>
                        </div>
                        {matchDetail.match.status !== 'completed' &&
                          matchDetail.match.status !== 'cancelled' &&
                          matchDetail.match.status !== 'in_progress' && (
                            <button
                              type="button"
                              onClick={() => setConfirmWithdrawOpen((v) => !v)}
                              className="px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer shrink-0"
                            >
                              Rút khỏi trận
                            </button>
                          )}
                      </div>

                      {confirmWithdrawOpen && (
                        <div className="p-3 rounded-lg bg-white border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                          <p className="text-zinc-700">
                            {(matchDetail.match.matchStartTimestamp - nowMs) / (1000 * 60 * 60) >=
                            matchDetail.match.freeRefundHoursBeforeMatch
                              ? `Hủy trước ${matchDetail.match.freeRefundHoursBeforeMatch} giờ: Bạn sẽ được hoàn 100% (${formatVND(
                                  matchDetail.myRegistration.amountPaid
                                )}) về ví chính.`
                              : `Đã qua mốc hoàn tiền miễn phí (${matchDetail.match.freeRefundHoursBeforeMatch} giờ trước trận): Phí giữ chỗ sẽ không được hoàn lại.`}
                          </p>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmWithdrawOpen(false)}
                              className="px-3 py-1.5 rounded-lg border border-zinc-200 font-bold text-zinc-700 cursor-pointer"
                            >
                              Giữ chỗ
                            </button>
                            <button
                              type="button"
                              disabled={withdrawing}
                              onClick={() => void handleWithdrawMatch()}
                              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                            >
                              {withdrawing ? 'Đang xử lý...' : 'Xác nhận rút'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    !matchDetail.match.registrationClosed &&
                    matchDetail.match.registeredCount < matchDetail.match.maxPlayers &&
                    matchDetail.match.status !== 'completed' &&
                    matchDetail.match.status !== 'cancelled' &&
                    matchDetail.match.status !== 'in_progress' &&
                    nowMs < matchDetail.match.registrationDeadlineMs && (
                      <form
                        onSubmit={handleJoinMatch}
                        className="p-5 rounded-2xl bg-zinc-950 text-white space-y-4"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-black uppercase tracking-wider text-emerald-400">
                              Đăng ký & Thanh toán giữ chỗ ngay
                            </h3>
                            <p className="text-xs text-zinc-400">
                              Chỉ tính cầu thủ đã thanh toán thành công. Khi đủ {matchDetail.match.maxPlayers} người hệ thống tự động chia Đội A & Đội B.
                            </p>
                          </div>
                          {user && (
                            <div className="text-xs text-right">
                              <span className="text-zinc-400">Số dư ví: </span>
                              <strong className="text-white tabular-nums">
                                {formatVND(wallet?.availableBalance ?? profile?.walletBalance ?? 0)}
                              </strong>
                              {(wallet?.availableBalance ?? profile?.walletBalance ?? 0) <
                                matchDetail.match.pricePerPlayer && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedMatchId(null);
                                    onOpenTopup();
                                  }}
                                  className="ml-2 text-amber-400 font-bold underline cursor-pointer"
                                >
                                  Nạp ví ngay
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold text-zinc-400 uppercase mb-1">
                              Chọn vị trí thi đấu *
                            </label>
                            <select
                              value={joinPosition}
                              onChange={(e) => setJoinPosition(e.target.value as SocialPosition)}
                              className="w-full px-3 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-white text-xs font-bold"
                            >
                              {SOCIAL_POSITIONS.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-zinc-400 uppercase mb-1">
                              Trình độ của bạn *
                            </label>
                            <select
                              value={joinSkill}
                              onChange={(e) => setJoinSkill(e.target.value as SocialSkillLevel)}
                              className="w-full px-3 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-white text-xs font-bold"
                            >
                              {SOCIAL_SKILL_LEVELS.map((sk) => (
                                <option key={sk} value={sk}>
                                  {sk}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-zinc-400 uppercase mb-1">
                              Ghi chú (tùy chọn)
                            </label>
                            <input
                              type="text"
                              maxLength={200}
                              value={joinNote}
                              onChange={(e) => setJoinNote(e.target.value)}
                              placeholder="VD: Đá được cả cánh trái..."
                              className="w-full px-3 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-white text-xs"
                            />
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMatchId(null);
                              onOpenWallet();
                            }}
                            className="text-xs text-zinc-400 hover:text-white underline text-left cursor-pointer"
                          >
                            Quản lý ví thanh toán
                          </button>
                          <button
                            type="submit"
                            disabled={joiningMatch}
                            className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-black uppercase tracking-wider cursor-pointer"
                          >
                            {joiningMatch
                              ? 'Đang xác nhận & thanh toán...'
                              : user
                              ? `Thanh toán ${formatVND(matchDetail.match.pricePerPlayer)} & Giữ chỗ`
                              : 'Đăng nhập để tham gia ngay'}
                          </button>
                        </div>
                      </form>
                    )
                  )}

                  {/* AUTO-SPLIT TEAM A vs TEAM B LINEUP */}
                  {matchDetail.teamMembers.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-black uppercase tracking-wider text-zinc-950">
                          Đội hình chia cân bằng · Đội A vs Đội B
                        </h3>
                        <span className="text-xs text-emerald-700 font-bold">
                          Đã chia đội tự động
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {(['A', 'B'] as const).map((side) => {
                          const teamInfo = matchDetail.teams.find((t) => t.side === side);
                          const members = matchDetail.teamMembers.filter((tm) => tm.side === side);
                          return (
                            <div
                              key={side}
                              className={`rounded-xl border p-4 space-y-2.5 ${
                                side === 'A'
                                  ? 'bg-zinc-950 text-white border-zinc-800'
                                  : 'bg-zinc-50 text-zinc-950 border-zinc-200'
                              }`}
                            >
                              <div className="flex items-center justify-between border-b border-current/10 pb-2">
                                <div>
                                  <h4 className="font-black text-sm">
                                    {side === 'A' ? 'ĐỘI A · Áo Đen / Xanh lá' : 'ĐỘI B · Áo Trắng'}
                                  </h4>
                                  <p className="text-[11px] opacity-75 tabular-nums">
                                    {members.length} cầu thủ
                                    {teamInfo ? ` · Điểm trình độ TB: ${teamInfo.avgSkillScore.toFixed(2)}/4` : ''}
                                  </p>
                                </div>
                                {teamInfo?.hasGoalkeeper && (
                                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[10px] font-bold">
                                    Có Thủ môn
                                  </span>
                                )}
                              </div>
                              <div className="space-y-1.5">
                                {members.map((m) => {
                                  const isMe = user && m.playerUid === user.uid;
                                  return (
                                    <div
                                      key={m.id}
                                      className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs ${
                                        isMe
                                          ? 'bg-emerald-600 text-white font-bold'
                                          : side === 'A'
                                          ? 'bg-zinc-900'
                                          : 'bg-white border border-zinc-200'
                                      }`}
                                    >
                                      <span>
                                        {m.playerName} {isMe ? '(Bạn)' : ''}
                                      </span>
                                      <span className="text-[11px] opacity-85">
                                        {m.position} · {m.skillLevel}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* POST-MATCH REVIEWS SECTION */}
                  <div className="space-y-4 border-t border-zinc-200 pt-5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-black uppercase tracking-wider text-zinc-950">
                        Đánh giá sau trận ({matchDetail.reviews.length})
                      </h3>
                      {matchDetail.organizerStats.reviewCount > 0 && (
                        <span className="text-xs text-zinc-600 tabular-nums">
                          Chủ trận: <strong>{matchDetail.organizerStats.avgOrganizerRating.toFixed(1)}★</strong> · Sân:{' '}
                          <strong>{matchDetail.organizerStats.avgPitchRating.toFixed(1)}★</strong> · Trận:{' '}
                          <strong>{matchDetail.organizerStats.avgMatchRating.toFixed(1)}★</strong>
                        </span>
                      )}
                    </div>

                    {matchDetail.match.status === 'completed' &&
                      matchDetail.myRegistration?.registrationStatus === 'confirmed' &&
                      !matchDetail.myReview && (
                        <form
                          onSubmit={handleSubmitReview}
                          className="p-4 rounded-xl bg-zinc-50 border border-zinc-200 space-y-3"
                        >
                          <p className="text-xs font-bold text-zinc-900">
                            Gửi đánh giá của bạn (Chủ trận · Sân bóng · Chất lượng trận đấu)
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                            {[
                              { label: 'Chủ trận', val: reviewOrgRating, set: setReviewOrgRating },
                              { label: 'Chất lượng sân', val: reviewPitchRating, set: setReviewPitchRating },
                              { label: 'Chất lượng trận', val: reviewMatchRating, set: setReviewMatchRating },
                            ].map((row) => (
                              <div key={row.label} className="bg-white p-2.5 rounded-lg border border-zinc-200">
                                <p className="font-semibold text-zinc-700 mb-1">{row.label}</p>
                                <div className="flex items-center gap-1">
                                  {[1, 2, 3, 4, 5].map((star) => (
                                    <button
                                      key={star}
                                      type="button"
                                      onClick={() => row.set(star)}
                                      className="cursor-pointer"
                                    >
                                      <Star
                                        className={`w-4 h-4 ${
                                          star <= row.val
                                            ? 'fill-amber-400 text-amber-400'
                                            : 'text-zinc-300'
                                        }`}
                                      />
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={reviewComment}
                            onChange={(e) => setReviewComment(e.target.value)}
                            placeholder="Chia sẻ trải nghiệm về sân bóng, chia đội và tổ chức trận..."
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs"
                          />
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={submittingReview}
                              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                            >
                              {submittingReview ? 'Đang gửi...' : 'Gửi đánh giá'}
                            </button>
                          </div>
                        </form>
                      )}

                    {matchDetail.reviews.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        Chưa có đánh giá nào cho trận đấu này.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {matchDetail.reviews.map((rev) => (
                          <div key={rev.id} className="p-3.5 rounded-xl border border-zinc-200 text-xs space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <UserAvatar
                                  src={
                                    userAvatarMap && Object.prototype.hasOwnProperty.call(userAvatarMap, rev.reviewerUid)
                                      ? userAvatarMap[rev.reviewerUid]
                                      : rev.reviewerAvatarUrl
                                  }
                                  name={rev.reviewerName}
                                  sizeClass="w-6 h-6"
                                />
                                <span className="font-bold text-zinc-950 truncate">{rev.reviewerName}</span>
                              </div>
                              <span className="text-amber-600 font-bold tabular-nums shrink-0">
                                Chủ trận {rev.organizerRating}★ · Sân {rev.pitchRating}★ · Trận {rev.matchRating}★
                              </span>
                            </div>
                            {rev.comment && <p className="text-zinc-600">{rev.comment}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
