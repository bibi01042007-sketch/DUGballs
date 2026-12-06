import React from 'react';
import {
  Award,
  Ban,
  Calendar,
  Check,
  Clock,
  Footprints,
  MapPin,
  MessageSquare,
  Ruler,
  Shield,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { HUB_IMAGES } from '../data/hubAssets';
import {
  PLAYER_STATUS_META,
  POSITION_MAP,
  formatPositionBadge,
} from '../data/playerPositions';
import {
  Friendship,
  PlayerCombineStats,
  PlayerCommunityProfile,
} from '../types/football';
import { getCardTier } from './PlayerCardCombine';
import { ResilientImage } from './ResilientImage';

interface CommunityPlayerProfileModalProps {
  player: PlayerCommunityProfile | null;
  currentUid?: string;
  combineStats?: PlayerCombineStats | null;
  friendship?: Friendship | null;
  distanceKm?: number | null;
  canInviteToTeam: boolean;
  busy?: boolean;
  onClose: () => void;
  onSendFriendRequest: (targetUid: string) => void;
  onFriendAction: (
    targetUid: string,
    action: 'accept' | 'reject' | 'cancel' | 'unfriend' | 'block' | 'unblock'
  ) => void;
  onOpenChat: (targetUid: string) => void;
  onOpenInvite: (player: PlayerCommunityProfile) => void;
}

export const CommunityPlayerProfileModal: React.FC<CommunityPlayerProfileModalProps> = ({
  player,
  currentUid,
  combineStats,
  friendship,
  distanceKm,
  canInviteToTeam,
  busy = false,
  onClose,
  onSendFriendRequest,
  onFriendAction,
  onOpenChat,
  onOpenInvite,
}) => {
  if (!player) return null;

  const isSelf = currentUid === player.uid;
  const statusMeta = PLAYER_STATUS_META[player.status] || PLAYER_STATUS_META.looking_for_team;
  const isFriend = friendship?.status === 'accepted';
  const isIncomingPending =
    friendship?.status === 'pending' && friendship.recipientUid === currentUid;
  const isOutgoingPending =
    friendship?.status === 'pending' && friendship.requesterUid === currentUid;
  const isBlocked = friendship?.status === 'blocked';
  const blockedByMe =
    isBlocked && (friendship?.blockedByUid || friendship?.requesterUid) === currentUid;

  const tier = combineStats ? getCardTier(combineStats.overall) : null;

  return (
    <div className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 bg-zinc-950 text-white flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <ResilientImage
              src={player.avatarUrl || HUB_IMAGES.playerMain}
              alt={player.displayName}
              className="w-16 h-16 rounded-2xl object-cover border-2 border-emerald-500/70 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display font-extrabold text-xl truncate">
                  {player.displayName}
                </h2>
                <span className="px-2 py-0.5 rounded bg-emerald-600/25 border border-emerald-400/40 text-emerald-300 text-xs font-bold">
                  {statusMeta.label}
                </span>
              </div>
              <p className="text-sm text-emerald-300 font-semibold mt-0.5">
                {formatPositionBadge(player.primaryPosition)}
              </p>
              <p className="text-xs text-slate-300 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  {player.district}
                </span>
                {typeof distanceKm === 'number' && (
                  <span className="tabular-nums text-slate-400">· Cách {distanceKm.toFixed(1)} km</span>
                )}
                <span className="text-slate-400">· {player.skillLevel}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hồ sơ"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Quick stats row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Chân thuận</p>
              <p className="font-bold text-sm text-zinc-950 mt-1 inline-flex items-center gap-1.5">
                <Footprints className="w-3.5 h-3.5 text-emerald-700" />
                {player.preferredFoot}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Kinh nghiệm</p>
              <p className="font-bold text-sm text-zinc-950 mt-1">{player.experienceLabel}</p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Tuổi / Chiều cao</p>
              <p className="font-bold text-sm text-zinc-950 mt-1 tabular-nums inline-flex items-center gap-1">
                <Ruler className="w-3.5 h-3.5 text-emerald-700" />
                {player.age ? `${player.age} tuổi` : '—'}
                {player.heightCm ? ` · ${player.heightCm}cm` : ''}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Đội hiện tại</p>
              <p className="font-bold text-sm text-zinc-950 mt-1 truncate">
                {player.currentTeamName || 'Tự do'}
              </p>
            </div>
          </div>

          {/* Positions & Field preferences */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-slate-600">Vị trí phụ:</span>
              <span className="font-semibold text-zinc-950">
                {player.secondaryPositions.length > 0
                  ? player.secondaryPositions
                      .map((code) => `${code} (${POSITION_MAP[code]?.nameVi || code})`)
                      .join(' · ')
                  : 'Chưa cập nhật'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm border-t border-slate-100 pt-2.5">
              <span className="font-semibold text-slate-600">Loại sân yêu thích:</span>
              <span className="font-semibold text-zinc-950">
                {player.preferredFieldTypes.length > 0
                  ? player.preferredFieldTypes.map((f) => f.replace('v', ' vs ')).join(' · ')
                  : '7 vs 7'}
              </span>
            </div>
            {player.usualPitch && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm border-t border-slate-100 pt-2.5">
                <span className="font-semibold text-slate-600">Sân bóng thường chơi:</span>
                <span className="font-semibold text-zinc-950">{player.usualPitch}</span>
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-2 text-sm border-t border-slate-100 pt-2.5">
              <span className="font-semibold text-slate-600 inline-flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-emerald-700" /> Thời gian rảnh:
              </span>
              <span className="font-semibold text-zinc-950 text-right">
                {player.availableTimes.length > 0
                  ? player.availableTimes.join(' · ')
                  : 'Linh hoạt cuối tuần'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm border-t border-slate-100 pt-2.5">
              <span className="font-semibold text-slate-600 inline-flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-emerald-700" /> Quyền nhắn tin:
              </span>
              <span className="font-semibold text-zinc-950">
                {player.messagePrivacy === 'everyone'
                  ? 'Mọi cầu thủ đều có thể nhắn tin'
                  : 'Chỉ bạn bè mới được nhắn tin'}
              </span>
            </div>
          </div>

          {/* Bio */}
          {player.bio && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Giới thiệu & Phong cách thi đấu
              </p>
              <p className="text-sm text-zinc-800 leading-relaxed whitespace-pre-wrap">
                {player.bio}
              </p>
            </div>
          )}

          {/* Verified Combine Card if available */}
          {combineStats && tier && (
            <div className={`rounded-2xl border-2 p-4 ${tier.style}`}>
              <div className="flex items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5" />
                  <span className="font-display font-extrabold text-sm tracking-wide">
                    CHỈ SỐ COMBINE CHÍNH THỨC · {tier.label}
                  </span>
                </div>
                <span className="font-display font-black text-2xl tabular-nums">
                  OVR {combineStats.overall}
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                {[
                  ['PAC', combineStats.pace],
                  ['SHO', combineStats.shooting],
                  ['PAS', combineStats.passing],
                  ['DRI', combineStats.dribbling],
                  ['DEF', combineStats.defending],
                  ['PHY', combineStats.physical],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded-lg bg-black/15 px-2 py-1.5">
                    <p className="text-[10px] font-bold opacity-80">{label}</p>
                    <p className="font-display font-black text-base tabular-nums">{val}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {!isSelf && (
          <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {!isBlocked && (
                <>
                  {isFriend ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onFriendAction(player.uid, 'unfriend')}
                      className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-zinc-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <UserMinus className="w-3.5 h-3.5" /> Hủy kết bạn
                    </button>
                  ) : isIncomingPending ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onFriendAction(player.uid, 'accept')}
                        className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" /> Chấp nhận kết bạn
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onFriendAction(player.uid, 'reject')}
                        className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-zinc-700 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Từ chối
                      </button>
                    </>
                  ) : isOutgoingPending ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onFriendAction(player.uid, 'cancel')}
                      className="px-3.5 py-2 bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Hủy lời mời đã gửi
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSendFriendRequest(player.uid)}
                      className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Kết bạn
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenChat(player.uid);
                    }}
                    className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Nhắn tin
                  </button>

                  {canInviteToTeam && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenInvite(player);
                      }}
                      className="px-3.5 py-2 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5" /> Mời vào đội
                    </button>
                  )}
                </>
              )}
            </div>

            <div>
              {blockedByMe ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onFriendAction(player.uid, 'unblock')}
                  className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-zinc-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Calendar className="w-3.5 h-3.5" /> Bỏ chặn
                </button>
              ) : !isBlocked ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onFriendAction(player.uid, 'block')}
                  className="px-3 py-2 text-red-700 hover:bg-red-50 rounded-xl text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Ban className="w-3.5 h-3.5" /> Chặn người dùng
                </button>
              ) : (
                <span className="text-xs font-semibold text-red-700">Đã bị chặn</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
