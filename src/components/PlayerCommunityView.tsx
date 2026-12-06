import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Ban,
  Bell,
  Briefcase,
  Calendar,
  Check,
  Compass,
  Eye,
  Flame,
  Footprints,
  MapPin,
  MessageSquare,
  Navigation,
  Search,
  SlidersHorizontal,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { HUB_IMAGES } from '../data/hubAssets';
import {
  AREA_COORDINATES,
  GeoPoint,
  calculateDistanceKm,
  getAreaCoordinates,
} from '../data/pitchLocations';
import {
  AVAILABLE_TIME_SLOTS,
  EXPERIENCE_OPTIONS,
  FIELD_TYPE_OPTIONS,
  PLAYER_POSITIONS,
  PLAYER_STATUS_META,
  POSITION_GROUPS,
  PREFERRED_FOOT_OPTIONS,
  SKILL_LEVEL_OPTIONS,
  buildCommunityProfileFallback,
  formatPositionBadge,
} from '../data/playerPositions';
import { db } from '../firebase';
import {
  AppSection,
  CommunityConversation,
  FieldType,
  Friendship,
  HubTeam,
  PlayerCombineStats,
  PlayerCommunityProfile,
  PlayerExperienceLabel,
  PlayerInvitation,
  PlayerPositionCode,
  PreferredFoot,
  RecruitmentApplication,
  RecruitmentPost,
  SkillLevel,
  UserNotificationRecord,
  UserProfile,
} from '../types/football';
import { CommunityDirectChatDrawer } from './CommunityDirectChatDrawer';
import { CommunityPlayerProfileModal } from './CommunityPlayerProfileModal';
import { CommunityRecruitmentTab } from './CommunityRecruitmentTab';
import { ResilientImage } from './ResilientImage';

interface PlayerCommunityViewProps {
  publicUsers: UserProfile[];
  communityProfiles: PlayerCommunityProfile[];
  friendships: Friendship[];
  playerCombines: Record<string, PlayerCombineStats>;
  teams: HubTeam[];
  recruitmentPosts: RecruitmentPost[];
  myRecruitmentApps: RecruitmentApplication[];
  ownerRecruitmentApps: RecruitmentApplication[];
  myInvitations: PlayerInvitation[];
  sentInvitations: PlayerInvitation[];
  conversations: CommunityConversation[];
  userNotifications: UserNotificationRecord[];
  urgent24hCount: number;
  onNavigate: (section: AppSection) => void;
  onOpenTeam: (team: HubTeam) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type CommunityTab = 'friends' | 'finder' | 'recruitment';

const AREAS = Object.keys(AREA_COORDINATES);

export const PlayerCommunityView: React.FC<PlayerCommunityViewProps> = ({
  publicUsers,
  communityProfiles,
  friendships,
  playerCombines,
  teams,
  recruitmentPosts,
  myRecruitmentApps,
  ownerRecruitmentApps,
  myInvitations,
  sentInvitations,
  conversations,
  userNotifications,
  urgent24hCount,
  onNavigate,
  onOpenTeam,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, isAdminUser, getIdToken } = useFirebase();

  const [activeTab, setActiveTab] = useState<CommunityTab>('friends');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  // Friends tab state
  const [friendSubTab, setFriendSubTab] = useState<'list' | 'requests' | 'discover' | 'blocked'>(
    'discover'
  );
  const [friendSearch, setFriendSearch] = useState('');
  const [friendArea, setFriendArea] = useState('');
  const [friendPos, setFriendPos] = useState<PlayerPositionCode | ''>('');
  const [friendSkill, setFriendSkill] = useState<SkillLevel | ''>('');

  // Pro Player Finder state
  const [finderQuery, setFinderQuery] = useState('');
  const [finderPosition, setFinderPosition] = useState<PlayerPositionCode | ''>('');
  const [finderArea, setFinderArea] = useState('');
  const [finderMaxKm, setFinderMaxKm] = useState<number>(0);
  const [finderSkill, setFinderSkill] = useState<SkillLevel | ''>('');
  const [finderFoot, setFinderFoot] = useState<PreferredFoot | ''>('');
  const [finderExp, setFinderExp] = useState<PlayerExperienceLabel | ''>('');
  const [finderField, setFinderField] = useState<FieldType | ''>('');
  const [finderPitch, setFinderPitch] = useState('');
  const [finderTime, setFinderTime] = useState('');
  const [finderLookingOnly, setFinderLookingOnly] = useState(false);
  const [finderSort, setFinderSort] = useState<'nearest' | 'looking_first'>('looking_first');
  const [userCoords, setUserCoords] = useState<GeoPoint | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);

