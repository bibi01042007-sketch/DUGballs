import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  onSnapshot,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  Ban,
  Lock,
  MessageSquare,
  Send,
  UserPlus,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { HUB_IMAGES } from '../data/hubAssets';
import { formatPositionBadge } from '../data/playerPositions';
import { db } from '../firebase';
import {
  CommunityConversation,
  DirectChatMessage,
  Friendship,
  PlayerCommunityProfile,
} from '../types/football';
import { ResilientImage } from './ResilientImage';

interface CommunityDirectChatDrawerProps {
  open: boolean;
  onClose: () => void;
  currentUid: string;
  conversations: CommunityConversation[];
  initialTargetUid: string | null;
  profilesMap: Record<string, PlayerCommunityProfile>;
  friendships: Friendship[];
  onSendFriendRequest: (targetUid: string) => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

function makePairId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('__');
}

function formatMsgTime(ts: unknown): string {
  const d = ts instanceof Timestamp ? ts.toDate() : new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} · ${dd}/${mo}`;
}

export const CommunityDirectChatDrawer: React.FC<CommunityDirectChatDrawerProps> = ({
  open,
  onClose,
  currentUid,
  conversations,
  initialTargetUid,
  profilesMap,
  friendships,
  onSendFriendRequest,
  onNotify,
}) => {
  const { getIdToken } = useFirebase();
  const [activeTargetUid, setActiveTargetUid] = useState<string | null>(initialTargetUid);
  const [messages, setMessages] = useState<DirectChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [requestingFriend, setRequestingFriend] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialTargetUid && initialTargetUid !== currentUid) {
      setActiveTargetUid(initialTargetUid);
    } else if (!activeTargetUid && conversations.length > 0) {
      const other = conversations[0].participants.find((uid) => uid !== currentUid) || null;
      setActiveTargetUid(other);
    }
  }, [open, initialTargetUid, currentUid, conversations, activeTargetUid]);

  const activePairId = useMemo(
    () => (activeTargetUid ? makePairId(currentUid, activeTargetUid) : null),
    [currentUid, activeTargetUid]
  );

  useEffect(() => {
    if (!open || !activePairId) {
      setMessages([]);
      return;
    }

    const q = query(
      collection(db, 'conversations', activePairId, 'messages'),
      where('participants', 'array-contains', currentUid)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: DirectChatMessage[] = snap.docs
          .map((d) => {
            const x = d.data();
            const iso = x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '';
            return {
              id: d.id,
              conversationId: String(x.conversationId || activePairId),
              senderUid: String(x.senderUid || ''),
              senderName: String(x.senderName || 'Cầu thủ'),
              senderAvatarUrl: x.senderAvatarUrl ? String(x.senderAvatarUrl) : undefined,
              recipientUid: String(x.recipientUid || ''),
              text: String(x.text || ''),
              createdAt: iso,
              createdAtFormatted: formatMsgTime(x.createdAt),
            };
          })
          .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
        setMessages(items);
      },
      () => {
        setMessages([]);
      }
    );

    return () => unsub();
  }, [open, activePairId, currentUid]);

  useEffect(() => {
    if (!open) return;
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, open, activeTargetUid]);

  if (!open) return null;

  const activeProfile = activeTargetUid ? profilesMap[activeTargetUid] : null;
  const activeConv = activePairId ? conversations.find((c) => c.id === activePairId) : null;
  const activeName =
    activeProfile?.displayName ||
    (activeTargetUid && activeConv?.participantNames?.[activeTargetUid]) ||
    'Cầu thủ';
  const activeAvatar =
    activeProfile?.avatarUrl ||
    (activeTargetUid && activeConv?.participantAvatars?.[activeTargetUid]) ||
    HUB_IMAGES.playerMain;

  const activeFriendship = activeTargetUid
    ? friendships.find((f) => f.userIds.includes(activeTargetUid))
    : undefined;
  const isBlocked = activeFriendship?.status === 'blocked';
  const isFriend = activeFriendship?.status === 'accepted';
  const isPendingFriend = activeFriendship?.status === 'pending';
  const targetPrivacy = activeProfile?.messagePrivacy || 'friends_only';
  const canSendMessage = !isBlocked && (isFriend || targetPrivacy === 'everyone');

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTargetUid || !draft.trim() || !canSendMessage) return;
    setSending(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(
        `/api/community/conversations/${encodeURIComponent(activeTargetUid)}/messages`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text: draft.trim() }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể gửi tin nhắn.');
      }
      setDraft('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi tin nhắn.', true);
    } finally {
      setSending(false);
    }
  };

  const handleQuickFriend = async () => {
    if (!activeTargetUid) return;
    setRequestingFriend(true);
    try {
      await onSendFriendRequest(activeTargetUid);
    } finally {
      setRequestingFriend(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl h-[82vh] max-h-[680px] flex flex-col overflow-hidden shadow-xl">
        {/* Top bar */}
        <div className="px-5 py-3.5 bg-zinc-950 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquare className="w-5 h-5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base truncate">
                Tin nhắn cộng đồng cầu thủ
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Kết nối trực tiếp 1-1 · Bảo vệ bởi chính sách quyền riêng tư & chặn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thư"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12">
          {/* Conversations sidebar */}
          <aside className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50 flex flex-col min-h-0 max-h-48 md:max-h-none">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-500">
              Hội thoại ({conversations.length})
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80">
              {conversations.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  Chưa có cuộc trò chuyện nào. Hãy chọn một cầu thủ để bắt đầu nhắn tin.
                </div>
              ) : (
                conversations.map((conv) => {
                  const otherUid = conv.participants.find((u) => u !== currentUid) || '';
                  if (!otherUid) return null;
                  const p = profilesMap[otherUid];
                  const name = p?.displayName || conv.participantNames?.[otherUid] || 'Cầu thủ';
                  const avatar =
                    p?.avatarUrl || conv.participantAvatars?.[otherUid] || HUB_IMAGES.playerMain;
                  const selected = otherUid === activeTargetUid;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setActiveTargetUid(otherUid)}
                      className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        selected ? 'bg-emerald-50' : 'hover:bg-white'
                      }`}
                    >
                      <ResilientImage
                        src={avatar}
                        alt={name}
                        className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-zinc-950 truncate">
                            {name}
                          </span>
                          {conv.lastMessageAtFormatted && (
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {conv.lastMessageAtFormatted.split('·')[1]?.trim() ||
                                conv.lastMessageAtFormatted}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {conv.lastSenderUid === currentUid ? 'Bạn: ' : ''}
                          {conv.lastMessage}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Active conversation pane */}
          <section className="md:col-span-8 flex flex-col min-h-0 bg-white">
            {!activeTargetUid ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                <MessageSquare className="w-10 h-10 text-slate-300 mb-3" />
                <p className="font-semibold text-sm text-zinc-900">Chọn một cuộc trò chuyện</p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  Chọn bạn bè hoặc cầu thủ bên trái để trao đổi rủ đá bóng, ghép đội hoặc tìm sân.
                </p>
              </div>
            ) : (
              <>
                {/* Partner header */}
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <ResilientImage
                      src={activeAvatar}
                      alt={activeName}
                      className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-zinc-950 truncate">{activeName}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {activeProfile
                          ? `${formatPositionBadge(activeProfile.primaryPosition)} · ${activeProfile.district}`
                          : 'Thành viên cộng đồng'}
                      </p>
                    </div>
                  </div>
                  <div className="text-xs font-semibold shrink-0">
                    {isBlocked ? (
                      <span className="text-red-700 inline-flex items-center gap-1">
                        <Ban className="w-3.5 h-3.5" /> Đã chặn
                      </span>
                    ) : isFriend ? (
                      <span className="text-emerald-700">Bạn bè</span>
                    ) : targetPrivacy === 'everyone' ? (
                      <span className="text-slate-600">Mở tin nhắn</span>
                    ) : (
                      <span className="text-amber-700 inline-flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5" /> Chỉ bạn bè
                      </span>
                    )}
                  </div>
                </div>

                {/* Messages stream */}
                <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-slate-50/60">
                  {messages.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 py-8">
                      Chưa có tin nhắn nào giữa hai bạn. Hãy gửi lời chào đầu tiên!
                    </div>
                  ) : (
                    messages.map((m) => {
                      const isMine = m.senderUid === currentUid;
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                              isMine
                                ? 'bg-emerald-700 text-white rounded-br-sm'
                                : 'bg-white border border-slate-200 text-zinc-900 rounded-bl-sm'
                            }`}
                          >
                            <p className="whitespace-pre-wrap break-words">{m.text}</p>
                          </div>
                          <span className="text-[10px] text-slate-400 mt-1 px-1 tabular-nums">
                            {m.createdAtFormatted}
                          </span>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                {/* Composer or Privacy/Block guard */}
                <div className="p-3.5 border-t border-slate-200 bg-white shrink-0">
                  {isBlocked ? (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                      <Ban className="w-4 h-4 shrink-0" />
                      Cuộc trò chuyện này đã bị chặn. Không thể gửi thêm tin nhắn.
                    </div>
                  ) : !canSendMessage ? (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-amber-900">
                        Cầu thủ này chỉ cho phép bạn bè nhắn tin. Hãy kết bạn trước để trò chuyện.
                      </p>
                      {!isPendingFriend ? (
                        <button
                          type="button"
                          disabled={requestingFriend}
                          onClick={handleQuickFriend}
                          className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          {requestingFriend ? 'Đang gửi...' : 'Gửi lời mời kết bạn'}
                        </button>
                      ) : (
                        <span className="text-xs font-semibold text-amber-800">
                          Đã có lời mời kết bạn đang chờ
                        </span>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleSend} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        maxLength={600}
                        placeholder={`Nhắn tin cho ${activeName}...`}
                        className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-zinc-950 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                      <button
                        type="submit"
                        disabled={sending || !draft.trim()}
                        className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <Send className="w-4 h-4" />
                        Gửi
                      </button>
                    </form>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
