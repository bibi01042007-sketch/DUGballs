import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import {
  Hash,
  Lock,
  MessageSquare,
  Search,
  Send,
  Shield,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { BLUEPRINT_LIMITS, db, sanitizeText } from '../firebase';
import { HubTeam, TeamChatMessage, TeamMember } from '../types/football';

interface TeamChatPanelProps {
  team: HubTeam;
  members: TeamMember[];
  selectedRecipientUid?: string | null;
  onSelectRecipient?: (uid: string | null) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const GROUP_QUICK_REPLIES = [
  'Anh em điểm danh trận tới nhé!',
  'Trận sắp tới đội mình mặc áo màu gì?',
  'Mình có mặt ở sân sớm 15 phút!',
  'Ai đi chung xe ra sân không?',
];

const DIRECT_QUICK_REPLIES = [
  'Trận tới bạn có ra sân cùng đội không?',
  'Hẹn gặp ở sân sớm 15 phút nha!',
  'Mình trao đổi chút về vị trí đá trận tới nhé.',
];

function formatChatTime(ts: unknown): string {
  if (!(ts instanceof Timestamp)) return 'Vừa xong';
  const d = ts.toDate();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min} · ${dd}/${mm}`;
}

function getInitials(name: string): string {
  const parts = (name || 'TV').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const TeamChatPanel: React.FC<TeamChatPanelProps> = ({
  team,
  members,
  selectedRecipientUid = null,
  onSelectRecipient,
  onNotify,
}) => {
  const { user, profile, isAdminUser, isAccountVerified } = useFirebase();
  const [groupMessages, setGroupMessages] = useState<(TeamChatMessage & { createdMs: number })[]>([]);
  const [directMessages, setDirectMessages] = useState<(TeamChatMessage & { createdMs: number })[]>(
    []
  );
  const [internalChannel, setInternalChannel] = useState<'group' | string>('group');
  const [memberSearch, setMemberSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [myExactRole, setMyExactRole] = useState<'owner' | 'captain' | 'member'>('member');
  const [myExactPosition, setMyExactPosition] = useState<string>('');

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isShowcase = team.id.startsWith('showcase-');

  // Sync external recipient selection (e.g. clicking "Nhắn tin" in Roster)
  useEffect(() => {
    if (selectedRecipientUid && selectedRecipientUid !== user?.uid) {
      setInternalChannel(selectedRecipientUid);
    } else if (selectedRecipientUid === null) {
      setInternalChannel('group');
    }
  }, [selectedRecipientUid, user?.uid]);

  // Reset to group room when switching teams
  useEffect(() => {
    setInternalChannel('group');
    setDraft('');
    setMemberSearch('');
  }, [team.id]);

  // Build normalized teammate roster (always includes team owner)
  const rosterMembers = useMemo(() => {
    const byUid = new Map<string, TeamMember>();
    for (const m of members) {
      if (m.uid) byUid.set(m.uid, m);
    }
    if (team.ownerId && !byUid.has(team.ownerId)) {
      byUid.set(team.ownerId, {
        uid: team.ownerId,
        teamId: team.id,
        ownerId: team.ownerId,
        name: team.ownerName || 'Chủ đội bóng',
        position: 'Đội trưởng',
        role: 'owner',
      });
    }
    return Array.from(byUid.values()).sort((a, b) => {
      if (a.role === 'owner' && b.role !== 'owner') return -1;
      if (b.role === 'owner' && a.role !== 'owner') return 1;
      return a.name.localeCompare(b.name, 'vi');
    });
  }, [members, team.id, team.ownerId, team.ownerName]);

  const otherTeammates = useMemo(() => {
    if (!user) return [];
    const q = memberSearch.trim().toLowerCase();
    return rosterMembers.filter((m) => {
      if (m.uid === user.uid) return false;
      if (!q) return true;
      return `${m.name} ${m.position}`.toLowerCase().includes(q);
    });
  }, [rosterMembers, user, memberSearch]);

  // Resolve exact role matching Firestore rules (owner vs member doc role)
  useEffect(() => {
    if (!user || isShowcase) {
      setMyExactRole('member');
      setMyExactPosition('');
      return;
    }
    if (team.ownerId === user.uid) {
      setMyExactRole('owner');
      const ownerRecord = members.find((m) => m.uid === user.uid);
      setMyExactPosition(ownerRecord?.position || profile?.preferredPosition || 'Đội trưởng');
      return;
    }
    const existingMember = members.find((m) => m.uid === user.uid);
    if (existingMember) {
      setMyExactRole(existingMember.role);
      setMyExactPosition(existingMember.position || profile?.preferredPosition || '');
      return;
    }

    let active = true;
    const fetchRole = async () => {
      try {
        const snap = await getDoc(doc(db, 'teams', team.id, 'members', user.uid));
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data();
          const roleVal =
            data.role === 'owner' || data.role === 'captain' ? data.role : 'member';
          setMyExactRole(roleVal);
          setMyExactPosition(
            typeof data.position === 'string'
              ? data.position
              : profile?.preferredPosition || ''
          );
        }
      } catch {
        // Fallback to member
      }
    };
    void fetchRole();
    return () => {
      active = false;
    };
  }, [user, isShowcase, team.id, team.ownerId, members, profile?.preferredPosition]);

  // Subscribe to real-time group chat and 1-on-1 direct chats for this team
  useEffect(() => {
    if (!user || isShowcase) {
      setGroupMessages([]);
      setDirectMessages([]);
      return;
    }

    const parseSnap = (
      snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }
    ): (TeamChatMessage & { createdMs: number })[] =>
      snap.docs
        .map((d) => {
          const x = d.data();
          const participants = Array.isArray(x.participants) ? x.participants.map(String) : [];
          const createdMs = x.createdAt instanceof Timestamp ? x.createdAt.toMillis() : Date.now();
          const roleRaw = String(x.senderRole || 'member');
          const senderRole: 'owner' | 'captain' | 'member' =
            roleRaw === 'owner' || roleRaw === 'captain' ? roleRaw : 'member';
          return {
            id: d.id,
            teamId: String(x.teamId || team.id),
            ownerId: String(x.ownerId || team.ownerId),
            channelType: (x.channelType === 'direct' ? 'direct' : 'group') as 'group' | 'direct',
            participants,
            senderUid: String(x.senderUid || ''),
            senderName: String(x.senderName || 'Thành viên'),
            senderRole,
            senderPosition: typeof x.senderPosition === 'string' ? x.senderPosition : '',
            recipientUid: typeof x.recipientUid === 'string' ? x.recipientUid : '',
            recipientName: typeof x.recipientName === 'string' ? x.recipientName : '',
            text: String(x.text || ''),
            createdAt:
              x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
            createdAtFormatted: formatChatTime(x.createdAt),
            createdMs,
          };
        })
        .sort((a, b) => a.createdMs - b.createdMs);

    const groupQ = query(
      collection(db, 'teams', team.id, 'chat_messages'),
      where('channelType', '==', 'group')
    );

    const directQ = query(
      collection(db, 'teams', team.id, 'chat_messages'),
      where('participants', 'array-contains', user.uid)
    );

    const unsubGroup = onSnapshot(
      groupQ,
      (snap) => {
        setGroupMessages(parseSnap(snap));
      },
      (err) => {
        console.error('Team group chat listener error:', err);
      }
    );

    const unsubDirect = onSnapshot(
      directQ,
      (snap) => {
        setDirectMessages(parseSnap(snap).filter((m) => m.channelType === 'direct'));
      },
      (err) => {
        console.error('Team direct chat listener error:', err);
      }
    );

    return () => {
      unsubGroup();
      unsubDirect();
    };
  }, [user, isShowcase, team.id, team.ownerId]);

  const activeTeammate = useMemo(() => {
    if (internalChannel === 'group') return null;
    return rosterMembers.find((m) => m.uid === internalChannel) || null;
  }, [internalChannel, rosterMembers]);

  const activeMessages = useMemo(() => {
    if (internalChannel === 'group') return groupMessages;
    if (!user) return [];
    return directMessages.filter(
      (m) =>
        m.participants.includes(user.uid) && m.participants.includes(internalChannel)
    );
  }, [internalChannel, groupMessages, directMessages, user]);

  // Latest message preview per teammate for sidebar
  const latestDirectByUid = useMemo(() => {
    const map = new Map<string, TeamChatMessage & { createdMs: number }>();
    if (!user) return map;
    for (const msg of directMessages) {
      const otherUid = msg.participants.find((uid) => uid !== user.uid);
      if (!otherUid) continue;
      const existing = map.get(otherUid);
      if (!existing || msg.createdMs >= existing.createdMs) {
        map.set(otherUid, msg);
      }
    }
    return map;
  }, [directMessages, user]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeMessages.length, internalChannel]);

  const handleSwitchChannel = (channel: 'group' | string) => {
    setInternalChannel(channel);
    onSelectRecipient?.(channel === 'group' ? null : channel);
  };

  const handleSendMessage = async (textOverride?: string) => {
    if (!user || isShowcase) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong mục Hồ sơ để nhắn tin với đồng đội.', true);
      return;
    }
    const cleanText = sanitizeText(textOverride ?? draft, 600, '');
    if (!cleanText) return;

    const myName = sanitizeText(
      profile?.displayName || user.displayName || 'Thành viên',
      BLUEPRINT_LIMITS.displayNameMax
    );
    const myPos = sanitizeText(
      myExactPosition || profile?.preferredPosition || '',
      BLUEPRINT_LIMITS.positionMax,
      ''
    );

    const isDirect = internalChannel !== 'group' && Boolean(activeTeammate);
    const payload: Record<string, unknown> = {
      teamId: team.id,
      ownerId: team.ownerId,
      channelType: isDirect ? 'direct' : 'group',
      participants: isDirect && activeTeammate ? [user.uid, activeTeammate.uid].sort() : [],
      senderUid: user.uid,
      senderName: myName,
      senderRole: myExactRole,
      text: cleanText,
      createdAt: serverTimestamp(),
    };
    if (myPos) {
      payload.senderPosition = myPos;
    }
    if (isDirect && activeTeammate) {
      payload.recipientUid = activeTeammate.uid;
      payload.recipientName = sanitizeText(activeTeammate.name, BLUEPRINT_LIMITS.displayNameMax);
    }

    setSending(true);
    try {
      await addDoc(collection(db, 'teams', team.id, 'chat_messages'), payload);
      if (!textOverride) setDraft('');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể gửi tin nhắn lúc này.',
        true
      );
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!user || isShowcase) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi xóa tin nhắn.', true);
      return;
    }
    setDeletingId(msgId);
    try {
      await deleteDoc(doc(db, 'teams', team.id, 'chat_messages', msgId));
      onNotify('Đã thu hồi tin nhắn.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa tin nhắn.', true);
    } finally {
      setDeletingId(null);
    }
  };

  const latestGroupMsg =
    groupMessages.length > 0 ? groupMessages[groupMessages.length - 1] : null;
  const quickReplies =
    internalChannel === 'group' ? GROUP_QUICK_REPLIES : DIRECT_QUICK_REPLIES;

  return (
    <section
      id="team-chat-section"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Section Header */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 inline-flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5" />
            Phòng chat nội bộ đội bóng
          </p>
          <h3 className="text-xl font-extrabold text-zinc-950 mt-0.5">
            Chat với người trong đội · {team.name}
          </h3>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
          <Lock className="w-3.5 h-3.5 text-emerald-700" />
          Riêng tư · Chỉ thành viên đội ({rosterMembers.length})
        </span>
      </div>

      {isShowcase ? (
        <div className="p-6 text-sm text-slate-600">
          Đây là đội bóng mẫu minh họa. Hãy tham gia hoặc tạo đội bóng thật để sử dụng phòng chat
          thời gian thực cùng đồng đội.
        </div>
      ) : (
        <div className="grid lg:grid-cols-[290px_1fr] min-h-[480px]">
          {/* Left Sidebar: Group Room + Teammate Direct Chats */}
          <aside className="border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/60 flex flex-col">
            <div className="p-3 space-y-2 border-b border-slate-200">
              {/* Group Room Button */}
              <button
                type="button"
                onClick={() => handleSwitchChannel('group')}
                className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-start gap-2.5 ${
                  internalChannel === 'group'
                    ? 'bg-zinc-950 text-white border-zinc-950'
                    : 'bg-white hover:bg-emerald-50/60 border-slate-200 text-zinc-950'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    internalChannel === 'group'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  <Hash className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-extrabold truncate">Chat toàn đội</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums ${
                        internalChannel === 'group'
                          ? 'bg-white/15 text-emerald-300'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {groupMessages.length}
                    </span>
                  </div>
                  <p
                    className={`text-[11px] truncate mt-0.5 ${
                      internalChannel === 'group' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {latestGroupMsg
                      ? `${latestGroupMsg.senderName}: ${latestGroupMsg.text}`
                      : `Thảo luận chung (${rosterMembers.length} thành viên)`}
                  </p>
                </div>
              </button>

              {/* Search Teammates */}
              {rosterMembers.length > 4 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Tìm đồng đội để nhắn riêng..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
              )}
            </div>

            {/* Teammate 1-on-1 List */}
            <div className="p-3 space-y-1.5 flex-1 overflow-y-auto max-h-[220px] lg:max-h-[410px]">
              <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
                <span>Nhắn riêng thành viên</span>
                <span className="tabular-nums">{otherTeammates.length}</span>
              </p>

              {otherTeammates.length === 0 ? (
                <div className="p-3 rounded-xl bg-white border border-dashed border-slate-200 text-center space-y-1">
                  <Users className="w-4 h-4 text-slate-400 mx-auto" />
                  <p className="text-[11px] text-slate-500">
                    {memberSearch.trim()
                      ? 'Không tìm thấy đồng đội phù hợp.'
                      : 'Chưa có thêm thành viên khác ngoài bạn trong đội.'}
                  </p>
                </div>
              ) : (
                otherTeammates.map((member) => {
                  const isActive = internalChannel === member.uid;
                  const lastDm = latestDirectByUid.get(member.uid);
                  return (
                    <button
                      key={member.uid}
                      type="button"
                      onClick={() => handleSwitchChannel(member.uid)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer flex items-center gap-2.5 ${
                        isActive
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white hover:bg-slate-100 border-slate-200 text-zinc-950'
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center text-[11px] font-extrabold shrink-0 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : member.role === 'owner'
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-zinc-900 text-white'
                        }`}
                      >
                        {getInitials(member.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold truncate">{member.name}</span>
                          {member.role === 'owner' && (
                            <span
                              className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                                isActive
                                  ? 'bg-white/20 text-white'
                                  : 'bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              Chủ đội
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[11px] truncate ${
                            isActive ? 'text-emerald-100' : 'text-slate-500'
                          }`}
                        >
                          {lastDm ? lastDm.text : member.position || 'Thành viên đội'}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Main Chat Pane */}
          <div className="flex flex-col bg-white">
            {/* Active Conversation Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    activeTeammate
                      ? 'bg-emerald-700 text-white'
                      : 'bg-zinc-950 text-emerald-400'
                  }`}
                >
                  {activeTeammate ? (
                    <User className="w-4 h-4" />
                  ) : (
                    <Shield className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-extrabold text-zinc-950 truncate">
                    {activeTeammate
                      ? `Nhắn riêng · ${activeTeammate.name}`
                      : `Phòng chat toàn đội · ${team.name}`}
                  </h4>
                  <p className="text-[11px] text-slate-500 truncate">
                    {activeTeammate
                      ? `${activeTeammate.role === 'owner' ? 'Chủ đội bóng' : 'Thành viên'} · ${activeTeammate.position || 'Cầu thủ'} · Chỉ 2 bạn xem được`
                      : `Trao đổi lịch đá, điểm danh, màu áo và chiến thuật cùng ${rosterMembers.length} thành viên`}
                  </p>
                </div>
              </div>

              {activeTeammate && (
                <button
                  type="button"
                  onClick={() => handleSwitchChannel('group')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer shrink-0"
                >
                  Về chat toàn đội
                </button>
              )}
            </div>

            {/* Messages Feed */}
            <div
              ref={scrollRef}
              className="flex-1 h-[340px] max-h-[400px] overflow-y-auto p-4 sm:p-5 bg-slate-50/70 space-y-3"
            >
              {activeMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2">
                  <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-extrabold text-zinc-900">
                    {activeTeammate
                      ? `Bắt đầu cuộc trò chuyện riêng với ${activeTeammate.name}`
                      : `Chưa có tin nhắn nào trong ${team.name}`}
                  </p>
                  <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
                    {activeTeammate
                      ? 'Tin nhắn 1-1 trong đội hoàn toàn riêng tư — chỉ bạn và đồng đội này nhìn thấy.'
                      : 'Hãy gửi lời chào, điểm danh trận sắp tới hoặc thống nhất màu áo với anh em trong đội!'}
                  </p>
                </div>
              ) : (
                activeMessages.map((msg) => {
                  const isMine = user?.uid === msg.senderUid;
                  const canDelete = Boolean(
                    user && (isMine || team.ownerId === user.uid || isAdminUser)
                  );
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mb-1 px-1">
                        <span className="font-bold text-slate-800">{msg.senderName}</span>
                        {msg.senderRole === 'owner' && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                            Chủ đội
                          </span>
                        )}
                        {msg.senderPosition && (
                          <span className="text-slate-400">· {msg.senderPosition}</span>
                        )}
                      </div>

                      <div className="group flex items-end gap-1.5 max-w-[88%] sm:max-w-[78%]">
                        {isMine && canDelete && (
                          <button
                            type="button"
                            disabled={deletingId === msg.id}
                            onClick={() => void handleDeleteMessage(msg.id)}
                            title="Thu hồi tin nhắn"
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-red-600 transition-opacity cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed break-words shadow-2xs ${
                            isMine
                              ? 'bg-zinc-950 text-white rounded-br-sm'
                              : 'bg-white border border-slate-200 text-zinc-900 rounded-bl-sm'
                          }`}
                        >
                          {msg.text}
                        </div>
                        {!isMine && canDelete && (
                          <button
                            type="button"
                            disabled={deletingId === msg.id}
                            onClick={() => void handleDeleteMessage(msg.id)}
                            title="Xóa tin nhắn"
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-red-600 transition-opacity cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <span className="text-[10px] text-slate-400 mt-0.5 px-1 tabular-nums">
                        {msg.createdAtFormatted}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {/* Quick Replies + Composer */}
            <div className="p-4 border-t border-slate-200 bg-white space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {quickReplies.map((qr) => (
                  <button
                    key={qr}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendMessage(qr)}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-900 border border-slate-200 text-[11px] font-semibold text-slate-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {qr}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendMessage();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={600}
                  placeholder={
                    activeTeammate
                      ? `Nhắn riêng cho ${activeTeammate.name}...`
                      : `Nhắn tin tới toàn đội ${team.name}...`
                  }
                  className="flex-1 px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                  {sending ? 'Đang gửi...' : 'Gửi'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
