import React, { useEffect } from 'react';
import {
  Activity,
  Award,
  Footprints,
  MapPin,
  Ruler,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  Trophy,
  X,
} from 'lucide-react';
import {
  PlayerCombineStats,
  PlayerCommunityProfile,
  UserProfile,
} from '../types/football';
import { getCardTier } from './PlayerCardCombine';
import { UserAvatar } from './UserAvatar';

export interface PlayerCardInspectTarget {
  uid?: string;
  name: string;
  avatarUrl?: string;
  positionLabel?: string;
  jerseyNumber?: number;
  teamRole?: 'owner' | 'captain' | 'member';
  teamName?: string;
  skillLevel?: string;
  slotId?: string;
}

interface PlayerStatsCardModalProps {
  target: PlayerCardInspectTarget | null;
  onClose: () => void;
  userProfile?: UserProfile | null;
  communityProfile?: PlayerCommunityProfile | null;
  combineStats?: PlayerCombineStats | null;
  canEditSlot?: boolean;
  onEditSlot?: (slotId: string) => void;
}

function getStatBarColor(value: number): string {
  if (value >= 85) return 'bg-emerald-500';
  if (value >= 75) return 'bg-teal-500';
  if (value >= 65) return 'bg-amber-500';
  return 'bg-zinc-400';
}

function getTeamRoleLabel(role?: 'owner' | 'captain' | 'member'): string | null {
  if (role === 'owner') return 'Chủ đội';
  if (role === 'captain') return 'Đội trưởng';
  if (role === 'member') return 'Thành viên';
  return null;
}

