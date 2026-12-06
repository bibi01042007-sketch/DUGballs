import React, { useEffect, useState } from 'react';
import { Award, Lock, ShieldCheck, Timer } from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { HUB_IMAGES } from '../data/hubAssets';
import { PlayerCombineStats, UserProfile } from '../types/football';
import { ResilientImage } from './ResilientImage';
import { UserAvatar } from './UserAvatar';

interface PlayerCardCombineProps {
  playerProfile: UserProfile;
  combineStats: PlayerCombineStats | null;
  allPlayers?: UserProfile[];
  allCombines?: Record<string, PlayerCombineStats>;
  initialTargetUid?: string;
  onOpenCombineRegister?: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function getCardTier(ovr: number): { label: string; style: string } {
  if (ovr >= 89) {
    return {
      label: 'LEGEND',
      style: 'bg-gradient-to-br from-zinc-950 via-emerald-950 to-zinc-900 border-emerald-400 text-white',
    };
  }
  if (ovr >= 83) {
    return {
      label: 'ELITE',
      style: 'bg-gradient-to-br from-slate-900 via-zinc-900 to-emerald-950 border-amber-400 text-white',
    };
  }
  if (ovr >= 75) {
    return {
      label: 'GOLD',
      style: 'bg-gradient-to-br from-amber-200 via-amber-100 to-yellow-300 border-amber-500 text-zinc-950',
    };
  }
  if (ovr >= 65) {
    return {
      label: 'SILVER',
      style: 'bg-gradient-to-br from-slate-200 via-slate-100 to-slate-300 border-slate-400 text-zinc-950',
    };
  }
  return {
    label: 'BRONZE',
    style: 'bg-gradient-to-br from-orange-200 via-amber-100 to-orange-300 border-amber-700 text-zinc-950',
  };
}

export const PlayerCardCombine: React.FC<PlayerCardCombineProps> = ({
  playerProfile,
  combineStats,
  allPlayers = [],
  allCombines = {},
  initialTargetUid,
  onOpenCombineRegister,
  onNotify,
}) => {
  const { isTeamOwner, isAdminUser, getIdToken } = useFirebase();
  const isMeasurer = isTeamOwner || isAdminUser;

  const [targetUid, setTargetUid] = useState(initialTargetUid || playerProfile.uid);
  const activeProfile =
    (isMeasurer && allPlayers.find((p) => p.uid === targetUid)) || playerProfile;
  const activeStats =
    (isMeasurer ? allCombines[targetUid] : undefined) ??
    (targetUid === playerProfile.uid ? combineStats : null);

  const [pace, setPace] = useState(activeStats?.pace || 78);
  const [shooting, setShooting] = useState(activeStats?.shooting || 74);
  const [passing, setPassing] = useState(activeStats?.passing || 80);
  const [dribbling, setDribbling] = useState(activeStats?.dribbling || 77);
  const [defending, setDefending] = useState(activeStats?.defending || 68);
  const [physical, setPhysical] = useState(activeStats?.physical || 76);
  const [sprint40mSec, setSprint40mSec] = useState(activeStats?.sprint40mSec || 5.3);
  const [staminaBeepLevel, setStaminaBeepLevel] = useState(activeStats?.staminaBeepLevel || 10.2);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialTargetUid) {
      setTargetUid(initialTargetUid);
    }
  }, [initialTargetUid]);

  useEffect(() => {
    if (activeStats) {
      setPace(activeStats.pace);
      setShooting(activeStats.shooting);
      setPassing(activeStats.passing);
      setDribbling(activeStats.dribbling);
      setDefending(activeStats.defending);
      setPhysical(activeStats.physical);
      if (activeStats.sprint40mSec) setSprint40mSec(activeStats.sprint40mSec);
      if (activeStats.staminaBeepLevel) setStaminaBeepLevel(activeStats.staminaBeepLevel);
    }
  }, [activeStats]);

  const cardOvr = activeStats?.overall ?? 68;
  const tier = getCardTier(cardOvr);
  const posShort = (activeProfile.preferredPosition.match(/\(([^)]+)\)/)?.[1] || 'CM').slice(0, 6);

  const previewOvr = Math.round((pace + shooting + passing + dribbling + defending + physical) / 6);

  const handleSaveCombine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isMeasurer) return;
    setSaving(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/players/${targetUid}/combine`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pace,
          shooting,
          passing,
          dribbling,
          defending,
          physical,
          sprint40mSec,
          staminaBeepLevel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu thông số Combine.');
      onNotify(`Đã ghi nhận thẻ cầu thủ (OVR ${data.overall}) thành công!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu thông số đo.', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Đo thông số thực tế & Thẻ cầu thủ
          </p>
          <h2 className="text-lg font-extrabold text-zinc-950 mt-0.5">
            Player Card · Combine Football Match Hub
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {onOpenCombineRegister && (
            <button
              type="button"
              onClick={onOpenCombineRegister}
              className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
            >
              Đăng ký buổi đo chỉ số
            </button>
          )}
          <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5">
            {isMeasurer ? (
              <>
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Quyền Người đo đã kích hoạt
              </>
            ) : (
              <>
                <Lock className="w-4 h-4 text-slate-500" />
                Chỉ Người đo mới được nhập chỉ số
              </>
            )}
          </span>
        </div>
      </div>

      <div className="grid md:grid-cols-12 gap-6 items-start">
        {/* FIFA-style Player Card */}
        <div className="md:col-span-5 flex justify-center">
          <div
            className={`w-full max-w-[290px] rounded-2xl border-2 p-5 shadow-xl space-y-4 ${tier.style}`}
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-4xl font-black leading-none tabular-nums">
                  {activeStats ? cardOvr : '--'}
                </p>
                <p className="text-xs font-extrabold uppercase tracking-wider mt-1">{posShort}</p>
                <p className="text-[10px] font-bold opacity-80 mt-0.5">{tier.label}</p>
              </div>
              <UserAvatar
                src={activeProfile.avatarUrl}
                name={activeProfile.displayName}
                sizeClass="w-20 h-20"
                roundedClass="rounded-xl"
                className="border border-white/30 shrink-0"
              />
            </div>

            <div className="border-t border-current/20 pt-3">
              <p className="text-base font-black truncate">{activeProfile.displayName}</p>
              <p className="text-[11px] opacity-80 truncate">
                {activeProfile.skillLevel} · {activeProfile.matchesPlayed} trận
              </p>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs font-extrabold tabular-nums border-t border-current/20 pt-3">
              <div className="flex justify-between">
                <span className="opacity-75">PAC</span>
                <span>{activeStats ? activeStats.pace : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-75">DRI</span>
                <span>{activeStats ? activeStats.dribbling : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-75">SHO</span>
                <span>{activeStats ? activeStats.shooting : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-75">DEF</span>
                <span>{activeStats ? activeStats.defending : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-75">PAS</span>
                <span>{activeStats ? activeStats.passing : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-75">PHY</span>
                <span>{activeStats ? activeStats.physical : '--'}</span>
              </div>
            </div>

            {activeStats ? (
              <div className="border-t border-current/20 pt-2.5 text-[11px] space-y-1 opacity-90 tabular-nums">
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-1">
                    <Timer className="w-3 h-3" /> Chạy 40m
                  </span>
                  <strong>{activeStats.sprint40mSec || 5.4}s</strong>
                </div>
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-1">
                    <Award className="w-3 h-3" /> Beep Test
                  </span>
                  <strong>Level {activeStats.staminaBeepLevel || 9.5}</strong>
                </div>
                <p className="text-[10px] opacity-75 pt-1 truncate">
                  Đo bởi: {activeStats.measuredByName}
                </p>
              </div>
            ) : (
              <div className="border-t border-current/20 pt-2.5 text-[11px] opacity-85">
                Chưa có kết quả đo thực tế tại sân.
              </div>
            )}
          </div>
        </div>

        {/* Right: Measurer Controls OR Combine Explanation */}
        <div className="md:col-span-7 space-y-4">
          {isMeasurer ? (
            <form onSubmit={handleSaveCombine} className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs font-bold text-zinc-950">
                  Chọn cầu thủ cần nhập kết quả đo
                </label>
                <span className="text-xs font-extrabold text-emerald-700 tabular-nums">
                  OVR dự kiến: {previewOvr}
                </span>
              </div>

              <select
                value={targetUid}
                onChange={(e) => setTargetUid(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value={playerProfile.uid}>
                  {playerProfile.displayName} (Hồ sơ hiện tại)
                </option>
                {allPlayers
                  .filter((p) => p.uid !== playerProfile.uid)
                  .map((p) => (
                    <option key={p.uid} value={p.uid}>
                      {p.displayName} · {p.preferredPosition}
                    </option>
                  ))}
              </select>

              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: 'PAC (Tốc độ)', val: pace, set: setPace },
                  { label: 'SHO (Sút)', val: shooting, set: setShooting },
                  { label: 'PAS (Chuyền)', val: passing, set: setPassing },
                  { label: 'DRI (Rê bóng)', val: dribbling, set: setDribbling },
                  { label: 'DEF (Phòng ngự)', val: defending, set: setDefending },
                  { label: 'PHY (Thể lực)', val: physical, set: setPhysical },
                ].map((stat) => (
                  <div key={stat.label}>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {stat.label}
                    </label>
                    <input
                      type="number"
                      min={40}
                      max={99}
                      required
                      value={stat.val}
                      onChange={(e) => stat.set(Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-sm font-bold border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Chạy nước rút 40m (giây)
                  </label>
                  <input
                    type="number"
                    step={0.05}
                    min={4}
                    max={12}
                    value={sprint40mSec}
                    onChange={(e) => setSprint40mSec(Number(e.target.value))}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Beep Test (Level)
                  </label>
                  <input
                    type="number"
                    step={0.1}
                    min={1}
                    max={20}
                    value={staminaBeepLevel}
                    onChange={(e) => setStaminaBeepLevel(Number(e.target.value))}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors"
              >
                {saving ? 'Đang lưu thông số Combine...' : 'Cập nhật Thẻ cầu thủ chính thức'}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="aspect-[16/9] rounded-xl overflow-hidden bg-zinc-900 border border-slate-200">
                <ResilientImage
                  src={HUB_IMAGES.combineStation}
                  alt="Trạm đo thông số cầu thủ Combine"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-1.5 leading-relaxed">
                <p className="font-bold text-zinc-950">
                  Quy chuẩn xác thực chỉ số cầu thủ (Chống tự khai)
                </p>
                <p>
                  Để đảm bảo tính công bằng khi ghép trận, các chỉ số PAC, SHO, PAS, DRI, DEF, PHY trên thẻ của bạn chỉ có thể được nhập bởi{' '}
                  <strong>Người đo / Chủ đội bóng</strong> hoặc <strong>Quản trị viên</strong> sau buổi kiểm tra thể lực & kỹ năng tại sân.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
