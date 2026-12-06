import React, { useCallback, useEffect, useState } from 'react';
import { motion, useMotionValue, useTransform } from 'motion/react';
import { Check, Clock, Shield, Trophy, User, X } from 'lucide-react';
import { HUB_IMAGES, formatVND } from '../data/hubAssets';
import { HubMatch, MatchApplication } from '../types/football';
import { ResilientImage } from './ResilientImage';

interface SwipeApplicationsDeckProps {
  applications: MatchApplication[];
  matches: HubMatch[];
  onReview: (appId: string, decision: 'approve' | 'reject') => Promise<void>;
}

interface DraggableApplicationCardProps {
  app: MatchApplication;
  match?: HubMatch;
  busy: boolean;
  onDecision: (decision: 'approve' | 'reject') => void;
}

const DraggableApplicationCard: React.FC<DraggableApplicationCardProps> = ({
  app,
  match,
  busy,
  onDecision,
}) => {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-220, 0, 220], [-10, 0, 10]);
  const approveOpacity = useTransform(x, [30, 120], [0, 1]);
  const rejectOpacity = useTransform(x, [-120, -30], [1, 0]);

  return (
    <motion.div
      style={{ x, rotate }}
      drag={busy ? false : 'x'}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.75}
      onDragEnd={(_e, info) => {
        if (busy) return;
        if (info.offset.x > 110) {
          onDecision('approve');
        } else if (info.offset.x < -110) {
          onDecision('reject');
        }
      }}
      whileDrag={{ scale: 1.02 }}
      className="relative bg-white border-2 border-slate-200 rounded-2xl shadow-xl overflow-hidden cursor-grab active:cursor-grabbing select-none"
    >
      {/* Drag Stamp Overlays */}
      <motion.div
        style={{ opacity: approveOpacity }}
        className="pointer-events-none absolute top-6 left-6 z-20 border-4 border-emerald-600 text-emerald-600 bg-white/95 px-4 py-1.5 rounded-lg text-lg font-black tracking-wider -rotate-12"
      >
        CHẤP NHẬN
      </motion.div>
      <motion.div
        style={{ opacity: rejectOpacity }}
        className="pointer-events-none absolute top-6 right-6 z-20 border-4 border-red-600 text-red-600 bg-white/95 px-4 py-1.5 rounded-lg text-lg font-black tracking-wider rotate-12"
      >
        TỪ CHỐI
      </motion.div>

      <div className="relative h-64 bg-zinc-950">
        <ResilientImage
          src={app.playerAvatarUrl || HUB_IMAGES.playerStriker}
          alt={app.playerName}
          title={app.playerName}
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
        <div className="absolute bottom-4 left-5 right-5 text-white">
          <p className="text-xs font-semibold text-emerald-400">
            {app.matchTitle}
          </p>
          <h3 className="text-2xl font-extrabold tracking-tight mt-0.5">
            {app.playerName}, <span className="tabular-nums">{app.playerAge}</span> tuổi
          </h3>
          <p className="text-sm text-slate-200 mt-0.5">
            {app.playerPosition} · Trình độ: {app.playerSkillLevel}
          </p>
        </div>
      </div>

      <div className="p-5 space-y-4">
        <div className="grid grid-cols-3 gap-3 text-center bg-slate-50 border border-slate-200 rounded-xl p-3">
          <div>
            <span className="text-[11px] text-slate-500 block">Trận đã đá</span>
            <span className="text-base font-extrabold text-zinc-950 tabular-nums inline-flex items-center gap-1">
              <Trophy className="w-3.5 h-3.5 text-emerald-700" />
              {app.playerMatchesPlayed}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-slate-500 block">Phí trận</span>
            <span className="text-base font-extrabold text-emerald-700 tabular-nums">
              {formatVND(app.ticketPrice)}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-slate-500 block">Chỗ còn lại</span>
            <span className="text-base font-extrabold text-zinc-950 tabular-nums">
              {match
                ? `${Math.max(0, match.slotsNeeded - match.slotsFilled)}/${match.slotsNeeded}`
                : 'Đang mở'}
            </span>
          </div>
        </div>

        <div className="text-xs text-slate-600 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            Gửi lúc: {app.appliedAtFormatted}
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold">
            <Shield className="w-3.5 h-3.5" />
            {app.teamName}
          </span>
        </div>

        {app.note && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-950">
            <strong>Lời nhắn cầu thủ:</strong> {app.note}
          </div>
        )}
      </div>
    </motion.div>
  );
};