export const PlayerStatsCardModal: React.FC<PlayerStatsCardModalProps> = ({
  target,
  onClose,
  userProfile,
  communityProfile,
  combineStats,
  canEditSlot = false,
  onEditSlot,
}) => {
  useEffect(() => {
    if (!target) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const hasCombine = Boolean(combineStats);
  const ovr = combineStats?.overall ?? 0;
  const tier = hasCombine
    ? getCardTier(ovr)
    : {
        label: 'CHƯA ĐO',
        style:
          'bg-gradient-to-br from-zinc-900 via-zinc-800 to-emerald-950 border-zinc-600 text-white',
      };
  const isDarkTier = !hasCombine || ovr >= 83;

  const displayName =
    userProfile?.displayName || communityProfile?.displayName || target.name;
  const displayAvatar =
    target.avatarUrl || userProfile?.avatarUrl || communityProfile?.avatarUrl || '';
  const displayPosition =
    target.positionLabel ||
    communityProfile?.primaryPosition ||
    userProfile?.preferredPosition ||
    'CM';
  const displaySkill =
    communityProfile?.skillLevel ||
    userProfile?.skillLevel ||
    target.skillLevel ||
    'Phong trào';
  const displayDistrict =
    communityProfile?.district || userProfile?.district || '';
  const displayMatches = userProfile?.matchesPlayed;
  const displayAge = communityProfile?.age || userProfile?.age;
  const teamRoleLabel = getTeamRoleLabel(target.teamRole);

  const statItems: Array<{ code: string; label: string; value: number | null }> = [
    { code: 'PAC', label: 'Tốc độ', value: combineStats?.pace ?? null },
    { code: 'SHO', label: 'Dứt điểm', value: combineStats?.shooting ?? null },
    { code: 'PAS', label: 'Chuyền bóng', value: combineStats?.passing ?? null },
    { code: 'DRI', label: 'Rê bóng', value: combineStats?.dribbling ?? null },
    { code: 'DEF', label: 'Phòng ngự', value: combineStats?.defending ?? null },
    { code: 'PHY', label: 'Thể chất', value: combineStats?.physical ?? null },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Thẻ chỉ số cầu thủ ${displayName}`}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-zinc-200 overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-5 py-3.5 bg-zinc-950 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Award className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-sm font-black uppercase tracking-wider truncate">
              Thẻ cầu thủ &amp; Chỉ số chuyên môn
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition"
            aria-label="Đóng thẻ cầu thủ"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Content: FIFA Card + Detailed Stat Breakdown */}
        <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
          {/* Left: Authentic FIFA-style Player Card */}
          <div className="md:col-span-5 flex justify-center">
            <div
              className={`w-full max-w-[270px] rounded-[26px] border-2 p-4 shadow-xl relative overflow-hidden ${tier.style}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-4xl font-black leading-none tracking-tighter tabular-nums">
                    {hasCombine ? ovr : '--'}
                  </div>
                  <div className="text-xs font-black uppercase tracking-wider opacity-90 mt-1">
                    {displayPosition}
                  </div>
                  <div
                    className={`inline-block mt-1.5 text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded ${
                      isDarkTier
                        ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-400/30'
                        : 'bg-black/10 text-zinc-900'
                    }`}
                  >
                    {tier.label}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5">
                  {typeof target.jerseyNumber === 'number' && (
                    <span
                      className={`text-xs font-black px-2 py-0.5 rounded-lg tabular-nums ${
                        isDarkTier
                          ? 'bg-white/15 text-white border border-white/20'
                          : 'bg-zinc-900 text-white'
                      }`}
                    >
                      #{target.jerseyNumber}
                    </span>
                  )}
                  <UserAvatar
                    src={displayAvatar}
                    name={displayName}
                    sizeClass="w-20 h-20"
                    roundedClass="rounded-2xl"
                    className="border-2 border-white/60 shadow-md"
                  />
                </div>
              </div>

              {/* Player Identity */}
              <div
                className={`mt-4 pt-3 border-t text-center ${
                  isDarkTier ? 'border-white/15' : 'border-black/15'
                }`}
              >
                <div className="text-base font-black uppercase tracking-wide truncate">
                  {displayName}
                </div>
                <div className="text-[11px] font-semibold opacity-80 truncate mt-0.5">
                  {[target.teamName, teamRoleLabel].filter(Boolean).join(' · ') ||
                    displaySkill}
                </div>
              </div>

              {/* 6-Attribute Grid */}
              <div
                className={`mt-3.5 pt-3 border-t grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm font-black ${
                  isDarkTier ? 'border-white/15' : 'border-black/15'
                }`}
              >
                {statItems.map((item) => (
                  <div
                    key={item.code}
                    className="flex items-center justify-between tabular-nums"
                  >
                    <span className="text-xs opacity-75">{item.code}</span>
                    <span>{item.value !== null ? item.value : '--'}</span>
                  </div>
                ))}
              </div>

              {/* Card Footer */}
              <div
                className={`mt-3.5 pt-2.5 border-t text-[10px] font-bold flex items-center justify-between gap-2 opacity-85 ${
                  isDarkTier ? 'border-white/15' : 'border-black/15'
                }`}
              >
                <span className="truncate">
                  {hasCombine && combineStats?.measuredByName
                    ? `Đo bởi ${combineStats.measuredByName}`
                    : 'Chưa đo Combine tại sân'}
                </span>
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              </div>
            </div>
          </div>

          {/* Right: Detailed Attribute Bars + Physical & Profile Info */}
          <div className="md:col-span-7 space-y-4">
            {/* Profile Chips */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                Trình độ: {displaySkill}
              </span>
              {displayDistrict && (
                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-zinc-500" />
                  {displayDistrict}
                </span>
              )}
              {typeof displayMatches === 'number' && (
                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 inline-flex items-center gap-1 tabular-nums">
                  <Trophy className="w-3.5 h-3.5 text-amber-500" />
                  {displayMatches} trận
                </span>
              )}
              {typeof displayAge === 'number' && displayAge > 0 && (
                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 tabular-nums">
                  {displayAge} tuổi
                </span>
              )}
              {communityProfile?.preferredFoot && (
                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 inline-flex items-center gap-1">
                  <Footprints className="w-3.5 h-3.5 text-zinc-500" />
                  Chân {communityProfile.preferredFoot.toLowerCase()}
                </span>
              )}
              {communityProfile?.heightCm && (
                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 inline-flex items-center gap-1 tabular-nums">
                  <Ruler className="w-3.5 h-3.5 text-zinc-500" />
                  {communityProfile.heightCm} cm
                </span>
              )}
            </div>

            {/* Detailed Stat Bars */}
            <div className="bg-zinc-50 rounded-2xl border border-zinc-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-zinc-700">
                  Chi tiết 6 chỉ số Combine
                </h4>
                {hasCombine ? (
                  <span className="text-[11px] font-bold text-emerald-700">
                    OVR {ovr}/99
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-zinc-500">
                    Chưa có dữ liệu đo
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {statItems.map((item) => {
                  const pct = item.value !== null ? Math.min(100, Math.max(0, item.value)) : 0;
                  return (
                    <div key={item.code} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-zinc-700">
                          {item.code}{' '}
                          <span className="font-medium text-zinc-500">· {item.label}</span>
                        </span>
                        <span className="font-black text-zinc-900 tabular-nums">
                          {item.value !== null ? item.value : '--'}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            item.value !== null ? getStatBarColor(item.value) : 'bg-zinc-300'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {!hasCombine && (
                <p className="text-xs text-zinc-500 pt-1 leading-relaxed">
                  Cầu thủ này chưa tham gia buổi đo Combine chính thức tại sân. Chỉ số sẽ tự động hiển thị trên thẻ ngay sau khi được Trưởng đội hoặc Giám khảo cập nhật ở mục Combine.
                </p>
              )}
            </div>

            {/* Physical Combine Benchmarks */}
            {hasCombine &&
              (combineStats?.sprint40mSec || combineStats?.staminaBeepLevel) && (
                <div className="grid grid-cols-2 gap-3">
                  {combineStats.sprint40mSec && (
                    <div className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5">
                      <div className="text-[11px] font-bold text-zinc-500 flex items-center gap-1">
                        <Timer className="w-3.5 h-3.5 text-emerald-600" />
                        Chạy nước rút 40m
                      </div>
                      <div className="text-base font-black text-zinc-900 mt-0.5 tabular-nums">
                        {combineStats.sprint40mSec}s
                      </div>
                    </div>
                  )}
                  {combineStats.staminaBeepLevel && (
                    <div className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5">
                      <div className="text-[11px] font-bold text-zinc-500 flex items-center gap-1">
                        <Activity className="w-3.5 h-3.5 text-emerald-600" />
                        Thể lực Beep Test
                      </div>
                      <div className="text-base font-black text-zinc-900 mt-0.5 tabular-nums">
                        Level {combineStats.staminaBeepLevel}
                      </div>
                    </div>
                  )}
                </div>
              )}

            {communityProfile?.bio && (
              <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-3.5 py-2.5 text-xs text-zinc-700 leading-relaxed">
                <span className="font-bold text-zinc-900">Giới thiệu: </span>
                {communityProfile.bio}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-zinc-50 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          {canEditSlot && target.slotId && onEditSlot ? (
            <button
              type="button"
              onClick={() => {
                const sid = target.slotId!;
                onClose();
                onEditSlot(sid);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Sắp xếp lại vị trí này
            </button>
          ) : (
            <span className="text-xs text-zinc-500">
              Bấm vào ảnh đại diện của bất kỳ cầu thủ nào để xem thẻ chỉ số.
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-bold transition"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
