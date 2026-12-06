import React, { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  Globe,
  Lock,
  MessageSquare,
  Minus,
  PhoneCall,
  Plus,
  Shield,
  Swords,
  TrendingUp,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  getDefaultFormation,
  getFormationsByFieldType,
} from '../data/formations';
import {
  AREAS_LIST,
  HUB_IMAGES,
  PITCH_PRESET_OPTIONS,
  formatVND,
} from '../data/hubAssets';
import { VIETNAM_BANKS } from '../data/vietnamBanks';
import { GeoPoint, getAreaCoordinates } from '../data/pitchLocations';
import {
  calculateMatchFeeBreakdown,
  DEFAULT_TEAM_CREATION_FEE,
  getTeamCreationRefRatioPercent,
} from '../utils/feeCalculator';
import {
  BLUEPRINT_LIMITS,
  db,
  sanitizeDocId,
  sanitizeText,
  uploadImageToStorage,
} from '../firebase';
import {
  ALL_BOOKING_LEAD_RULES,
  getBookingLeadTimeRule,
  getSuggestedMatchSchedule,
  validateMatchBookingLeadTime,
  validatePitchPhoneOrError,
} from '../utils/matchBookingRules';
import {
  AdminSettings,
  FieldType,
  HubMatch,
  HubTeam,
  MatchApplication,
  MatchLineupSlot,
  OwnerDashboardData,
  SkillLevel,
  TeamCancellationRequest,
  TeamMember,
} from '../types/football';
import { getRefundStatusDisplay } from '../data/cancellationPolicy';
import { getMatchTimingInfo } from '../utils/urgentMatch';
import { PitchLocationPicker } from './PitchMap';
import { ResilientImage } from './ResilientImage';
import { TacticalPitchBoard } from './TacticalPitchBoard';

interface TeamOwnerWorkspaceViewProps {
  teams: HubTeam[];
  matches: HubMatch[];
  ownerApplications: MatchApplication[];
  lineupSlots: MatchLineupSlot[];
  teamCancellationRequests?: TeamCancellationRequest[];
  settings: AdminSettings;
  onOpenTopup?: () => void;
  onOpenMatch?: (match: HubMatch) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type OwnerTab = 'schedule' | 'participants' | 'lineup' | 'create_match' | 'revenue' | 'my_team';

export const TeamOwnerWorkspaceView: React.FC<TeamOwnerWorkspaceViewProps> = ({
  teams,
  matches,
  ownerApplications,
  lineupSlots,
  teamCancellationRequests = [],
  settings,
  onOpenTopup,
  onOpenMatch,
  onRequireAuth,
  onNotify,
}) => {
  const {
    user,
    profile,
    wallet,
    isTeamOwner,
    isAccountVerified,
    getIdToken,
    refreshProfileFromServer,
    reloadAuthUser,
  } = useFirebase();

  const [tab, setTab] = useState<OwnerTab>('schedule');
  const [lineupMatchId, setLineupMatchId] = useState('');
  const [upgradePhone, setUpgradePhone] = useState(profile?.phone || '');
  const [upgradeArea, setUpgradeArea] = useState(profile?.district || AREAS_LIST[0]);
  const [upgrading, setUpgrading] = useState(false);

  // My Team form
  const myTeams = teams.filter((t) => user && t.ownerId === user.uid && t.status !== 'cancelled');
  const primaryTeam = myTeams[0] || null;
  const activePendingCancelReq = primaryTeam
    ? teamCancellationRequests.find((r) => r.teamId === primaryTeam.id && r.status === 'pending') || null
    : null;
  const isCancelPending = Boolean(
    primaryTeam && (primaryTeam.status === 'cancel_pending' || activePendingCancelReq)
  );
  const [teamName, setTeamName] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [teamArea, setTeamArea] = useState(AREAS_LIST[0]);
  const [teamDesc, setTeamDesc] = useState('');
  const [teamLogoUrl, setTeamLogoUrl] = useState(HUB_IMAGES.teamCrest);
  const [teamPhone, setTeamPhone] = useState('');
  const [teamEmail, setTeamEmail] = useState('');
  const [joinFee, setJoinFee] = useState(100000);
  const [savingTeam, setSavingTeam] = useState(false);
  const [teamInsufficientError, setTeamInsufficientError] = useState(false);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [cancelFormOpen, setCancelFormOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [ackNoRefund, setAckNoRefund] = useState(false);
  const [submittingCancel, setSubmittingCancel] = useState(false);

  // Create Match form (15 fields)
  const [matchTitle, setMatchTitle] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [pitchImageUrl, setPitchImageUrl] = useState(HUB_IMAGES.pitchTurf);
  const [pitchAddress, setPitchAddress] = useState('');
  const [pitchPhone, setPitchPhone] = useState('');
  const [matchArea, setMatchArea] = useState(AREAS_LIST[0]);
  const [pitchCoords, setPitchCoords] = useState<GeoPoint>(() =>
    getAreaCoordinates(AREAS_LIST[0])
  );
  const [pinTouched, setPinTouched] = useState(false);
  const [fieldType, setFieldType] = useState<FieldType>('7v7');
  const [matchDate, setMatchDate] = useState(() => getSuggestedMatchSchedule('7v7').matchDate);
  const [startTime, setStartTime] = useState(() => getSuggestedMatchSchedule('7v7').startTime);
  const [endTime, setEndTime] = useState(() => getSuggestedMatchSchedule('7v7').endTime);
  const [initialFormationId, setInitialFormationId] = useState<string>(
    () => getDefaultFormation('7v7').id
  );
  const [slotsNeeded, setSlotsNeeded] = useState(5);
  const [pricePerPlayer, setPricePerPlayer] = useState(80000);
  const [organizationCost, setOrganizationCost] = useState(500000);
  const [skillLevel, setSkillLevel] = useState<SkillLevel>('Phong trào');
  const [ageRange, setAgeRange] = useState('18 - 35 tuổi');
  const [specialReq, setSpecialReq] = useState('');
  const [matchDesc, setMatchDesc] = useState('');
  const [allowGuestPlayers, setAllowGuestPlayers] = useState(false);
  const [creatingMatch, setCreatingMatch] = useState(false);
  const [togglingGuestMatchId, setTogglingGuestMatchId] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Urgent 24H Recruitment state
  const [urgentLoadingMatchId, setUrgentLoadingMatchId] = useState<string | null>(null);
  const [editingUrgentMatchId, setEditingUrgentMatchId] = useState<string | null>(null);
  const [urgentSlotsDraft, setUrgentSlotsDraft] = useState<number>(10);
  const [urgentNoteDraft, setUrgentNoteDraft] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Owner Revenue & Withdrawal
  const [dashboard, setDashboard] = useState<OwnerDashboardData | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [wdAmount, setWdAmount] = useState(100000);
  const [selectedBankCode, setSelectedBankCode] = useState(VIETNAM_BANKS[0].code);
  const [customBankName, setCustomBankName] = useState('');
  const [customBankBin, setCustomBankBin] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [requestingWd, setRequestingWd] = useState(false);

  useEffect(() => {
    if (primaryTeam && !selectedTeamId) {
      setSelectedTeamId(primaryTeam.id);
    }
  }, [primaryTeam, selectedTeamId]);

  useEffect(() => {
    if (primaryTeam) {
      setTeamName(primaryTeam.name);
      setShortCode(primaryTeam.shortCode);
      setTeamArea(primaryTeam.area);
      setTeamDesc(primaryTeam.description);
      setTeamLogoUrl(primaryTeam.logoUrl || HUB_IMAGES.teamCrest);
      setJoinFee(primaryTeam.joinFee ?? 100000);
    }
    if (profile?.phone && !teamPhone) setTeamPhone(profile.phone);
    if (profile?.email && !teamEmail) setTeamEmail(profile.email);
  }, [primaryTeam, profile, teamPhone, teamEmail]);

  const loadDashboard = useCallback(async () => {
    if (!user || !isTeamOwner) return;
    setLoadingDashboard(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/owner/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as OwnerDashboardData;
        setDashboard(data);
      }
    } finally {
      setLoadingDashboard(false);
    }
  }, [user, isTeamOwner, getIdToken]);

  useEffect(() => {
    if (tab === 'revenue') {
      void loadDashboard();
    }
  }, [tab, loadDashboard]);

  useEffect(() => {
    let active = true;
    async function loadMembers() {
      if ((tab !== 'my_team' && tab !== 'lineup') || !primaryTeam) {
        if (active) setTeamMembers([]);
        return;
      }
      try {
        const token = await getIdToken();
        const res = await fetch(`/api/teams/${primaryTeam.id}/members`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (active && res.ok) {
          const json = (await res.json()) as { members?: TeamMember[] };
          setTeamMembers(json.members || []);
        }
      } catch {
        // Ignore transient roster load failure
      }
    }
    void loadMembers();
    return () => {
      active = false;
    };
  }, [tab, primaryTeam, getIdToken]);

  if (!user) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <Shield className="w-12 h-12 text-emerald-700 mx-auto" />
        <h1 className="text-2xl font-extrabold text-zinc-950">
          Không gian Chủ đội bóng & Tạo trận
        </h1>
        <p className="text-sm text-slate-600">
          Đăng nhập hoặc đăng ký tài khoản để mở đội bóng, đăng trận tuyển người và quản lý doanh thu trận đấu.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
        >
          Đăng nhập / Đăng ký ngay
        </button>
      </div>
    );
  }