  // Modals & Drawers
  const [inspectPlayerUid, setInspectPlayerUid] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatTargetUid, setChatTargetUid] = useState<string | null>(null);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);

  // Direct Invite modal
  const [inviteTarget, setInviteTarget] = useState<PlayerCommunityProfile | null>(null);
  const [inviteTeamId, setInviteTeamId] = useState('');
  const [invitePosition, setInvitePosition] = useState<PlayerPositionCode>('CM');
  const [inviteMessage, setInviteMessage] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);

  // Merge communityProfiles with publicUsers fallback so every registered player appears seamlessly
  const mergedProfiles = useMemo<PlayerCommunityProfile[]>(() => {
    const byUid = new Map<string, PlayerCommunityProfile>();
    for (const u of publicUsers) {
      if (!u.uid || u.isBanned) continue;
      byUid.set(u.uid, buildCommunityProfileFallback(u));
    }
    for (const cp of communityProfiles) {
      if (!cp.uid) continue;
      const existing = byUid.get(cp.uid);
      byUid.set(cp.uid, existing ? { ...existing, ...cp } : cp);
    }
    if (user && profile && !byUid.has(user.uid)) {
      byUid.set(user.uid, buildCommunityProfileFallback(profile));
    }
    return Array.from(byUid.values());
  }, [publicUsers, communityProfiles, user, profile]);

  const profilesMap = useMemo<Record<string, PlayerCommunityProfile>>(() => {
    const m: Record<string, PlayerCommunityProfile> = {};
    for (const p of mergedProfiles) {
      m[p.uid] = p;
    }
    return m;
  }, [mergedProfiles]);

  const myCommunityProfile = useMemo<PlayerCommunityProfile | null>(() => {
    if (!user) return null;
    if (profilesMap[user.uid]) return profilesMap[user.uid];
    if (profile) return buildCommunityProfileFallback(profile);
    return null;
  }, [user, profilesMap, profile]);

  const myManageableTeams = useMemo(
    () => (user ? teams.filter((t) => t.ownerId === user.uid) : []),
    [teams, user]
  );
  const canInviteToTeam = myManageableTeams.length > 0 || isAdminUser;

  const referenceCoords = useMemo<GeoPoint>(() => {
    if (userCoords) return userCoords;
    if (myCommunityProfile?.latitude && myCommunityProfile?.longitude) {
      return { lat: myCommunityProfile.latitude, lng: myCommunityProfile.longitude };
    }
    return getAreaCoordinates(myCommunityProfile?.district || profile?.district || 'Quận 1, TP.HCM');
  }, [userCoords, myCommunityProfile, profile]);

  const getPlayerDistance = (p: PlayerCommunityProfile): number => {
    const target: GeoPoint =
      typeof p.latitude === 'number' && typeof p.longitude === 'number'
        ? { lat: p.latitude, lng: p.longitude }
        : getAreaCoordinates(p.district);
    return calculateDistanceKm(referenceCoords, target);
  };

  // Friendship lookup by other user UID
  const friendshipByUid = useMemo(() => {
    const map = new Map<string, Friendship>();
    if (!user) return map;
    for (const f of friendships) {
      const other = f.userIds.find((id) => id !== user.uid);
      if (other) map.set(other, f);
    }
    return map;
  }, [friendships, user]);

  const acceptedFriends = useMemo(() => {
    if (!user) return [];
    return friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => {
        const otherUid = f.userIds.find((id) => id !== user.uid) || '';
        return { friendship: f, otherUid, profile: profilesMap[otherUid] };
      })
      .filter((x) => Boolean(x.otherUid));
  }, [friendships, user, profilesMap]);

  const incomingRequests = useMemo(() => {
    if (!user) return [];
    return friendships.filter((f) => f.status === 'pending' && f.recipientUid === user.uid);
  }, [friendships, user]);

  const outgoingRequests = useMemo(() => {
    if (!user) return [];
    return friendships.filter((f) => f.status === 'pending' && f.requesterUid === user.uid);
  }, [friendships, user]);

  const blockedUsers = useMemo(() => {
    if (!user) return [];
    return friendships.filter(
      (f) => f.status === 'blocked' && (f.blockedByUid || f.requesterUid) === user.uid
    );
  }, [friendships, user]);

  const unreadCommunityNotifs = useMemo(
    () => userNotifications.filter((n) => !n.read).length,
    [userNotifications]
  );
  const pendingInvitesCount = useMemo(
    () => myInvitations.filter((i) => i.status === 'pending').length,
    [myInvitations]
  );

  // Filtered Discover Players for Friends Tab
  const filteredDiscoverPlayers = useMemo(() => {
    const q = friendSearch.trim().toLowerCase();
    return mergedProfiles.filter((p) => {
      if (user && p.uid === user.uid) return false;
      const fr = friendshipByUid.get(p.uid);
      if (fr?.status === 'blocked') return false;
      if (friendArea && p.district !== friendArea) return false;
      if (friendSkill && p.skillLevel !== friendSkill) return false;
      if (
        friendPos &&
        p.primaryPosition !== friendPos &&
        !p.secondaryPositions.includes(friendPos)
      ) {
        return false;
      }
      if (q) {
        const hay = `${p.displayName} ${p.district} ${p.primaryPosition} ${p.secondaryPositions.join(' ')} ${p.skillLevel} ${p.usualPitch || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mergedProfiles, user, friendshipByUid, friendArea, friendSkill, friendPos, friendSearch]);

  // Filtered Players for Pro Player Finder Tab
  const finderResults = useMemo(() => {
    const q = finderQuery.trim().toLowerCase();
    const pitchQ = finderPitch.trim().toLowerCase();
    const list = mergedProfiles
      .filter((p) => {
        if (user && p.uid === user.uid) return false;
        const fr = friendshipByUid.get(p.uid);
        if (fr?.status === 'blocked') return false;
        if (finderPosition) {
          const hasPos =
            p.primaryPosition === finderPosition || p.secondaryPositions.includes(finderPosition);
          if (!hasPos) return false;
        }
        if (finderArea && p.district !== finderArea) return false;
        if (finderSkill && p.skillLevel !== finderSkill) return false;
        if (finderFoot && p.preferredFoot !== finderFoot) return false;
        if (finderExp && p.experienceLabel !== finderExp) return false;
        if (finderField && !p.preferredFieldTypes.includes(finderField)) return false;
        if (finderTime && !p.availableTimes.includes(finderTime)) return false;
        if (finderLookingOnly && p.status !== 'looking_for_team') return false;
        if (pitchQ && !(p.usualPitch || '').toLowerCase().includes(pitchQ)) return false;
        if (q) {
          const hay = `${p.displayName} ${p.district} ${p.primaryPosition} ${p.bio || ''} ${p.usualPitch || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (finderMaxKm > 0 && getPlayerDistance(p) > finderMaxKm) return false;
        return true;
      })
      .map((p) => ({
        player: p,
        distanceKm: getPlayerDistance(p),
      }));

    list.sort((a, b) => {
      if (finderSort === 'looking_first') {
        const aLook = a.player.status === 'looking_for_team' ? 0 : 1;
        const bLook = b.player.status === 'looking_for_team' ? 0 : 1;
        if (aLook !== bLook) return aLook - bLook;
      }
      return a.distanceKm - b.distanceKm;
    });

    return list;
  }, [
    mergedProfiles,
    user,
    friendshipByUid,
    finderPosition,
    finderArea,
    finderSkill,
    finderFoot,
    finderExp,
    finderField,
    finderTime,
    finderLookingOnly,
    finderPitch,
    finderQuery,
    finderMaxKm,
    finderSort,
    referenceCoords,
  ]);

  // API Handlers
  const handleSendFriendRequest = async (targetUid: string) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusyUid(targetUid);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/community/friends/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetUid }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể gửi lời mời kết bạn.');
      onNotify(
        data.autoAccepted
          ? 'Hai bạn đã trở thành bạn bè!'
          : 'Đã gửi lời mời kết bạn thành công.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi lời mời kết bạn.', true);
    } finally {
      setBusyUid(null);
    }
  };

  const handleFriendAction = async (
    targetUid: string,
    action: 'accept' | 'reject' | 'cancel' | 'unfriend' | 'block' | 'unblock'
  ) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusyUid(targetUid);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/community/friends/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetUid, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể xử lý thao tác bạn bè.');
      const msgs: Record<typeof action, string> = {
        accept: 'Đã chấp nhận lời mời kết bạn.',
        reject: 'Đã từ chối lời mời kết bạn.',
        cancel: 'Đã hủy lời mời kết bạn.',
        unfriend: 'Đã hủy kết bạn.',
        block: 'Đã chặn người dùng này.',
        unblock: 'Đã bỏ chặn người dùng.',
      };
      onNotify(msgs[action]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi thao tác bạn bè.', true);
    } finally {
      setBusyUid(null);
    }
  };

  const handleOpenChat = (targetUid: string | null) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setChatTargetUid(targetUid);
    setChatOpen(true);
  };

  const handleOpenInviteModal = (player: PlayerCommunityProfile) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const availableTeams = myManageableTeams.length > 0 ? myManageableTeams : isAdminUser ? teams : [];
    if (availableTeams.length === 0) {
      onNotify('Chỉ Chủ đội bóng hoặc Quản trị đội mới được gửi lời mời vào đội.', true);
      return;
    }
    setInviteTarget(player);
    setInviteTeamId(availableTeams[0].id);
    setInvitePosition(player.primaryPosition || 'CM');
    setInviteMessage('');
  };

  const handleSendDirectInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteTarget || !inviteTeamId) return;
    setSendingInvite(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/community/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          teamId: inviteTeamId,
          playerUid: inviteTarget.uid,
          positionOffered: invitePosition,
          message: inviteMessage.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể gửi lời mời vào đội.');
      onNotify(`Đã gửi lời mời vào đội tới ${inviteTarget.displayName}.`);
      setInviteTarget(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi lời mời.', true);
    } finally {
      setSendingInvite(false);
    }
  };

  const handleDetectGps = () => {
    if (!navigator.geolocation) {
      onNotify('Trình duyệt không hỗ trợ định vị GPS. Hệ thống đang dùng khoảng cách theo khu vực của bạn.', true);
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocatingGps(false);
        onNotify('Đã xác định vị trí GPS của bạn để lọc cầu thủ gần nhất.');
      },
      () => {
        setLocatingGps(false);
        onNotify('Không lấy được GPS. Hệ thống dùng tọa độ khu vực hồ sơ của bạn.', true);
      },
      { timeout: 8000 }
    );
  };

  const handleMarkNotifRead = async (notifId: string) => {
    try {
      await updateDoc(doc(db, 'user_notifications', notifId), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  };

  const inspectedProfile = inspectPlayerUid ? profilesMap[inspectPlayerUid] || null : null;
  const inviteTeamsList = myManageableTeams.length > 0 ? myManageableTeams : isAdminUser ? teams : [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* Sports Command Header */}
      <section className="bg-zinc-950 text-white rounded-3xl p-6 sm:p-7 border border-emerald-900/50">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-400">
              PLAYER NETWORK · RECRUITMENT · DIRECT MESSAGING
            </p>
            <h1 className="font-display font-black text-2xl sm:text-3xl tracking-tight">
              CỘNG ĐỒNG CẦU THỦ
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Tìm bạn đá bóng cùng khu vực, lọc cầu thủ chuyên nghiệp đủ 15 vị trí sân 5/7/11 và chiêu mộ thành viên chính thức cho đội bóng.
            </p>
          </div>

          {/* Quick Integrated Actions */}
          <div className="flex flex-wrap items-center gap-2 relative">
            <button
              type="button"
              onClick={() => handleOpenChat(null)}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Tin nhắn</span>
              {conversations.length > 0 && (
                <span className="px-1.5 py-0.5 bg-zinc-950/40 rounded text-[10px] tabular-nums">
                  {conversations.length}
                </span>
              )}
            </button>

            {user && (
              <button
                type="button"
                onClick={() => setNotifPopoverOpen((v) => !v)}
                className="px-3 py-2 bg-white/10 hover:bg-white/15 border border-white/15 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Bell className="w-4 h-4 text-amber-300" />
                <span>Thông báo</span>
                {unreadCommunityNotifs > 0 && (
                  <span className="px-1.5 py-0.5 bg-amber-400 text-zinc-950 rounded text-[10px] font-black tabular-nums">
                    {unreadCommunityNotifs}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('matches')}
              className="px-3 py-2 bg-white/10 hover:bg-white/15 border border-white/15 text-slate-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Calendar className="w-4 h-4 text-emerald-400" />
              <span>Lịch thi đấu</span>
            </button>

            {/* Notifications popover */}
            {notifPopoverOpen && (
              <div className="absolute right-0 top-12 z-30 w-80 sm:w-96 bg-white text-zinc-950 border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-bold text-xs uppercase tracking-wider text-slate-600">
                    Thông báo cộng đồng ({userNotifications.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifPopoverOpen(false)}
                    className="p-1 text-slate-500 hover:text-zinc-900 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {userNotifications.length === 0 ? (
                    <p className="p-5 text-center text-xs text-slate-500">
                      Chưa có thông báo cộng đồng nào.
                    </p>
                  ) : (
                    userNotifications.slice(0, 15).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => void handleMarkNotifRead(n.id)}
                        className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                          n.read ? 'bg-white' : 'bg-emerald-50/70'
                        }`}
                      >
                        <p className="text-xs font-bold text-zinc-950">{n.title}</p>
                        <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                        {n.createdAtFormatted && (
                          <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                            {n.createdAtFormatted}
                          </p>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3 Main Community Menu Tabs */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-2">
          {[
            {
              id: 'friends' as CommunityTab,
              label: 'Tìm bạn bè',
              sub: `${acceptedFriends.length} bạn bè`,
              badge: incomingRequests.length,
              icon: Users,
            },
            {
              id: 'finder' as CommunityTab,
              label: 'Tìm cầu thủ',
              sub: `${mergedProfiles.length} hồ sơ · 15 vị trí`,
              badge: 0,
              icon: Compass,
            },
            {
              id: 'recruitment' as CommunityTab,
              label: 'Chiêu mộ cầu thủ',
              sub: `${recruitmentPosts.filter((p) => p.status === 'open').length} tin đang mở`,
              badge: pendingInvitesCount,
              icon: Briefcase,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-3 rounded-2xl text-left border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon className="w-5 h-5 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-display font-bold text-sm truncate">{tab.label}</p>
                    <p
                      className={`text-[11px] truncate ${
                        active ? 'text-emerald-100' : 'text-slate-400'
                      }`}
                    >
                      {tab.sub}
                    </p>
                  </div>
                </div>
                {tab.badge > 0 && (
                  <span className="px-2 py-0.5 bg-amber-400 text-zinc-950 rounded-md text-[11px] font-black tabular-nums shrink-0">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* =====================================================================
          TAB 1: TÌM BẠN BÈ
         ===================================================================== */}
      {activeTab === 'friends' && (
        <div className="space-y-5">
          {/* Sub-tabs */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'discover' as const, label: `Khám phá & Tìm bạn (${filteredDiscoverPlayers.length})` },
                { id: 'list' as const, label: `Danh sách bạn bè (${acceptedFriends.length})` },
                {
                  id: 'requests' as const,
                  label: `Lời mời kết bạn (${incomingRequests.length + outgoingRequests.length})`,
                },
                { id: 'blocked' as const, label: `Đã chặn (${blockedUsers.length})` },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setFriendSubTab(st.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors ${
                    friendSubTab === st.id
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Discover & Search Players */}
          {friendSubTab === 'discover' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="relative lg:col-span-2">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={friendSearch}
                    onChange={(e) => setFriendSearch(e.target.value)}
                    placeholder="Tìm cầu thủ theo tên, sân thường chơi..."
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <select
                  value={friendArea}
                  onChange={(e) => setFriendArea(e.target.value)}
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                >
                  <option value="">Tất cả khu vực</option>
                  {AREAS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
                <select
                  value={friendPos}
                  onChange={(e) => setFriendPos(e.target.value as PlayerPositionCode | '')}
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                >
                  <option value="">Tất cả vị trí</option>
                  {PLAYER_POSITIONS.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} — {p.nameVi}
                    </option>
                  ))}
                </select>
                <select
                  value={friendSkill}
                  onChange={(e) => setFriendSkill(e.target.value as SkillLevel | '')}
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                >
                  <option value="">Tất cả trình độ</option>
                  {SKILL_LEVEL_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              {filteredDiscoverPlayers.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
                  <Users className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                  <p className="font-bold text-zinc-950">Không tìm thấy cầu thủ phù hợp</p>
                  <p className="text-sm text-slate-500 mt-1">
                    Thử mở rộng khu vực, vị trí hoặc trình độ tìm kiếm.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredDiscoverPlayers.map((p) => {
                    const fr = friendshipByUid.get(p.uid);
                    const isFriend = fr?.status === 'accepted';
                    const isIncoming = fr?.status === 'pending' && fr.recipientUid === user?.uid;
                    const isOutgoing = fr?.status === 'pending' && fr.requesterUid === user?.uid;
                    const statusMeta = PLAYER_STATUS_META[p.status] || PLAYER_STATUS_META.looking_for_team;
                    return (
                      <article
                        key={p.uid}
                        className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-4 hover:border-emerald-300 transition-colors"
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            onClick={() => setInspectPlayerUid(p.uid)}
                            className="shrink-0 cursor-pointer"
                          >
                            <ResilientImage
                              src={p.avatarUrl || HUB_IMAGES.playerMain}
                              alt={p.displayName}
                              className="w-14 h-14 rounded-2xl object-cover border border-slate-200"
                            />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setInspectPlayerUid(p.uid)}
                                className="font-display font-bold text-base text-zinc-950 hover:text-emerald-700 truncate cursor-pointer text-left"
                              >
                                {p.displayName}
                              </button>
                              <span className="text-[11px] font-bold text-emerald-700 shrink-0">
                                {p.primaryPosition}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5 truncate">
                              {formatPositionBadge(p.primaryPosition)}
                            </p>
                            <p className="text-xs text-slate-500 mt-1 truncate">
                              {p.district} · {p.skillLevel} · {statusMeta.label}
                            </p>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {isFriend ? (
                              <span className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold inline-flex items-center gap-1">
                                <UserCheck className="w-3.5 h-3.5" /> Bạn bè
                              </span>
                            ) : isIncoming ? (
                              <button
                                type="button"
                                disabled={busyUid === p.uid}
                                onClick={() => handleFriendAction(p.uid, 'accept')}
                                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" /> Chấp nhận
                              </button>
                            ) : isOutgoing ? (
                              <button
                                type="button"
                                disabled={busyUid === p.uid}
                                onClick={() => handleFriendAction(p.uid, 'cancel')}
                                className="px-3 py-1.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                Đã gửi lời mời
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyUid === p.uid}
                                onClick={() => handleSendFriendRequest(p.uid)}
                                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <UserPlus className="w-3.5 h-3.5" /> Kết bạn
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleOpenChat(p.uid)}
                              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-zinc-900 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" /> Nhắn tin
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => setInspectPlayerUid(p.uid)}
                            className="text-xs font-semibold text-slate-600 hover:text-emerald-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" /> Hồ sơ
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Accepted Friends List */}
          {friendSubTab === 'list' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              {!user ? (
                <div className="py-8 text-center space-y-3">
                  <p className="font-bold text-zinc-950">Đăng nhập để xem danh sách bạn bè của bạn</p>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Đăng nhập ngay
                  </button>
                </div>
              ) : acceptedFriends.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="font-bold text-zinc-950">Bạn chưa kết bạn với cầu thủ nào</p>
                  <p className="text-sm text-slate-500 mt-1">
                    Chuyển sang mục Khám phá & Tìm bạn để gửi lời mời kết bạn cùng khu vực.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {acceptedFriends.map(({ friendship, otherUid, profile: p }) => {
                    const name =
                      p?.displayName ||
                      (friendship.requesterUid === otherUid
                        ? friendship.requesterName
                        : friendship.recipientName);
                    const avatar =
                      p?.avatarUrl ||
                      (friendship.requesterUid === otherUid
                        ? friendship.requesterAvatarUrl
                        : friendship.recipientAvatarUrl) ||
                      HUB_IMAGES.playerMain;
                    return (
                      <div
                        key={friendship.id}
                        className="border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <ResilientImage
                            src={avatar}
                            alt={name}
                            className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setInspectPlayerUid(otherUid)}
                              className="font-bold text-sm text-zinc-950 hover:text-emerald-700 truncate cursor-pointer"
                            >
                              {name}
                            </button>
                            <p className="text-xs text-slate-500 truncate">
                              {p
                                ? `${formatPositionBadge(p.primaryPosition)} · ${p.district}`
                                : 'Bạn bè cộng đồng'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenChat(otherUid)}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" /> Nhắn tin
                          </button>
                          <button
                            type="button"
                            disabled={busyUid === otherUid}
                            onClick={() => handleFriendAction(otherUid, 'unfriend')}
                            title="Hủy kết bạn"
                            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl cursor-pointer disabled:opacity-50"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyUid === otherUid}
                            onClick={() => handleFriendAction(otherUid, 'block')}
                            title="Chặn người dùng"
                            className="p-2 bg-red-50 hover:bg-red-100 text-red-700 rounded-xl cursor-pointer disabled:opacity-50"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Incoming & Outgoing Friend Requests */}
          {friendSubTab === 'requests' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <h3 className="font-display font-bold text-base text-zinc-950">
                  Lời mời kết bạn đến ({incomingRequests.length})
                </h3>
                {incomingRequests.length === 0 ? (
                  <p className="text-sm text-slate-500">Không có lời mời kết bạn nào đang chờ.</p>
                ) : (
                  incomingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ResilientImage
                          src={req.requesterAvatarUrl || HUB_IMAGES.playerMain}
                          alt={req.requesterName}
                          className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setInspectPlayerUid(req.requesterUid)}
                            className="font-bold text-sm text-zinc-950 hover:text-emerald-700 cursor-pointer"
                          >
                            {req.requesterName}
                          </button>
                          <p className="text-xs text-slate-500">
                            {req.requesterPosition || 'Cầu thủ'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyUid === req.requesterUid}
                          onClick={() => handleFriendAction(req.requesterUid, 'accept')}
                          className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Chấp nhận
                        </button>
                        <button
                          type="button"
                          disabled={busyUid === req.requesterUid}
                          onClick={() => handleFriendAction(req.requesterUid, 'reject')}
                          className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-zinc-700 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Từ chối
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <h3 className="font-display font-bold text-base text-zinc-950">
                  Lời mời đã gửi ({outgoingRequests.length})
                </h3>
                {outgoingRequests.length === 0 ? (
                  <p className="text-sm text-slate-500">Chưa có lời mời nào đang chờ phản hồi.</p>
                ) : (
                  outgoingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ResilientImage
                          src={req.recipientAvatarUrl || HUB_IMAGES.playerMain}
                          alt={req.recipientName}
                          className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setInspectPlayerUid(req.recipientUid)}
                            className="font-bold text-sm text-zinc-950 hover:text-emerald-700 cursor-pointer"
                          >
                            {req.recipientName}
                          </button>
                          <p className="text-xs text-slate-500">Đang chờ xác nhận</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyUid === req.recipientUid}
                        onClick={() => handleFriendAction(req.recipientUid, 'cancel')}
                        className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-zinc-700 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Hủy lời mời
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Blocked Users */}
          {friendSubTab === 'blocked' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="font-display font-bold text-base text-zinc-950">
                Danh sách đã chặn ({blockedUsers.length})
              </h3>
              {blockedUsers.length === 0 ? (
                <p className="text-sm text-slate-500">Bạn chưa chặn tài khoản cầu thủ nào.</p>
              ) : (
                blockedUsers.map((b) => {
                  const otherUid = b.userIds.find((id) => id !== user?.uid) || '';
                  const otherName =
                    profilesMap[otherUid]?.displayName ||
                    (b.requesterUid === otherUid ? b.requesterName : b.recipientName);
                  return (
                    <div
                      key={b.id}
                      className="border border-slate-200 rounded-xl p-3.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="font-bold text-sm text-zinc-950">{otherName}</p>
                        <p className="text-xs text-slate-500">
                          Đã chặn kết bạn và nhắn tin trực tiếp
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyUid === otherUid}
                        onClick={() => handleFriendAction(otherUid, 'unblock')}
                        className="px-3.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Bỏ chặn
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 2: TÌM CẦU THỦ CHUYÊN NGHIỆP (PRO PLAYER FINDER — 15 POSITIONS)
         ===================================================================== */}
      {activeTab === 'finder' && (
        <div className="space-y-5">
          {/* Pro Filter Panel */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-emerald-700" />
                <h2 className="font-display font-bold text-base text-zinc-950">
                  Bộ lọc tìm cầu thủ chuyên nghiệp ({finderResults.length} kết quả)
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={locatingGps}
                  onClick={handleDetectGps}
                  className="px-3 py-1.5 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  {locatingGps
                    ? 'Đang định vị...'
                    : userCoords
                    ? 'Đã bật GPS của bạn'
                    : 'Định vị gần tôi'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFinderQuery('');
                    setFinderPosition('');
                    setFinderArea('');
                    setFinderMaxKm(0);
                    setFinderSkill('');
                    setFinderFoot('');
                    setFinderExp('');
                    setFinderField('');
                    setFinderPitch('');
                    setFinderTime('');
                    setFinderLookingOnly(false);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-zinc-950 cursor-pointer"
                >
                  Đặt lại bộ lọc
                </button>
              </div>
            </div>

            {/* 15 Position Selector including Futsal 5-a-side */}
            <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">
                  Chọn vị trí thi đấu (Sân 7/11 & Futsal sân 5: Fixo, Ala, Pivot):
                </span>
                {finderPosition && (
                  <button
                    type="button"
                    onClick={() => setFinderPosition('')}
                    className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    Đang chọn: {formatPositionBadge(finderPosition)} (Bỏ chọn)
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {POSITION_GROUPS.map((group) => (
                  <div key={group} className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-500 w-24 shrink-0">
                      {group}:
                    </span>
                    {PLAYER_POSITIONS.filter((p) => p.group === group).map((pos) => {
                      const active = finderPosition === pos.code;
                      return (
                        <button
                          key={pos.code}
                          type="button"
                          title={pos.nameVi}
                          onClick={() =>
                            setFinderPosition((prev) => (prev === pos.code ? '' : pos.code))
                          }
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-500'
                          }`}
                        >
                          {pos.code}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            {/* Secondary Multi-Criteria Filter Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={finderQuery}
                  onChange={(e) => setFinderQuery(e.target.value)}
                  placeholder="Tên cầu thủ, mô tả..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <select
                value={finderArea}
                onChange={(e) => setFinderArea(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value="">Khu vực: Tất cả</option>
                {AREAS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>

              <select
                value={finderMaxKm}
                onChange={(e) => setFinderMaxKm(Number(e.target.value))}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value={0}>Khoảng cách: Bất kỳ</option>
                <option value={3}>Trong vòng 3 km</option>
                <option value={5}>Trong vòng 5 km</option>
                <option value={10}>Trong vòng 10 km</option>
                <option value={20}>Trong vòng 20 km</option>
              </select>

              <select
                value={finderSkill}
                onChange={(e) => setFinderSkill(e.target.value as SkillLevel | '')}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value="">Trình độ: Tất cả</option>
                {SKILL_LEVEL_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <select
                value={finderFoot}
                onChange={(e) => setFinderFoot(e.target.value as PreferredFoot | '')}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value="">Chân thuận: Tất cả</option>
                {PREFERRED_FOOT_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    Chân {f}
                  </option>
                ))}
              </select>

              <select
                value={finderExp}
                onChange={(e) => setFinderExp(e.target.value as PlayerExperienceLabel | '')}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value="">Kinh nghiệm: Tất cả</option>
                {EXPERIENCE_OPTIONS.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>

              <select
                value={finderField}
                onChange={(e) => setFinderField(e.target.value as FieldType | '')}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value="">Loại sân: Tất cả</option>
                {FIELD_TYPE_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>

              <select
                value={finderTime}
                onChange={(e) => setFinderTime(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
              >
                <option value="">Thời gian rảnh: Tất cả</option>
                {AVAILABLE_TIME_SLOTS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <input
                  type="text"
                  value={finderPitch}
                  onChange={(e) => setFinderPitch(e.target.value)}
                  placeholder="Lọc theo tên sân bóng thường chơi..."
                  className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs w-full sm:w-64"
                />
                <label className="inline-flex items-center gap-2 text-xs font-bold text-zinc-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={finderLookingOnly}
                    onChange={(e) => setFinderLookingOnly(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  Chỉ hiển thị cầu thủ đang tìm đội
                </label>
              </div>
              <select
                value={finderSort}
                onChange={(e) => setFinderSort(e.target.value as 'nearest' | 'looking_first')}
                className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold"
              >
                <option value="looking_first">Ưu tiên: Đang tìm đội trước</option>
                <option value="nearest">Ưu tiên: Gần vị trí của tôi</option>
              </select>
            </div>
          </div>

          {/* Player Cards Grid */}
          {finderResults.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
              <Compass className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="font-bold text-zinc-950">Không tìm thấy cầu thủ khớp bộ lọc</p>
              <p className="text-sm text-slate-500 mt-1">
                Hãy thử nới lỏng khoảng cách hoặc chọn thêm vị trí thi đấu khác.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {finderResults.map(({ player: p, distanceKm }) => {
                const fr = friendshipByUid.get(p.uid);
                const isFriend = fr?.status === 'accepted';
                const isPending = fr?.status === 'pending';
                const combine = playerCombines[p.uid];
                const statusMeta = PLAYER_STATUS_META[p.status] || PLAYER_STATUS_META.looking_for_team;

                return (
                  <article
                    key={p.uid}
                    className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-emerald-300 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() => setInspectPlayerUid(p.uid)}
                            className="shrink-0 cursor-pointer"
                          >
                            <ResilientImage
                              src={p.avatarUrl || HUB_IMAGES.playerMain}
                              alt={p.displayName}
                              className="w-14 h-14 rounded-2xl object-cover border border-slate-200"
                            />
                          </button>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setInspectPlayerUid(p.uid)}
                              className="font-display font-bold text-base text-zinc-950 hover:text-emerald-700 truncate block cursor-pointer text-left"
                            >
                              {p.displayName}
                            </button>
                            <p className="text-xs font-bold text-emerald-700 mt-0.5">
                              {formatPositionBadge(p.primaryPosition)}
                            </p>
                            {p.secondaryPositions.length > 0 && (
                              <p className="text-[11px] text-slate-500 truncate">
                                Phụ: {p.secondaryPositions.join(', ')}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0 space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${statusMeta.toneClass}`}
                          >
                            {statusMeta.label}
                          </span>
                          {combine && (
                            <p className="text-[11px] font-black text-zinc-900 tabular-nums">
                              OVR {combine.overall}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Metadata with dot separators */}
                      <div className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <p className="flex items-center gap-1.5 text-zinc-800 font-semibold">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span className="truncate">{p.district}</span>
                          <span className="text-slate-400 tabular-nums shrink-0">
                            · {distanceKm.toFixed(1)} km
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Footprints className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>
                            {p.skillLevel} · Chân {p.preferredFoot} · {p.experienceLabel}
                          </span>
                        </p>
                        <p className="text-slate-500 truncate">
                          Sân {p.preferredFieldTypes.join('/')}
                          {p.usualPitch ? ` · ${p.usualPitch}` : ''}
                        </p>
                      </div>
                    </div>

                    {/* Action Row */}
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isFriend && !isPending && (
                          <button
                            type="button"
                            disabled={busyUid === p.uid}
                            onClick={() => handleSendFriendRequest(p.uid)}
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-zinc-900 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <UserPlus className="w-3.5 h-3.5" /> Kết bạn
                          </button>
                        )}
                        {isFriend && (
                          <span className="px-2.5 py-1.5 bg-emerald-50 text-emerald-800 rounded-xl text-xs font-bold">
                            Bạn bè
                          </span>
                        )}
                        {isPending && (
                          <span className="px-2.5 py-1.5 bg-amber-50 text-amber-800 rounded-xl text-xs font-bold">
                            Đang chờ
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenChat(p.uid)}
                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-zinc-900 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" /> Nhắn
                        </button>
                      </div>

                      {canInviteToTeam ? (
                        <button
                          type="button"
                          onClick={() => handleOpenInviteModal(p)}
                          className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold cursor-pointer"
                        >
                          Mời vào đội
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setInspectPlayerUid(p.uid)}
                          className="px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                        >
                          Xem hồ sơ
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: CHIÊU MỘ CẦU THỦ (TEAM RECRUITMENT)
         ===================================================================== */}
      {activeTab === 'recruitment' && (
        <CommunityRecruitmentTab
          posts={recruitmentPosts}
          myApplications={myRecruitmentApps}
          ownerApplications={ownerRecruitmentApps}
          myInvitations={myInvitations}
          sentInvitations={sentInvitations}
          myManageableTeams={myManageableTeams}
          allTeams={teams}
          profilesMap={profilesMap}
          onViewPlayer={(uid) => setInspectPlayerUid(uid)}
          onOpenTeam={onOpenTeam}
          onGoOwnerWorkspace={() => onNavigate('owner')}
          onRequireAuth={onRequireAuth}
          onNotify={onNotify}
        />
      )}

      {/* =====================================================================
          DIRECT TEAM INVITE MODAL (TEAM OWNERS / ADMINS ONLY)
         ===================================================================== */}
      {inviteTarget && (
        <div className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSendDirectInvite}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md overflow-hidden shadow-xl"
          >
            <div className="px-5 py-4 bg-zinc-950 text-white flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base">
                  Mời {inviteTarget.displayName} vào đội
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Vị trí sở trường: {formatPositionBadge(inviteTarget.primaryPosition)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteTarget(null)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Chọn đội bóng của bạn
                </label>
                <select
                  required
                  value={inviteTeamId}
                  onChange={(e) => setInviteTeamId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                >
                  {inviteTeamsList.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.area})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Vị trí mời thi đấu
                </label>
                <select
                  value={invitePosition}
                  onChange={(e) => setInvitePosition(e.target.value as PlayerPositionCode)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                >
                  {PLAYER_POSITIONS.map((pos) => (
                    <option key={pos.code} value={pos.code}>
                      {pos.code} — {pos.nameVi}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Lời nhắn gửi cầu thủ (tùy chọn)
                </label>
                <textarea
                  rows={3}
                  maxLength={300}
                  value={inviteMessage}
                  onChange={(e) => setInviteMessage(e.target.value)}
                  placeholder="Chào bạn, đội mình đang cần bổ sung vị trí của bạn đá cố định hàng tuần..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInviteTarget(null)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={sendingInvite}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {sendingInvite ? 'Đang gửi...' : 'Gửi lời mời vào đội'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =====================================================================
          PLAYER PROFILE VIEWER MODAL
         ===================================================================== */}
      <CommunityPlayerProfileModal
        player={inspectedProfile}
        currentUid={user?.uid}
        combineStats={inspectedProfile ? playerCombines[inspectedProfile.uid] || null : null}
        friendship={inspectedProfile ? friendshipByUid.get(inspectedProfile.uid) || null : null}
        distanceKm={inspectedProfile ? getPlayerDistance(inspectedProfile) : null}
        canInviteToTeam={canInviteToTeam}
        busy={Boolean(inspectedProfile && busyUid === inspectedProfile.uid)}
        onClose={() => setInspectPlayerUid(null)}
        onSendFriendRequest={(uid) => void handleSendFriendRequest(uid)}
        onFriendAction={(uid, action) => void handleFriendAction(uid, action)}
        onOpenChat={(uid) => handleOpenChat(uid)}
        onOpenInvite={(p) => handleOpenInviteModal(p)}
      />

      {/* =====================================================================
          DIRECT 1-ON-1 CHAT DRAWER
         ===================================================================== */}
      {user && (
        <CommunityDirectChatDrawer
          open={chatOpen}
          onClose={() => setChatOpen(false)}
          currentUid={user.uid}
          conversations={conversations}
          initialTargetUid={chatTargetUid}
          profilesMap={profilesMap}
          friendships={friendships}
          onSendFriendRequest={handleSendFriendRequest}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
