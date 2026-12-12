import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Calendar,
  CheckCircle2,
  MapPin,
  MessageSquare,
  Search,
  Shield,
  ShoppingBag,
  Star,
  Swords,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREAS_LIST, HUB_IMAGES, formatVND } from '../data/hubAssets';
import { AppSection, FieldType, HubMatch, HubTeam, ShopProduct } from '../types/football';
import { ResilientImage } from './ResilientImage';

interface HomePageViewProps {
  matches: HubMatch[];
  teams: HubTeam[];
  shopProducts: ShopProduct[];
  onNavigate: (section: AppSection) => void;
  onSearchMatches: (filters: { query: string; area: string; fieldType: FieldType | '' }) => void;
  onSelectMatch: (match: HubMatch) => void;
  onSelectTeam: (team: HubTeam) => void;
}

export const HomePageView: React.FC<HomePageViewProps> = ({
  matches,
  teams,
  shopProducts,
  onNavigate,
  onSearchMatches,
  onSelectMatch,
  onSelectTeam,
}) => {
  const { user } = useFirebase();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchArea, setSearchArea] = useState('');
  const [searchField, setSearchField] = useState<FieldType | ''>('');

  const myActiveOwnedTeams = user
    ? teams.filter(
        (t) =>
          t.ownerId === user.uid &&
          !t.id.startsWith('showcase-') &&
          t.status !== 'cancelled' &&
          t.status !== 'cancel_pending'
      )
    : [];

  const openMatches = matches.filter((m) => m.status === 'open');
  const waitingMatches = openMatches.filter(
    (m) => !m.pairingStatus || m.pairingStatus === 'waiting_opponent'
  );
  const featuredMatches = (waitingMatches.length > 0 ? waitingMatches : openMatches).slice(0, 3);
  const featuredIds = new Set(featuredMatches.map((m) => m.id));
  const recentMatches = openMatches.filter((m) => !featuredIds.has(m.id)).slice(0, 4);
  const displayRecentMatches = recentMatches.length > 0 ? recentMatches : openMatches.slice(0, 4);
  const recruitingTeams = teams.slice(0, 4);

  const handleHeroSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchMatches({ query: searchQuery, area: searchArea, fieldType: searchField });
  };

  return (
    <div className="space-y-16 pb-16">
      {/* 1. Hero Banner + 2. Integrated Search Bar */}
      <section className="relative bg-zinc-950 text-white overflow-hidden border-b border-emerald-900/50">
        <div className="absolute inset-0">
          <img
            src={HUB_IMAGES.heroStadium}
            alt="Sân bóng đá phong trào buổi tối tại Football Match Hub"
            className="w-full h-full object-cover opacity-35"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-zinc-950 via-zinc-950/85 to-emerald-950/60" />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
          <div className="grid lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-emerald-400">
                <Shield className="w-4 h-4" />
                Nền tảng kết nối bóng đá phong trào
              </div>
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.12]">
                Tìm trận đá banh chuẩn gu. Quản lý đội bóng & doanh thu minh bạch.
              </h1>
              <p className="text-base sm:text-lg text-slate-300 max-w-2xl leading-relaxed">
                Football Match Hub kết nối trực tiếp chủ đội bóng với cầu thủ phong trào. Bấm tham gia tự động trừ ví giữ chỗ ngay không cần chờ duyệt, chia phí sân công khai và hoàn tiền 100% nếu trận bị hủy.
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('matches')}
                  className="px-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 transition-colors"
                >
                  Tìm trận bóng ngay
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('owner')}
                  className="px-5 py-3 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  Đăng ký làm Chủ đội bóng
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('shop')}
                  className="px-5 py-3 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 transition-colors"
                >
                  <ShoppingBag className="w-4 h-4 text-emerald-400" />
                  Chợ bóng đá
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('combine')}
                  className="px-5 py-3 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 transition-colors"
                >
                  <Activity className="w-4 h-4 text-emerald-400" />
                  Đo chỉ số Combine
                </button>
              </div>
            </div>

            <div className="lg:col-span-5">
              <form
                onSubmit={handleHeroSearch}
                className="bg-white text-zinc-950 rounded-xl p-6 shadow-2xl border border-slate-200 space-y-4"
              >
                <div>
                  <h2 className="text-lg font-bold tracking-tight">Tìm trận gần bạn</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Lọc theo tên sân, khu vực hoạt động và loại sân thi đấu
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Tên trận hoặc sân bóng
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="VD: Chảo Lửa, Thủ Đức, Sân 7..."
                      className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Khu vực
                    </label>
                    <select
                      value={searchArea}
                      onChange={(e) => setSearchArea(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    >
                      <option value="">Tất cả khu vực</option>
                      {AREAS_LIST.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Loại sân
                    </label>
                    <select
                      value={searchField}
                      onChange={(e) => setSearchField(e.target.value as FieldType | '')}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    >
                      <option value="">Tất cả loại sân</option>
                      <option value="5v5">Sân 5 người (5v5)</option>
                      <option value="7v7">Sân 7 người (7v7)</option>
                      <option value="11v11">Sân 11 người (11v11)</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 bg-zinc-950 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  Tìm kiếm trận đấu
                </button>
              </form>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Featured Waiting / Matchmaking Matches */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Trận đang ghép · {waitingMatches.length} kèo chờ đội đối thủ
            </p>
            <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-1">
              Trận đang ghép nổi bật
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="text-sm font-semibold text-emerald-800 hover:text-emerald-600 inline-flex items-center gap-1"
          >
            Xem tất cả trận đang ghép
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {featuredMatches.map((match) => {
            const remaining = Math.max(0, match.slotsNeeded - match.slotsFilled);
            const isMatched = match.pairingStatus === 'matched' && Boolean(match.opponentTeamName);
            const isGuestOpen = match.allowGuestPlayers !== false;
            const canOuterConfirmPair = Boolean(
              user &&
                !isMatched &&
                match.status === 'open' &&
                user.uid !== match.ownerId &&
                myActiveOwnedTeams.some((t) => t.id !== match.teamId)
            );
            const isOneOfMatchedOwners = Boolean(
              user &&
                isMatched &&
                (user.uid === match.ownerId || user.uid === match.opponentOwnerId)
            );
            return (
              <div
                key={match.id}
                onClick={() => onSelectMatch(match)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectMatch(match);
                  }
                }}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col hover:border-emerald-700/60 hover:shadow-lg transition-all cursor-pointer text-left"
              >
                <div className="aspect-[4/3] relative bg-zinc-900 overflow-hidden">
                  <ResilientImage
                    src={match.pitchImageUrl || HUB_IMAGES.pitchTurf}
                    alt={match.title}
                    title={match.teamName}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-3 left-3 bg-zinc-950/90 text-white text-xs font-bold px-2.5 py-1 rounded">
                    {match.fieldType}
                  </div>
                  <div
                    className={`absolute top-3 right-3 text-xs font-bold px-2.5 py-1 rounded ${
                      isMatched ? 'bg-zinc-950 text-emerald-400' : 'bg-amber-500 text-zinc-950'
                    }`}
                  >
                    {isMatched ? 'Đã ghép kèo' : 'Chờ đội ghép'}
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-emerald-800">
                      <span className="truncate">
                        {match.teamName} · {match.skillLevel}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 tabular-nums ${
                          match.allowGuestPlayers === false
                            ? 'bg-slate-200 text-slate-800'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {match.allowGuestPlayers === false
                          ? 'Đá nội bộ'
                          : `Khách vãn lai · ${remaining} chỗ`}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-zinc-900 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate">{match.teamName}</span>
                      <span className="text-[10px] font-black text-emerald-700 uppercase shrink-0">VS</span>
                      <span
                        className={`truncate text-right ${
                          isMatched ? 'text-zinc-950' : 'text-amber-700 italic font-semibold'
                        }`}
                      >
                        {isMatched ? match.opponentTeamName : 'Chờ đội ghép'}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-zinc-950 line-clamp-2 leading-snug">
                      {match.title}
                    </h3>
                    <div className="text-xs text-slate-600 space-y-1.5 pt-1">
                      <p className="flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span className="tabular-nums">
                          {match.matchDate} · {match.startTime} - {match.endTime}
                        </span>
                      </p>
                      <p className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                        <span className="line-clamp-1">{match.pitchAddress}</span>
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="block text-[11px] text-slate-500">Phí tham gia</span>
                        <span className="text-base font-extrabold text-emerald-700 tabular-nums">
                          {formatVND(match.pricePerPlayer)}
                        </span>
                      </div>
                      {!canOuterConfirmPair && (
                        isOneOfMatchedOwners ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectMatch(match);
                            }}
                            className="px-3.5 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            Chat chốt sân
                          </button>
                        ) : isGuestOpen && remaining > 0 && user?.uid !== match.ownerId ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectMatch(match);
                            }}
                            className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                          >
                            Tham gia
                          </button>
                        ) : null
                      )}
                    </div>

                    {canOuterConfirmPair && (
                      <div
                        className={`grid gap-2 ${
                          isGuestOpen && remaining > 0 ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isGuestOpen && remaining > 0 && (
                          <button
                            type="button"
                            onClick={() => onSelectMatch(match)}
                            className="px-3 py-2 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer text-center"
                          >
                            Tham gia trận
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectMatch(match)}
                          className="px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Swords className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Ghép trận với đội nhà</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Recent Matches */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex items-end justify-between border-b border-slate-200 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Cập nhật liên tục
            </p>
            <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-1">
              Trận mới đăng gần đây
            </h2>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {displayRecentMatches.map((match) => (
            <div
              key={`recent-${match.id}`}
              onClick={() => onSelectMatch(match)}
              className="bg-white border border-slate-200 hover:border-emerald-700 rounded-xl p-4 flex gap-4 cursor-pointer transition-colors"
            >
              <div className="w-28 h-24 rounded-lg overflow-hidden shrink-0 bg-zinc-900">
                <ResilientImage
                  src={match.pitchImageUrl || HUB_IMAGES.pitchNight}
                  alt={match.title}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex-1 min-w-0 flex flex-col justify-between">
                <div>
                  <div className="text-xs text-slate-500 flex items-center justify-between gap-2">
                    <span className="font-semibold text-emerald-800 truncate">
                      {match.teamName}
                      {match.pairingStatus === 'matched' && match.opponentTeamName
                        ? ` vs ${match.opponentTeamName}`
                        : ' · Đang chờ đội ghép'}
                    </span>
                    <span className="tabular-nums shrink-0">{match.fieldType} · {match.matchDate}</span>
                  </div>
                  <h3 className="text-sm font-bold text-zinc-950 mt-1 line-clamp-1">{match.title}</h3>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-1">{match.area}</p>
                </div>
                <div className="flex items-center justify-between pt-2 text-xs">
                  <span className="font-bold text-zinc-950 tabular-nums">
                    {formatVND(match.pricePerPlayer)} / người
                  </span>
                  <span className="text-emerald-700 font-semibold tabular-nums">
                    Còn {Math.max(0, match.slotsNeeded - match.slotsFilled)} suất
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Recruiting Teams */}
      <section className="bg-slate-50 border-y border-slate-200 py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <div className="flex items-end justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Cộng đồng câu lạc bộ
              </p>
              <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-1">
                Đội bóng đang tuyển người
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('teams')}
              className="text-sm font-semibold text-emerald-800 hover:text-emerald-600 inline-flex items-center gap-1"
            >
              Khám phá đội bóng
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {recruitingTeams.map((team) => (
              <div
                key={team.id}
                onClick={() => onSelectTeam(team)}
                className="bg-white border border-slate-200 hover:border-emerald-700 rounded-xl p-5 space-y-4 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-lg overflow-hidden bg-zinc-900 shrink-0 border border-slate-200">
                    <ResilientImage
                      src={team.logoUrl || HUB_IMAGES.teamCrest}
                      alt={team.name}
                      title={team.shortCode}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-zinc-950 truncate">{team.name}</h3>
                    <p className="text-xs text-slate-500 truncate">{team.area}</p>
                  </div>
                </div>
                <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                  {team.description}
                </p>
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 font-bold text-zinc-950 tabular-nums">
                    <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                    {team.stars.toFixed(1)} ({team.reviewCount})
                  </span>
                  <span className="text-slate-600 tabular-nums">{team.matchesCount} trận đã đá</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. How to Join Guide */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Quy trình 4 bước đơn giản
          </p>
          <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-1">
            Hướng dẫn tham gia trận bóng
          </h2>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {[
            {
              step: '01',
              title: 'Tìm trận đúng trình độ',
              desc: 'Lọc trận theo sân 5, 7 hoặc 11 người, khu vực, ngày giờ và chi phí rõ ràng.',
            },
            {
              step: '02',
              title: 'Gửi yêu cầu tham gia',
              desc: 'Hồ sơ cầu thủ của bạn được gửi trực tiếp tới chủ đội bóng tổ chức trận.',
            },
            {
              step: '03',
              title: 'Chờ chủ đội duyệt thẻ',
              desc: 'Nhận thông báo ngay khi chủ đội lướt chấp nhận vị trí thi đấu của bạn.',
            },
            {
              step: '04',
              title: 'Thanh toán & Ra sân',
              desc: 'Thanh toán minh bạch qua Ví, PayOS VietQR hoặc Sandbox và ra sân đúng giờ.',
            },
          ].map((item) => (
            <div key={item.step} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <span className="text-2xl font-black text-emerald-700 font-mono tabular-nums">
                {item.step}
              </span>
              <h3 className="text-base font-bold text-zinc-950">{item.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 7. Team Owner Benefits + CTA */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-zinc-950 text-white rounded-2xl p-8 sm:p-12 border border-emerald-900/60 grid lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-4">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-400">
              Dành cho đội trưởng & chủ sân
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Tổ chức trận chuyên nghiệp. Thu tiền trước, không lo thiếu người.
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Cầu thủ bấm tham gia sẽ tự động trừ ví và giữ chỗ ngay không cần chủ đội xác nhận thủ công, tự động tách phí nền tảng và đối soát lợi nhuận ròng theo từng trận đấu.
            </p>
            <div className="grid sm:grid-cols-3 gap-4 pt-2">
              <div className="flex items-start gap-2.5">
                <Users className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <span className="text-xs text-slate-200">Tự động nhận cầu thủ &amp; trừ ví giữ chỗ</span>
              </div>
              <div className="flex items-start gap-2.5">
                <TrendingUp className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <span className="text-xs text-slate-200">Theo dõi doanh thu & chi phí sân</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Wallet className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <span className="text-xs text-slate-200">Rút lợi nhuận về tài khoản ngân hàng</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col sm:flex-row lg:flex-col gap-3 lg:items-end">
            <button
              type="button"
              onClick={() => onNavigate('owner')}
              className="px-6 py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl inline-flex items-center justify-center gap-2 transition-colors w-full sm:w-auto lg:w-full"
            >
              <CheckCircle2 className="w-4 h-4" />
              Mở không gian Chủ đội bóng
            </button>
            <button
              type="button"
              onClick={() => onNavigate('wallet')}
              className="px-6 py-3 bg-white/10 hover:bg-white/15 border border-white/20 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors w-full sm:w-auto lg:w-full"
            >
              <Wallet className="w-4 h-4 text-emerald-400" />
              Xem Ví & Nạp tiền PayOS
            </button>
          </div>
        </div>
      </section>

      {/* 8. Official DUGball Football Shop Highlight */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Gian hàng chính thức DUGball
            </p>
            <h2 className="text-2xl font-extrabold text-zinc-950 tracking-tight mt-1">
              Shop bóng đá & Phụ kiện ra sân
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('shop')}
            className="text-sm font-semibold text-emerald-800 hover:text-emerald-600 inline-flex items-center gap-1"
          >
            Mở Shop ngay
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {shopProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-zinc-950">Gian hàng chính thức đang cập nhật sản phẩm mới</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Các sản phẩm do quản trị viên DUGball đăng bán sẽ hiển thị trực tiếp tại đây.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors shrink-0 cursor-pointer"
            >
              Vào Shop
            </button>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {shopProducts.slice(0, 4).map((p) => (
              <div
                key={p.id}
                onClick={() => onNavigate('shop')}
                className="bg-white border border-slate-200 hover:border-emerald-700 rounded-xl overflow-hidden cursor-pointer transition-colors"
              >
                <div className="aspect-[4/3] bg-zinc-900 overflow-hidden">
                  <ResilientImage
                    src={p.imageUrl || HUB_IMAGES.marketBoots}
                    alt={p.title}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-4 space-y-1">
                  <p className="text-[11px] font-semibold text-emerald-700">{p.category}</p>
                  <h3 className="text-sm font-bold text-zinc-950 line-clamp-1">{p.title}</h3>
                  <p className="text-sm font-extrabold text-zinc-950 tabular-nums pt-1">
                    {formatVND(p.price)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