  const handleBecomeOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setUpgrading(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/users/become-team-owner', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ phone: upgradePhone.trim(), area: upgradeArea }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể đăng ký Chủ đội bóng.');
      await refreshProfileFromServer();
      onNotify('Chúc mừng! Tài khoản của bạn đã được nâng cấp thành Chủ đội bóng.');
      setTab('my_team');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi nâng cấp tài khoản.', true);
    } finally {
      setUpgrading(false);
    }
  };

  if (!isTeamOwner) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="bg-zinc-950 text-white p-6 border-b border-emerald-900">
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Kích hoạt quyền Chủ đội bóng
            </p>
            <h1 className="text-2xl font-extrabold mt-1">Đăng ký trở thành Chủ đội bóng</h1>
            <p className="text-sm text-slate-300 mt-1">
              Tạo câu lạc bộ riêng, đăng trận tuyển người hoặc ghép kèo đội bóng, cầu thủ tham gia tự động trừ ví và quyết toán minh bạch.
            </p>
          </div>
          <form onSubmit={handleBecomeOwner} className="p-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Số điện thoại liên hệ của Chủ đội
              </label>
              <input
                type="tel"
                required
                value={upgradePhone}
                onChange={(e) => setUpgradePhone(e.target.value)}
                placeholder="0901234567"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Khu vực tổ chức chính
              </label>
              <select
                value={upgradeArea}
                onChange={(e) => setUpgradeArea(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
              >
                {AREAS_LIST.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={upgrading}
              className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold rounded-lg transition-colors"
            >
              {upgrading ? 'Đang kích hoạt...' : 'Xác nhận trở thành Chủ đội bóng'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const handleUploadImage = async (
    folder: 'teams' | 'pitches',
    file: File,
    onDone: (url: string) => void
  ) => {
    setUploadingImage(true);
    try {
      const url = await uploadImageToStorage(folder, user.uid, file);
      onDone(url);
      onNotify('Đã tải ảnh lên thành công.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải ảnh lên Firebase Storage.', true);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSaveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi tạo hoặc chỉnh sửa đội bóng.', true);
      return;
    }
    if (teamName.trim().length < 2 || shortCode.trim().length < 2) {
      onNotify('Tên đội bóng và mã viết tắt (2-6 ký tự) là bắt buộc.', true);
      return;
    }
    const cleanJoinFee = Math.round(Number(joinFee));
    if (!Number.isFinite(cleanJoinFee) || cleanJoinFee < 10000 || cleanJoinFee > 10000000) {
      onNotify('Phí gia nhập đội bóng phải từ 10.000 đ đến 10.000.000 đ.', true);
      return;
    }
    setSavingTeam(true);
    setTeamInsufficientError(false);
    try {
      const cleanName = sanitizeText(teamName, BLUEPRINT_LIMITS.teamNameMax);
      const cleanCode = sanitizeText(shortCode.toUpperCase(), BLUEPRINT_LIMITS.teamShortCodeMax);
      const cleanArea = sanitizeText(teamArea, BLUEPRINT_LIMITS.areaMax);
      const cleanDesc = sanitizeText(teamDesc, BLUEPRINT_LIMITS.teamDescriptionMax, 'Đội bóng phong trào');
      const ownerName = sanitizeText(profile?.displayName || user.displayName || 'Chủ đội', 80);

      if (primaryTeam) {
        await updateDoc(doc(db, 'teams', primaryTeam.id), {
          name: cleanName,
          shortCode: cleanCode,
          logoUrl: teamLogoUrl,
          description: cleanDesc,
          area: cleanArea,
          ownerName,
          joinFee: cleanJoinFee,
          isPublic: true,
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, 'teams', primaryTeam.id, 'private', 'contact'), {
          teamId: primaryTeam.id,
          ownerId: user.uid,
          contactPhone: sanitizeText(teamPhone, 32, ''),
          contactEmail: sanitizeText(teamEmail || user.email || '', 160, ''),
          updatedAt: serverTimestamp(),
        });

        onNotify('Đã cập nhật thông tin đội bóng.');
      } else {
        const token = await getIdToken();
        if (!token) throw new Error('Vui lòng đăng nhập lại.');
        const res = await fetch('/api/teams/create', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: cleanName,
            shortCode: cleanCode,
            logoUrl: teamLogoUrl,
            description: cleanDesc,
            area: cleanArea,
            contactPhone: sanitizeText(teamPhone, 32, ''),
            contactEmail: sanitizeText(teamEmail || user.email || '', 160, ''),
            joinFee: cleanJoinFee,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (data.code === 'INSUFFICIENT_BALANCE') {
            setTeamInsufficientError(true);
          }
          throw new Error(data.error || 'Không thể khởi tạo đội bóng.');
        }
        if (data.teamId) {
          setSelectedTeamId(String(data.teamId));
        }
        await refreshProfileFromServer();
        onNotify(
          Number(data.feePaid || 0) > 0
            ? `Đã tạo đội bóng thành công! Đã thanh toán phí mở đội ${formatVND(Number(data.feePaid))} từ Ví.`
            : 'Đã tạo đội bóng mới thành công!'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu đội bóng.', true);
    } finally {
      setSavingTeam(false);
    }
  };

  const handleRequestCancelTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryTeam) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi gửi yêu cầu hủy đội bóng.', true);
      return;
    }
    if (cancelReason.trim().length < 5) {
      onNotify('Vui lòng nhập lý do hủy đội bóng (tối thiểu 5 ký tự).', true);
      return;
    }
    if (!ackNoRefund) {
      onNotify('Bạn cần xác nhận đồng ý chính sách hủy đội bóng không hoàn tiền.', true);
      return;
    }
    setSubmittingCancel(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/teams/${primaryTeam.id}/cancel-request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          reason: cancelReason.trim(),
          acknowledgeNoRefund: ackNoRefund,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể gửi yêu cầu hủy đội bóng.');
      setCancelFormOpen(false);
      setCancelReason('');
      setAckNoRefund(false);
      onNotify('Đã gửi yêu cầu hủy đội bóng tới Quản trị viên để xét duyệt (không hoàn tiền).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gửi yêu cầu hủy đội.', true);
    } finally {
      setSubmittingCancel(false);
    }
  };

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi đăng trận mới.', true);
      return;
    }
    const chosenTeam = myTeams.find((t) => t.id === selectedTeamId) || primaryTeam;
    if (!chosenTeam) {
      onNotify('Bạn cần tạo Đội bóng trước khi đăng trận tuyển người.', true);
      setTab('my_team');
      return;
    }
    if (chosenTeam.status === 'cancel_pending' || chosenTeam.status === 'cancelled') {
      onNotify('Đội bóng đang chờ duyệt hủy hoặc đã ngừng hoạt động, không thể tạo trận mới.', true);
      return;
    }
    if (matchTitle.trim().length < 4 || pitchAddress.trim().length < 4) {
      onNotify('Vui lòng nhập đầy đủ Tên trận đấu và Địa chỉ sân bóng.', true);
      return;
    }

    const pitchPhoneCheck = validatePitchPhoneOrError(pitchPhone);
    if (!pitchPhoneCheck.valid) {
      onNotify(pitchPhoneCheck.error || 'Vui lòng nhập số điện thoại sân bóng hợp lệ.', true);
      return;
    }

    const bookingLeadCheck = validateMatchBookingLeadTime(fieldType, matchDate, startTime);
    if (!bookingLeadCheck.valid) {
      onNotify(
        bookingLeadCheck.error ||
          'Thời gian thi đấu chưa đáp ứng thời gian đặt sân trước quy định.',
        true
      );
      return;
    }

    setCreatingMatch(true);
    try {
      const createdMatchRef = await addDoc(collection(db, 'matches'), {
        title: sanitizeText(matchTitle, BLUEPRINT_LIMITS.matchTitleMax),
        teamId: chosenTeam.id,
        teamName: sanitizeText(chosenTeam.name, BLUEPRINT_LIMITS.teamNameMax),
        ownerId: user.uid,
        ownerName: sanitizeText(profile?.displayName || user.displayName || 'Chủ đội', 80),
        pitchImageUrl: pitchImageUrl || HUB_IMAGES.pitchTurf,
        pitchAddress: sanitizeText(pitchAddress, BLUEPRINT_LIMITS.pitchAddressMax),
        pitchPhone: pitchPhoneCheck.normalized,
        area: sanitizeText(matchArea, BLUEPRINT_LIMITS.areaMax),
        latitude: Number(pitchCoords.lat.toFixed(6)),
        longitude: Number(pitchCoords.lng.toFixed(6)),
        matchDate,
        startTime,
        endTime,
        fieldType,
        slotsNeeded: Math.max(1, Math.min(30, Number(slotsNeeded))),
        slotsFilled: 0,
        pricePerPlayer: Math.max(0, Number(pricePerPlayer)),
        organizationCost: Math.max(0, Number(organizationCost)),
        skillLevel,
        ageRange: sanitizeText(ageRange, 40),
        specialRequirements: sanitizeText(specialReq, BLUEPRINT_LIMITS.specialReqMax, ''),
        description: sanitizeText(matchDesc, BLUEPRINT_LIMITS.matchDescMax, ''),
        status: 'open',
        allowGuestPlayers,
        pairingStatus: 'waiting_opponent',
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const presetList = getFormationsByFieldType(fieldType);
      const chosenPreset =
        initialFormationId === 'none'
          ? null
          : presetList.find((p) => p.id === initialFormationId) || presetList[0];

      if (chosenPreset) {
        const batch = writeBatch(db);
        for (let i = 0; i < chosenPreset.slots.length; i += 1) {
          const tmpl = chosenPreset.slots[i];
          const slotId = sanitizeDocId(`${createdMatchRef.id}_blue_${i + 1}`, 'slot');
          batch.set(doc(db, 'match_lineup_slots', slotId), {
            matchId: createdMatchRef.id,
            ownerId: user.uid,
            formation: chosenPreset.fieldType,
            formationName: chosenPreset.code,
            teamSide: 'blue',
            roleLabel: tmpl.roleLabel,
            x: tmpl.x,
            y: tmpl.y,
            playerUid: '',
            playerName: `Vị trí ${tmpl.roleLabel}`,
            playerAvatarUrl: HUB_IMAGES.playerMain,
            jerseyNumber: tmpl.defaultJersey || i + 1,
            confirmed: false,
            isPublic: true,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }

      setMatchTitle('');
      setPitchAddress('');
      setPitchPhone('');
      setSpecialReq('');
      setMatchDesc('');
      onNotify(
        allowGuestPlayers
          ? chosenPreset
            ? `Đã đăng trận (mở khách vãn lai) vào Trận đang ghép kèm đội hình ${chosenPreset.code}!`
            : 'Đã đăng trận (mở khách vãn lai) vào Trận đang ghép!'
          : chosenPreset
          ? `Đã đăng trận đá nội bộ vào Trận đang ghép kèm đội hình ${chosenPreset.code}!`
          : 'Đã đăng trận đá nội bộ vào Trận đang ghép (chỉ thành viên trong đội được tham gia)!'
      );
      setAllowGuestPlayers(false);
      setTab('schedule');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo trận đấu.', true);
    } finally {
      setCreatingMatch(false);
    }
  };

  const [confirmCancelMatchId, setConfirmCancelMatchId] = useState<string | null>(null);
  const [cancellingMatchId, setCancellingMatchId] = useState<string | null>(null);
  const [attendanceMatchId, setAttendanceMatchId] = useState<string | null>(null);
  const [presentUidMap, setPresentUidMap] = useState<Record<string, boolean>>({});
  const [completePitchFeeMap, setCompletePitchFeeMap] = useState<Record<string, number>>({});
  const [completingMatchId, setCompletingMatchId] = useState<string | null>(null);

  const openAttendancePanel = (matchId: string) => {
    const targetMatch = ownerMatches.find((item) => item.id === matchId);
    const paidApps = ownerApplications.filter(
      (a) => a.matchId === matchId && a.status === 'paid' && a.paymentStatus === 'paid'
    );
    const initialMap: Record<string, boolean> = {};
    paidApps.forEach((a) => {
      if (a.playerUid) initialMap[a.playerUid] = true;
    });
    setPresentUidMap(initialMap);
    setCompletePitchFeeMap((prev) => ({
      ...prev,
      [matchId]: Math.max(0, Math.round(Number(targetMatch?.organizationCost || 0))),
    }));
    setAttendanceMatchId(matchId);
    setConfirmCancelMatchId(null);
  };

  const handleMatchAction = async (
    matchId: string,
    action: 'complete' | 'cancel',
    presentPlayerUids?: string[],
    cancelReason?: string,
    pitchRentalFee?: number
  ) => {
    const token = await getIdToken();
    if (!token) return;
    if (action === 'cancel') setCancellingMatchId(matchId);
    if (action === 'complete') setCompletingMatchId(matchId);
    try {
      const payload =
        action === 'complete'
          ? {
              ...(presentPlayerUids ? { presentPlayerUids } : {}),
              ...(typeof pitchRentalFee === 'number' && Number.isFinite(pitchRentalFee)
                ? { pitchRentalFee: Math.max(0, Math.round(pitchRentalFee)) }
                : {}),
            }
          : action === 'cancel' && cancelReason
          ? { reason: cancelReason }
          : null;
      const res = await fetch(`/api/matches/${matchId}/${action}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const targetMatch = matches.find((item) => item.id === matchId);
        if (
          action === 'cancel' &&
          res.status === 503 &&
          data?.code === 'FIRESTORE_IAM_REQUIRED' &&
          targetMatch &&
          targetMatch.slotsFilled === 0
        ) {
          await updateDoc(doc(db, 'matches', matchId), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
        } else {
          onNotify(data.error || 'Thao tác thất bại.', true);
          return;
        }
      }
      setConfirmCancelMatchId(null);
      if (action === 'complete') setAttendanceMatchId(null);
      await refreshProfileFromServer();
      if (action === 'complete') {
        const rewardedCount = Number(data.rewardedCount || 0);
        const totalPointsIssued = Number(data.totalPointsIssued || 0);
        const totalVndIssued = Number(data.totalVndIssued || 0);
        const feeAmt = Number(data.platformFeeAmount || 0);
        const ownerNetProfit = Number(data.ownerReceives || 0);
        onNotify(
          rewardedCount > 0
            ? `Đã hoàn thành & quyết toán ${formatVND(data.settledAmount || 0)} vào ví (Phí website: ${formatVND(feeAmt)} · Lợi nhuận ròng: ${formatVND(ownerNetProfit)}). Cộng +${totalPointsIssued.toFixed(1)} điểm (${formatVND(totalVndIssued)}) Football Reward cho ${rewardedCount} cầu thủ.`
            : `Đã hoàn thành trận & quyết toán ${formatVND(data.settledAmount || 0)} vào ví (Phí website: ${formatVND(feeAmt)} · Lợi nhuận ròng: ${formatVND(ownerNetProfit)}).`
        );
      } else {
        const refundedCount = Number(data?.refundedCount || 0);
        onNotify(
          refundedCount > 0
            ? `Đã hủy trận và hoàn tiền 100% cho ${refundedCount} cầu thủ đã thanh toán.`
            : 'Đã hủy tìm trận thành công.'
        );
      }
      void loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Thao tác thất bại.', true);
    } finally {
      if (action === 'cancel') setCancellingMatchId(null);
      if (action === 'complete') setCompletingMatchId(null);
    }
  };

  const handleUnpairMatch = async (matchId: string) => {
    try {
      const token = await getIdToken();
      if (!token) {
        onNotify('Vui lòng đăng nhập lại.', true);
        return;
      }
      const res = await fetch(`/api/matches/${matchId}/unpair-team`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data?.code === 'FIRESTORE_IAM_REQUIRED') {
          await updateDoc(doc(db, 'matches', matchId), {
            pairingStatus: 'waiting_opponent',
            opponentTeamId: '',
            opponentTeamName: '',
            opponentOwnerId: '',
            opponentOwnerName: '',
            matchedAt: null,
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể hủy ghép kèo.');
        }
      }
      onNotify('Đã hủy ghép kèo. Trận đấu đã quay lại mục Trận đang ghép.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi hủy ghép kèo.', true);
    }
  };

  const handleToggleGuestAccess = async (match: HubMatch) => {
    const nextAllow = match.allowGuestPlayers === false;
    setTogglingGuestMatchId(match.id);
    try {
      const token = await getIdToken();
      if (!token) {
        onNotify('Vui lòng đăng nhập lại.', true);
        return;
      }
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
      onNotify(
        nextAllow
          ? 'Đã mở cho khách vãn lai tham gia trận đấu này!'
          : 'Đã chuyển về chế độ đá nội bộ (chỉ thành viên trong đội được tham gia).'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật chế độ khách vãn lai.', true);
    } finally {
      setTogglingGuestMatchId(null);
    }
  };

  const openUrgentEditor = (match: HubMatch) => {
    setEditingUrgentMatchId(match.id);
    setUrgentSlotsDraft(Math.max(match.slotsFilled, match.slotsNeeded));
    setUrgentNoteDraft(match.urgentNote || '');
  };

  const handleUpdateUrgent24h = async (
    match: HubMatch,
    payload: { enabled?: boolean; slotsNeeded?: number; urgentNote?: string }
  ) => {
    setUrgentLoadingMatchId(match.id);
    try {
      const token = await getIdToken();
      if (!token) {
        onNotify('Vui lòng đăng nhập lại.', true);
        return;
      }
      const res = await fetch(`/api/matches/${match.id}/urgent24h`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotify(data.error || 'Không thể cập nhật chế độ GẤP 24H.', true);
        return;
      }
      setEditingUrgentMatchId(null);
      if (payload.enabled === true) {
        const nearbyCount = Number(data.nearbyNotifiedCount || 0);
        onNotify(
          nearbyCount > 0
            ? `Đã bật GẤP 24H! Trận đã được đẩy lên đầu danh sách và gửi thông báo tới ${nearbyCount} cầu thủ tại ${match.area}.`
            : 'Đã bật GẤP 24H! Trận đấu đã được đẩy lên đầu danh sách tìm trận và trang TÌM TRẬN GẤP 24H.'
        );
      } else if (payload.enabled === false) {
        onNotify('Đã tắt chế độ tìm người GẤP 24H cho trận đấu này.');
      } else {
        onNotify(
          `Đã cập nhật số lượng cần tìm: ${data.slotsFilled}/${data.slotsNeeded} (còn thiếu ${data.missingSlots} chỗ).`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật GẤP 24H.', true);
    } finally {
      setUrgentLoadingMatchId(null);
    }
  };

  const handleRequestWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    const bankPreset = VIETNAM_BANKS.find((b) => b.code === selectedBankCode);
    const cleanBank = (selectedBankCode === 'CUSTOM' ? customBankName : bankPreset?.name || '').trim();
    const cleanBin = (selectedBankCode === 'CUSTOM' ? customBankBin : bankPreset?.bin || '').trim();
    const cleanAccount = bankAccountNumber.trim();
    const cleanHolder = accountHolderName.trim().toUpperCase();

    if (!Number.isInteger(wdAmount) || wdAmount < 2000 || wdAmount > 500000) {
      onNotify('Số tiền rút tự động hợp lệ từ 2.000đ đến 500.000đ mỗi lần.', true);
      return;
    }
    if (cleanBank.length < 2 || !/^\d{6}$/.test(cleanBin) || cleanAccount.length < 4 || cleanHolder.length < 2) {
      onNotify('Vui lòng chọn ngân hàng (mã BIN 6 số), nhập Số tài khoản và Tên chủ tài khoản hợp lệ.', true);
      return;
    }

    setRequestingWd(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/owner/withdrawals', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          amount: Number(wdAmount),
          bankName: cleanBank,
          bankBin: cleanBin,
          bankAccountNumber: cleanAccount,
          accountHolderName: cleanHolder,
        }),
      });
      const data = (await res.json()) as { error?: string; note?: string; status?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể thực hiện rút tiền tự động.');
      onNotify(
        data.note ||
          (data.status === 'paid'
            ? `Đã tự động chuyển khoản ${formatVND(wdAmount)} về ${cleanBank}.`
            : `Đã gửi lệnh chi hộ tự động ${formatVND(wdAmount)} về ${cleanBank}.`)
      );
      setBankAccountNumber('');
      void loadDashboard();
      await refreshProfileFromServer();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi rút tiền tự động.', true);
    } finally {
      setRequestingWd(false);
    }
  };

  const ownerMatches = matches.filter((m) => m.ownerId === user.uid);
  const pairedOpponentMatches = matches.filter(
    (m) => m.opponentOwnerId === user.uid && m.ownerId !== user.uid && m.status !== 'cancelled'
  );
  const joinedParticipants = ownerApplications.filter(
    (a) => a.status === 'paid' || a.status === 'approved'
  );
  const withdrawnParticipants = ownerApplications.filter((a) => a.status === 'withdrawn');
  const replacementParticipants = joinedParticipants.filter((a) => Boolean(a.replacesApplicationId));
  const openMatchesForSlots = ownerMatches.filter((m) => m.status === 'open');
  const totalOpenSlots = openMatchesForSlots.reduce(
    (sum, m) => sum + Math.max(0, m.slotsNeeded - m.slotsFilled),
    0
  );
  const ownerRetainedCancelFees = withdrawnParticipants.reduce(
    (sum, a) => sum + (a.ownerRetainedFeeAmount ?? 0),
    0
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Trung tâm điều hành Chủ đội bóng
          </p>
          <h1 className="text-3xl font-extrabold text-zinc-950 tracking-tight mt-1">
            {primaryTeam ? primaryTeam.name : 'Tạo trận & Quản lý đội bóng'}
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'schedule', label: `Lịch thi đấu (${ownerMatches.length})` },
              {
                id: 'participants',
                label: `Cầu thủ (${joinedParticipants.length}${withdrawnParticipants.length > 0 ? ` · ${withdrawnParticipants.length} rút` : ''})`,
              },
              { id: 'lineup', label: 'Xếp đội hình 2D' },
              { id: 'create_match', label: 'Tạo trận mới' },
              { id: 'revenue', label: 'Doanh thu & Rút tiền' },
              { id: 'my_team', label: primaryTeam ? 'Đội bóng của tôi' : 'Tạo đội bóng' },
            ] as { id: OwnerTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                tab === t.id
                  ? 'bg-zinc-950 text-white'
                  : 'bg-white border border-slate-300 text-slate-700 hover:border-emerald-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {!isAccountVerified && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
            <span>
              Tài khoản chưa xác minh email. Vui lòng mở hộp thư xác minh email để có quyền tạo Đội bóng và đăng Trận mới.
            </span>
          </div>
          <button
            type="button"
            onClick={async () => {
              const ok = await reloadAuthUser();
              onNotify(
                ok ? 'Email đã được xác minh thành công!' : 'Email vẫn chưa được xác minh trong liên kết hộp thư.',
                !ok
              );
            }}
            className="px-3.5 py-1.5 bg-amber-800 text-white text-xs font-semibold rounded-lg"
          >
            Tôi đã xác minh
          </button>
        </div>
      )}

      {tab === 'participants' && (
        <div className="space-y-6">
          {/* Owner Live Slot, Withdrawal & Replacement KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold text-slate-500">Đang giữ chỗ</p>
              <p className="text-2xl font-extrabold text-emerald-700 tabular-nums mt-1">
                {joinedParticipants.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold text-slate-500">Vị trí còn trống</p>
              <p className="text-2xl font-extrabold text-zinc-950 tabular-nums mt-1">
                {totalOpenSlots}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold text-slate-500">Cầu thủ đã rút</p>
              <p className="text-2xl font-extrabold text-amber-700 tabular-nums mt-1">
                {withdrawnParticipants.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold text-slate-500">Người thay thế</p>
              <p className="text-2xl font-extrabold text-sky-700 tabular-nums mt-1">
                {replacementParticipants.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
              <p className="text-[11px] font-semibold text-slate-500">Phí hủy giữ lại</p>
              <p className="text-xl font-extrabold text-zinc-950 tabular-nums mt-1">
                {formatVND(ownerRetainedCancelFees)}
              </p>
            </div>
          </div>

          {/* Open Slots Breakdown per Upcoming Match */}
          {openMatchesForSlots.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <p className="text-xs font-extrabold text-zinc-950">
                Vị trí còn trống theo trận đang mở ({totalOpenSlots} chỗ trống)
              </p>
              <div className="flex flex-wrap gap-2">
                {openMatchesForSlots.map((m) => {
                  const openCount = Math.max(0, m.slotsNeeded - m.slotsFilled);
                  const waitingReplaceCount = withdrawnParticipants.filter(
                    (w) => w.matchId === m.id && w.replacementStatus === 'waiting_replacement'
                  ).length;
                  return (
                    <div
                      key={m.id}
                      className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center gap-2"
                    >
                      <span className="font-bold text-zinc-900">{m.title}</span>
                      <span className="text-slate-500 tabular-nums">
                        ({m.slotsFilled}/{m.slotsNeeded})
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold tabular-nums">
                        Còn {openCount} chỗ
                      </span>
                      {waitingReplaceCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold tabular-nums">
                          {waitingReplaceCount} chờ thay thế
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Paid Players & Replacement Players */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-zinc-950">
                Cầu thủ đang giữ chỗ & Người đăng ký thay thế ({joinedParticipants.length})
              </h3>
              <span className="text-[11px] text-slate-500">
                Tiền giữ chỗ được hệ thống tạm giữ chờ đối soát tới khi hoàn tất trận
              </span>
            </div>

            {joinedParticipants.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
                <Users className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-zinc-950">Chưa có cầu thủ nào đang giữ chỗ</p>
                <p className="text-xs text-slate-600">
                  Khi có cầu thủ tham gia hoặc thay thế vị trí trống, danh sách sẽ hiển thị ngay tại đây.
                </p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {joinedParticipants.map((app) => (
                  <div
                    key={app.id}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-zinc-950 truncate">
                          {app.playerName}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                          {app.playerPosition} · {app.playerSkillLevel}
                        </span>
                        {app.replacedPlayerName && (
                          <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 text-[11px] font-bold">
                            Thay thế cho {app.replacedPlayerName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-emerald-800 truncate">
                        Trận: {app.matchTitle}
                      </p>
                      <p className="text-[11px] text-slate-500">Đăng ký lúc {app.appliedAtFormatted}</p>
                      {app.note && (
                        <p className="text-xs text-slate-600 italic">&ldquo;{app.note}&rdquo;</p>
                      )}
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <span className="inline-block px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[11px] font-bold">
                        {app.status === 'paid' ? 'Đã thanh toán' : 'Đã giữ chỗ'}
                      </span>
                      <p className="text-xs font-extrabold text-zinc-950 tabular-nums">
                        {formatVND(app.totalPayable ?? app.ticketPrice)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Withdrawn Players & Replacement Status */}
          <div className="space-y-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-zinc-950">
                Danh sách cầu thủ đã rút khỏi trận & Trạng thái thay thế ({withdrawnParticipants.length})
              </h3>
              <span className="text-xs font-bold text-zinc-800 tabular-nums">
                Tổng phí hủy chủ đội giữ lại: {formatVND(ownerRetainedCancelFees)}
              </span>
            </div>

            {withdrawnParticipants.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                Chưa có cầu thủ nào rút khỏi các trận của bạn.
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {withdrawnParticipants.map((app) => {
                  const statusDisplay = getRefundStatusDisplay(app);
                  const toneMap: Record<typeof statusDisplay.tone, string> = {
                    emerald: 'bg-emerald-100 text-emerald-900',
                    amber: 'bg-amber-100 text-amber-900',
                    sky: 'bg-sky-100 text-sky-900',
                    rose: 'bg-rose-100 text-rose-900',
                    slate: 'bg-slate-100 text-slate-700',
                  };
                  return (
                    <div
                      key={app.id}
                      className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-zinc-950 truncate">
                            {app.playerName}
                          </p>
                          <p className="text-xs font-semibold text-slate-700 truncate">
                            Trận: {app.matchTitle}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Rút lúc {app.withdrawnAtFormatted || app.appliedAtFormatted}
                            {typeof app.hoursBeforeMatchAtWithdraw === 'number'
                              ? ` · Còn ${app.hoursBeforeMatchAtWithdraw}h trước trận`
                              : ''}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded text-[11px] font-bold shrink-0 ${toneMap[statusDisplay.tone]}`}
                        >
                          {statusDisplay.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                        <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                          <span className="text-slate-500 block">Đã đóng</span>
                          <strong className="text-zinc-950">
                            {formatVND(app.totalPayable ?? app.ticketPrice)}
                          </strong>
                        </div>
                        <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-100">
                          <span className="text-emerald-800 block">Đã hoàn</span>
                          <strong className="text-emerald-800">
                            {formatVND(app.refundAmount ?? 0)}
                          </strong>
                        </div>
                        <div className="p-2 rounded-lg bg-amber-50/70 border border-amber-100">
                          <span className="text-amber-900 block">Phí hủy nhận</span>
                          <strong className="text-amber-900">
                            {formatVND(app.ownerRetainedFeeAmount ?? 0)}
                          </strong>
                        </div>
                      </div>

                      {app.replacedByPlayerName ? (
                        <p className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-3 py-1.5 font-medium">
                          Người thay thế: <strong>{app.replacedByPlayerName}</strong>
                          {app.replacedAtFormatted ? ` (${app.replacedAtFormatted})` : ''}
                        </p>
                      ) : app.replacementStatus === 'waiting_replacement' ? (
                        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                          Chỗ trống đã tự động mở lại — đang chờ người chơi mới thay thế.
                        </p>
                      ) : null}

                      {app.withdrawReason && (
                        <p className="text-[11px] text-slate-500 italic">
                          Lý do rút: &ldquo;{app.withdrawReason}&rdquo;
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'lineup' && (
        <div className="space-y-5">
          {ownerMatches.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <Users className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-base font-bold text-zinc-950">
                Bạn cần tạo trận đấu trước khi xếp đội hình 2D
              </p>
              <button
                type="button"
                onClick={() => setTab('create_match')}
                className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg"
              >
                Tạo trận đầu tiên
              </button>
            </div>
          ) : (
            (() => {
              const activeMatch =
                ownerMatches.find((m) => m.id === lineupMatchId) || ownerMatches[0];
              const matchApproved = ownerApplications.filter(
                (a) =>
                  a.matchId === activeMatch.id &&
                  (a.status === 'approved' || a.status === 'paid')
              );
              return (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-emerald-700">
                        Chọn trận đấu để xếp sơ đồ ra sân
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Đội hình 2D được đồng bộ công khai để các cầu thủ xem và xác nhận vị trí.
                      </p>
                    </div>
                    <select
                      value={activeMatch.id}
                      onChange={(e) => setLineupMatchId(e.target.value)}
                      className="px-3.5 py-2 text-sm font-semibold border border-slate-300 rounded-lg bg-white max-w-md w-full sm:w-auto"
                    >
                      {ownerMatches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fieldType} · {m.title} ({m.matchDate})
                        </option>
                      ))}
                    </select>
                  </div>

                  <TacticalPitchBoard
                    match={activeMatch}
                    slots={lineupSlots}
                    approvedPlayers={matchApproved}
                    teamRoster={teamMembers}
                    onNotify={onNotify}
                  />
                </div>
              );
            })()
          )}
        </div>
      )}

      {tab === 'create_match' && (
        <div className="grid lg:grid-cols-12 gap-8">
          <form
            onSubmit={handleCreateMatch}
            className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-extrabold text-zinc-950">Thông tin trận bóng mới</h2>
              {!primaryTeam && (
                <button
                  type="button"
                  onClick={() => setTab('my_team')}
                  className="text-xs font-bold text-red-600 underline"
                >
                  Cần tạo đội bóng trước →
                </button>
              )}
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
                    Khi đăng tìm trận, bạn (chủ đội tạo trận) sẽ trực tiếp liên hệ sân bóng để đặt sân
                    và phải cung cấp số điện thoại sân bóng để đối chiếu.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                {ALL_BOOKING_LEAD_RULES.map((rule) => {
                  const isActive = rule.fieldType === fieldType;
                  return (
                    <div
                      key={rule.fieldType}
                      className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                        isActive
                          ? 'bg-emerald-700 text-white border-emerald-700 font-bold'
                          : 'bg-white text-slate-700 border-amber-200 font-semibold'
                      }`}
                    >
                      <span>{rule.fieldLabel}</span>
                      <span className="tabular-nums">Đặt trước ≥ {rule.leadLabel}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên trận đấu *
                </label>
                <input
                  type="text"
                  required
                  value={matchTitle}
                  onChange={(e) => setMatchTitle(e.target.value)}
                  placeholder="VD: Giao hữu Sân 7 Chảo Lửa · Tuyển 4 vị trí"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Đội bóng tổ chức *
                </label>
                <select
                  value={selectedTeamId || primaryTeam?.id || ''}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {myTeams.length === 0 ? (
                    <option value="">Chưa có đội bóng</option>
                  ) : (
                    myTeams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Khu vực *</label>
                <select
                  value={matchArea}
                  onChange={(e) => {
                    const nextArea = e.target.value;
                    setMatchArea(nextArea);
                    if (!pinTouched) {
                      setPitchCoords(getAreaCoordinates(nextArea));
                    }
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {AREAS_LIST.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Địa chỉ sân bóng *
                </label>
                <input
                  type="text"
                  required
                  value={pitchAddress}
                  onChange={(e) => setPitchAddress(e.target.value)}
                  placeholder="Số nhà, tên đường, cụm sân..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Số điện thoại sân bóng * <span className="text-red-600 font-bold">(Bắt buộc)</span>
                </label>
                <div className="relative">
                  <PhoneCall className="w-4 h-4 text-emerald-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    required
                    value={pitchPhone}
                    onChange={(e) => setPitchPhone(e.target.value)}
                    placeholder="VD: 0901234567 hoặc 02838123456"
                    maxLength={24}
                    className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 tabular-nums"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Bắt buộc nhập SĐT sân để người tạo tìm trận đặt sân và các đội kiểm tra thông tin.
                </p>
              </div>

              <div className="sm:col-span-2">
                <PitchLocationPicker
                  area={matchArea}
                  address={pitchAddress}
                  latitude={pitchCoords.lat}
                  longitude={pitchCoords.lng}
                  onChangeCoords={(coords) => {
                    setPinTouched(true);
                    setPitchCoords(coords);
                  }}
                  onChangeAddress={(addr) => setPitchAddress(addr)}
                  onNotify={onNotify}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Loại sân * <span className="text-emerald-700 font-bold">(Quy định đặt trước)</span>
                </label>
                <select
                  value={fieldType}
                  onChange={(e) => {
                    const nextField = e.target.value as FieldType;
                    setFieldType(nextField);
                    if (initialFormationId !== 'none') {
                      setInitialFormationId(getDefaultFormation(nextField).id);
                    }
                    const nextCheck = validateMatchBookingLeadTime(
                      nextField,
                      matchDate,
                      startTime
                    );
                    if (!nextCheck.valid) {
                      const suggested = getSuggestedMatchSchedule(nextField);
                      setMatchDate(suggested.matchDate);
                      setStartTime(suggested.startTime);
                      setEndTime(suggested.endTime);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="5v5">Sân 5 người (5v5) — Đặt trước ≥ 8 tiếng</option>
                  <option value="7v7">Sân 7 người (7v7) — Đặt trước ≥ 2 ngày</option>
                  <option value="11v11">Sân 11 người (11v11) — Đặt trước ≥ 5 ngày</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ngày thi đấu *
                </label>
                <input
                  type="date"
                  required
                  min={validateMatchBookingLeadTime(fieldType, matchDate, startTime, nowMs).earliestDateIso}
                  value={matchDate}
                  onChange={(e) => setMatchDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Giờ bắt đầu *
                  </label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Giờ kết thúc *
                  </label>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              {(() => {
                const leadCheck = validateMatchBookingLeadTime(
                  fieldType,
                  matchDate,
                  startTime,
                  nowMs
                );
                const rule = getBookingLeadTimeRule(fieldType);
                return (
                  <div
                    className={`sm:col-span-2 rounded-lg border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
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
                          const suggested = getSuggestedMatchSchedule(fieldType);
                          setMatchDate(suggested.matchDate);
                          setStartTime(suggested.startTime);
                          setEndTime(suggested.endTime);
                        }}
                        className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-lg shrink-0 cursor-pointer"
                      >
                        Chọn giờ hợp lệ sớm nhất
                      </button>
                    )}
                  </div>
                );
              })()}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Số người cần tuyển
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  required
                  value={slotsNeeded}
                  onChange={(e) => setSlotsNeeded(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Số tiền mỗi người phải trả (VNĐ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  required
                  value={pricePerPlayer}
                  onChange={(e) => setPricePerPlayer(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Chi phí thuê sân & tổ chức dự kiến (VNĐ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={organizationCost}
                  onChange={(e) => setOrganizationCost(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Trình độ người chơi
                </label>
                <select
                  value={skillLevel}
                  onChange={(e) => setSkillLevel(e.target.value as SkillLevel)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Mới chơi">Mới chơi</option>
                  <option value="Phong trào">Phong trào</option>
                  <option value="Khá">Khá</option>
                  <option value="Bán chuyên">Bán chuyên</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Độ tuổi phù hợp
                </label>
                <input
                  type="text"
                  required
                  value={ageRange}
                  onChange={(e) => setAgeRange(e.target.value)}
                  placeholder="VD: 18 - 35 tuổi"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Yêu cầu đặc biệt
                </label>
                <input
                  type="text"
                  value={specialReq}
                  onChange={(e) => setSpecialReq(e.target.value)}
                  placeholder="VD: Mang giày đinh TF, có mặt trước 15 phút, không đá rắn..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mô tả chi tiết trận đấu
                </label>
                <textarea
                  rows={3}
                  value={matchDesc}
                  onChange={(e) => setMatchDesc(e.target.value)}
                  placeholder="Thông tin nước uống, áo tập, thể thức chia đội..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div
              className={`p-4 rounded-xl border transition-colors ${
                allowGuestPlayers
                  ? 'bg-emerald-50 border-emerald-300'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-start gap-2.5">
                  {allowGuestPlayers ? (
                    <Globe className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <Lock className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="text-xs font-extrabold text-zinc-950">
                      Mở cho khách vãn lai tham gia
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      {allowGuestPlayers
                        ? 'Đang mở: Cầu thủ vãn lai bên ngoài có thể gửi đơn xin tham gia trận này.'
                        : 'Đang tắt (Đá nội bộ): Chỉ thành viên trong đội (và đội đối thủ đã ghép kèo) mới được tham gia.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={allowGuestPlayers}
                  onClick={() => setAllowGuestPlayers((prev) => !prev)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    allowGuestPlayers ? 'bg-emerald-700' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      allowGuestPlayers ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex items-start gap-2">
              <Swords className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                Sau khi tạo, trận đấu sẽ tự động được đưa vào mục <strong>Trận đang ghép</strong> để các đội bóng khác tìm thấy và nhận ghép kèo trực tiếp.
              </span>
            </div>

            <button
              type="submit"
              disabled={creatingMatch || uploadingImage}
              className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-bold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {creatingMatch ? 'Đang đưa vào Trận đang ghép...' : 'Đăng trận vào Trận đang ghép'}
            </button>
          </form>

          {/* Pitch Image Picker & Fee Preview */}
          <div className="lg:col-span-4 space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-zinc-950">Ảnh sân bóng</h3>
              <div className="aspect-[4/3] rounded-xl overflow-hidden bg-zinc-900 border border-slate-200">
                <ResilientImage
                  src={pitchImageUrl}
                  alt="Ảnh sân bóng xem trước"
                  className="w-full h-full object-cover"
                />
              </div>
              <label className="w-full py-2.5 px-3 border border-slate-300 hover:border-emerald-700 rounded-lg text-xs font-semibold text-zinc-900 flex items-center justify-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4 text-emerald-700" />
                {uploadingImage ? 'Đang tải ảnh...' : 'Tải ảnh sân từ máy (Storage)'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadImage('pitches', f, setPitchImageUrl);
                  }}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                {PITCH_PRESET_OPTIONS.map((opt) => (
                  <button
                    key={opt.url}
                    type="button"
                    onClick={() => setPitchImageUrl(opt.url)}
                    className={`p-2 text-[11px] font-medium rounded-lg border text-left ${
                      pitchImageUrl === opt.url
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {(() => {
              const options = getFormationsByFieldType(fieldType);
              const activeForm =
                initialFormationId === 'none'
                  ? null
                  : options.find((p) => p.id === initialFormationId) || options[0];
              return (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-zinc-950">
                      Đội hình sẵn trên sân ({fieldType})
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setInitialFormationId((prev) =>
                          prev === 'none' ? getDefaultFormation(fieldType).id : 'none'
                        )
                      }
                      className="text-[11px] font-semibold text-slate-500 hover:text-zinc-950 cursor-pointer"
                    >
                      {initialFormationId === 'none' ? 'Bật tạo sẵn' : 'Tự xếp sau'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {options.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setInitialFormationId(preset.id)}
                        className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          activeForm?.id === preset.id
                            ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                            : 'border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-extrabold tabular-nums">
                          <span>{preset.code}</span>
                          <span className="text-[10px] font-medium text-slate-500">
                            {preset.slots.length} vị trí
                          </span>
                        </div>
                        <p className="text-[11px] font-medium truncate mt-0.5">{preset.name}</p>
                      </button>
                    ))}
                  </div>

                  {activeForm ? (
                    <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden border border-emerald-900 bg-gradient-to-b from-emerald-800 via-emerald-700 to-emerald-800">
                      <div className="absolute inset-2.5 border border-white/40 rounded-sm pointer-events-none" />
                      <div className="absolute left-2.5 right-2.5 top-1/2 border-t border-white/40 pointer-events-none" />
                      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 rounded-full border border-white/40 pointer-events-none" />
                      {activeForm.slots.map((s, idx) => (
                        <div
                          key={`${activeForm.id}_mini_${idx}`}
                          style={{ left: `${s.x}%`, top: `${s.y}%` }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-full bg-zinc-950/90 border border-sky-300 text-white text-[9px] font-bold whitespace-nowrap shadow tabular-nums"
                        >
                          {s.roleLabel}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                      Không tạo vị trí sẵn khi đăng trận. Bạn có thể chọn đội hình ở tab <strong>Xếp đội hình 2D</strong> sau.
                    </p>
                  )}
                </div>
              );
            })()}

            {(() => {
              const projected = calculateMatchFeeBreakdown({
                totalCollected: slotsNeeded * pricePerPlayer,
                pitchRentalFee: organizationCost,
                platformFeeRate: settings.platformFeePercent,
              });
              return (
                <div className="bg-zinc-950 text-white rounded-2xl p-5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-emerald-400 uppercase tracking-wider">
                      Bảng minh bạch phí &amp; lợi nhuận trận
                    </p>
                    <span className="text-[10px] font-semibold text-slate-400">
                      Tính phí sau hoàn thành
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>
                      Tổng tiền người chơi đóng ({slotsNeeded} × {formatVND(pricePerPlayer)})
                    </span>
                    <span className="font-bold text-white tabular-nums">
                      {formatVND(projected.totalCollected)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Chi phí thuê sân</span>
                    <span className="tabular-nums">-{formatVND(projected.pitchRentalFee)}</span>
                  </div>
                  <div className="flex justify-between text-slate-200 pt-1 border-t border-white/10">
                    <span>Lợi nhuận dự kiến của chủ đội</span>
                    <span
                      className={`font-bold tabular-nums ${
                        projected.teamProfit > 0 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {formatVND(projected.teamProfit)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Phần trăm phí website (trên lợi nhuận dương)</span>
                    <span className="font-bold text-white tabular-nums">
                      {projected.platformFeeRate}%
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Số tiền website thu</span>
                    <span className="font-semibold text-amber-300 tabular-nums">
                      {projected.teamProfit <= 0
                        ? '0 đ (Lợi nhuận ≤ 0)'
                        : `-${formatVND(projected.platformFee)}`}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-white/15 flex justify-between font-bold text-sm">
                    <span>Số tiền chủ đội nhận sau khi trừ phí</span>
                    <span
                      className={`tabular-nums ${
                        projected.ownerReceives >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatVND(projected.ownerReceives)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed pt-1 border-t border-white/10 tabular-nums">
                    Quyết toán về ví chủ đội (chưa trừ tiền sân thanh toán ngoài):{' '}
                    <strong className="text-white">{formatVND(projected.ownerWalletPayout)}</strong>.
                    Website chỉ tính phí {projected.platformFeeRate}% trên lợi nhuận thực tế sau khi
                    trận đấu hoàn thành.
                  </p>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {tab === 'schedule' && (
        <div className="space-y-8">
          {ownerMatches.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <Calendar className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-base font-bold text-zinc-950">Bạn chưa tạo trận đấu nào</p>
              <button
                type="button"
                onClick={() => setTab('create_match')}
                className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg"
              >
                Tạo trận đầu tiên
              </button>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-5">
              {ownerMatches.map((m) => {
                const isMatched = m.pairingStatus === 'matched' && Boolean(m.opponentTeamName);
                const timing = getMatchTimingInfo(m, nowMs);
                const isEditingUrgent = editingUrgentMatchId === m.id;
                const isUrgentBusy = urgentLoadingMatchId === m.id;
                return (
                  <div
                    key={m.id}
                    className={`bg-white border rounded-xl p-5 space-y-4 ${
                      timing.isActiveUrgent24h ? 'border-orange-300' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="text-xs font-bold text-emerald-700">
                          {m.fieldType} · {m.matchDate} · {m.startTime}-{m.endTime}
                        </span>
                        <h3 className="text-base font-bold text-zinc-950 mt-0.5">{m.title}</h3>
                        <p className="text-xs text-slate-500 mt-0.5">{m.pitchAddress}</p>
                        {m.pitchPhone && (
                          <p className="text-xs font-semibold text-emerald-800 mt-1 inline-flex items-center gap-1.5 tabular-nums">
                            <PhoneCall className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>SĐT sân:</span>
                            <a href={`tel:${m.pitchPhone}`} className="underline hover:text-emerald-950">
                              {m.pitchPhone}
                            </a>
                            <span className="text-[11px] font-medium text-slate-500">
                              (Bạn chịu trách nhiệm đặt sân)
                            </span>
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {timing.isActiveUrgent24h && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-1 rounded bg-red-600 text-white">
                            <Flame className="w-3 h-3" />
                            GẤP 24H
                          </span>
                        )}
                        <span
                          className={`text-xs font-bold px-2.5 py-1 rounded shrink-0 ${
                            m.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-900'
                              : m.status === 'cancelled'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-zinc-950 text-white'
                          }`}
                        >
                          {m.status === 'open'
                            ? 'Đang mở'
                            : m.status === 'full'
                            ? 'Đủ người'
                            : m.status === 'completed'
                            ? 'Hoàn tất'
                            : 'Đã hủy'}
                        </span>
                      </div>
                    </div>

                    {/* Team Pairing Status Banner */}
                    {m.status !== 'cancelled' && (
                      <div
                        className={`rounded-lg p-3 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                          isMatched
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Swords
                            className={`w-4 h-4 shrink-0 ${
                              isMatched ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          />
                          {isMatched ? (
                            <span className="font-bold truncate">
                              Đã ghép kèo: {m.teamName} vs {m.opponentTeamName}
                              {m.opponentOwnerName ? ` (${m.opponentOwnerName})` : ''}
                            </span>
                          ) : (
                            <span className="font-semibold">
                              Đang ở mục <strong>Trận đang ghép</strong> · Chờ đội khác nhận kèo
                            </span>
                          )}
                        </div>
                        {isMatched && (m.status === 'open' || m.status === 'full') && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {onOpenMatch && (
                              <button
                                type="button"
                                onClick={() => onOpenMatch(m)}
                                className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <MessageSquare className="w-3 h-3" />
                                {m.pitchBookingStatus === 'booked'
                                  ? 'Chat 2 chủ đội (Đã đặt sân)'
                                  : 'Chat chốt sân & Đặt sân'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleUnpairMatch(m.id)}
                              className="px-2.5 py-1 border border-red-300 bg-white text-red-700 hover:bg-red-50 rounded font-bold text-[11px] shrink-0 cursor-pointer"
                            >
                              Hủy ghép kèo
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Pitch booking reminder for host owner when matched */}
                    {isMatched && m.status !== 'cancelled' && (
                      <div
                        className={`rounded-lg px-3 py-2 border text-xs flex items-center gap-2 ${
                          m.pitchBookingStatus === 'booked'
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        {m.pitchBookingStatus === 'booked' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        ) : (
                          <PhoneCall className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        )}
                        <span className="font-semibold">
                          {m.pitchBookingStatus === 'booked'
                            ? `Đã xác nhận đặt sân${m.pitchBookingNote ? `: ${m.pitchBookingNote}` : '.'}`
                            : 'Bạn là chủ đội gửi yêu cầu ghép trận — hãy chat thống nhất sân và liên hệ sân bóng đặt sân.'}
                        </span>
                      </div>
                    )}

                    {/* Guest Access Mode Toggle */}
                    {m.status !== 'cancelled' && (
                      <div
                        className={`rounded-lg p-3 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                          m.allowGuestPlayers === false
                            ? 'bg-slate-50 border-slate-200 text-slate-800'
                            : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {m.allowGuestPlayers === false ? (
                            <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          ) : (
                            <Globe className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          )}
                          <span className="font-semibold">
                            {m.allowGuestPlayers === false
                              ? 'Đá nội bộ · Chỉ thành viên đội được tham gia'
                              : 'Đang mở cho khách vãn lai tham gia'}
                          </span>
                        </div>
                        {(m.status === 'open' || m.status === 'full') && (
                          <button
                            type="button"
                            disabled={togglingGuestMatchId === m.id}
                            onClick={() => void handleToggleGuestAccess(m)}
                            className={`px-2.5 py-1 rounded font-bold text-[11px] shrink-0 transition-colors cursor-pointer ${
                              m.allowGuestPlayers === false
                                ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {togglingGuestMatchId === m.id
                              ? 'Đang cập nhật...'
                              : m.allowGuestPlayers === false
                              ? 'Mở cho khách vãn lai'
                              : 'Chuyển về đá nội bộ'}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 bg-slate-50 rounded-lg p-3 text-xs tabular-nums">
                      <div>
                        <span className="text-slate-500 block">Hiện có / Cần tìm</span>
                        <strong className="text-zinc-950">
                          {m.slotsFilled}/{m.slotsNeeded}
                          {timing.missingSlots > 0 && m.status === 'open' && (
                            <span className="text-orange-600 font-bold ml-1">
                              (Thiếu {timing.missingSlots})
                            </span>
                          )}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Phí / người</span>
                        <strong className="text-emerald-700">{formatVND(m.pricePerPlayer)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Chi phí sân</span>
                        <strong className="text-zinc-950">{formatVND(m.organizationCost)}</strong>
                      </div>
                    </div>

                    {/* Urgent 24H Recruitment Control Panel */}
                    {(m.status === 'open' || m.status === 'full') && (
                      <div
                        className={`rounded-xl p-3.5 border space-y-3 ${
                          timing.isActiveUrgent24h
                            ? 'bg-orange-50/90 border-orange-300'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-extrabold text-zinc-950">
                              <Flame
                                className={`w-4 h-4 shrink-0 ${
                                  timing.isActiveUrgent24h ? 'text-red-600' : 'text-orange-600'
                                }`}
                              />
                              <span>
                                {timing.isActiveUrgent24h
                                  ? 'ĐANG BẬT TÌM NGƯỜI GẤP 24H'
                                  : 'Chế độ tìm người GẤP 24H'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                              Hiện có <strong className="text-zinc-950">{m.slotsFilled}</strong> · Cần
                              tìm <strong className="text-zinc-950">{m.slotsNeeded}</strong> · Còn
                              trống{' '}
                              <strong
                                className={
                                  timing.missingSlots > 0 ? 'text-red-600' : 'text-emerald-700'
                                }
                              >
                                {timing.missingSlots} vị trí
                              </strong>
                              {timing.diffMs > 0 && (
                                <span className="ml-1.5 inline-flex items-center gap-1 text-slate-500">
                                  · <Clock className="w-3 h-3 inline" /> Còn {timing.remainingText}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isUrgentBusy}
                              onClick={() =>
                                isEditingUrgent
                                  ? setEditingUrgentMatchId(null)
                                  : openUrgentEditor(m)
                              }
                              className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              {isEditingUrgent ? 'Đóng chỉnh sửa' : 'Chỉnh số lượng'}
                            </button>

                            {timing.isActiveUrgent24h ? (
                              <button
                                type="button"
                                disabled={isUrgentBusy}
                                onClick={() =>
                                  void handleUpdateUrgent24h(m, { enabled: false })
                                }
                                className="px-3 py-1.5 bg-white border border-red-300 hover:bg-red-50 text-red-700 rounded-lg text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                              >
                                {isUrgentBusy ? 'Đang tắt...' : 'Hủy tìm gấp 24H'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isUrgentBusy || !timing.canEnableUrgent24h}
                                onClick={() =>
                                  void handleUpdateUrgent24h(m, { enabled: true })
                                }
                                title={
                                  timing.missingSlots <= 0
                                    ? 'Trận đã đủ người'
                                    : !timing.within24h
                                    ? 'Chỉ bật được khi trận còn không quá 24 giờ trước giờ thi đấu'
                                    : 'Đẩy trận lên đầu danh sách và thông báo cầu thủ gần khu vực'
                                }
                                className="px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:bg-slate-300 disabled:text-slate-600 text-white rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                              >
                                <Flame className="w-3.5 h-3.5" />
                                {isUrgentBusy ? 'Đang bật...' : 'TÌM NGƯỜI GẤP 24H'}
                              </button>
                            )}
                          </div>
                        </div>

                        {!timing.isActiveUrgent24h &&
                          timing.missingSlots > 0 &&
                          !timing.within24h &&
                          timing.diffMs > 0 && (
                            <p className="text-[11px] text-slate-500">
                              Nút <strong>TÌM NGƯỜI GẤP 24H</strong> tự động mở khi trận còn không quá
                              24 giờ trước giờ bóng lăn (hiện còn {timing.remainingText}).
                            </p>
                          )}

                        {timing.isActiveUrgent24h && m.urgentNote && !isEditingUrgent && (
                          <p className="text-xs text-orange-950 bg-white/80 border border-orange-200 rounded-lg px-2.5 py-1.5">
                            Ghi chú tuyển gấp: <strong>{m.urgentNote}</strong>
                          </p>
                        )}

                        {isEditingUrgent && (
                          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-zinc-950">
                                Tổng số cầu thủ cần tìm (tối thiểu {Math.max(1, m.slotsFilled)}, tối đa 30):
                              </span>
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setUrgentSlotsDraft((prev) =>
                                      Math.max(Math.max(1, m.slotsFilled), prev - 1)
                                    )
                                  }
                                  className="w-7 h-7 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                                  aria-label="Giảm số lượng cần tìm"
                                >
                                  <Minus className="w-3.5 h-3.5 text-zinc-900" />
                                </button>
                                <input
                                  type="number"
                                  min={Math.max(1, m.slotsFilled)}
                                  max={30}
                                  value={urgentSlotsDraft}
                                  onChange={(e) => {
                                    const val = Math.round(Number(e.target.value) || 0);
                                    setUrgentSlotsDraft(
                                      Math.max(Math.max(1, m.slotsFilled), Math.min(30, val))
                                    );
                                  }}
                                  className="w-16 h-7 text-center border border-slate-300 rounded-lg text-xs font-extrabold tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setUrgentSlotsDraft((prev) => Math.min(30, prev + 1))
                                  }
                                  className="w-7 h-7 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                                  aria-label="Tăng số lượng cần tìm"
                                >
                                  <Plus className="w-3.5 h-3.5 text-zinc-900" />
                                </button>
                              </div>
                            </div>

                            <input
                              type="text"
                              maxLength={200}
                              value={urgentNoteDraft}
                              onChange={(e) => setUrgentNoteDraft(e.target.value)}
                              placeholder="Ghi chú tuyển gấp (VD: Cần gấp 1 thủ môn và 2 hậu vệ, đá vui vẻ)..."
                              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                            />

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-600 tabular-nums">
                                Sau cập nhật: còn thiếu{' '}
                                <strong className="text-red-600">
                                  {Math.max(0, urgentSlotsDraft - m.slotsFilled)} chỗ
                                </strong>
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isUrgentBusy}
                                  onClick={() =>
                                    void handleUpdateUrgent24h(m, {
                                      slotsNeeded: urgentSlotsDraft,
                                      urgentNote: urgentNoteDraft,
                                    })
                                  }
                                  className="px-3 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {isUrgentBusy ? 'Đang lưu...' : 'Lưu số lượng'}
                                </button>
                                {!timing.isActiveUrgent24h &&
                                  timing.within24h &&
                                  urgentSlotsDraft > m.slotsFilled && (
                                    <button
                                      type="button"
                                      disabled={isUrgentBusy}
                                      onClick={() =>
                                        void handleUpdateUrgent24h(m, {
                                          enabled: true,
                                          slotsNeeded: urgentSlotsDraft,
                                          urgentNote: urgentNoteDraft,
                                        })
                                      }
                                      className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                                    >
                                      Lưu &amp; Bật GẤP 24H
                                    </button>
                                  )}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Automated 6h / 2h Shortage Warning Callout */}
                        {(timing.isShortageUnder2h || timing.isShortageUnder6h) && (
                          <div
                            className={`rounded-lg p-3 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                              timing.isShortageUnder2h
                                ? 'bg-red-50 border-red-300 text-red-950'
                                : 'bg-amber-50 border-amber-300 text-amber-950'
                            }`}
                          >
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <AlertTriangle
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  timing.isShortageUnder2h ? 'text-red-600' : 'text-amber-600'
                                }`}
                              />
                              <div>
                                <p className="font-extrabold">
                                  {timing.isShortageUnder2h
                                    ? `Cảnh báo khẩn (còn ${timing.remainingText}): Trận vẫn thiếu ${timing.missingSlots} người!`
                                    : `Cảnh báo dưới 6 giờ (còn ${timing.remainingText}): Vẫn còn thiếu ${timing.missingSlots} vị trí.`}
                                </p>
                                <p className="text-[11px] opacity-90 mt-0.5">
                                  {timing.isShortageUnder2h
                                    ? 'Nếu không kịp gom đủ người, hãy hủy trận để hệ thống tự động thông báo và hoàn 100% phí cho toàn bộ người đã thanh toán.'
                                    : 'Nên bật GẤP 24H để đẩy trận lên đầu danh sách và gửi cảnh báo cho cầu thủ gần sân.'}
                                </p>
                              </div>
                            </div>
                            {timing.isShortageUnder2h && (
                              <button
                                type="button"
                                disabled={cancellingMatchId === m.id}
                                onClick={() =>
                                  void handleMatchAction(
                                    m.id,
                                    'cancel',
                                    undefined,
                                    'insufficient_players'
                                  )
                                }
                                className="px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-extrabold shrink-0 cursor-pointer"
                              >
                                {cancellingMatchId === m.id
                                  ? 'Đang hủy & hoàn tiền...'
                                  : 'Hủy do thiếu người & Hoàn 100%'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {(m.status === 'open' || m.status === 'full') && (
                      <div className="space-y-3 pt-1">
                        {attendanceMatchId === m.id &&
                          (() => {
                            const matchPaidApps = ownerApplications.filter(
                              (a) =>
                                a.matchId === m.id &&
                                a.status === 'paid' &&
                                a.paymentStatus === 'paid'
                            );
                            const uniquePaidPlayers = Array.from(
                              new Map(matchPaidApps.map((a) => [a.playerUid, a])).values()
                            );
                            const withdrawnApps = ownerApplications.filter(
                              (a) => a.matchId === m.id && a.status === 'withdrawn'
                            );
                            const presentUids = uniquePaidPlayers
                              .filter((a) => presentUidMap[a.playerUid] !== false)
                              .map((a) => a.playerUid);
                            const previewVnd = presentUids.length * 100;
                            const previewPoints = (previewVnd / 1000).toFixed(1);

                            return (
                              <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <p className="text-xs font-extrabold text-emerald-950">
                                      Điểm danh cầu thủ &amp; Cộng điểm Football Reward
                                    </p>
                                    <p className="text-[11px] text-emerald-800">
                                      Chỉ cầu thủ đã thanh toán và được xác nhận có mặt mới nhận +0,1 điểm (+100 đ).
                                    </p>
                                  </div>
                                  {uniquePaidPlayers.length > 0 && (
                                    <div className="flex items-center gap-2 text-[11px] font-bold">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const all: Record<string, boolean> = {};
                                          uniquePaidPlayers.forEach((a) => {
                                            all[a.playerUid] = true;
                                          });
                                          setPresentUidMap(all);
                                        }}
                                        className="text-emerald-800 hover:underline cursor-pointer"
                                      >
                                        Chọn tất cả
                                      </button>
                                      <span className="text-slate-300">·</span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const none: Record<string, boolean> = {};
                                          uniquePaidPlayers.forEach((a) => {
                                            none[a.playerUid] = false;
                                          });
                                          setPresentUidMap(none);
                                        }}
                                        className="text-slate-600 hover:underline cursor-pointer"
                                      >
                                        Bỏ chọn
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {uniquePaidPlayers.length === 0 ? (
                                  <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg p-2.5">
                                    Trận này chưa có cầu thủ nào đăng ký thanh toán phí qua hệ thống. Bạn vẫn có thể xác nhận hoàn tất trận đấu.
                                  </p>
                                ) : (
                                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                                    {uniquePaidPlayers.map((app) => {
                                      const checked = presentUidMap[app.playerUid] !== false;
                                      return (
                                        <label
                                          key={app.id}
                                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                                            checked
                                              ? 'bg-white border-emerald-300 text-zinc-950'
                                              : 'bg-slate-50 border-slate-200 text-slate-500'
                                          }`}
                                        >
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            <input
                                              type="checkbox"
                                              checked={checked}
                                              onChange={(e) =>
                                                setPresentUidMap((prev) => ({
                                                  ...prev,
                                                  [app.playerUid]: e.target.checked,
                                                }))
                                              }
                                              className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                                            />
                                            <div className="min-w-0">
                                              <p className="font-bold truncate">{app.playerName}</p>
                                              <p className="text-[11px] text-slate-500 truncate">
                                                {app.playerPosition} · Đã thanh toán {formatVND(app.ticketPrice)}
                                              </p>
                                            </div>
                                          </div>
                                          <span
                                            className={`text-[11px] font-bold shrink-0 tabular-nums ${
                                              checked ? 'text-emerald-700' : 'text-red-600'
                                            }`}
                                          >
                                            {checked ? 'Có mặt (+0,1 điểm)' : 'Vắng mặt (0 điểm)'}
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}

                                {withdrawnApps.length > 0 && (
                                  <div className="text-[11px] text-slate-500 bg-white/80 border border-slate-200 rounded-lg px-2.5 py-2">
                                    Đã rút khỏi trận ({withdrawnApps.length} người — không nhận điểm):{' '}
                                    {withdrawnApps.map((w) => w.playerName).join(', ')}
                                  </div>
                                )}

                                {(() => {
                                  const actualPaidCollected = matchPaidApps.reduce(
                                    (sum, a) => sum + Math.max(0, Math.round(Number(a.ticketPrice || a.totalPayable || 0))),
                                    0
                                  );
                                  const retainedCancelFees = withdrawnApps.reduce(
                                    (sum, a) =>
                                      sum +
                                      Math.max(
                                        0,
                                        Math.round(
                                          Number(a.cancellationFeeAmount ?? a.ownerRetainedFeeAmount ?? 0)
                                        )
                                      ),
                                    0
                                  );
                                  const totalActualCollected = actualPaidCollected + retainedCancelFees;
                                  const editablePitchFee =
                                    completePitchFeeMap[m.id] ?? Math.max(0, Math.round(Number(m.organizationCost || 0)));
                                  const settlement = calculateMatchFeeBreakdown({
                                    totalCollected: totalActualCollected,
                                    pitchRentalFee: editablePitchFee,
                                    platformFeeRate: settings.platformFeePercent,
                                  });

                                  return (
                                    <div className="bg-zinc-950 text-white rounded-xl p-3.5 space-y-2 text-[11px]">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="font-bold text-emerald-400 uppercase tracking-wider">
                                          Quyết toán minh bạch trước khi xác nhận hoàn thành
                                        </p>
                                      </div>

                                      <div className="flex flex-wrap items-center justify-between gap-2 bg-white/5 border border-white/10 rounded-lg px-2.5 py-2">
                                        <label
                                          htmlFor={`pitch-fee-${m.id}`}
                                          className="text-slate-200 font-semibold"
                                        >
                                          Chi phí thuê sân thực tế (VNĐ):
                                        </label>
                                        <input
                                          id={`pitch-fee-${m.id}`}
                                          type="number"
                                          min={0}
                                          max={100000000}
                                          step={10000}
                                          value={editablePitchFee}
                                          onChange={(e) =>
                                            setCompletePitchFeeMap((prev) => ({
                                              ...prev,
                                              [m.id]: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                            }))
                                          }
                                          className="w-36 px-2.5 py-1 bg-zinc-900 border border-white/20 rounded text-right font-bold text-white tabular-nums"
                                        />
                                      </div>

                                      <div className="space-y-1.5 tabular-nums">
                                        <div className="flex justify-between text-slate-300">
                                          <span>
                                            Tổng tiền người chơi đóng
                                            {retainedCancelFees > 0
                                              ? ` (gồm ${formatVND(retainedCancelFees)} phí hủy)`
                                              : ` (${uniquePaidPlayers.length} người)`}
                                          </span>
                                          <strong className="text-white">
                                            {formatVND(settlement.totalCollected)}
                                          </strong>
                                        </div>
                                        <div className="flex justify-between text-slate-300">
                                          <span>Chi phí thuê sân</span>
                                          <span>-{formatVND(settlement.pitchRentalFee)}</span>
                                        </div>
                                        <div className="flex justify-between text-slate-200 pt-1 border-t border-white/10">
                                          <span>Lợi nhuận thực tế của chủ đội</span>
                                          <strong
                                            className={
                                              settlement.teamProfit > 0
                                                ? 'text-emerald-300'
                                                : 'text-amber-300'
                                            }
                                          >
                                            {formatVND(settlement.teamProfit)}
                                          </strong>
                                        </div>
                                        <div className="flex justify-between text-slate-300">
                                          <span>Phần trăm phí website</span>
                                          <strong className="text-white">
                                            {settlement.platformFeeRate}%
                                          </strong>
                                        </div>
                                        <div className="flex justify-between text-slate-300">
                                          <span>Số tiền website thu</span>
                                          <strong className="text-amber-300">
                                            {settlement.teamProfit <= 0
                                              ? '0 đ (Lợi nhuận ≤ 0)'
                                              : `-${formatVND(settlement.platformFee)}`}
                                          </strong>
                                        </div>
                                        <div className="flex justify-between text-xs font-extrabold pt-1.5 border-t border-white/15">
                                          <span>Số tiền chủ đội nhận sau khi trừ phí</span>
                                          <span
                                            className={
                                              settlement.ownerReceives >= 0
                                                ? 'text-emerald-400'
                                                : 'text-rose-400'
                                            }
                                          >
                                            {formatVND(settlement.ownerReceives)}
                                          </span>
                                        </div>
                                        <div className="flex justify-between text-[10px] text-slate-400">
                                          <span>Tiền cộng vào Ví khả dụng sau quyết toán</span>
                                          <span className="text-white font-semibold">
                                            +{formatVND(settlement.ownerWalletPayout)}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })()}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/80">
                                  <span className="text-[11px] font-semibold text-emerald-950 tabular-nums">
                                    Cộng thưởng: +{previewPoints} điểm ({formatVND(previewVnd)}) cho{' '}
                                    {presentUids.length}/{uniquePaidPlayers.length} cầu thủ
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setAttendanceMatchId(null)}
                                      className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                                    >
                                      Đóng
                                    </button>
                                    <button
                                      type="button"
                                      disabled={completingMatchId === m.id}
                                      onClick={() =>
                                        void handleMatchAction(
                                          m.id,
                                          'complete',
                                          presentUids,
                                          undefined,
                                          completePitchFeeMap[m.id] ?? m.organizationCost
                                        )
                                      }
                                      className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      {completingMatchId === m.id
                                        ? 'Đang quyết toán & cộng điểm...'
                                        : 'Xác nhận hoàn tất & quyết toán'}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })()}

                        <div className="flex flex-wrap gap-3">
                          {(isMatched || m.slotsFilled > 0) && attendanceMatchId !== m.id && (
                            <button
                              type="button"
                              onClick={() => openAttendancePanel(m.id)}
                              className="flex-1 py-2 px-3 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              Điểm danh &amp; Hoàn thành
                            </button>
                          )}
                          {confirmCancelMatchId === m.id ? (
                            <div className={`flex items-center gap-2 ${isMatched ? '' : 'flex-1 justify-end'}`}>
                              <button
                                type="button"
                                disabled={cancellingMatchId === m.id}
                                onClick={() => void handleMatchAction(m.id, 'cancel')}
                                className="py-2 px-3 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
                              >
                                {cancellingMatchId === m.id
                                  ? 'Đang hủy...'
                                  : isMatched
                                  ? 'Xác nhận hủy trận'
                                  : 'Xác nhận hủy tìm trận'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmCancelMatchId(null)}
                                className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                              >
                                Giữ lại
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCancelMatchId(m.id)}
                              className={`py-2 px-3 border border-red-300 text-red-700 hover:bg-red-50 text-xs font-bold rounded-lg cursor-pointer ${
                                isMatched || m.slotsFilled > 0 ? '' : 'flex-1'
                              }`}
                            >
                              {isMatched
                                ? 'Hủy trận & Hoàn tiền'
                                : m.slotsFilled > 0
                                ? 'Hủy tìm trận & Hoàn tiền'
                                : 'Hủy tìm trận'}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {pairedOpponentMatches.length > 0 && (
            <div className="space-y-4">
              <div className="border-t border-slate-200 pt-6">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Kèo đối kháng đã bắt
                </p>
                <h3 className="text-lg font-extrabold text-zinc-950 mt-0.5">
                  Trận đội bạn đã ghép với đội khác ({pairedOpponentMatches.length})
                </h3>
              </div>
              <div className="grid md:grid-cols-2 gap-5">
                {pairedOpponentMatches.map((m) => (
                  <div
                    key={`paired-${m.id}`}
                    className="bg-white border border-emerald-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-emerald-700">
                          {m.fieldType} · {m.matchDate} · {m.startTime}-{m.endTime}
                        </span>
                        <h4 className="text-base font-bold text-zinc-950 mt-0.5">{m.title}</h4>
                        <p className="text-xs text-slate-500 mt-0.5">{m.pitchAddress}</p>
                        {m.pitchPhone && (
                          <p className="text-xs font-semibold text-emerald-800 mt-1 inline-flex items-center gap-1.5 tabular-nums">
                            <PhoneCall className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>SĐT sân:</span>
                            <a href={`tel:${m.pitchPhone}`} className="underline hover:text-emerald-950">
                              {m.pitchPhone}
                            </a>
                          </p>
                        )}
                      </div>
                      <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-900 text-xs font-bold shrink-0">
                        Đã ghép kèo
                      </span>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-bold text-zinc-900 flex items-center justify-between gap-2">
                      <span>{m.teamName} ({m.ownerName})</span>
                      <span className="text-emerald-700">VS</span>
                      <span>{m.opponentTeamName}</span>
                    </div>
                    {(m.status === 'open' || m.status === 'full') && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-[11px] font-bold px-2 py-1 rounded inline-flex items-center gap-1 ${
                            m.pitchBookingStatus === 'booked'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {m.pitchBookingStatus === 'booked' ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              Chủ đội chủ nhà đã đặt sân
                            </>
                          ) : (
                            <>
                              <PhoneCall className="w-3 h-3" />
                              Chờ chủ đội chủ nhà đặt sân
                            </>
                          )}
                        </span>
                        <div className="flex items-center gap-2">
                          {onOpenMatch && (
                            <button
                              type="button"
                              onClick={() => onOpenMatch(m)}
                              className="px-3 py-1.5 bg-zinc-950 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              Chat chốt sân
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleUnpairMatch(m.id)}
                            className="px-3.5 py-1.5 border border-red-300 text-red-700 hover:bg-red-50 rounded-lg text-xs font-bold cursor-pointer"
                          >
                            Hủy ghép kèo
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'revenue' && (
        <div className="space-y-8">
          {loadingDashboard && !dashboard ? (
            <div className="p-10 text-center text-sm text-slate-500">Đang tải dữ liệu doanh thu...</div>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Tổng doanh thu gộp',
                    val: formatVND(dashboard?.metrics.grossRevenue || 0),
                    icon: TrendingUp,
                  },
                  {
                    label: 'Lợi nhuận ròng (sau phí & sân)',
                    val: formatVND(dashboard?.metrics.netProfit || 0),
                    icon: Banknote,
                  },
                  {
                    label: 'Số dư chờ quyết toán',
                    val: formatVND(dashboard?.metrics.pendingBalance || 0),
                    icon: Users,
                  },
                  {
                    label: 'Số dư khả dụng rút tiền',
                    val: formatVND(dashboard?.metrics.availableBalance || 0),
                    icon: Wallet,
                  },
                ].map((c) => (
                  <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-5">
                    <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
                      <span>{c.label}</span>
                      <c.icon className="w-4 h-4 text-emerald-700" />
                    </div>
                    <p className="text-2xl font-extrabold text-zinc-950 mt-2 tabular-nums">
                      {c.val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <div>
                    <h3 className="text-base font-extrabold text-zinc-950">Rút tiền tự động về ngân hàng</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Chi hộ tự động PayOS: 2.000đ – 500.000đ/lần · Tối đa 2.000.000đ/24h
                    </p>
                  </div>
                  <div className="text-xs text-slate-600 space-y-1.5 bg-slate-50 p-3.5 rounded-lg border border-slate-200 tabular-nums">
                    <div className="flex justify-between">
                      <span>Phí hủy trận giữ lại (từ cầu thủ rút):</span>
                      <strong className="text-amber-800">
                        {formatVND(dashboard?.metrics.totalCancellationFeeRevenue || 0)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Tổng đã hoàn lại cho cầu thủ:</span>
                      <strong className="text-rose-700">
                        {formatVND(dashboard?.metrics.totalRefundedToPlayers || 0)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Lượt rút / Đã có người thay thế:</span>
                      <strong>
                        {dashboard?.metrics.withdrawnCount || 0} rút ·{' '}
                        {dashboard?.metrics.replacedCount || 0} thay thế
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Vị trí còn trống các trận đang mở:</span>
                      <strong>{dashboard?.metrics.openSlotsTotal ?? totalOpenSlots} chỗ</strong>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-200">
                      <span>Tổng phí nền tảng đã trích:</span>
                      <strong>{formatVND(dashboard?.metrics.totalPlatformFees || 0)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Chi phí tổ chức đã khai báo:</span>
                      <strong>{formatVND(dashboard?.metrics.totalOrganizationCost || 0)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Trận đã hoàn thành / Lượt giữ chỗ:</span>
                      <strong>
                        {dashboard?.metrics.completedMatches || 0} trận ·{' '}
                        {dashboard?.metrics.totalParticipants || 0} lượt
                      </strong>
                    </div>
                  </div>

                  <form onSubmit={handleRequestWithdrawal} className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Số tiền muốn rút (2.000đ – 500.000đ)
                      </label>
                      <input
                        type="number"
                        min={2000}
                        max={500000}
                        step={1}
                        required
                        value={wdAmount}
                        onChange={(e) => setWdAmount(Number(e.target.value))}
                        className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Ngân hàng nhận tiền (Mã BIN NAPAS)
                      </label>
                      <select
                        value={selectedBankCode}
                        onChange={(e) => setSelectedBankCode(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {VIETNAM_BANKS.map((bank) => (
                          <option key={bank.code} value={bank.code}>
                            {bank.name} ({bank.code} · {bank.bin})
                          </option>
                        ))}
                        <option value="CUSTOM">Ngân hàng khác (Nhập tên & BIN 6 số)</option>
                      </select>
                      {selectedBankCode === 'CUSTOM' && (
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            required
                            value={customBankName}
                            onChange={(e) => setCustomBankName(e.target.value)}
                            placeholder="Tên ngân hàng"
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                          />
                          <input
                            type="text"
                            required
                            pattern="\d{6}"
                            maxLength={6}
                            value={customBankBin}
                            onChange={(e) => setCustomBankBin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="Mã BIN 6 số"
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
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
                        placeholder="Nhập số tài khoản"
                        className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Tên chủ tài khoản
                      </label>
                      <input
                        type="text"
                        required
                        value={accountHolderName}
                        onChange={(e) => setAccountHolderName(e.target.value.toUpperCase())}
                        placeholder="NGUYEN VAN A"
                        className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg uppercase"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={requestingWd}
                      className="w-full py-2.5 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      {requestingWd ? 'Đang chuyển khoản PayOS...' : 'Rút tự động về ngân hàng'}
                    </button>
                  </form>
                </div>

                <div className="lg:col-span-7 space-y-6">
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-zinc-950">
                      Lịch sử rút tiền
                    </div>
                    {!dashboard || dashboard.withdrawals.length === 0 ? (
                      <div className="p-6 text-xs text-slate-500">Chưa có lệnh rút tiền nào.</div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {dashboard.withdrawals.map((w) => (
                          <div key={w.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                            <div>
                              <p className="font-bold text-zinc-950 tabular-nums">
                                {formatVND(w.amount)} → {w.bankName} ({w.bankAccountNumber})
                              </p>
                              <p className="text-slate-500 mt-0.5">
                                {w.accountHolderName} · {w.createdAtFormatted}
                              </p>
                              {w.adminNote && (
                                <p className="text-slate-600 mt-0.5">{w.adminNote}</p>
                              )}
                            </div>
                            <span
                              className={`font-bold shrink-0 ${
                                w.status === 'paid'
                                  ? 'text-emerald-700'
                                  : w.status === 'rejected'
                                  ? 'text-red-700'
                                  : w.status === 'approved'
                                  ? 'text-sky-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {w.status === 'paid'
                                ? 'Đã chuyển khoản'
                                : w.status === 'approved'
                                ? 'Đang chuyển PayOS'
                                : w.status === 'rejected'
                                ? 'Thất bại / Hoàn ví'
                                : 'Chờ duyệt'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm text-zinc-950">
                          Lịch sử thu nhập &amp; quyết toán từng trận ({dashboard?.completedMatchSettlements?.length || 0})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Phí website {settings.platformFeePercent}% chỉ áp dụng trên lợi nhuận thực tế sau tiền thuê sân (0 đ nếu lợi nhuận ≤ 0).
                        </p>
                      </div>
                    </div>
                    {!dashboard?.completedMatchSettlements ||
                    dashboard.completedMatchSettlements.length === 0 ? (
                      <div className="p-6 text-xs text-slate-500">
                        Chưa có trận đấu hoàn thành nào được quyết toán.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                        {dashboard.completedMatchSettlements.map((cm) => (
                          <div key={cm.id} className="p-4 space-y-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="font-bold text-zinc-950">{cm.matchTitle}</p>
                              <span className="text-[11px] text-slate-500">
                                {cm.completedAtFormatted} · {cm.presentPlayersCount}/{cm.paidPlayersCount} có mặt
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 tabular-nums">
                              <div>
                                <span className="text-[10px] text-slate-500 block">Tổng người chơi đóng</span>
                                <strong className="text-zinc-950">{formatVND(cm.totalCollected || 0)}</strong>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Chi phí thuê sân</span>
                                <strong className="text-slate-700">-{formatVND(cm.pitchRentalFee || 0)}</strong>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Lợi nhuận trước phí</span>
                                <strong
                                  className={
                                    (cm.teamProfit || 0) > 0 ? 'text-emerald-700' : 'text-amber-700'
                                  }
                                >
                                  {formatVND(cm.teamProfit || 0)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">
                                  Phí website ({cm.platformFeeRate ?? settings.platformFeePercent}%)
                                </span>
                                <strong className="text-amber-800">
                                  {formatVND(cm.platformFeeAmount || 0)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Chủ đội nhận sau phí</span>
                                <strong
                                  className={
                                    (cm.ownerReceives || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                  }
                                >
                                  {formatVND(cm.ownerReceives || 0)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Quyết toán vào ví</span>
                                <strong className="text-zinc-950">+{formatVND(cm.settledAmount || 0)}</strong>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-zinc-950">
                      Lịch sử giao dịch thu phí, quyết toán, phí hủy &amp; hoàn tiền
                    </div>
                    {!dashboard || dashboard.recentTransactions.length === 0 ? (
                      <div className="p-6 text-xs text-slate-500">Chưa phát sinh giao dịch trận đấu.</div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                        {dashboard.recentTransactions.map((tx) => {
                          const isRefundOut =
                            tx.type === 'refund' || tx.type === 'replacement_refund';
                          const isCancelFee = tx.type === 'cancellation_fee';
                          const isTeamCreation = tx.type === 'team_creation';
                          const isMatchSettlement = tx.type === 'match_settlement';
                          const typeBadge = isMatchSettlement
                            ? { label: 'Quyết toán trận', cls: 'bg-emerald-700 text-white' }
                            : isTeamCreation
                              ? { label: 'Phí mở đội', cls: 'bg-zinc-900 text-white' }
                              : isCancelFee
                                ? { label: 'Phí hủy', cls: 'bg-amber-100 text-amber-900' }
                                : tx.type === 'replacement_refund'
                                  ? { label: 'Hoàn thay thế', cls: 'bg-sky-100 text-sky-900' }
                                  : tx.type === 'refund'
                                    ? { label: 'Hoàn tiền', cls: 'bg-rose-100 text-rose-900' }
                                    : { label: 'Thu trận', cls: 'bg-emerald-100 text-emerald-900' };

                          return (
                            <div
                              key={tx.id}
                              className="p-4 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${typeBadge.cls}`}
                                  >
                                    {typeBadge.label}
                                  </span>
                                  <p className="font-semibold text-zinc-950 truncate">
                                    {tx.description}
                                  </p>
                                </div>
                                <p className="text-slate-500 mt-0.5 tabular-nums">
                                  {tx.createdAtFormatted} · Gốc: {formatVND(tx.grossAmount)}
                                  {typeof tx.pitchRentalFee === 'number'
                                    ? ` · Sân: ${formatVND(tx.pitchRentalFee)}`
                                    : ''}
                                  {tx.platformFeeAmount > 0
                                    ? ` · Phí website: ${formatVND(tx.platformFeeAmount)}`
                                    : isMatchSettlement
                                      ? ' · Phí website: 0 đ'
                                      : ''}
                                </p>
                              </div>
                              <span
                                className={`font-extrabold tabular-nums shrink-0 ${
                                  isRefundOut || isTeamCreation
                                    ? 'text-rose-700'
                                    : isCancelFee
                                      ? 'text-amber-800'
                                      : 'text-emerald-700'
                                }`}
                              >
                                {isRefundOut || isTeamCreation
                                  ? `-${formatVND(tx.grossAmount)}`
                                  : `+${formatVND(tx.netOwnerAmount)}`}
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

      {tab === 'my_team' && (
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          <form
            onSubmit={handleSaveTeam}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
          >
            <h2 className="text-lg font-extrabold text-zinc-950">
              {primaryTeam ? 'Chỉnh sửa hồ sơ đội bóng' : 'Khởi tạo đội bóng mới'}
            </h2>

            {primaryTeam && isCancelPending && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-1.5 text-xs">
                <p className="font-bold text-sm">
                  Đội bóng đang chờ Quản trị viên duyệt hủy (Không hoàn tiền)
                </p>
                <p>
                  <strong>Lý do đã gửi:</strong>{' '}
                  {activePendingCancelReq?.reason || primaryTeam.cancelReason || 'Đang xử lý'}
                </p>
                <p className="text-amber-800">
                  Trong thời gian chờ duyệt, bạn không thể chỉnh sửa hồ sơ đội hoặc tạo trận mới. Toàn bộ phí mở đội và phí gia nhập sẽ không được hoàn lại khi Admin duyệt hủy.
                </p>
              </div>
            )}

            {!primaryTeam && (() => {
              const creationFee = Math.max(
                0,
                Number(settings.teamCreationFee ?? DEFAULT_TEAM_CREATION_FEE)
              );
              const refRatio = getTeamCreationRefRatioPercent(creationFee);
              const currentBalance = wallet?.availableBalance ?? profile?.walletBalance ?? 0;
              const notEnough = currentBalance < creationFee;
              return (
                <div
                  className={`p-4 rounded-xl border space-y-2.5 text-xs ${
                    notEnough || teamInsufficientError
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-sm tabular-nums">
                      Phí thành lập đội bóng: {formatVND(creationFee)} (thanh toán 1 lần)
                    </span>
                    <span className="font-semibold tabular-nums">
                      Số dư ví của bạn: <strong>{formatVND(currentBalance)}</strong>
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-1.5 text-[11px] bg-white/70 rounded-lg p-2.5 border border-black/5">
                    <div>
                      <strong>Không có phí duy trì hằng tháng</strong> · Thanh toán cố định 1 lần khi mở đội.
                    </div>
                    <div>
                      Tỷ lệ tham chiếu: <strong className="tabular-nums">{refRatio}%</strong> trên mốc{' '}
                      <strong className="tabular-nums">1.000.000 VNĐ</strong>.
                    </div>
                  </div>
                  <p className="leading-relaxed opacity-90">
                    Phí giao dịch trận đấu: website chỉ thu{' '}
                    <strong className="tabular-nums">{settings.platformFeePercent}%</strong> trên lợi
                    nhuận thực tế của chủ đội sau khi trừ tiền thuê sân (chỉ tính sau khi trận hoàn
                    thành; nếu lợi nhuận ≤ 0 thì phí giao dịch bằng <strong>0 đ</strong>).
                  </p>
                  {(notEnough || teamInsufficientError) && onOpenTopup && (
                    <button
                      type="button"
                      onClick={onOpenTopup}
                      className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors"
                    >
                      Nạp thêm tiền vào Ví ngay
                    </button>
                  )}
                </div>
              );
            })()}

            <div className="flex items-center gap-4">
              <div className="w-20 h-20 rounded-xl overflow-hidden bg-zinc-900 border border-slate-200 shrink-0">
                <ResilientImage
                  src={teamLogoUrl}
                  alt="Logo đội bóng"
                  className="w-full h-full object-cover"
                />
              </div>
              <label className="px-4 py-2 border border-slate-300 hover:border-emerald-700 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-2">
                <Upload className="w-4 h-4 text-emerald-700" />
                {uploadingImage ? 'Đang tải...' : 'Tải logo đội bóng'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadImage('teams', f, setTeamLogoUrl);
                  }}
                />
              </label>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tên đội bóng *</label>
                <input
                  type="text"
                  required
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="VD: Sài Gòn United FC"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mã viết tắt *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={6}
                  value={shortCode}
                  onChange={(e) => setShortCode(e.target.value.toUpperCase())}
                  placeholder="SGU"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg font-mono uppercase"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Khu vực hoạt động</label>
                <select
                  value={teamArea}
                  onChange={(e) => setTeamArea(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {AREAS_LIST.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Phí gia nhập đội (VNĐ / thành viên) *
                </label>
                <input
                  type="number"
                  required
                  min={10000}
                  max={10000000}
                  step={10000}
                  value={joinFee}
                  onChange={(e) => setJoinFee(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Bạn nhận {100 - settings.platformFeePercent}% phí gia nhập trực tiếp vào Ví.
                </p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">SĐT liên hệ đội</label>
                <input
                  type="tel"
                  value={teamPhone}
                  onChange={(e) => setTeamPhone(e.target.value)}
                  placeholder="0901234567"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email liên hệ đội</label>
                <input
                  type="email"
                  value={teamEmail}
                  onChange={(e) => setTeamEmail(e.target.value)}
                  placeholder="contact@team.vn"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Giới thiệu đội bóng</label>
              <textarea
                rows={3}
                value={teamDesc}
                onChange={(e) => setTeamDesc(e.target.value)}
                placeholder="Lịch sinh hoạt cố định, phong cách thi đấu, tiêu chí tuyển thành viên..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={savingTeam || uploadingImage || isCancelPending}
              className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-bold rounded-lg"
            >
              {savingTeam
                ? 'Đang xử lý...'
                : primaryTeam
                ? 'Cập nhật đội bóng'
                : `Thanh toán ${formatVND(Math.max(0, Number(settings.teamCreationFee ?? DEFAULT_TEAM_CREATION_FEE)))} & Tạo đội`}
            </button>
          </form>

          <div className="lg:col-span-5 space-y-6">
            {primaryTeam && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-700" />
                    Thành viên đội ({teamMembers.length || primaryTeam.memberCount || 1})
                  </h3>
                  <span className="text-xs font-bold text-emerald-700 tabular-nums">
                    Phí gia nhập: {formatVND(primaryTeam.joinFee ?? 100000)}
                  </span>
                </div>
                {teamMembers.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">
                    Chưa có thành viên mới ngoài Chủ đội. Chia sẻ đội bóng ở mục Đội bóng để tuyển thêm thành viên trả phí gia nhập.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto">
                    {teamMembers.map((m) => (
                      <div key={m.uid} className="px-5 py-3 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-bold text-zinc-950">{m.name}</p>
                          <p className="text-slate-500">
                            {m.position} · {m.skillLevel || 'Phong trào'}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                            m.role === 'owner'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {m.role === 'owner' ? 'Chủ đội' : 'Thành viên'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {primaryTeam && !isCancelPending && (
              <div className="bg-white border border-red-200 rounded-2xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-red-900">Hủy / Giải thể đội bóng</h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Yêu cầu hủy đội phải nêu rõ lý do, được Quản trị viên xét duyệt và{' '}
                      <strong className="text-red-700">KHÔNG hoàn tiền</strong> (phí khởi tạo đội và phí gia nhập thành viên).
                    </p>
                  </div>
                </div>

                {!cancelFormOpen ? (
                  <button
                    type="button"
                    onClick={() => setCancelFormOpen(true)}
                    className="px-4 py-2 border border-red-300 text-red-700 hover:bg-red-50 text-xs font-bold rounded-lg transition-colors cursor-pointer"
                  >
                    Hủy đội bóng
                  </button>
                ) : (
                  <form onSubmit={handleRequestCancelTeam} className="space-y-3 pt-2 border-t border-red-100">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Lý do hủy đội bóng *
                      </label>
                      <textarea
                        rows={3}
                        required
                        minLength={5}
                        maxLength={400}
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Nhập lý do cụ thể (VD: Đội tạm ngưng hoạt động dài hạn, thay đổi cơ cấu nhân sự...)"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600"
                      />
                    </div>
                    <label className="flex items-start gap-2.5 text-xs text-slate-700 bg-red-50 border border-red-200 p-3 rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ackNoRefund}
                        onChange={(e) => setAckNoRefund(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-red-700 shrink-0"
                      />
                      <span>
                        Tôi xác nhận đã đọc kỹ: yêu cầu hủy đội bóng cần Quản trị viên phê duyệt và{' '}
                        <strong className="text-red-800">sẽ KHÔNG được hoàn tiền</strong>.
                      </span>
                    </label>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCancelFormOpen(false);
                          setCancelReason('');
                          setAckNoRefund(false);
                        }}
                        className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-zinc-950"
                      >
                        Đóng
                      </button>
                      <button
                        type="submit"
                        disabled={submittingCancel}
                        className="px-4 py-2 bg-red-700 hover:bg-red-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg"
                      >
                        {submittingCancel ? 'Đang gửi...' : 'Gửi yêu cầu hủy đội'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {teamCancellationRequests.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-xs uppercase tracking-wider text-slate-600">
                  Lịch sử yêu cầu hủy đội bóng
                </div>
                <div className="divide-y divide-slate-100">
                  {teamCancellationRequests.map((reqItem) => (
                    <div key={reqItem.id} className="p-4 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-zinc-950">
                          {reqItem.teamName} ({reqItem.shortCode})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                            reqItem.status === 'approved'
                              ? 'bg-red-100 text-red-800'
                              : reqItem.status === 'rejected'
                              ? 'bg-slate-100 text-slate-700'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {reqItem.status === 'approved'
                            ? 'Đã duyệt hủy (Không hoàn tiền)'
                            : reqItem.status === 'rejected'
                            ? 'Bị từ chối'
                            : 'Chờ Admin duyệt'}
                        </span>
                      </div>
                      <p className="text-slate-600">Lý do: {reqItem.reason}</p>
                      {reqItem.adminNote && (
                        <p className="text-slate-500">Phản hồi Admin: {reqItem.adminNote}</p>
                      )}
                      <p className="text-[11px] text-slate-400">{reqItem.createdAtFormatted}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
