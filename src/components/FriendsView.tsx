import React, { useEffect, useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Award,
  Check,
  Clock,
  Lock,
  MapPin,
  Search,
  Shield,
  Sparkles,
  Star,
  Timer,
  Trophy,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { HUB_IMAGES } from '../data/hubAssets';
import { db } from '../firebase';
import {
  Friendship,
  HubTeam,
  PlayerCombineStats,
  SkillLevel,
  UserProfile,
} from '../types/football';
import { getCardTier } from './PlayerCardCombine';
import { ResilientImage } from './ResilientImage';

interface FriendsViewProps {
  publicUsers: UserProfile[];
  friendships: Friendship[];
  playerCombines: Record<string, PlayerCombineStats>;
  teams: HubTeam[];
  onOpenTeam: (team: HubTeam) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type FriendsTab = 'friends' | 'requests' | 'discover';

const SKILL_FILTERS: (SkillLevel | 'ALL')[] = [
  'ALL',
  'Mới chơi',
  'Phong trào',
  'Khá',
  'Bán chuyên',
];

function clampStr(value: string | undefined, maxLen: number, fallback = ''): string {
  const cleaned = (value || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function buildPairId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('__');
}

function getRoleLabel(role: UserProfile['role']): string {
  if (role === 'TEAM_OWNER') return 'Chủ đội bóng';
  if (role === 'ADMIN') return 'Quản trị viên';
  return 'Cầu thủ';
}

export const FriendsView: React.FC<FriendsViewProps> = ({
  publicUsers,
  friendships,
  playerCombines,
  teams,
  onOpenTeam,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, isAccountVerified } = useFirebase();
  const [activeTab, setActiveTab] = useState<FriendsTab>('friends');
  const [searchQuery, setSearchQuery] = useState('');
  const [skillFilter, setSkillFilter] = useState<SkillLevel | 'ALL'>('ALL');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmUnfriendId, setConfirmUnfriendId] = useState<string | null>(null);

  // Friend Public Profile Modal State
  const [selectedFriendUid, setSelectedFriendUid] = useState<string | null>(null);
  const [friendTeams, setFriendTeams] = useState<HubTeam[]>([]);
  const [loadingFriendTeams, setLoadingFriendTeams] = useState(false);

  const usersByUid = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of publicUsers) {
      map.set(u.uid, u);
    }
    return map;
  }, [publicUsers]);

  const friendshipByOtherUid = useMemo(() => {
    const map = new Map<string, Friendship>();
    if (!user) return map;
    for (const f of friendships) {
      const otherUid = f.requesterUid === user.uid ? f.recipientUid : f.requesterUid;
      map.set(otherUid, f);
    }
    return map;
  }, [friendships, user]);

  const acceptedFriendships = useMemo(
    () => friendships.filter((f) => f.status === 'accepted'),
    [friendships]
  );

  const incomingRequests = useMemo(() => {
    if (!user) return [];
    return friendships.filter(
      (f) => f.status === 'pending' && f.recipientUid === user.uid
    );
  }, [friendships, user]);

  const outgoingRequests = useMemo(() => {
    if (!user) return [];
    return friendships.filter(
      (f) => f.status === 'pending' && f.requesterUid === user.uid
    );
  }, [friendships, user]);

  const discoverPlayers = useMemo(() => {
    if (!user) return [];
    const q = searchQuery.trim().toLowerCase();
    return publicUsers
      .filter((p) => p.uid !== user.uid && !p.isBanned)
      .filter((p) => {
        if (skillFilter !== 'ALL' && p.skillLevel !== skillFilter) return false;
        if (!q) return true;
        return (
          p.displayName.toLowerCase().includes(q) ||
          p.district.toLowerCase().includes(q) ||
          p.preferredPosition.toLowerCase().includes(q) ||
          p.skillLevel.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aFriend = friendshipByOtherUid.get(a.uid)?.status === 'accepted' ? 1 : 0;
        const bFriend = friendshipByOtherUid.get(b.uid)?.status === 'accepted' ? 1 : 0;
        if (aFriend !== bFriend) return aFriend - bFriend;
        return b.matchesPlayed - a.matchesPlayed;
      });
  }, [publicUsers, user, searchQuery, skillFilter, friendshipByOtherUid]);

  const selectedFriendProfile: UserProfile | null = useMemo(() => {
    if (!selectedFriendUid || !user) return null;
    const rel = friendshipByOtherUid.get(selectedFriendUid);
    if (!rel || rel.status !== 'accepted') return null;

    const live = usersByUid.get(selectedFriendUid);
    if (live) return live;

    // Fallback using friendship snapshot metadata if public user doc wasn't loaded yet
    const isRequester = rel.requesterUid === selectedFriendUid;
    return {
      uid: selectedFriendUid,
      displayName: isRequester ? rel.requesterName : rel.recipientName,
      avatarUrl:
        (isRequester ? rel.requesterAvatarUrl : rel.recipientAvatarUrl) ||
        HUB_IMAGES.playerStriker,
      role: 'PLAYER',
      ownerStatus: 'none',
      age: 24,
      preferredPosition:
        (isRequester ? rel.requesterPosition : rel.recipientPosition) || 'Tiền vệ',
      skillLevel: 'Phong trào',
      district: 'TP.HCM',
      matchesPlayed: 0,
      isBanned: false,
      walletBalance: 0,
    };
  }, [selectedFriendUid, user, friendshipByOtherUid, usersByUid]);

  const selectedFriendCombine: PlayerCombineStats | null = useMemo(() => {
    if (!selectedFriendUid) return null;
    return playerCombines[selectedFriendUid] || null;
  }, [selectedFriendUid, playerCombines]);

  // Load teams owned or joined by the selected accepted friend
  useEffect(() => {
    let active = true;
    if (!selectedFriendUid || !user) {
      setFriendTeams([]);
      setLoadingFriendTeams(false);
      return;
    }

    const activeTeams = teams.filter(
      (t) => t.status !== 'cancelled' && !t.id.startsWith('showcase-')
    );
    const owned = activeTeams.filter((t) => t.ownerId === selectedFriendUid);
    const candidates = activeTeams.filter((t) => t.ownerId !== selectedFriendUid);

    setLoadingFriendTeams(true);
    Promise.all(
      candidates.map(async (team) => {
        try {
          const snap = await getDoc(doc(db, 'teams', team.id, 'members', selectedFriendUid));
          return snap.exists() ? team : null;
        } catch {
          return null;
        }
      })
    )
      .then((joinedList) => {
        if (!active) return;
        const merged = [...owned, ...joinedList.filter((t): t is HubTeam => Boolean(t))];
        setFriendTeams(merged);
      })
      .finally(() => {
        if (active) setLoadingFriendTeams(false);
      });

    return () => {
      active = false;
    };
  }, [selectedFriendUid, teams, user]);

  const ensureVerified = (): boolean => {
    if (!user) {
      onRequireAuth();
      return false;
    }
    if (!isAccountVerified) {
      onNotify(
        'Vui lòng xác minh email trong mục Hồ sơ để gửi hoặc xác nhận lời mời kết bạn.',
        true
      );
      return false;
    }
    return true;
  };

  const handleSendFriendRequest = async (target: UserProfile) => {
    if (!ensureVerified() || !user) return;
    if (target.uid === user.uid) return;

    const pairId = buildPairId(user.uid, target.uid);
    const existing = friendshipByOtherUid.get(target.uid);
    const myName = clampStr(profile?.displayName || user.displayName || 'Cầu thủ', 80, 'Cầu thủ');
    const myAvatar = clampStr(profile?.avatarUrl || '', 500, '');
    const myPos = clampStr(profile?.preferredPosition || 'Tiền vệ', 60, 'Tiền vệ');
    const targetName = clampStr(target.displayName, 80, 'Cầu thủ');
    const targetAvatar = clampStr(target.avatarUrl, 500, '');
    const targetPos = clampStr(target.preferredPosition, 60, 'Tiền vệ');

    setBusyUid(target.uid);
    try {
      const ref = doc(db, 'friendships', pairId);
      if (existing && existing.status === 'rejected') {
        await updateDoc(ref, {
          requesterUid: user.uid,
          requesterName: myName,
          requesterAvatarUrl: myAvatar,
          requesterPosition: myPos,
          recipientUid: target.uid,
          recipientName: targetName,
          recipientAvatarUrl: targetAvatar,
          recipientPosition: targetPos,
          status: 'pending',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          userIds: [user.uid, target.uid].sort(),
          requesterUid: user.uid,
          requesterName: myName,
          requesterAvatarUrl: myAvatar,
          requesterPosition: myPos,
          recipientUid: target.uid,
          recipientName: targetName,
          recipientAvatarUrl: targetAvatar,
          recipientPosition: targetPos,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      onNotify(`Đã gửi lời mời kết bạn tới ${targetName}.`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể gửi lời mời kết bạn lúc này.';
      onNotify(message, true);
    } finally {
      setBusyUid(null);
    }
  };

  const handleRespondRequest = async (
    friendship: Friendship,
    decision: 'accepted' | 'rejected'
  ) => {
    if (!ensureVerified() || !user) return;
    setBusyUid(friendship.requesterUid);
    try {
      await updateDoc(doc(db, 'friendships', friendship.id), {
        status: decision,
        updatedAt: serverTimestamp(),
      });
      if (decision === 'accepted') {
        onNotify(
          `Đã kết bạn với ${friendship.requesterName}! Bạn có thể xem hồ sơ chi tiết ngay bây giờ.`
        );
      } else {
        onNotify(`Đã từ chối lời mời kết bạn từ ${friendship.requesterName}.`);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể xử lý lời mời kết bạn.';
      onNotify(message, true);
    } finally {
      setBusyUid(null);
    }
  };

  const handleDeleteFriendship = async (friendship: Friendship, successMsg: string) => {
    if (!ensureVerified() || !user) return;
    const otherUid =
      friendship.requesterUid === user.uid ? friendship.recipientUid : friendship.requesterUid;
    setBusyUid(otherUid);
    try {
      await deleteDoc(doc(db, 'friendships', friendship.id));
      if (selectedFriendUid === otherUid) {
        setSelectedFriendUid(null);
      }
      setConfirmUnfriendId(null);
      onNotify(successMsg);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Không thể thực hiện thao tác.';
      onNotify(message, true);
    } finally {
      setBusyUid(null);
    }
  };

  const resolveFriendSummary = (f: Friendship): {
    uid: string;
    displayName: string;
    avatarUrl: string;
    position: string;
    district: string;
    skillLevel: SkillLevel;
    matchesPlayed: number;
    role: UserProfile['role'];
  } => {
    const otherUid = user && f.requesterUid === user.uid ? f.recipientUid : f.requesterUid;
    const live = usersByUid.get(otherUid);
    if (live) {
      return {
        uid: live.uid,
        displayName: live.displayName,
        avatarUrl: live.avatarUrl || HUB_IMAGES.playerStriker,
        position: live.preferredPosition,
        district: live.district,
        skillLevel: live.skillLevel,
        matchesPlayed: live.matchesPlayed,
        role: live.role,
      };
    }
    const isOtherRequester = f.requesterUid === otherUid;
    return {
      uid: otherUid,
      displayName: isOtherRequester ? f.requesterName : f.recipientName,
      avatarUrl:
        (isOtherRequester ? f.requesterAvatarUrl : f.recipientAvatarUrl) ||
        HUB_IMAGES.playerStriker,
      position:
        (isOtherRequester ? f.requesterPosition : f.recipientPosition) || 'Tiền vệ',
      district: 'TP.HCM',
      skillLevel: 'Phong trào',
      matchesPlayed: 0,
      role: 'PLAYER',
    };
  };

  if (!user) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="bg-zinc-950 text-white rounded-3xl p-8 sm:p-12 border border-emerald-900/60 shadow-xl">
          <div className="inline-flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-widest mb-4">
            <Users className="w-4 h-4" />
            Mạng lưới cầu thủ Football Match Hub
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
            Kết bạn để xem hồ sơ chi tiết của cầu thủ khác
          </h1>
          <p className="mt-4 text-slate-300 text-sm sm:text-base max-w-2xl leading-relaxed">
            Tìm kiếm đồng đội cùng khu vực, gửi lời mời kết bạn và xem trọn vẹn hồ sơ sân cỏ
            gồm thẻ chỉ số Combine, vị trí sở trường, số trận đã thi đấu và các đội bóng họ
            đang tham gia.
          </p>
          <div className="mt-8">
            <button
              type="button"
              onClick={onRequireAuth}
              className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" />
              Đăng nhập để kết bạn
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header Banner */}
      <section className="bg-zinc-950 text-white rounded-2xl p-6 sm:p-8 border border-emerald-900/60 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-widest">
            <Users className="w-4 h-4" />
            Cộng đồng & Kết bạn
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
            Bạn bè & Hồ sơ cầu thủ
          </h1>
          <p className="text-slate-300 text-sm leading-relaxed">
            Kết bạn với các cầu thủ và chủ đội bóng để mở khóa hồ sơ công khai đầy đủ: thẻ chỉ số
            Combine, đội bóng đang tham gia và kinh nghiệm thi đấu. Thông tin cá nhân nhạy cảm như
            email, số điện thoại và số dư ví luôn được bảo mật tuyệt đối.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 shrink-0">
          <div className="bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-center">
            <div className="text-2xl font-extrabold text-emerald-400 tabular-nums">
              {acceptedFriendships.length}
            </div>
            <div className="text-[11px] font-semibold text-slate-300 mt-0.5">Bạn bè</div>
          </div>
          <div className="bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-center">
            <div className="text-2xl font-extrabold text-amber-400 tabular-nums">
              {incomingRequests.length}
            </div>
            <div className="text-[11px] font-semibold text-slate-300 mt-0.5">Lời mời đến</div>
          </div>
          <div className="bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-center">
            <div className="text-2xl font-extrabold text-white tabular-nums">
              {publicUsers.filter((u) => u.uid !== user.uid && !u.isBanned).length}
            </div>
            <div className="text-[11px] font-semibold text-slate-300 mt-0.5">Cầu thủ</div>
          </div>
        </div>
      </section>

      {/* Email Verification Notice if unverified */}
      {!isAccountVerified && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs sm:text-sm text-amber-900 flex items-center gap-2.5">
          <Lock className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Tài khoản của bạn chưa xác minh email. Vui lòng xác minh email trong mục{' '}
            <strong>Hồ sơ</strong> để gửi hoặc xác nhận lời mời kết bạn.
          </span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('friends')}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'friends'
              ? 'bg-zinc-950 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          Bạn bè của tôi ({acceptedFriendships.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('requests')}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'requests'
              ? 'bg-zinc-950 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
          }`}
        >
          <Clock className="w-4 h-4" />
          Lời mời kết bạn ({incomingRequests.length + outgoingRequests.length})
          {incomingRequests.length > 0 && (
            <span className="px-1.5 py-0.5 bg-emerald-500 text-zinc-950 rounded text-[11px] font-black tabular-nums leading-none">
              {incomingRequests.length} mới
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('discover')}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'discover'
              ? 'bg-zinc-950 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
          }`}
        >
          <Search className="w-4 h-4" />
          Tìm người chơi & Kết bạn
        </button>
      </div>

      {/* TAB 1: ACCEPTED FRIENDS */}
      {activeTab === 'friends' && (
        <section className="space-y-4">
          {acceptedFriendships.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 mx-auto flex items-center justify-center">
                <Users className="w-6 h-6" />
              </div>
              <h2 className="font-display text-lg font-bold text-zinc-900">
                Bạn chưa có bạn bè nào
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Hãy tìm kiếm cầu thủ cùng khu vực và gửi lời mời kết bạn để xem hồ sơ chi tiết,
                thẻ chỉ số Combine và đội bóng của họ.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('discover')}
                className="mt-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-2"
              >
                <UserPlus className="w-4 h-4" />
                Tìm người chơi ngay
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {acceptedFriendships.map((f) => {
                const friend = resolveFriendSummary(f);
                const combine = playerCombines[friend.uid];
                const isConfirming = confirmUnfriendId === f.id;
                const isBusy = busyUid === friend.uid;

                return (
                  <div
                    key={f.id}
                    className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-emerald-300 transition-colors"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="w-14 h-14 rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                        <ResilientImage
                          src={friend.avatarUrl}
                          alt={friend.displayName}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display font-bold text-base text-zinc-950 truncate">
                            {friend.displayName}
                          </h3>
                          {combine && (
                            <span className="px-2 py-0.5 bg-zinc-950 text-emerald-400 text-[11px] font-black rounded-md tabular-nums shrink-0">
                              OVR {combine.overall}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-emerald-700 mt-0.5">
                          {getRoleLabel(friend.role)} · {friend.position}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-1.5">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" />
                            {friend.district}
                          </span>
                          <span>{friend.skillLevel}</span>
                          <span className="tabular-nums">{friend.matchesPlayed} trận</span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedFriendUid(friend.uid)}
                        className="flex-1 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                      >
                        <Award className="w-3.5 h-3.5" />
                        Xem hồ sơ chi tiết
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleDeleteFriendship(
                                f,
                                `Đã hủy kết bạn với ${friend.displayName}.`
                              )
                            }
                            className="px-2.5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                          >
                            Xác nhận
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmUnfriendId(null)}
                            className="px-2 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmUnfriendId(f.id)}
                          title="Hủy kết bạn"
                          className="px-3 py-2 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-600 text-xs font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                          Hủy bạn
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: INCOMING & OUTGOING REQUESTS */}
      {activeTab === 'requests' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Incoming */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-extrabold text-zinc-950">
                Lời mời kết bạn gửi tới bạn ({incomingRequests.length})
              </h2>
            </div>

            {incomingRequests.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                Chưa có lời mời kết bạn nào đang chờ xác nhận.
              </p>
            ) : (
              <div className="space-y-3">
                {incomingRequests.map((req) => {
                  const sender = resolveFriendSummary(req);
                  const isBusy = busyUid === req.requesterUid;
                  return (
                    <div
                      key={req.id}
                      className="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 shrink-0">
                          <ResilientImage
                            src={sender.avatarUrl}
                            alt={sender.displayName}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-zinc-950 truncate">
                            {sender.displayName}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {sender.position} · {sender.district} · {sender.skillLevel}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRespondRequest(req, 'accepted')}
                          className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Chấp nhận
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRespondRequest(req, 'rejected')}
                          className="px-3 py-2 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Từ chối
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Outgoing */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h2 className="font-display text-base font-extrabold text-zinc-950">
              Lời mời bạn đã gửi ({outgoingRequests.length})
            </h2>

            {outgoingRequests.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                Bạn chưa gửi lời mời kết bạn nào đang chờ phản hồi.
              </p>
            ) : (
              <div className="space-y-3">
                {outgoingRequests.map((req) => {
                  const target = resolveFriendSummary(req);
                  const isBusy = busyUid === req.recipientUid;
                  return (
                    <div
                      key={req.id}
                      className="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 shrink-0">
                          <ResilientImage
                            src={target.avatarUrl}
                            alt={target.displayName}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-zinc-950 truncate">
                            {target.displayName}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {target.position} · {target.district} · Đang chờ chấp nhận
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleDeleteFriendship(
                            req,
                            `Đã hủy lời mời kết bạn gửi tới ${target.displayName}.`
                          )
                        }
                        className="px-3.5 py-2 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        Hủy lời mời
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: DISCOVER PLAYERS */}
      {activeTab === 'discover' && (
        <section className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên cầu thủ, khu vực (Quận 1, Thủ Đức...), vị trí..."
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-zinc-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto">
              {SKILL_FILTERS.map((sk) => (
                <button
                  key={sk}
                  type="button"
                  onClick={() => setSkillFilter(sk)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    skillFilter === sk
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {sk === 'ALL' ? 'Tất cả trình độ' : sk}
                </button>
              ))}
            </div>
          </div>

          {discoverPlayers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              Không tìm thấy cầu thủ phù hợp với bộ lọc hiện tại.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {discoverPlayers.map((player) => {
                const rel = friendshipByOtherUid.get(player.uid);
                const isAccepted = rel?.status === 'accepted';
                const isOutgoingPending =
                  rel?.status === 'pending' && rel.requesterUid === user.uid;
                const isIncomingPending =
                  rel?.status === 'pending' && rel.recipientUid === user.uid;
                const combine = playerCombines[player.uid];
                const isBusy = busyUid === player.uid;

                return (
                  <div
                    key={player.uid}
                    className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-emerald-300 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start gap-3.5">
                        <div className="w-14 h-14 rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                          <ResilientImage
                            src={player.avatarUrl || HUB_IMAGES.playerStriker}
                            alt={player.displayName}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="font-display font-bold text-base text-zinc-950 truncate">
                              {player.displayName}
                            </h3>
                            {isAccepted && combine && (
                              <span className="px-2 py-0.5 bg-zinc-950 text-emerald-400 text-[11px] font-black rounded-md tabular-nums shrink-0">
                                OVR {combine.overall}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-emerald-700 mt-0.5">
                            {getRoleLabel(player.role)} · {player.preferredPosition}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-1">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5" />
                              {player.district}
                            </span>
                            <span>{player.skillLevel}</span>
                          </div>
                        </div>
                      </div>

                      {!isAccepted && (
                        <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-[11px] text-slate-600 flex items-center gap-2">
                          <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>
                            Kết bạn để xem hồ sơ chi tiết, thẻ chỉ số Combine và đội bóng tham gia.
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                      {isAccepted ? (
                        <button
                          type="button"
                          onClick={() => setSelectedFriendUid(player.uid)}
                          className="w-full px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                        >
                          <Award className="w-3.5 h-3.5" />
                          Xem hồ sơ đầy đủ
                        </button>
                      ) : isIncomingPending && rel ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRespondRequest(rel, 'accepted')}
                            className="flex-1 px-3 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1 disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Chấp nhận kết bạn
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRespondRequest(rel, 'rejected')}
                            className="px-3 py-2 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                          >
                            Từ chối
                          </button>
                        </>
                      ) : isOutgoingPending && rel ? (
                        <>
                          <span className="flex-1 px-3 py-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-xl inline-flex items-center justify-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" />
                            Đã gửi lời mời
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleDeleteFriendship(
                                rel,
                                `Đã hủy lời mời gửi tới ${player.displayName}.`
                              )
                            }
                            className="px-3 py-2 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-600 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                          >
                            Hủy
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSendFriendRequest(player)}
                          className="w-full px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          {isBusy ? 'Đang gửi...' : 'Gửi lời mời kết bạn'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* FRIEND PUBLIC PROFILE MODAL */}
      {selectedFriendProfile && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setSelectedFriendUid(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Top Hero */}
            <div className="bg-zinc-950 text-white p-6 sm:p-7 relative">
              <button
                type="button"
                onClick={() => setSelectedFriendUid(null)}
                aria-label="Đóng hồ sơ"
                className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex flex-col sm:flex-row sm:items-center gap-5 pr-10">
                <div className="w-20 h-20 rounded-2xl overflow-hidden border-2 border-emerald-500/70 bg-slate-900 shrink-0">
                  <ResilientImage
                    src={selectedFriendProfile.avatarUrl || HUB_IMAGES.playerStriker}
                    alt={selectedFriendProfile.displayName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <div className="inline-flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-wider">
                    <UserCheck className="w-3.5 h-3.5" />
                    Bạn bè · {getRoleLabel(selectedFriendProfile.role)}
                  </div>
                  <h2 className="font-display text-2xl font-extrabold tracking-tight truncate">
                    {selectedFriendProfile.displayName}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                      {selectedFriendProfile.district}
                    </span>
                    <span>{selectedFriendProfile.age} tuổi</span>
                    <span>Vị trí: {selectedFriendProfile.preferredPosition}</span>
                  </div>
                </div>
              </div>

              {/* Public Football Summary Strip (Strictly NO PII: no email, phone, wallet) */}
              <div className="grid grid-cols-3 gap-3 mt-6">
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 font-semibold">Trình độ</div>
                  <div className="text-sm font-bold text-white mt-0.5">
                    {selectedFriendProfile.skillLevel}
                  </div>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 font-semibold">Số trận đã đá</div>
                  <div className="text-sm font-bold text-emerald-400 mt-0.5 tabular-nums">
                    {selectedFriendProfile.matchesPlayed} trận
                  </div>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 font-semibold">Chỉ số OVR</div>
                  <div className="text-sm font-bold text-amber-400 mt-0.5 tabular-nums">
                    {selectedFriendCombine ? `${selectedFriendCombine.overall} OVR` : 'Chưa đo'}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 sm:p-7 space-y-6">
              {/* Official Combine Card Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-extrabold text-zinc-950 inline-flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-600" />
                    Thẻ chỉ số Combine chính thức
                  </h3>
                  {selectedFriendCombine && (
                    <span className="text-xs text-slate-500">
                      Đo bởi: {selectedFriendCombine.measuredByName}
                    </span>
                  )}
                </div>

                {selectedFriendCombine ? (
                  (() => {
                    const tier = getCardTier(selectedFriendCombine.overall);
                    const stats = [
                      { label: 'PAC (Tốc độ)', val: selectedFriendCombine.pace },
                      { label: 'SHO (Sút bóng)', val: selectedFriendCombine.shooting },
                      { label: 'PAS (Chuyền bóng)', val: selectedFriendCombine.passing },
                      { label: 'DRI (Rê bóng)', val: selectedFriendCombine.dribbling },
                      { label: 'DEF (Phòng ngự)', val: selectedFriendCombine.defending },
                      { label: 'PHY (Thể lực)', val: selectedFriendCombine.physical },
                    ];
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-stretch">
                        <div
                          className={`sm:col-span-4 rounded-2xl border-2 p-5 flex flex-col items-center justify-center text-center ${tier.style}`}
                        >
                          <div className="text-[11px] font-black tracking-widest uppercase opacity-80">
                            {tier.label} CARD
                          </div>
                          <div className="font-display text-5xl font-black mt-1 tabular-nums">
                            {selectedFriendCombine.overall}
                          </div>
                          <div className="text-xs font-bold mt-1 opacity-90">
                            {selectedFriendProfile.preferredPosition}
                          </div>
                          {(selectedFriendCombine.sprint40mSec ||
                            selectedFriendCombine.staminaBeepLevel) && (
                            <div className="mt-4 pt-3 border-t border-current/20 w-full flex items-center justify-center gap-3 text-[11px] font-bold">
                              {selectedFriendCombine.sprint40mSec && (
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Timer className="w-3 h-3" />
                                  40m: {selectedFriendCombine.sprint40mSec}s
                                </span>
                              )}
                              {selectedFriendCombine.staminaBeepLevel && (
                                <span className="tabular-nums">
                                  Beep: Lv.{selectedFriendCombine.staminaBeepLevel}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="sm:col-span-8 bg-slate-50 border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 content-center">
                          {stats.map((st) => (
                            <div key={st.label} className="space-y-1">
                              <div className="flex items-center justify-between text-xs font-bold">
                                <span className="text-slate-700">{st.label}</span>
                                <span className="text-zinc-950 tabular-nums">{st.val}</span>
                              </div>
                              <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-emerald-600 rounded-full"
                                  style={{ width: `${Math.min(100, Math.max(10, st.val))}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-sm text-slate-600">
                    Cầu thủ này chưa đo chỉ số Combine chính thức trên hệ thống.
                  </div>
                )}
              </div>

              {/* Friend's Teams Section */}
              <div className="space-y-3">
                <h3 className="font-display text-base font-extrabold text-zinc-950 inline-flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-600" />
                  Đội bóng đang tham gia ({friendTeams.length})
                </h3>

                {loadingFriendTeams ? (
                  <div className="text-xs text-slate-500 py-3">
                    Đang tải danh sách đội bóng...
                  </div>
                ) : friendTeams.length === 0 ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-sm text-slate-600">
                    Cầu thủ hiện đang thi đấu tự do, chưa thuộc đội bóng cố định nào.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {friendTeams.map((team) => {
                      const isOwner = team.ownerId === selectedFriendProfile.uid;
                      return (
                        <button
                          key={team.id}
                          type="button"
                          onClick={() => {
                            setSelectedFriendUid(null);
                            onOpenTeam(team);
                          }}
                          className="text-left bg-white border border-slate-200 hover:border-emerald-500 rounded-2xl p-4 flex items-center gap-3.5 transition-colors cursor-pointer"
                        >
                          <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                            <ResilientImage
                              src={team.logoUrl || HUB_IMAGES.teamCrest}
                              alt={team.name}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-zinc-950 truncate">
                              {team.name}
                            </div>
                            <div className="text-xs text-emerald-700 font-semibold">
                              {isOwner ? 'Chủ đội bóng' : 'Thành viên đội'} · {team.area}
                            </div>
                            <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-1">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                                {team.stars.toFixed(1)}
                              </span>
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Trophy className="w-3 h-3 text-emerald-600" />
                                {team.matchesCount} trận
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Modal Footer Actions */}
              <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                {(() => {
                  const rel = friendshipByOtherUid.get(selectedFriendProfile.uid);
                  if (!rel) return <span />;
                  const confirming = confirmUnfriendId === rel.id;
                  return confirming ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-red-700">
                        Hủy kết bạn với {selectedFriendProfile.displayName}?
                      </span>
                      <button
                        type="button"
                        disabled={busyUid === selectedFriendProfile.uid}
                        onClick={() =>
                          void handleDeleteFriendship(
                            rel,
                            `Đã hủy kết bạn với ${selectedFriendProfile.displayName}.`
                          )
                        }
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        Xác nhận hủy
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmUnfriendId(null)}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                      >
                        Giữ lại
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmUnfriendId(rel.id)}
                      className="px-3.5 py-2 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                      Hủy kết bạn
                    </button>
                  );
                })()}

                <button
                  type="button"
                  onClick={() => setSelectedFriendUid(null)}
                  className="px-5 py-2 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Đóng hồ sơ
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
