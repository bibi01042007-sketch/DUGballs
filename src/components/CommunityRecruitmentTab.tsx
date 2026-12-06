import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
  Eye,
  Lock,
  Mail,
  MapPin,
  Plus,
  Search,
  ShieldAlert,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { HUB_IMAGES, formatVND } from '../data/hubAssets';
import { AREA_COORDINATES } from '../data/pitchLocations';
import {
  FIELD_TYPE_OPTIONS,
  PLAYER_POSITIONS,
  POSITION_GROUPS,
  SKILL_LEVEL_OPTIONS,
  formatPositionBadge,
} from '../data/playerPositions';
import {
  FieldType,
  HubTeam,
  PlayerCommunityProfile,
  PlayerInvitation,
  PlayerPositionCode,
  RecruitmentApplication,
  RecruitmentPost,
  SkillLevel,
} from '../types/football';
import { ResilientImage } from './ResilientImage';

interface CommunityRecruitmentTabProps {
  posts: RecruitmentPost[];
  myApplications: RecruitmentApplication[];
  ownerApplications: RecruitmentApplication[];
  myInvitations: PlayerInvitation[];
  sentInvitations: PlayerInvitation[];
  myManageableTeams: HubTeam[];
  allTeams: HubTeam[];
  profilesMap: Record<string, PlayerCommunityProfile>;
  onViewPlayer: (uid: string) => void;
  onOpenTeam: (team: HubTeam) => void;
  onGoOwnerWorkspace: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const AREAS = Object.keys(AREA_COORDINATES);

const APP_STATUS_LABEL: Record<RecruitmentApplication['status'], { text: string; cls: string }> = {
  pending: { text: 'Chờ duyệt', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  accepted: { text: 'Đã chấp nhận', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  rejected: { text: 'Đã từ chối', cls: 'bg-red-50 text-red-700 border-red-200' },
  cancelled: { text: 'Đã hủy', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export const CommunityRecruitmentTab: React.FC<CommunityRecruitmentTabProps> = ({
  posts,
  myApplications,
  ownerApplications,
  myInvitations,
  sentInvitations,
  myManageableTeams,
  allTeams,
  profilesMap,
  onViewPlayer,
  onOpenTeam,
  onGoOwnerWorkspace,
  onRequireAuth,
  onNotify,
}) => {
  const { user, isAdminUser, getIdToken } = useFirebase();
  const canRecruit = myManageableTeams.length > 0 || isAdminUser;

  const [subTab, setSubTab] = useState<'browse' | 'my_status' | 'manage'>('browse');
  const [searchText, setSearchText] = useState('');
  const [filterArea, setFilterArea] = useState('');
  const [filterPos, setFilterPos] = useState<PlayerPositionCode | ''>('');
  const [filterField, setFilterField] = useState<FieldType | ''>('');
  const [filterSkill, setFilterSkill] = useState<SkillLevel | ''>('');

  // Apply modal state
  const [applyPost, setApplyPost] = useState<RecruitmentPost | null>(null);
  const [applyPosition, setApplyPosition] = useState<PlayerPositionCode>('CM');
  const [applyNote, setApplyNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create Post modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [postTeamId, setPostTeamId] = useState<string>(myManageableTeams[0]?.id || '');
  const [postTitle, setPostTitle] = useState('');
  const [postPositions, setPostPositions] = useState<PlayerPositionCode[]>(['CM']);
  const [postQuantity, setPostQuantity] = useState(2);
  const [postFieldType, setPostFieldType] = useState<FieldType>('7v7');
  const [postSkill, setPostSkill] = useState<SkillLevel>('Phong trào');
  const [postArea, setPostArea] = useState(myManageableTeams[0]?.area || AREAS[0]);
  const [postSchedule, setPostSchedule] = useState('Tối Thứ 3 & Thứ 6 (19:00 - 20:30)');
  const [postMemberFee, setPostMemberFee] = useState(0);
  const [postDescription, setPostDescription] = useState('');

  // Edit quantity inline state
  const [editQtyMap, setEditQtyMap] = useState<Record<string, number>>({});

  const pendingInvitesCount = useMemo(
    () => myInvitations.filter((i) => i.status === 'pending').length,
    [myInvitations]
  );
  const pendingOwnerAppsCount = useMemo(
    () => ownerApplications.filter((a) => a.status === 'pending').length,
    [ownerApplications]
  );

  const openPosts = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return posts.filter((p) => {
      if (p.status !== 'open') return false;
      if (filterArea && p.area !== filterArea) return false;
      if (filterField && p.fieldType !== filterField) return false;
      if (filterSkill && p.skillLevel !== filterSkill) return false;
      if (filterPos && !p.positionsNeeded.includes(filterPos)) return false;
      if (q) {
        const hay = `${p.teamName} ${p.title} ${p.area} ${p.description} ${p.positionsNeeded.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [posts, searchText, filterArea, filterField, filterSkill, filterPos]);

  const myManagedPosts = useMemo(() => {
    if (!user) return [];
    const teamIds = new Set(myManageableTeams.map((t) => t.id));
    return posts.filter(
      (p) => p.ownerId === user.uid || p.authorUid === user.uid || teamIds.has(p.teamId) || isAdminUser
    );
  }, [posts, user, myManageableTeams, isAdminUser]);

  const togglePostPosition = (code: PlayerPositionCode) => {
    setPostPositions((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : prev.length < 10
        ? [...prev, code]
        : prev
    );
  };

  const handleOpenCreate = () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!canRecruit) {
      onNotify('Chỉ Chủ đội bóng hoặc Quản trị đội mới được quyền đăng tin chiêu mộ cầu thủ.', true);
      return;
    }
    const firstTeam = myManageableTeams[0] || allTeams[0];
    if (firstTeam) {
      setPostTeamId(firstTeam.id);
      setPostArea(firstTeam.area || AREAS[0]);
    }
    setCreateOpen(true);
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postTeamId) {
      onNotify('Vui lòng chọn đội bóng.', true);
      return;
    }
    setBusyId('create-post');
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/community/recruitment/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          teamId: postTeamId,
          title: postTitle.trim(),
          positionsNeeded: postPositions,
          quantityNeeded: postQuantity,
          fieldType: postFieldType,
          skillLevel: postSkill,
          area: postArea,
          scheduleText: postSchedule.trim(),
          memberFee: Number(postMemberFee) || 0,
          description: postDescription.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể đăng tin tuyển cầu thủ.');
      onNotify('Đã đăng tin chiêu mộ cầu thủ thành công.');
      setCreateOpen(false);
      setPostTitle('');
      setPostDescription('');
      setSubTab('manage');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đăng tin tuyển dụng.', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyPost) return;
    setBusyId(applyPost.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(
        `/api/community/recruitment/posts/${encodeURIComponent(applyPost.id)}/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            appliedPosition: applyPosition,
            note: applyNote.trim(),
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể gửi đơn ứng tuyển.');
      onNotify(`Đã gửi đơn ứng tuyển vào đội ${applyPost.teamName}.`);
      setApplyPost(null);
      setApplyNote('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi đơn ứng tuyển.', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelApp = async (appId: string) => {
    setBusyId(appId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(
        `/api/community/recruitment/applications/${encodeURIComponent(appId)}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể hủy đơn ứng tuyển.');
      onNotify('Đã hủy đơn ứng tuyển.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể hủy đơn.', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewApp = async (appId: string, decision: 'accept' | 'reject') => {
    setBusyId(appId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(
        `/api/community/recruitment/applications/${encodeURIComponent(appId)}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ decision }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể duyệt đơn ứng tuyển.');
      onNotify(
        decision === 'accept'
          ? 'Đã duyệt ứng viên và thêm vào danh sách thành viên đội.'
          : 'Đã từ chối đơn ứng tuyển.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi duyệt ứng viên.', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdatePost = async (
    post: RecruitmentPost,
    payload: { status?: 'open' | 'closed'; quantityNeeded?: number }
  ) => {
    setBusyId(post.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(
        `/api/community/recruitment/posts/${encodeURIComponent(post.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể cập nhật tin tuyển dụng.');
      onNotify('Đã cập nhật tin tuyển cầu thủ.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật tin.', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleRespondInvitation = async (
    inviteId: string,
    decision: 'accept' | 'reject' | 'cancel'
  ) => {
    setBusyId(inviteId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(
        `/api/community/invitations/${encodeURIComponent(inviteId)}/respond`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ decision }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể xử lý lời mời vào đội.');
      onNotify(
        decision === 'accept'
          ? 'Chúc mừng! Bạn đã chính thức gia nhập đội bóng.'
          : decision === 'cancel'
          ? 'Đã thu hồi lời mời vào đội.'
          : 'Đã từ chối lời mời vào đội.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xử lý lời mời.', true);
    } finally {
      setBusyId(null);
    }
  };

  const teamSelectionList = myManageableTeams.length > 0 ? myManageableTeams : isAdminUser ? allTeams : [];

  return (
    <div className="space-y-6">
      {/* Sub-navigation & CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('browse')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors ${
              subTab === 'browse'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Tin đang tuyển ({openPosts.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('my_status')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'my_status'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <span>Đơn & Lời mời của tôi</span>
            {pendingInvitesCount > 0 && (
              <span className="px-1.5 py-0.5 bg-amber-400 text-zinc-950 rounded text-[10px] font-black tabular-nums">
                {pendingInvitesCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('manage')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'manage'
                ? 'bg-zinc-950 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>Quản lý tuyển dụng đội</span>
            {pendingOwnerAppsCount > 0 && (
              <span className="px-1.5 py-0.5 bg-emerald-500 text-zinc-950 rounded text-[10px] font-black tabular-nums">
                {pendingOwnerAppsCount}
              </span>
            )}
          </button>
        </div>

        {canRecruit ? (
          <button
            type="button"
            onClick={handleOpenCreate}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Đăng tin chiêu mộ
          </button>
        ) : (
          <div className="inline-flex items-center gap-2 text-xs text-slate-500 px-2">
            <Lock className="w-3.5 h-3.5 text-slate-400" />
            <span>Chỉ chủ đội bóng / quản trị đội được đăng tin tuyển</span>
          </div>
        )}
      </div>

      {/* SUBTAB 1: BROWSE OPEN RECRUITMENT POSTS */}
      {subTab === 'browse' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Tìm tên đội, tiêu đề, khu vực..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-zinc-950 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <select
              value={filterArea}
              onChange={(e) => setFilterArea(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-zinc-900"
            >
              <option value="">Tất cả khu vực</option>
              {AREAS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <select
              value={filterPos}
              onChange={(e) => setFilterPos(e.target.value as PlayerPositionCode | '')}
              className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-zinc-900"
            >
              <option value="">Tất cả vị trí</option>
              {PLAYER_POSITIONS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.code} — {p.nameVi}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={filterField}
                onChange={(e) => setFilterField(e.target.value as FieldType | '')}
                className="px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-zinc-900"
              >
                <option value="">Sân</option>
                {FIELD_TYPE_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              <select
                value={filterSkill}
                onChange={(e) => setFilterSkill(e.target.value as SkillLevel | '')}
                className="px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-zinc-900"
              >
                <option value="">Trình độ</option>
                {SKILL_LEVEL_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {openPosts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
              <Briefcase className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="font-bold text-base text-zinc-950">Chưa có tin chiêu mộ phù hợp</p>
              <p className="text-sm text-slate-500 mt-1">
                Thử bỏ bớt bộ lọc hoặc quay lại sau khi các chủ đội bóng đăng tin tuyển quân mới.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {openPosts.map((post) => {
                const remaining = Math.max(0, post.quantityNeeded - post.quantityFilled);
                const myApp = myApplications.find(
                  (a) => a.postId === post.id && a.status !== 'cancelled'
                );
                const isOwnPost = user?.uid === post.ownerId;
                const matchedTeam = allTeams.find((t) => t.id === post.teamId);

                return (
                  <article
                    key={post.id}
                    className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-emerald-300 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <ResilientImage
                            src={post.teamLogoUrl || HUB_IMAGES.teamCrest}
                            alt={post.teamName}
                            className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-emerald-700 uppercase tracking-wide truncate">
                              {post.teamName}
                            </p>
                            <h3 className="font-display font-bold text-base text-zinc-950 line-clamp-2">
                              {post.title}
                            </h3>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold tabular-nums shrink-0">
                          Thiếu {remaining}/{post.quantityNeeded}
                        </span>
                      </div>

                      {/* Metadata line */}
                      <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="inline-flex items-center gap-1 font-semibold text-zinc-800">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                          {post.area}
                        </span>
                        <span>· Sân {post.fieldType.replace('v', ' vs ')}</span>
                        <span>· {post.skillLevel}</span>
                        <span>
                          · {post.memberFee > 0 ? `Quỹ ${formatVND(post.memberFee)}/tháng` : 'Miễn phí quỹ đội'}
                        </span>
                      </p>

                      {/* Positions needed */}
                      <div className="text-xs text-zinc-900 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                        <span className="font-semibold text-slate-500">Vị trí cần tuyển: </span>
                        <span className="font-bold">
                          {post.positionsNeeded.map((c) => formatPositionBadge(c)).join(' · ')}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600 inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>Lịch sinh hoạt: {post.scheduleText}</span>
                      </p>

                      {post.description && (
                        <p className="text-sm text-slate-700 line-clamp-3 leading-relaxed">
                          {post.description}
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      {matchedTeam ? (
                        <button
                          type="button"
                          onClick={() => onOpenTeam(matchedTeam)}
                          className="text-xs font-bold text-slate-700 hover:text-emerald-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" /> Xem thông tin đội
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Đăng bởi {post.authorName}</span>
                      )}

                      {isOwnPost ? (
                        <button
                          type="button"
                          onClick={() => setSubTab('manage')}
                          className="px-3.5 py-2 bg-zinc-900 text-white rounded-xl text-xs font-bold cursor-pointer"
                        >
                          Quản lý tin này
                        </button>
                      ) : myApp ? (
                        <span
                          className={`px-3 py-1.5 rounded-xl border text-xs font-bold ${
                            APP_STATUS_LABEL[myApp.status].cls
                          }`}
                        >
                          {APP_STATUS_LABEL[myApp.status].text}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={remaining <= 0}
                          onClick={() => {
                            if (!user) {
                              onRequireAuth();
                              return;
                            }
                            setApplyPosition(post.positionsNeeded[0] || 'CM');
                            setApplyNote('');
                            setApplyPost(post);
                          }}
                          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Ứng tuyển ngay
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

      {/* SUBTAB 2: MY APPLICATIONS & INCOMING TEAM INVITATIONS */}
      {subTab === 'my_status' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
              <p className="font-bold text-zinc-950">Đăng nhập để theo dõi đơn ứng tuyển & lời mời vào đội</p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-sm font-bold cursor-pointer"
              >
                Đăng nhập ngay
              </button>
            </div>
          ) : (
            <>
              {/* Incoming Direct Invitations */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-base text-zinc-950 inline-flex items-center gap-2">
                    <Mail className="w-4 h-4 text-emerald-700" />
                    Lời mời trực tiếp vào đội ({myInvitations.length})
                  </h3>
                </div>
                {myInvitations.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    Bạn chưa nhận được lời mời trực tiếp nào từ các chủ đội bóng.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {myInvitations.map((inv) => (
                      <div
                        key={inv.id}
                        className="border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <ResilientImage
                            src={inv.teamLogoUrl || HUB_IMAGES.teamCrest}
                            alt={inv.teamName}
                            className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-sm text-zinc-950">
                              {inv.teamName}{' '}
                              {inv.positionOffered && (
                                <span className="text-emerald-700">· Vị trí {inv.positionOffered}</span>
                              )}
                            </p>
                            <p className="text-xs text-slate-600">
                              Lời mời từ {inv.inviterName}
                              {inv.message ? ` — "${inv.message}"` : ''}
                            </p>
                          </div>
                        </div>

                        {inv.status === 'pending' ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleRespondInvitation(inv.id, 'accept')}
                              className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" /> Chấp nhận gia nhập
                            </button>
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleRespondInvitation(inv.id, 'reject')}
                              className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-zinc-700 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Từ chối
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`px-3 py-1 rounded-lg border text-xs font-bold ${
                              APP_STATUS_LABEL[inv.status].cls
                            }`}
                          >
                            {APP_STATUS_LABEL[inv.status].text}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* My Recruitment Applications */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="font-display font-bold text-base text-zinc-950 inline-flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-emerald-700" />
                  Đơn ứng tuyển của tôi ({myApplications.length})
                </h3>
                {myApplications.length === 0 ? (
                  <p className="text-sm text-slate-500">Bạn chưa gửi đơn ứng tuyển đội bóng nào.</p>
                ) : (
                  <div className="space-y-3">
                    {myApplications.map((app) => (
                      <div
                        key={app.id}
                        className="border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-bold text-sm text-zinc-950">
                            {app.teamName} — {app.postTitle}
                          </p>
                          <p className="text-xs text-slate-600 mt-0.5">
                            Vị trí ứng tuyển: <strong>{app.appliedPosition || 'Đa năng'}</strong>
                            {app.createdAtFormatted ? ` · Gửi lúc ${app.createdAtFormatted}` : ''}
                          </p>
                          {app.note && (
                            <p className="text-xs text-slate-500 italic mt-1">"{app.note}"</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-3 py-1 rounded-lg border text-xs font-bold ${
                              APP_STATUS_LABEL[app.status].cls
                            }`}
                          >
                            {APP_STATUS_LABEL[app.status].text}
                          </span>
                          {app.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === app.id}
                              onClick={() => handleCancelApp(app.id)}
                              className="px-3 py-1.5 bg-white border border-red-200 text-red-700 hover:bg-red-50 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Hủy đơn
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* SUBTAB 3: OWNER / TEAM ADMIN RECRUITMENT MANAGEMENT */}
      {subTab === 'manage' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
              <p className="font-bold text-zinc-950">Đăng nhập bằng tài khoản Chủ đội bóng để quản lý tuyển quân</p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-sm font-bold cursor-pointer"
              >
                Đăng nhập
              </button>
            </div>
          ) : !canRecruit ? (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3 max-w-xl">
                <ShieldAlert className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-display font-bold text-base text-amber-950">
                    Chức năng dành riêng cho Chủ đội bóng & Quản trị đội
                  </h3>
                  <p className="text-sm text-amber-900 mt-1">
                    Tài khoản cầu thủ thông thường chỉ có thể xem tin tuyển dụng và gửi đơn ứng tuyển. Nếu bạn muốn thành lập đội bóng riêng để đăng tin chiêu mộ, hãy vào mục Tạo đội bóng.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onGoOwnerWorkspace}
                className="px-4 py-2.5 bg-zinc-950 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Tạo hoặc quản lý đội bóng
              </button>
            </div>
          ) : (
            <>
              {/* Managed posts */}
              <div className="space-y-4">
                {myManagedPosts.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
                    <Users className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="font-bold text-zinc-950">Đội của bạn chưa có tin chiêu mộ nào</p>
                    <button
                      type="button"
                      onClick={handleOpenCreate}
                      className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" /> Đăng tin tuyển cầu thủ đầu tiên
                    </button>
                  </div>
                ) : (
                  myManagedPosts.map((post) => {
                    const postApps = ownerApplications.filter((a) => a.postId === post.id);
                    const qtyValue = editQtyMap[post.id] ?? post.quantityNeeded;
                    return (
                      <div
                        key={post.id}
                        className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded text-xs font-bold ${
                                  post.status === 'open'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-slate-200 text-slate-700'
                                }`}
                              >
                                {post.status === 'open' ? 'Đang mở tuyển' : 'Đã đóng tin'}
                              </span>
                              <span className="text-xs font-bold text-slate-500">
                                {post.teamName} · {post.area}
                              </span>
                            </div>
                            <h3 className="font-display font-bold text-lg text-zinc-950 mt-1">
                              {post.title}
                            </h3>
                            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                              Đã tuyển {post.quantityFilled}/{post.quantityNeeded} cầu thủ · Vị trí:{' '}
                              {post.positionsNeeded.join(', ')}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                              <span className="text-xs text-slate-600">Chỉ tiêu:</span>
                              <input
                                type="number"
                                min={Math.max(1, post.quantityFilled)}
                                max={30}
                                value={qtyValue}
                                onChange={(e) =>
                                  setEditQtyMap((prev) => ({
                                    ...prev,
                                    [post.id]: Math.max(1, Number(e.target.value) || 1),
                                  }))
                                }
                                className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs font-bold text-center tabular-nums bg-white"
                              />
                              <button
                                type="button"
                                disabled={busyId === post.id || qtyValue === post.quantityNeeded}
                                onClick={() =>
                                  handleUpdatePost(post, { quantityNeeded: qtyValue })
                                }
                                className="px-2.5 py-1 bg-zinc-900 text-white rounded-lg text-xs font-bold cursor-pointer disabled:opacity-40"
                              >
                                Lưu
                              </button>
                            </div>
                            <button
                              type="button"
                              disabled={busyId === post.id}
                              onClick={() =>
                                handleUpdatePost(post, {
                                  status: post.status === 'open' ? 'closed' : 'open',
                                })
                              }
                              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 ${
                                post.status === 'open'
                                  ? 'bg-red-50 border border-red-200 text-red-700 hover:bg-red-100'
                                  : 'bg-emerald-700 text-white hover:bg-emerald-600'
                              }`}
                            >
                              {post.status === 'open' ? 'Đóng tin tuyển' : 'Mở lại tin'}
                            </button>
                          </div>
                        </div>

                        {/* Applicants for this post */}
                        <div className="border-t border-slate-100 pt-4 space-y-2.5">
                          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                            Danh sách ứng viên ({postApps.length})
                          </p>
                          {postApps.length === 0 ? (
                            <p className="text-xs text-slate-500">Chưa có cầu thủ nào nộp đơn cho tin này.</p>
                          ) : (
                            <div className="space-y-2">
                              {postApps.map((app) => {
                                const prof = profilesMap[app.playerUid];
                                return (
                                  <div
                                    key={app.id}
                                    className="border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <ResilientImage
                                        src={prof?.avatarUrl || app.playerAvatarUrl || HUB_IMAGES.playerMain}
                                        alt={app.playerName}
                                        className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0"
                                      />
                                      <div className="min-w-0">
                                        <button
                                          type="button"
                                          onClick={() => onViewPlayer(app.playerUid)}
                                          className="font-bold text-sm text-zinc-950 hover:text-emerald-700 cursor-pointer text-left"
                                        >
                                          {app.playerName}
                                        </button>
                                        <p className="text-xs text-slate-600">
                                          Ứng tuyển: <strong>{app.appliedPosition || app.playerPosition}</strong> ·{' '}
                                          {app.playerSkillLevel || 'Phong trào'} · {app.playerDistrict || 'TP.HCM'}
                                        </p>
                                        {app.note && (
                                          <p className="text-xs text-slate-500 italic mt-0.5">
                                            "{app.note}"
                                          </p>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => onViewPlayer(app.playerUid)}
                                        className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold cursor-pointer"
                                      >
                                        Xem hồ sơ
                                      </button>
                                      {app.status === 'pending' ? (
                                        <>
                                          <button
                                            type="button"
                                            disabled={busyId === app.id}
                                            onClick={() => handleReviewApp(app.id, 'accept')}
                                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                          >
                                            <CheckCircle2 className="w-3.5 h-3.5" /> Chấp nhận
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busyId === app.id}
                                            onClick={() => handleReviewApp(app.id, 'reject')}
                                            className="px-3 py-1.5 bg-white border border-red-200 text-red-700 hover:bg-red-50 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                          >
                                            <XCircle className="w-3.5 h-3.5" /> Từ chối
                                          </button>
                                        </>
                                      ) : (
                                        <span
                                          className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${
                                            APP_STATUS_LABEL[app.status].cls
                                          }`}
                                        >
                                          {APP_STATUS_LABEL[app.status].text}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Sent Direct Team Invitations */}
              {sentInvitations.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <h3 className="font-display font-bold text-base text-zinc-950">
                    Lời mời trực tiếp đã gửi ({sentInvitations.length})
                  </h3>
                  <div className="space-y-2">
                    {sentInvitations.map((inv) => (
                      <div
                        key={inv.id}
                        className="border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <button
                            type="button"
                            onClick={() => onViewPlayer(inv.playerUid)}
                            className="font-bold text-sm text-zinc-950 hover:text-emerald-700 cursor-pointer"
                          >
                            {inv.playerName}
                          </button>
                          <p className="text-xs text-slate-600">
                            Đội {inv.teamName}
                            {inv.positionOffered ? ` · Vị trí ${inv.positionOffered}` : ''}
                            {inv.message ? ` · "${inv.message}"` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${
                              APP_STATUS_LABEL[inv.status].cls
                            }`}
                          >
                            {APP_STATUS_LABEL[inv.status].text}
                          </span>
                          {inv.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleRespondInvitation(inv.id, 'cancel')}
                              className="px-2.5 py-1 bg-white border border-red-200 text-red-700 hover:bg-red-50 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Thu hồi
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* APPLY TO RECRUITMENT POST MODAL */}
      {applyPost && (
        <div className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitApply}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg overflow-hidden shadow-xl"
          >
            <div className="px-5 py-4 bg-zinc-950 text-white flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base">Ứng tuyển vào {applyPost.teamName}</h3>
                <p className="text-xs text-slate-300 mt-0.5">{applyPost.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setApplyPost(null)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Chọn vị trí bạn muốn ứng tuyển
                </label>
                <select
                  value={applyPosition}
                  onChange={(e) => setApplyPosition(e.target.value as PlayerPositionCode)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-zinc-950"
                >
                  {applyPost.positionsNeeded.map((code) => (
                    <option key={code} value={code}>
                      {formatPositionBadge(code)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Giới thiệu ngắn gửi chủ đội bóng (tùy chọn)
                </label>
                <textarea
                  rows={3}
                  maxLength={400}
                  value={applyNote}
                  onChange={(e) => setApplyNote(e.target.value)}
                  placeholder="Kinh nghiệm đá sân 7/sân 5, khung giờ đi đá đều hàng tuần..."
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-zinc-950"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApplyPost(null)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busyId === applyPost.id}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busyId === applyPost.id ? 'Đang gửi...' : 'Gửi đơn ứng tuyển'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CREATE RECRUITMENT POST MODAL */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreatePost}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-4 bg-zinc-950 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display font-bold text-base">Đăng tin chiêu mộ cầu thủ</h3>
                <p className="text-xs text-slate-300">
                  Dành cho Chủ đội bóng & Quản trị đội — tin sẽ hiển thị công khai tại mục Chiêu mộ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Đội bóng tuyển quân</label>
                  <select
                    required
                    value={postTeamId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setPostTeamId(id);
                      const found = teamSelectionList.find((t) => t.id === id);
                      if (found?.area) setPostArea(found.area);
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  >
                    {teamSelectionList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.area})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Số lượng cần tuyển</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={30}
                    value={postQuantity}
                    onChange={(e) => setPostQuantity(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tiêu đề tin chiêu mộ</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={postTitle}
                  onChange={(e) => setPostTitle(e.target.value)}
                  placeholder="VD: Tuyển 2 trung vệ và 1 thủ môn đá cố định tối thứ 3 & thứ 6"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Vị trí cần tuyển (chọn nhiều vị trí — gồm cả Futsal sân 5)
                </label>
                <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  {POSITION_GROUPS.map((group) => (
                    <div key={group} className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-500 w-24 shrink-0">
                        {group}:
                      </span>
                      {PLAYER_POSITIONS.filter((p) => p.group === group).map((pos) => {
                        const active = postPositions.includes(pos.code);
                        return (
                          <button
                            key={pos.code}
                            type="button"
                            onClick={() => togglePostPosition(pos.code)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Loại sân</label>
                  <select
                    value={postFieldType}
                    onChange={(e) => setPostFieldType(e.target.value as FieldType)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  >
                    {FIELD_TYPE_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Trình độ yêu cầu</label>
                  <select
                    value={postSkill}
                    onChange={(e) => setPostSkill(e.target.value as SkillLevel)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  >
                    {SKILL_LEVEL_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Khu vực</label>
                  <select
                    value={postArea}
                    onChange={(e) => setPostArea(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  >
                    {AREAS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Lịch thi đấu / sinh hoạt</label>
                  <input
                    type="text"
                    required
                    maxLength={160}
                    value={postSchedule}
                    onChange={(e) => setPostSchedule(e.target.value)}
                    placeholder="VD: Tối T3 & T6 hàng tuần 19h00"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Quỹ thành viên / tháng (VNĐ, để 0 nếu miễn phí)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={postMemberFee}
                    onChange={(e) => setPostMemberFee(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mô tả chi tiết đội bóng</label>
                <textarea
                  rows={3}
                  maxLength={800}
                  value={postDescription}
                  onChange={(e) => setPostDescription(e.target.value)}
                  placeholder="Văn hóa đội bóng, yêu cầu đi đúng giờ, tinh thần fair-play..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={busyId === 'create-post'}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busyId === 'create-post' ? 'Đang đăng tin...' : 'Xuất bản tin chiêu mộ'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
