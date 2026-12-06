import React, { useMemo, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Activity,
  Award,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Lock,
  MapPin,
  PlusCircle,
  ShieldCheck,
  Timer,
  Users,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  AREAS_LIST,
  COMBINE_TEST_RUBRIC,
  HUB_IMAGES,
  POSITIONS_LIST,
  SHOWCASE_COMBINE_SESSIONS,
  formatVND,
} from '../data/hubAssets';
import {
  BLUEPRINT_LIMITS,
  db,
  sanitizeDocId,
  sanitizeText,
} from '../firebase';
import {
  CombineRegistration,
  CombineSession,
  PlayerCombineStats,
  UserProfile,
} from '../types/football';
import { PlayerCardCombine, getCardTier } from './PlayerCardCombine';
import { ResilientImage } from './ResilientImage';

interface CombineViewProps {
  sessions: CombineSession[];
  myRegistrations: CombineRegistration[];
  organizerRegistrations: CombineRegistration[];
  playerCombines: Record<string, PlayerCombineStats>;
  publicUsers: UserProfile[];
  onRequireAuth: () => void;
  onOpenProfile: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const CombineView: React.FC<CombineViewProps> = ({
  sessions,
  myRegistrations,
  organizerRegistrations,
  playerCombines,
  publicUsers,
  onRequireAuth,
  onOpenProfile,
  onNotify,
}) => {
  const { user, profile, isTeamOwner, isAdminUser, isAccountVerified, getIdToken } = useFirebase();
  const isMeasurer = isTeamOwner || isAdminUser;

  const [areaFilter, setAreaFilter] = useState('');
  const [selectedSessionForReg, setSelectedSessionForReg] = useState<CombineSession | null>(null);
  const [preferredPosition, setPreferredPosition] = useState(
    profile?.preferredPosition || POSITIONS_LIST[4]
  );
  const [jerseyNumber, setJerseyNumber] = useState(10);
  const [regNote, setRegNote] = useState('');
  const [submittingReg, setSubmittingReg] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creatingSession, setCreatingSession] = useState(false);
  const [title, setTitle] = useState('');
  const [pitchName, setPitchName] = useState('');
  const [pitchAddress, setPitchAddress] = useState('');
  const [area, setArea] = useState(AREAS_LIST[0]);
  const [sessionDate, setSessionDate] = useState('15/12/2026');
  const [startTime, setStartTime] = useState('18:30');
  const [endTime, setEndTime] = useState('20:30');
  const [maxParticipants, setMaxParticipants] = useState(20);
  const [feeAmount, setFeeAmount] = useState(0);
  const [description, setDescription] = useState('');

  const [selectedMeasurerTargetUid, setSelectedMeasurerTargetUid] = useState<string | undefined>(
    undefined
  );
  const cardSectionRef = useRef<HTMLDivElement | null>(null);

  const usingShowcase = sessions.length === 0;
  const displaySessions = usingShowcase ? SHOWCASE_COMBINE_SESSIONS : sessions;

  const filteredSessions = useMemo(() => {
    if (!areaFilter) return displaySessions;
    return displaySessions.filter((s) => s.area === areaFilter);
  }, [displaySessions, areaFilter]);

  const activeRegBySession = useMemo(() => {
    const map = new Map<string, CombineRegistration>();
    for (const r of myRegistrations) {
      if (r.status === 'registered' || r.status === 'measured') {
        map.set(r.sessionId, r);
      }
    }
    return map;
  }, [myRegistrations]);

  const verifiedCardEntries = useMemo(() => {
    const userMap = new Map<string, UserProfile>();
    for (const u of publicUsers) userMap.set(u.uid, u);
    if (profile) userMap.set(profile.uid, profile);

    return Object.values(playerCombines)
      .filter((c) => c.isPublic)
      .sort((a, b) => b.overall - a.overall)
      .map((stats) => ({
        stats,
        player: userMap.get(stats.uid) || {
          uid: stats.uid,
          displayName: 'Cầu thủ Combine',
          avatarUrl: HUB_IMAGES.playerStriker,
          role: 'PLAYER' as const,
          ownerStatus: 'none' as const,
          age: 24,
          preferredPosition: 'Tiền vệ trung tâm (CM)',
          skillLevel: 'Phong trào' as const,
          district: 'TP.HCM',
          matchesPlayed: 0,
          isBanned: false,
          walletBalance: 0,
        },
      }));
  }, [playerCombines, publicUsers, profile]);