export const SwipeApplicationsDeck: React.FC<SwipeApplicationsDeckProps> = ({
  applications,
  matches,
  onReview,
}) => {
  const [selectedMatchId, setSelectedMatchId] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const pendingApps = applications.filter(
    (a) => a.status === 'pending' && (!selectedMatchId || a.matchId === selectedMatchId)
  );
  const activeApp = pendingApps[0] || null;
  const activeMatch = activeApp ? matches.find((m) => m.id === activeApp.matchId) : undefined;

  const triggerDecision = useCallback(
    async (decision: 'approve' | 'reject') => {
      if (!activeApp || busyId) return;
      setBusyId(activeApp.id);
      try {
        await onReview(activeApp.id, decision);
      } finally {
        setBusyId(null);
      }
    },
    [activeApp, busyId, onReview]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeApp || busyId) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        void triggerDecision('approve');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void triggerDecision('reject');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeApp, busyId, triggerDecision]);

  const ownerMatches = matches.filter((m) => m.status === 'open' || m.status === 'full');

  return (
    <div className="grid lg:grid-cols-12 gap-8 items-start">
      {/* Left: Tinder-Style Swipe Stack */}
      <div className="lg:col-span-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-extrabold text-zinc-950">Lướt thẻ duyệt cầu thủ</h3>
            <p className="text-xs text-slate-500">
              Kéo thẻ sang phải để Chấp nhận, sang trái để Từ chối (hoặc dùng phím mũi tên ← / →)
            </p>
          </div>
          <span className="text-xs font-bold bg-zinc-950 text-white px-2.5 py-1 rounded tabular-nums shrink-0">
            {pendingApps.length} chờ duyệt
          </span>
        </div>

        <select
          value={selectedMatchId}
          onChange={(e) => setSelectedMatchId(e.target.value)}
          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
        >
          <option value="">Tất cả trận đấu đang chờ ({applications.filter((a) => a.status === 'pending').length})</option>
          {ownerMatches.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title} (Còn {Math.max(0, m.slotsNeeded - m.slotsFilled)}/{m.slotsNeeded} chỗ)
            </option>
          ))}
        </select>

        {activeApp ? (
          <div className="space-y-4">
            <DraggableApplicationCard
              key={activeApp.id}
              app={activeApp}
              match={activeMatch}
              busy={busyId === activeApp.id}
              onDecision={(d) => void triggerDecision(d)}
            />

            <div className="grid grid-cols-2 gap-4">
              <button
                type="button"
                disabled={busyId === activeApp.id}
                onClick={() => void triggerDecision('reject')}
                className="py-3.5 px-4 bg-white border-2 border-red-200 hover:bg-red-50 hover:border-red-500 text-red-700 font-extrabold text-sm rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
              >
                <X className="w-5 h-5" />
                TỪ CHỐI
              </button>
              <button
                type="button"
                disabled={busyId === activeApp.id}
                onClick={() => void triggerDecision('approve')}
                className="py-3.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white font-extrabold text-sm rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Check className="w-5 h-5" />
                CHẤP NHẬN
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
            <User className="w-10 h-10 text-slate-300 mx-auto" />
            <h4 className="text-base font-bold text-zinc-950">Không còn đơn chờ duyệt</h4>
            <p className="text-xs text-slate-500">
              Khi có cầu thủ mới đăng ký tham gia trận của đội bạn, thẻ hồ sơ sẽ xuất hiện tại đây.
            </p>
          </div>
        )}
      </div>

      {/* Right: Full Application History Table */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-zinc-950">Danh sách yêu cầu tham gia trận</h3>
          <span className="text-xs text-slate-500 tabular-nums">{applications.length} yêu cầu</span>
        </div>

        {applications.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Chưa có cầu thủ nào gửi yêu cầu tham gia trận của bạn.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
            {applications.map((a) => (
              <div key={a.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                    <ResilientImage
                      src={a.playerAvatarUrl || HUB_IMAGES.playerStriker}
                      alt={a.playerName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-zinc-950 truncate">
                      {a.playerName} · {a.playerPosition}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {a.matchTitle} · {a.playerSkillLevel} · {a.appliedAtFormatted}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {a.status === 'pending' ? (
                    <>
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => onReview(a.id, 'reject')}
                        className="px-3 py-1.5 border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold rounded-lg"
                      >
                        Từ chối
                      </button>
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => onReview(a.id, 'approve')}
                        className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
                      >
                        Chấp nhận
                      </button>
                    </>
                  ) : (
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded ${
                        a.status === 'paid'
                          ? 'bg-emerald-100 text-emerald-900'
                          : a.status === 'approved'
                          ? 'bg-amber-100 text-amber-900'
                          : a.status === 'refunded'
                          ? 'bg-slate-200 text-slate-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {a.status === 'paid'
                        ? 'Đã thanh toán'
                        : a.status === 'approved'
                        ? 'Đã duyệt (Chờ TT)'
                        : a.status === 'rejected'
                        ? 'Đã từ chối'
                        : a.status === 'refunded'
                        ? 'Đã hoàn tiền'
                        : 'Đã hủy'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
