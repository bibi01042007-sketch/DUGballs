import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  MessageSquare,
  PhoneCall,
  Send,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { db, sanitizeText } from '../firebase';
import { HubMatch, MatchOwnerChatMessage } from '../types/football';
import { validatePitchPhoneOrError } from '../utils/matchBookingRules';

interface MatchOwnerChatPanelProps {
  match: HubMatch;
  onMatchUpdated?: (patch: Partial<HubMatch>) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const QUICK_REPLIES = [
  'Thống nhất đá sân này luôn nhé?',
  'Mình gọi chủ sân đặt giờ ngay đây!',
  'Đổi sang sân gần hơn một chút được không?',
  'Đội mình mặc áo sáng màu, hẹn có mặt sớm 15 phút.',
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

export const MatchOwnerChatPanel: React.FC<MatchOwnerChatPanelProps> = ({
  match,
  onMatchUpdated,
  onNotify,
}) => {
  const { user, profile, isAdminUser, isAccountVerified, getIdToken } = useFirebase();
  const [messages, setMessages] = useState<MatchOwnerChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const [bookingFormOpen, setBookingFormOpen] = useState(false);
  const [agreedAddress, setAgreedAddress] = useState(match.pitchAddress);
  const [agreedPitchPhone, setAgreedPitchPhone] = useState(match.pitchPhone || '');
  const [bookingNote, setBookingNote] = useState(match.pitchBookingNote || '');
  const [savingBooking, setSavingBooking] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const isMatched =
    match.pairingStatus === 'matched' &&
    Boolean(match.opponentOwnerId) &&
    Boolean(match.opponentTeamName);
  const isHostOwner = Boolean(user && user.uid === match.ownerId);
  const isOpponentOwner = Boolean(user && match.opponentOwnerId && user.uid === match.opponentOwnerId);
  const isChatParticipant = isHostOwner || isOpponentOwner;
  const isShowcase = match.id.startsWith('showcase-');
  const isBooked = match.pitchBookingStatus === 'booked';

  useEffect(() => {
    setAgreedAddress(match.pitchAddress);
    setAgreedPitchPhone(match.pitchPhone || '');
    setBookingNote(match.pitchBookingNote || '');
  }, [match.id, match.pitchAddress, match.pitchPhone, match.pitchBookingNote]);

  // Subscribe to real-time two-owner chat messages ONLY if signed-in user is one of the two matched owners
  useEffect(() => {
    if (!isMatched || !user || !isChatParticipant || isShowcase || !match.opponentOwnerId) {
      setMessages([]);
      return;
    }

    const q = query(
      collection(db, 'matches', match.id, 'owner_chat'),
      where('participants', 'array-contains', user.uid)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const hostUid = match.ownerId;
        const oppUid = match.opponentOwnerId || '';
        const list: MatchOwnerChatMessage[] = snap.docs
          .map((d) => {
            const x = d.data();
            const participants = Array.isArray(x.participants) ? x.participants.map(String) : [];
            return {
              id: d.id,
              matchId: String(x.matchId || match.id),
              participants,
              senderUid: String(x.senderUid || ''),
              senderName: String(x.senderName || 'Chủ đội'),
              senderTeamName: String(x.senderTeamName || ''),
              senderRole: (x.senderRole === 'host' ? 'host' : 'opponent') as 'host' | 'opponent',
              text: String(x.text || ''),
              createdAt:
                x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatChatTime(x.createdAt),
            };
          })
          .filter(
            (m) =>
              m.participants.includes(hostUid) &&
              m.participants.includes(oppUid)
          )
          .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

        setMessages(list);
      },
      () => {
        // Ignore transient permission errors if unpairing occurs mid-view
      }
    );

    return () => unsub();
  }, [isMatched, user, isChatParticipant, isShowcase, match.id, match.ownerId, match.opponentOwnerId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const participantsSorted = useMemo(() => {
    if (!match.opponentOwnerId) return [];
    return [match.ownerId, match.opponentOwnerId].sort();
  }, [match.ownerId, match.opponentOwnerId]);

  if (!isMatched) return null;

  const handleSendMessage = async (textOverride?: string) => {
    if (!user || !isChatParticipant || isShowcase || !match.opponentOwnerId) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong mục Hồ sơ để nhắn tin thống nhất sân.', true);
      return;
    }
    const cleanText = sanitizeText(textOverride ?? draft, 600);
    if (!cleanText) return;

    const myTeamName = isHostOwner
      ? match.teamName
      : match.opponentTeamName || 'Đội ghép kèo';
    const myName = sanitizeText(
      profile?.displayName ||
        user.displayName ||
        (isHostOwner ? match.ownerName : match.opponentOwnerName || 'Chủ đội'),
      80
    );

    setSending(true);
    try {
      await addDoc(collection(db, 'matches', match.id, 'owner_chat'), {
        matchId: match.id,
        participants: participantsSorted,
        senderUid: user.uid,
        senderName: myName || 'Chủ đội',
        senderTeamName: sanitizeText(myTeamName, 80) || 'Đội bóng',
        senderRole: isHostOwner ? 'host' : 'opponent',
        text: cleanText,
        createdAt: serverTimestamp(),
      });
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

  const handleConfirmPitchBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isHostOwner || isShowcase || !match.opponentOwnerId) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi xác nhận đặt sân.', true);
      return;
    }
    const cleanAddr = sanitizeText(agreedAddress, 200);
    const cleanNote = sanitizeText(bookingNote, 300);
    if (!cleanAddr) {
      onNotify('Vui lòng nhập địa chỉ sân bóng đã thống nhất.', true);
      return;
    }
    const phoneCheck = validatePitchPhoneOrError(agreedPitchPhone);
    if (!phoneCheck.valid) {
      onNotify(phoneCheck.error || 'Vui lòng nhập số điện thoại sân bóng hợp lệ.', true);
      return;
    }

    setSavingBooking(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/confirm-pitch-booking`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pitchAddress: cleanAddr,
          pitchPhone: phoneCheck.normalized,
          pitchBookingNote: cleanNote,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data?.code === 'FIRESTORE_IAM_REQUIRED') {
          await updateDoc(doc(db, 'matches', match.id), {
            pitchAddress: cleanAddr,
            pitchPhone: phoneCheck.normalized,
            pitchBookingStatus: 'booked',
            pitchBookingNote: cleanNote,
            pitchBookedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await addDoc(collection(db, 'matches', match.id, 'owner_chat'), {
            matchId: match.id,
            participants: participantsSorted,
            senderUid: user.uid,
            senderName: sanitizeText(profile?.displayName || match.ownerName || 'Chủ đội', 80),
            senderTeamName: sanitizeText(match.teamName, 80),
            senderRole: 'host',
            text: sanitizeText(
              `Đã liên hệ sân (SĐT: ${phoneCheck.normalized}) và xác nhận đặt sân: ${cleanAddr}${cleanNote ? ` — Ghi chú: ${cleanNote}` : ''}`,
              600
            ),
            createdAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể xác nhận đặt sân lúc này.');
        }
      }
      onMatchUpdated?.({
        pitchAddress: cleanAddr,
        pitchPhone: phoneCheck.normalized,
        pitchBookingStatus: 'booked',
        pitchBookingNote: cleanNote,
      });
      setBookingFormOpen(false);
      onNotify('Đã xác nhận đặt sân thành công và thông báo tới chủ đội đối thủ!');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Lỗi xác nhận đặt sân.',
        true
      );
    } finally {
      setSavingBooking(false);
    }
  };

  return (
    <div className="border border-emerald-200 rounded-xl overflow-hidden bg-white space-y-0">
      {/* Pitch Booking Responsibility & Status Header */}
      <div
        className={`p-4 space-y-3 border-b ${
          isBooked
            ? 'bg-emerald-50/80 border-emerald-200'
            : 'bg-amber-50/80 border-amber-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isBooked ? 'bg-emerald-700 text-white' : 'bg-amber-500 text-zinc-950'
              }`}
            >
              {isBooked ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <PhoneCall className="w-4 h-4" />
              )}
            </div>
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-extrabold text-zinc-950">
                {isBooked
                  ? 'Người tạo tìm trận đã liên hệ & đặt sân xong'
                  : 'Người tạo tìm trận chịu trách nhiệm liên hệ & đặt sân'}
              </p>
              <p className="text-xs text-slate-700 leading-relaxed">
                {isBooked ? (
                  <>
                    Địa điểm đã chốt: <strong>{match.pitchAddress}</strong>
                    {match.pitchBookingNote ? ` · ${match.pitchBookingNote}` : ''}
                  </>
                ) : (
                  <>
                    Người tạo tìm trận (<strong>{match.ownerName} · {match.teamName}</strong>) là
                    người đặt sân bóng sau khi thống nhất cùng <strong>{match.opponentTeamName}</strong>{' '}
                    trong khung chat bên dưới.
                  </>
                )}
              </p>
              {match.pitchPhone && (
                <p className="text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5 tabular-nums">
                  <PhoneCall className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>SĐT sân bóng:</span>
                  <a
                    href={`tel:${match.pitchPhone}`}
                    className="underline hover:text-emerald-950"
                  >
                    {match.pitchPhone}
                  </a>
                </p>
              )}
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded text-[11px] font-bold shrink-0 inline-flex items-center gap-1 ${
              isBooked
                ? 'bg-emerald-700 text-white'
                : 'bg-amber-200 text-amber-950'
            }`}
          >
            {isBooked ? (
              <>
                <CheckCircle2 className="w-3 h-3" />
                Đã đặt sân
              </>
            ) : (
              <>
                <Clock className="w-3 h-3" />
                Chờ đặt sân
              </>
            )}
          </span>
        </div>

        {/* Host Owner Pitch Booking Action */}
        {isHostOwner &&
          !isShowcase &&
          match.status !== 'completed' &&
          match.status !== 'cancelled' && (
            <div>
              {!bookingFormOpen ? (
                <button
                  type="button"
                  onClick={() => setBookingFormOpen(true)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isBooked
                      ? 'bg-white hover:bg-slate-100 border border-emerald-300 text-emerald-900'
                      : 'bg-zinc-950 hover:bg-emerald-700 text-white'
                  }`}
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  {isBooked ? 'Cập nhật thông tin đặt sân' : 'Xác nhận đã liên hệ & đặt sân'}
                </button>
              ) : (
                <form
                  onSubmit={handleConfirmPitchBooking}
                  className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5 mt-2"
                >
                  <p className="text-xs font-extrabold text-zinc-950">
                    Xác nhận sân đã đặt sau khi thống nhất với {match.opponentOwnerName}
                  </p>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Địa chỉ sân bóng đã chốt *
                    </label>
                    <input
                      type="text"
                      value={agreedAddress}
                      onChange={(e) => setAgreedAddress(e.target.value)}
                      maxLength={200}
                      required
                      placeholder="VD: Sân bóng Gia Định - Sân số 3, Q. Bình Thạnh"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Số điện thoại sân bóng * (Bắt buộc)
                    </label>
                    <input
                      type="tel"
                      value={agreedPitchPhone}
                      onChange={(e) => setAgreedPitchPhone(e.target.value)}
                      maxLength={24}
                      required
                      placeholder="VD: 0901234567 hoặc 02838123456"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Ghi chú đặt sân (số sân, tiền cọc...)
                    </label>
                    <input
                      type="text"
                      value={bookingNote}
                      onChange={(e) => setBookingNote(e.target.value)}
                      maxLength={300}
                      placeholder="VD: Đã đặt sân số 3 khung 19:30-21:00, đã cọc 300k"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setBookingFormOpen(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-zinc-950 cursor-pointer"
                    >
                      Đóng
                    </button>
                    <button
                      type="submit"
                      disabled={savingBooking}
                      className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {savingBooking ? 'Đang lưu...' : 'Xác nhận đã đặt sân'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
      </div>

      {/* Private Two-Owner Chat Area */}
      {isChatParticipant ? (
        <div className="p-4 space-y-3 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-zinc-950">
              <MessageSquare className="w-4 h-4 text-emerald-700" />
              Khung chat 2 chủ đội thống nhất sân
            </div>
            <span className="text-[11px] font-semibold text-slate-500">
              {match.teamName} ↔ {match.opponentTeamName}
            </span>
          </div>

          {isShowcase ? (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
              Đây là trận mẫu minh họa. Tạo trận thật và ghép kèo với chủ đội khác để dùng khung
              chat trực tiếp theo thời gian thực.
            </div>
          ) : (
            <>
              <div
                ref={scrollRef}
                className="h-56 overflow-y-auto bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5"
              >
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-1.5">
                    <MapPin className="w-5 h-5 text-emerald-600" />
                    <p className="text-xs font-bold text-zinc-900">
                      Bắt đầu trao đổi thống nhất sân bóng
                    </p>
                    <p className="text-[11px] text-slate-500 max-w-sm">
                      Hai chủ đội hãy chốt địa chỉ sân, khung giờ và màu áo tại đây. Sau khi thống
                      nhất, <strong>{match.ownerName}</strong> sẽ liên hệ sân bóng để đặt sân.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = user?.uid === msg.senderUid;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 mb-0.5 px-1">
                          <span className="font-bold text-slate-700">{msg.senderName}</span>
                          <span>·</span>
                          <span>
                            {msg.senderRole === 'host' ? 'Chủ đội tạo trận' : 'Chủ đội ghép kèo'} (
                            {msg.senderTeamName})
                          </span>
                        </div>
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed break-words ${
                            isMine
                              ? 'bg-zinc-950 text-white rounded-br-sm'
                              : 'bg-white border border-slate-200 text-zinc-900 rounded-bl-sm'
                          }`}
                        >
                          {msg.text}
                        </div>
                        <span className="text-[10px] text-slate-400 mt-0.5 px-1 tabular-nums">
                          {msg.createdAtFormatted}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Quick Replies */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REPLIES.map((qr) => (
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

              {/* Composer */}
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
                  placeholder="Nhập tin nhắn trao đổi thống nhất sân bóng..."
                  className="flex-1 px-3.5 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  Gửi
                </button>
              </form>
            </>
          )}
        </div>
      ) : (
        <div className="px-4 py-3 bg-slate-50 text-xs text-slate-600 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>
            {isAdminUser
              ? 'Khung chat thống nhất sân hiển thị trực tiếp cho 2 chủ đội bóng đã ghép kèo.'
              : 'Khung chat thống nhất sân là kênh riêng chỉ dành cho 2 chủ đội bóng sau khi xác nhận ghép trận.'}
          </span>
        </div>
      )}
    </div>
  );
};