  const handleOpenRegModal = (session: CombineSession) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (session.id.startsWith('showcase-')) {
      onNotify(
        isMeasurer
          ? 'Đây là lịch mẫu minh họa. Hãy nhấn "Mở buổi đo mới" để tạo lịch đo thật trên hệ thống.'
          : 'Đây là lịch mẫu minh họa. Vui lòng đăng ký vào các buổi đo do Chủ đội hoặc Admin mở.',
        true
      );
      return;
    }
    setPreferredPosition(profile?.preferredPosition || POSITIONS_LIST[4]);
    setJerseyNumber(10);
    setRegNote('');
    setSelectedSessionForReg(session);
  };

  const handleConfirmRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionForReg || !user) return;
    setSubmittingReg(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Phiên đăng nhập hết hạn, vui lòng đăng nhập lại.');
      const res = await fetch(`/api/combine-sessions/${selectedSessionForReg.id}/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          preferredPosition,
          jerseyNumber: Number(jerseyNumber),
          note: regNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể đăng ký buổi đo.');
      setSelectedSessionForReg(null);
      onNotify('Đăng ký tham gia buổi đo chỉ số Combine thành công!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đăng ký buổi đo.', true);
    } finally {
      setSubmittingReg(false);
    }
  };

  const handleCancelRegistration = async (regId: string) => {
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/combine-registrations/${regId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể hủy đăng ký.');
      onNotify('Đã hủy đăng ký buổi đo chỉ số.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi hủy đăng ký.', true);
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isMeasurer) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi mở buổi đo chỉ số.', true);
      return;
    }
    setCreatingSession(true);
    try {
      const sessionId = sanitizeDocId(`cs-${Date.now()}-${user.uid.slice(0, 6)}`, 'cs');
      await setDoc(doc(db, 'combine_sessions', sessionId), {
        title: sanitizeText(title, BLUEPRINT_LIMITS.matchTitleMax),
        pitchName: sanitizeText(pitchName, 100),
        pitchAddress: sanitizeText(pitchAddress, BLUEPRINT_LIMITS.pitchAddressMax),
        area: sanitizeText(area, BLUEPRINT_LIMITS.areaMax),
        sessionDate: sanitizeText(sessionDate, 20),
        startTime: sanitizeText(startTime, 10),
        endTime: sanitizeText(endTime, 10),
        organizerUid: user.uid,
        organizerName: sanitizeText(
          profile?.displayName || user.displayName || 'Người đo',
          BLUEPRINT_LIMITS.displayNameMax
        ),
        maxParticipants: Math.max(2, Math.min(200, Number(maxParticipants) || 20)),
        registeredCount: 0,
        feeAmount: Math.max(0, Math.min(5000000, Math.round(Number(feeAmount) || 0))),
        description: sanitizeText(description, 500, 'Kiểm tra 6 nhóm chỉ số thể lực & kỹ thuật Combine.'),
        status: 'open',
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCreateOpen(false);
      setTitle('');
      setPitchName('');
      setPitchAddress('');
      setDescription('');
      onNotify('Đã tạo buổi đo chỉ số Combine công khai thành công!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo buổi đo chỉ số.', true);
    } finally {
      setCreatingSession(false);
    }
  };

  const handleJumpToScorePlayer = (playerUid: string) => {
    setSelectedMeasurerTargetUid(playerUid);
    cardSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      {/* Banner */}
      <section className="relative bg-zinc-950 text-white rounded-2xl overflow-hidden border border-emerald-900/70">
        <div className="absolute inset-0">
          <ResilientImage
            src={HUB_IMAGES.combineStation}
            alt="Trạm kiểm tra thông số cầu thủ Combine Football Match Hub"
            className="w-full h-full object-cover opacity-30"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-zinc-950 via-zinc-950/90 to-emerald-950/60" />
        </div>
        <div className="relative p-7 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-400 inline-flex items-center gap-1.5">
              <Activity className="w-4 h-4" />
              Football Match Hub Combine · Đo chỉ số thực tế
            </p>
            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Đăng ký đo chỉ số sân cỏ & Cấp thẻ cầu thủ chính thức
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Thay vì tự khai chỉ số, cầu thủ đăng ký tham gia buổi kiểm tra trực tiếp tại sân.{' '}
              <strong className="text-white">Người đo (Chủ đội / Quản trị viên)</strong> trực tiếp bấm giờ chạy 40m, Beep Test và nhập 6 chỉ số PAC · SHO · PAS · DRI · DEF · PHY lên thẻ cá nhân.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            {isMeasurer && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="px-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Mở buổi đo mới
              </button>
            )}
            <button
              type="button"
              onClick={onOpenProfile}
              className="px-5 py-3 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
            >
              Xem Hồ sơ & Thẻ của tôi
            </button>
          </div>
        </div>
      </section>

      {/* 6-Stat Standard Rubric */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Quy chuẩn kiểm tra
            </p>
            <h2 className="text-xl font-extrabold text-zinc-950">
              6 hạng mục đánh giá tại trạm đo Combine
            </h2>
          </div>
          <span className="text-xs font-semibold text-slate-500 inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            Chỉ Người đo có quyền ghi điểm vào hệ thống
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {COMBINE_TEST_RUBRIC.map((item) => (
            <div
              key={item.code}
              className="bg-white border border-slate-200 rounded-xl p-4 flex items-start gap-3.5"
            >
              <span className="px-2.5 py-1.5 bg-zinc-950 text-emerald-400 text-xs font-black rounded-lg font-mono shrink-0">
                {item.code}
              </span>
              <div>
                <h3 className="text-sm font-bold text-zinc-950">{item.name}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{item.drill}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Upcoming Combine Sessions */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Lịch kiểm tra sân cỏ
            </p>
            <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-0.5">
              Các buổi đo chỉ số sắp diễn ra
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Tất cả khu vực</option>
              {AREAS_LIST.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            {isMeasurer && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Tạo buổi đo Combine
              </button>
            )}
          </div>
        </div>

        {usingShowcase && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              Đang hiển thị lịch đo mẫu để tham khảo. {isMeasurer ? 'Bạn có thể bấm "Tạo buổi đo Combine" để mở lịch thật ngay.' : 'Chủ đội hoặc Admin mở buổi đo mới sẽ hiển thị tại đây.'}
            </span>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-6">
          {filteredSessions.map((s) => {
            const existingReg = activeRegBySession.get(s.id);
            const remaining = Math.max(0, s.maxParticipants - s.registeredCount);
            const isFull = s.status !== 'open' || remaining === 0;

            return (
              <div
                key={s.id}
                className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between space-y-5 hover:border-emerald-700/60 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        {s.area} · Người đo: {s.organizerName}
                      </span>
                      <h3 className="text-lg font-extrabold text-zinc-950 mt-0.5 leading-snug">
                        {s.title}
                      </h3>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded text-[11px] font-bold shrink-0 tabular-nums ${
                        existingReg?.status === 'measured'
                          ? 'bg-emerald-700 text-white'
                          : existingReg?.status === 'registered'
                          ? 'bg-emerald-100 text-emerald-900'
                          : isFull
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-zinc-950 text-white'
                      }`}
                    >
                      {existingReg?.status === 'measured'
                        ? 'Đã đo xong'
                        : existingReg?.status === 'registered'
                        ? 'Đã đăng ký'
                        : isFull
                        ? 'Đã đủ suất'
                        : `Còn ${remaining}/${s.maxParticipants} suất`}
                    </span>
                  </div>

                  {s.description && (
                    <p className="text-xs text-slate-600 leading-relaxed">{s.description}</p>
                  )}

                  <div className="grid sm:grid-cols-2 gap-2 text-xs text-slate-700 pt-1">
                    <p className="flex items-center gap-2">
                      <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="tabular-nums font-semibold">
                        {s.sessionDate} · {s.startTime} - {s.endTime}
                      </span>
                    </p>
                    <p className="flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="tabular-nums">
                        Đã đăng ký: {s.registeredCount}/{s.maxParticipants}
                      </span>
                    </p>
                    <p className="flex items-start gap-2 sm:col-span-2">
                      <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                      <span>
                        <strong>{s.pitchName}</strong> · {s.pitchAddress}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="block text-[11px] text-slate-500">Phí tham gia đo</span>
                    <span className="text-base font-black text-emerald-700 tabular-nums">
                      {s.feeAmount > 0 ? formatVND(s.feeAmount) : 'Miễn phí'}
                    </span>
                  </div>

                  {existingReg ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-emerald-800 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        Số áo #{existingReg.jerseyNumber}
                      </span>
                      {existingReg.status === 'registered' && (
                        <button
                          type="button"
                          onClick={() => void handleCancelRegistration(existingReg.id)}
                          className="px-3.5 py-2 border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 rounded-lg cursor-pointer"
                        >
                          Hủy đăng ký
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isFull}
                      onClick={() => handleOpenRegModal(s)}
                      className="px-5 py-2.5 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                    >
                      {isFull ? 'Hết suất đăng ký' : 'Đăng ký đo chỉ số'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* My Combine Registrations Status */}
      {user && myRegistrations.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-extrabold text-zinc-950 inline-flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-emerald-700" />
              Lịch đăng ký đo chỉ số của bạn
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">{myRegistrations.length} lượt</span>
          </div>
          <div className="divide-y divide-slate-100">
            {myRegistrations.map((r) => (
              <div key={r.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-zinc-950">{r.sessionTitle}</p>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {r.pitchName} · Ngày {r.sessionDate} · Vị trí: {r.preferredPosition} · Áo #{r.jerseyNumber}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {r.status === 'registered' && (
                    <button
                      type="button"
                      onClick={() => void handleCancelRegistration(r.id)}
                      className="px-3 py-1.5 border border-slate-300 text-xs font-semibold text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Hủy đăng ký
                    </button>
                  )}
                  <span
                    className={`px-2.5 py-1 rounded text-xs font-bold ${
                      r.status === 'measured'
                        ? 'bg-emerald-100 text-emerald-900'
                        : r.status === 'registered'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {r.status === 'measured'
                      ? 'Đã hoàn tất đo'
                      : r.status === 'registered'
                      ? 'Chờ ra sân đo'
                      : 'Đã hủy'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Measurer Queue (TEAM_OWNER / ADMIN only) */}
      {isMeasurer && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-zinc-950 text-white">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Bảng điều phối Người đo (Chủ đội / Admin)
              </p>
              <h2 className="text-base font-extrabold mt-0.5">
                Danh sách cầu thủ đã đăng ký buổi đo của bạn ({organizerRegistrations.length})
              </h2>
            </div>
            <span className="text-xs text-slate-300 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Bấm "Chấm điểm" để điền chỉ số thực tế
            </span>
          </div>

          {organizerRegistrations.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Chưa có cầu thủ nào đăng ký vào các buổi đo do bạn tạo.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {organizerRegistrations.map((reg) => (
                <div
                  key={reg.id}
                  className="px-6 py-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-lg overflow-hidden bg-zinc-900 border border-slate-200 shrink-0">
                      <ResilientImage
                        src={reg.playerAvatarUrl || HUB_IMAGES.playerStriker}
                        alt={reg.playerName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-zinc-950">
                        {reg.playerName}{' '}
                        <span className="text-xs font-semibold text-emerald-700">
                          · #{reg.jerseyNumber} · {reg.preferredPosition}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {reg.sessionTitle} ({reg.sessionDate})
                        {reg.note ? ` · Ghi chú: "${reg.note}"` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span
                      className={`px-2.5 py-1 rounded text-xs font-bold ${
                        reg.status === 'measured'
                          ? 'bg-emerald-100 text-emerald-900'
                          : reg.status === 'registered'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {reg.status === 'measured'
                        ? 'Đã cấp thẻ'
                        : reg.status === 'registered'
                        ? 'Chờ chấm điểm'
                        : 'Đã hủy'}
                    </span>

                    {reg.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => handleJumpToScorePlayer(reg.playerUid)}
                        className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                      >
                        {reg.status === 'measured' ? 'Cập nhật điểm' : 'Chấm điểm & Cấp thẻ'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Personal Card & Measurer Console */}
      <div ref={cardSectionRef}>
        {user && profile ? (
          <PlayerCardCombine
            playerProfile={profile}
            combineStats={playerCombines[profile.uid] || null}
            allPlayers={publicUsers}
            allCombines={playerCombines}
            initialTargetUid={selectedMeasurerTargetUid}
            onNotify={onNotify}
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Thẻ cầu thủ Combine cá nhân
              </p>
              <h2 className="text-xl font-extrabold text-zinc-950">
                Đăng nhập để nhận Thẻ cầu thủ & theo dõi kết quả đo
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Sau khi hoàn tất bài kiểm tra tại sân, Thẻ FIFA của bạn (Bronze / Silver / Gold / Elite / Legend) sẽ tự động đồng bộ vào Hồ sơ cá nhân và hiển thị khi xin tham gia trận đấu.
              </p>
            </div>
            <button
              type="button"
              onClick={onRequireAuth}
              className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold rounded-xl shrink-0 cursor-pointer"
            >
              Đăng nhập ngay
            </button>
          </div>
        )}
      </div>

      {/* Verified Community Player Cards Leaderboard */}
      <section className="space-y-5">
        <div className="flex items-end justify-between border-b border-slate-200 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Cơ sở dữ liệu đã xác thực
            </p>
            <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-0.5">
              Thẻ cầu thủ đã đo thực tế ({verifiedCardEntries.length})
            </h2>
          </div>
        </div>

        {verifiedCardEntries.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Chưa có thẻ cầu thủ nào được chấm điểm thực tế trên hệ thống. Hãy đăng ký buổi đo hoặc dùng tài khoản Người đo để cấp thẻ đầu tiên!
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {verifiedCardEntries.map(({ stats, player }) => {
              const tier = getCardTier(stats.overall);
              const posShort = (player.preferredPosition.match(/\(([^)]+)\)/)?.[1] || 'CM').slice(
                0,
                6
              );
              return (
                <div
                  key={stats.uid}
                  className={`rounded-2xl border-2 p-4 shadow-md space-y-3 ${tier.style}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-3xl font-black leading-none tabular-nums">
                        {stats.overall}
                      </p>
                      <p className="text-[11px] font-extrabold uppercase mt-1">{posShort}</p>
                      <p className="text-[10px] font-bold opacity-80">{tier.label}</p>
                    </div>
                    <div className="w-14 h-14 rounded-xl overflow-hidden border border-white/30 bg-zinc-900 shrink-0">
                      <ResilientImage
                        src={player.avatarUrl || HUB_IMAGES.playerStriker}
                        alt={player.displayName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                  <div className="border-t border-current/20 pt-2">
                    <p className="text-sm font-black truncate">{player.displayName}</p>
                    <p className="text-[11px] opacity-80 truncate">{player.district}</p>
                  </div>
                  <div className="grid grid-cols-3 gap-x-2 gap-y-1 text-[11px] font-bold tabular-nums border-t border-current/20 pt-2">
                    <span>PAC {stats.pace}</span>
                    <span>SHO {stats.shooting}</span>
                    <span>PAS {stats.passing}</span>
                    <span>DRI {stats.dribbling}</span>
                    <span>DEF {stats.defending}</span>
                    <span>PHY {stats.physical}</span>
                  </div>
                  <div className="border-t border-current/20 pt-2 flex items-center justify-between text-[10px] opacity-85 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Timer className="w-3 h-3" /> {stats.sprint40mSec || 5.4}s
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Award className="w-3 h-3" /> Lv {stats.staminaBeepLevel || 9.5}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Register Modal */}
      {selectedSessionForReg && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-zinc-950 text-white px-6 py-4 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Đăng ký buổi đo Combine
                </p>
                <h3 className="text-sm font-bold line-clamp-1 mt-0.5">
                  {selectedSessionForReg.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSessionForReg(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmRegister} className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-1">
                <p className="font-bold text-zinc-950">{selectedSessionForReg.pitchName}</p>
                <p className="inline-flex items-center gap-1.5 text-slate-600 tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-emerald-700" />
                  {selectedSessionForReg.sessionDate} · {selectedSessionForReg.startTime} -{' '}
                  {selectedSessionForReg.endTime}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vị trí muốn đo & đánh giá
                </label>
                <select
                  value={preferredPosition}
                  onChange={(e) => setPreferredPosition(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {POSITIONS_LIST.map((pos) => (
                    <option key={pos} value={pos}>
                      {pos}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Số áo đăng ký tại buổi đo (1 - 99)
                </label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  required
                  value={jerseyNumber}
                  onChange={(e) => setJerseyNumber(Number(e.target.value))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ghi chú cho Người đo (tùy chọn)
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={regNote}
                  onChange={(e) => setRegNote(e.target.value)}
                  placeholder="VD: Thuận chân trái, muốn test thêm khả năng đá cánh..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedSessionForReg(null)}
                  className="flex-1 py-2.5 border border-slate-300 text-xs font-semibold rounded-lg text-slate-700"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={submittingReg}
                  className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  {submittingReg ? 'Đang đăng ký...' : 'Xác nhận đăng ký'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Combine Session Modal (TEAM_OWNER / ADMIN) */}
      {createOpen && isMeasurer && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="bg-zinc-950 text-white px-6 py-4 flex items-center justify-between shrink-0">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Dành cho Chủ đội / Người đo
                </p>
                <h3 className="text-base font-bold">Mở buổi đo chỉ số Combine mới</h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSession} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên buổi đo chỉ số *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Đo chỉ số Combine Sân 7 Chảo Lửa · Tuần 2"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tên sân bóng *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={pitchName}
                    onChange={(e) => setPitchName(e.target.value)}
                    placeholder="VD: Sân Chảo Lửa"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Khu vực *
                  </label>
                  <select
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {AREAS_LIST.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Địa chỉ sân cụ thể *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={200}
                  value={pitchAddress}
                  onChange={(e) => setPitchAddress(e.target.value)}
                  placeholder="VD: 30 Phan Thúc Duyện, P.4, Tân Bình"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Ngày đo</label>
                  <input
                    type="text"
                    required
                    value={sessionDate}
                    onChange={(e) => setSessionDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Bắt đầu</label>
                  <input
                    type="text"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kết thúc</label>
                  <input
                    type="text"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Số người tối đa
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={200}
                    required
                    value={maxParticipants}
                    onChange={(e) => setMaxParticipants(Number(e.target.value))}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phí tham gia (VNĐ, 0 = Miễn phí)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5000000}
                    step={10000}
                    value={feeAmount}
                    onChange={(e) => setFeeAmount(Number(e.target.value))}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mô tả bài test & Lưu ý
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Mang giày TF, có mặt trước 15 phút để khởi động và nhận áo số..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={creatingSession}
                className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold rounded-lg transition-colors cursor-pointer"
              >
                {creatingSession ? 'Đang lưu buổi đo...' : 'Công bố buổi đo Combine'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
