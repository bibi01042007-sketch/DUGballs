import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bell,
  ChevronDown,
  Flame,
  Gamepad2,
  LogOut,
  Menu,
  Search,
  ShieldAlert,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AdminHubView } from './components/AdminHubView';
import { AuthModal } from './components/AuthModal';
import { CheckoutModal } from './components/CheckoutModal';
import { CombineView } from './components/CombineView';
import { FindMatchesView } from './components/FindMatchesView';
import { FootballRewardView } from './components/FootballRewardView';
import { FootballSocialView } from './components/FootballSocialView';
import { HomePageView } from './components/HomePageView';
import { PhoneRequiredGateModal } from './components/PhoneRequiredGateModal';
import { PlayerCommunityView } from './components/PlayerCommunityView';
import { ShopView } from './components/ShopView';
import { SoccerGameView } from './components/SoccerGameView';
import { TeamOwnerWorkspaceView } from './components/TeamOwnerWorkspaceView';
import { TeamsView } from './components/TeamsView';
import { UrgentMatchesView } from './components/UrgentMatchesView';
import { UserAvatar } from './components/UserAvatar';
import { ProfileView, WalletView } from './components/WalletAndProfileView';
import { getMatchTimingInfo } from './utils/urgentMatch';
import { useFirebase } from './contexts/FirebaseContext';
import {
  HUB_IMAGES,
  SHOWCASE_MATCHES,
  SHOWCASE_TEAMS,
  formatVND,
} from './data/hubAssets';
import { db } from './firebase';
import {
  AdminSettings,
  AppSection,
  CombineRegistration,
  CombineSession,
  CommunityConversation,
  FieldType,
  Friendship,
  HubMatch,
  HubNotification,
  HubTeam,
  MatchApplication,
  MatchLineupSlot,
  PlayerAvailabilityStatus,
  PlayerCombineStats,
  PlayerCommunityProfile,
  PlayerExperienceLabel,
  PlayerInvitation,
  PlayerPositionCode,
  PreferredFoot,
  RecruitmentApplication,
  RecruitmentPost,
  RewardTransaction,
  ShopCategory,
  ShopCondition,
  ShopOrder,
  ShopProduct,
  SkillLevel,
  TeamCancellationRequest,
  TeamReview,
  UserNotificationRecord,
  UserProfile,
  UserRewardWallet,
  WalletTopUpOrder,
  WalletTransaction,
  WithdrawalRequest,
} from './types/football';

function formatTs(ts: unknown): string {
  const d = ts instanceof Timestamp ? ts.toDate() : new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} · ${hh}:${min}`;
}

export function App() {
  const {
    user,
    profile,
    wallet,
    isAdminUser,
    isTeamOwner,
    getIdToken,
    refreshProfileFromServer,
    logout,
  } = useFirebase();

  const [section, setSection] = useState<AppSection>('home');
  const [matchesSubTab, setMatchesSubTab] = useState<'all' | 'social' | 'urgent24h'>('all');
  const [ownerSubTab, setOwnerSubTab] = useState<'team' | 'social'>('team');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [moreMenuOpen]);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');

  const [checkoutState, setCheckoutState] = useState<{
    open: boolean;
    mode: 'match_payment' | 'wallet_topup';
    application: MatchApplication | null;
  }>({
    open: false,
    mode: 'wallet_topup',
    application: null,
  });

  const [toast, setToast] = useState<{ text: string; isError: boolean } | null>(null);

  // Public Firestore State
  const [firestoreMatches, setFirestoreMatches] = useState<HubMatch[]>([]);
  const [firestoreTeams, setFirestoreTeams] = useState<HubTeam[]>([]);
  const [reviews, setReviews] = useState<TeamReview[]>([]);
  const [shopProducts, setShopProducts] = useState<ShopProduct[]>([]);
  const [lineupSlots, setLineupSlots] = useState<MatchLineupSlot[]>([]);
  const [playerCombines, setPlayerCombines] = useState<Record<string, PlayerCombineStats>>({});
  const [myOwnCombine, setMyOwnCombine] = useState<PlayerCombineStats | null>(null);
  const [combineSessions, setCombineSessions] = useState<CombineSession[]>([]);
  const [settings, setSettings] = useState<AdminSettings>({
    platformFeePercent: 5,
    teamCreationFee: 49000,
    sandboxModeEnabled: true,
    refundHoursBeforeMatch: 6,
    refundTier72hPercent: 100,
    refundTier48hPercent: 80,
    refundTier24hPercent: 60,
    refundTier12hPercent: 30,
    refundTierUnder12hPercent: 0,
    replacementRefundPercent: 90,
  });
  const [payosConfigured, setPayosConfigured] = useState(false);

  // User-specific Firestore State
  const [myApplications, setMyApplications] = useState<MatchApplication[]>([]);
  const [ownerApplications, setOwnerApplications] = useState<MatchApplication[]>([]);
  const [myCombineRegistrations, setMyCombineRegistrations] = useState<CombineRegistration[]>([]);
  const [organizerCombineRegistrations, setOrganizerCombineRegistrations] = useState<
    CombineRegistration[]
  >([]);
  const [notifications, setNotifications] = useState<HubNotification[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [walletOrders, setWalletOrders] = useState<WalletTopUpOrder[]>([]);
  const [myWithdrawals, setMyWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [shopOrders, setShopOrders] = useState<ShopOrder[]>([]);
  const [publicUsers, setPublicUsers] = useState<UserProfile[]>([]);
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [myTeamCancelRequests, setMyTeamCancelRequests] = useState<TeamCancellationRequest[]>([]);
  const [myRewardWallet, setMyRewardWallet] = useState<UserRewardWallet | null>(null);
  const [myRewardTransactions, setMyRewardTransactions] = useState<RewardTransaction[]>([]);
  const [rewardLeaderboard, setRewardLeaderboard] = useState<UserRewardWallet[]>([]);
  const [communityProfiles, setCommunityProfiles] = useState<PlayerCommunityProfile[]>([]);
  const [recruitmentPosts, setRecruitmentPosts] = useState<RecruitmentPost[]>([]);
  const [myRecruitmentApps, setMyRecruitmentApps] = useState<RecruitmentApplication[]>([]);
  const [ownerRecruitmentApps, setOwnerRecruitmentApps] = useState<RecruitmentApplication[]>([]);
  const [myInvitations, setMyInvitations] = useState<PlayerInvitation[]>([]);
  const [sentInvitations, setSentInvitations] = useState<PlayerInvitation[]>([]);
  const [conversations, setConversations] = useState<CommunityConversation[]>([]);
  const [userNotifications, setUserNotifications] = useState<UserNotificationRecord[]>([]);

  // Shared Navigation Selection State
  const [matchFilters, setMatchFilters] = useState<{
    query: string;
    area: string;
    fieldType: FieldType | '';
  }>({ query: '', area: '', fieldType: '' });
  const [selectedMatch, setSelectedMatch] = useState<HubMatch | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<HubTeam | null>(null);
  const [pendingGameRoomCode, setPendingGameRoomCode] = useState<string | null>(null);
  const [dismissedGameInviteIds, setDismissedGameInviteIds] = useState<Record<string, boolean>>({});

  // Support direct multiplayer game invite links (?gameRoom=XXXXXX)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawCode = params.get('gameRoom');
      if (!rawCode) return;
      const clean = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!clean) return;
      setPendingGameRoomCode(clean);
      setSection('game');
      params.delete('gameRoom');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore URL parse errors
    }
  }, []);

  const showNotify = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
  }, []);

  const showSocialNotify = useCallback(
    (msg: string, type?: 'success' | 'error' | 'info') => {
      showNotify(msg, type === 'error');
    },
    [showNotify]
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // Config status from backend
  useEffect(() => {
    fetch('/api/wallet/config-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setPayosConfigured(Boolean(d.payosConfigured));
        setSettings((prev) => ({
          ...prev,
          platformFeePercent:
            typeof d.platformFeePercent === 'number'
              ? d.platformFeePercent
              : prev.platformFeePercent,
          teamCreationFee:
            typeof d.teamCreationFee === 'number'
              ? d.teamCreationFee
              : prev.teamCreationFee,
          sandboxModeEnabled:
            typeof d.sandboxModeEnabled === 'boolean'
              ? d.sandboxModeEnabled
              : prev.sandboxModeEnabled,
          refundHoursBeforeMatch:
            typeof d.refundHoursBeforeMatch === 'number'
              ? d.refundHoursBeforeMatch
              : prev.refundHoursBeforeMatch,
          refundTier72hPercent:
            typeof d.refundTier72hPercent === 'number'
              ? d.refundTier72hPercent
              : prev.refundTier72hPercent,
          refundTier48hPercent:
            typeof d.refundTier48hPercent === 'number'
              ? d.refundTier48hPercent
              : prev.refundTier48hPercent,
          refundTier24hPercent:
            typeof d.refundTier24hPercent === 'number'
              ? d.refundTier24hPercent
              : prev.refundTier24hPercent,
          refundTier12hPercent:
            typeof d.refundTier12hPercent === 'number'
              ? d.refundTier12hPercent
              : prev.refundTier12hPercent,
          refundTierUnder12hPercent:
            typeof d.refundTierUnder12hPercent === 'number'
              ? d.refundTierUnder12hPercent
              : prev.refundTierUnder12hPercent,
          replacementRefundPercent:
            typeof d.replacementRefundPercent === 'number'
              ? d.replacementRefundPercent
              : prev.replacementRefundPercent,
        }));
      })
      .catch(() => {
        // Ignore transient config check failure
      });
  }, []);

  // PayOS redirect return sync
  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const orderParam = params.get('walletOrder');
    if (!orderParam) return;
    const orderCode = Number(orderParam);
    if (!Number.isInteger(orderCode) || orderCode <= 0) return;

    window.history.replaceState({}, '', window.location.pathname);
    (async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetch(`/api/wallet/orders/${orderCode}/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { order?: WalletTopUpOrder };
          await refreshProfileFromServer();
          if (data.order?.status === 'PAID') {
            showNotify(`Giao dịch PayOS #${orderCode} đã được xác nhận thành công.`);
          } else {
            showNotify(`Trạng thái đơn #${orderCode}: ${data.order?.status || 'PENDING'}`);
          }
          setSection('wallet');
        }
      } catch {
        // Ignore redirect sync errors
      }
    })();
  }, [user, getIdToken, refreshProfileFromServer, showNotify]);

  // Public Firestore Listeners
  useEffect(() => {
    const unsubMatches = onSnapshot(
      query(collection(db, 'matches'), where('isPublic', '==', true)),
      (snap) => {
        const items: HubMatch[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              title: String(x.title || ''),
              teamId: String(x.teamId || ''),
              teamName: String(x.teamName || ''),
              ownerId: String(x.ownerId || ''),
              ownerName: String(x.ownerName || ''),
              pitchImageUrl: String(x.pitchImageUrl || HUB_IMAGES.pitchTurf),
              pitchAddress: String(x.pitchAddress || ''),
              pitchPhone: x.pitchPhone ? String(x.pitchPhone) : undefined,
              area: String(x.area || ''),
              latitude: typeof x.latitude === 'number' ? x.latitude : undefined,
              longitude: typeof x.longitude === 'number' ? x.longitude : undefined,
              matchDate: String(x.matchDate || ''),
              startTime: String(x.startTime || ''),
              endTime: String(x.endTime || ''),
              fieldType: (x.fieldType as FieldType) || '7v7',
              slotsNeeded: Number(x.slotsNeeded || 5),
              slotsFilled: Number(x.slotsFilled || 0),
              pricePerPlayer: Number(x.pricePerPlayer || 0),
              organizationCost: Number(x.organizationCost || 0),
              skillLevel: (x.skillLevel as HubMatch['skillLevel']) || 'Phong trào',
              ageRange: String(x.ageRange || '18 - 35 tuổi'),
              specialRequirements: x.specialRequirements
                ? String(x.specialRequirements)
                : undefined,
              description: x.description ? String(x.description) : undefined,
              status: (x.status as HubMatch['status']) || 'open',
              allowGuestPlayers:
                typeof x.allowGuestPlayers === 'boolean' ? x.allowGuestPlayers : true,
              pairingStatus: (
                x.pairingStatus === 'matched' && x.opponentTeamId
                  ? 'matched'
                  : 'waiting_opponent'
              ) as HubMatch['pairingStatus'],
              opponentTeamId: x.opponentTeamId ? String(x.opponentTeamId) : undefined,
              opponentTeamName: x.opponentTeamName ? String(x.opponentTeamName) : undefined,
              opponentOwnerId: x.opponentOwnerId ? String(x.opponentOwnerId) : undefined,
              opponentOwnerName: x.opponentOwnerName ? String(x.opponentOwnerName) : undefined,
              matchedAt: x.matchedAt instanceof Timestamp ? x.matchedAt.toDate().toISOString() : null,
              pitchBookingStatus: (
                x.pitchBookingStatus === 'booked'
                  ? 'booked'
                  : 'pending_booking'
              ) as HubMatch['pitchBookingStatus'],
              pitchBookingNote: x.pitchBookingNote ? String(x.pitchBookingNote) : undefined,
              pitchBookedAt:
                x.pitchBookedAt instanceof Timestamp ? x.pitchBookedAt.toDate().toISOString() : null,
              urgent24h: Boolean(x.urgent24h),
              urgentActivatedAt:
                x.urgentActivatedAt instanceof Timestamp
                  ? x.urgentActivatedAt.toDate().toISOString()
                  : null,
              urgentNote: x.urgentNote ? String(x.urgentNote) : undefined,
              urgentAlert6hSent: Boolean(x.urgentAlert6hSent),
              urgentAlert2hSent: Boolean(x.urgentAlert2hSent),
              isPublic: Boolean(x.isPublic),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setFirestoreMatches(items);
      },
      () => {
        // Fallback smoothly if rules or offline
      }
    );

    const unsubTeams = onSnapshot(
      query(collection(db, 'teams'), where('isPublic', '==', true)),
      (snap) => {
        const items: HubTeam[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              name: String(x.name || ''),
              shortCode: String(x.shortCode || 'FC'),
              logoUrl: String(x.logoUrl || HUB_IMAGES.teamCrest),
              description: String(x.description || ''),
              area: String(x.area || ''),
              ownerId: String(x.ownerId || ''),
              ownerName: String(x.ownerName || ''),
              stars: Number(x.stars || 5),
              reviewCount: Number(x.reviewCount || 0),
              matchesCount: Number(x.matchesCount || 0),
              joinFee: typeof x.joinFee === 'number' ? x.joinFee : 100000,
              memberCount: typeof x.memberCount === 'number' ? x.memberCount : 1,
              status: (x.status as HubTeam['status']) || 'active',
              cancelReason: x.cancelReason ? String(x.cancelReason) : undefined,
              isPublic: Boolean(x.isPublic),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
            };
          })
          .filter((t) => t.status !== 'cancelled')
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setFirestoreTeams(items);
      },
      () => {}
    );

    const unsubReviews = onSnapshot(
      query(collection(db, 'reviews'), where('isPublic', '==', true)),
      (snap) => {
        const items: TeamReview[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              teamId: String(x.teamId || ''),
              teamName: String(x.teamName || ''),
              matchId: x.matchId ? String(x.matchId) : undefined,
              authorUid: String(x.authorUid || ''),
              authorName: String(x.authorName || ''),
              rating: Number(x.rating || 5),
              comment: String(x.comment || ''),
              createdAtFormatted: formatTs(x.createdAt),
            };
          })
          .reverse();
        setReviews(items);
      },
      () => {}
    );

    const unsubSettings = onSnapshot(
      doc(db, 'admin_settings', 'platform'),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        setSettings({
          platformFeePercent: Number(d.platformFeePercent ?? 5),
          teamCreationFee: Number(d.teamCreationFee ?? 49000),
          sandboxModeEnabled: Boolean(d.sandboxModeEnabled ?? true),
          refundHoursBeforeMatch: Number(d.refundHoursBeforeMatch ?? 6),
          refundTier72hPercent: Number(d.refundTier72hPercent ?? 100),
          refundTier48hPercent: Number(d.refundTier48hPercent ?? 80),
          refundTier24hPercent: Number(d.refundTier24hPercent ?? 60),
          refundTier12hPercent: Number(d.refundTier12hPercent ?? 30),
          refundTierUnder12hPercent: Number(d.refundTierUnder12hPercent ?? 0),
          replacementRefundPercent: Number(d.replacementRefundPercent ?? 90),
        });
      },
      () => {}
    );

    const unsubShopProducts = onSnapshot(
      query(collection(db, 'shop_products'), where('isPublic', '==', true)),
      (snap) => {
        const items: ShopProduct[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              title: String(x.title || ''),
              category: (x.category as ShopCategory) || 'Giày đá bóng',
              condition: (x.condition as ShopCondition) || 'Mới 100%',
              price: Number(x.price || 0),
              stock: Number(x.stock || 0),
              imageUrl: String(x.imageUrl || HUB_IMAGES.marketBoots),
              description: String(x.description || ''),
              area: String(x.area || ''),
              sellerUid: String(x.sellerUid || ''),
              sellerName: String(x.sellerName || 'Người bán'),
              soldCount: Number(x.soldCount || 0),
              isPublic: Boolean(x.isPublic),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setShopProducts(items);
      },
      () => {}
    );

    const unsubLineups = onSnapshot(
      query(collection(db, 'match_lineup_slots'), where('isPublic', '==', true)),
      (snap) => {
        const items: MatchLineupSlot[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id,
            matchId: String(x.matchId || ''),
            ownerId: String(x.ownerId || ''),
            formation: (x.formation as FieldType) || '7v7',
            formationName: x.formationName ? String(x.formationName) : undefined,
            teamSide: x.teamSide === 'red' ? 'red' : 'blue',
            roleLabel: String(x.roleLabel || 'CM'),
            x: Number(x.x ?? 50),
            y: Number(x.y ?? 50),
            playerUid: x.playerUid ? String(x.playerUid) : undefined,
            playerName: String(x.playerName || 'Cầu thủ'),
            playerAvatarUrl: x.playerAvatarUrl ? String(x.playerAvatarUrl) : undefined,
            jerseyNumber: Number(x.jerseyNumber || 10),
            confirmed: Boolean(x.confirmed),
            isPublic: Boolean(x.isPublic),
          };
        });
        setLineupSlots(items);
      },
      () => {}
    );

    const unsubCombines = onSnapshot(
      query(collection(db, 'player_combines'), where('isPublic', '==', true)),
      (snap) => {
        const map: Record<string, PlayerCombineStats> = {};
        for (const d of snap.docs) {
          const x = d.data();
          const uid = String(x.uid || d.id);
          map[uid] = {
            uid,
            overall: Number(x.overall || 70),
            pace: Number(x.pace || 70),
            shooting: Number(x.shooting || 70),
            passing: Number(x.passing || 70),
            dribbling: Number(x.dribbling || 70),
            defending: Number(x.defending || 70),
            physical: Number(x.physical || 70),
            sprint40mSec: typeof x.sprint40mSec === 'number' ? x.sprint40mSec : undefined,
            staminaBeepLevel: typeof x.staminaBeepLevel === 'number' ? x.staminaBeepLevel : undefined,
            measuredByUid: String(x.measuredByUid || ''),
            measuredByName: String(x.measuredByName || 'Người đo'),
            isPublic: Boolean(x.isPublic),
            updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
          };
        }
        setPlayerCombines(map);
      },
      () => {}
    );

    const unsubCombineSessions = onSnapshot(
      query(collection(db, 'combine_sessions'), where('isPublic', '==', true)),
      (snap) => {
        const list: CombineSession[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              title: String(x.title || ''),
              pitchName: String(x.pitchName || ''),
              pitchAddress: String(x.pitchAddress || ''),
              area: String(x.area || ''),
              sessionDate: String(x.sessionDate || ''),
              startTime: String(x.startTime || ''),
              endTime: String(x.endTime || ''),
              organizerUid: String(x.organizerUid || ''),
              organizerName: String(x.organizerName || ''),
              maxParticipants: Number(x.maxParticipants || 20),
              registeredCount: Number(x.registeredCount || 0),
              feeAmount: Number(x.feeAmount || 0),
              description: x.description ? String(x.description) : undefined,
              status: (x.status as CombineSession['status']) || 'open',
              isPublic: Boolean(x.isPublic),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setCombineSessions(list);
      },
      () => {}
    );

    const unsubRewardLeaderboard = onSnapshot(
      query(collection(db, 'user_reward_wallets'), where('isPublic', '==', true)),
      (snap) => {
        const items: UserRewardWallet[] = snap.docs
          .map((d) => {
            const x = d.data();
            const availVnd = Math.max(0, Math.round(Number(x.availableVnd || 0)));
            const earnedVnd = Math.max(0, Math.round(Number(x.totalEarnedVnd || 0)));
            const spentVnd = Math.max(0, Math.round(Number(x.totalSpentVnd || 0)));
            return {
              uid: d.id,
              displayName: String(x.displayName || 'Cầu thủ'),
              avatarUrl: x.avatarUrl ? String(x.avatarUrl) : undefined,
              preferredPosition: x.preferredPosition ? String(x.preferredPosition) : undefined,
              district: x.district ? String(x.district) : undefined,
              availableVnd: availVnd,
              availablePoints: Math.round(availVnd) / 1000,
              totalEarnedVnd: earnedVnd,
              totalPointsEarned: Math.round(earnedVnd) / 1000,
              totalSpentVnd: spentVnd,
              completedMatchesCount: Math.max(0, Math.round(Number(x.completedMatchesCount || 0))),
              isPublic: Boolean(x.isPublic),
              updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
            };
          })
          .filter((item) => item.completedMatchesCount > 0 || item.totalEarnedVnd > 0)
          .sort((a, b) => {
            if (b.completedMatchesCount !== a.completedMatchesCount) {
              return b.completedMatchesCount - a.completedMatchesCount;
            }
            return b.totalEarnedVnd - a.totalEarnedVnd;
          });
        setRewardLeaderboard(items);
      },
      () => {}
    );

    const unsubCommunityProfiles = onSnapshot(
      query(collection(db, 'player_profiles'), where('isPublic', '==', true)),
      (snap) => {
        const items: PlayerCommunityProfile[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            uid: d.id,
            displayName: String(x.displayName || 'Cầu thủ'),
            avatarUrl: String(x.avatarUrl || ''),
            age: typeof x.age === 'number' ? x.age : undefined,
            birthDate: x.birthDate ? String(x.birthDate) : undefined,
            district: String(x.district || 'Quận 1, TP.HCM'),
            heightCm: typeof x.heightCm === 'number' ? x.heightCm : undefined,
            primaryPosition: (x.primaryPosition as PlayerPositionCode) || 'CM',
            secondaryPositions: Array.isArray(x.secondaryPositions)
              ? (x.secondaryPositions.map(String) as PlayerPositionCode[])
              : [],
            preferredFoot: (x.preferredFoot as PreferredFoot) || 'Phải',
            skillLevel: (x.skillLevel as SkillLevel) || 'Phong trào',
            experienceYears: typeof x.experienceYears === 'number' ? x.experienceYears : undefined,
            experienceLabel: (x.experienceLabel as PlayerExperienceLabel) || '1 - 3 năm',
            preferredFieldTypes: Array.isArray(x.preferredFieldTypes)
              ? (x.preferredFieldTypes.map(String) as FieldType[])
              : ['7v7'],
            usualPitch: x.usualPitch ? String(x.usualPitch) : undefined,
            availableTimes: Array.isArray(x.availableTimes) ? x.availableTimes.map(String) : [],
            currentTeamId: x.currentTeamId ? String(x.currentTeamId) : undefined,
            currentTeamName: x.currentTeamName ? String(x.currentTeamName) : undefined,
            status: (x.status as PlayerAvailabilityStatus) || 'looking_for_team',
            messagePrivacy: x.messagePrivacy === 'everyone' ? 'everyone' : 'friends_only',
            bio: x.bio ? String(x.bio) : undefined,
            latitude: typeof x.latitude === 'number' ? x.latitude : undefined,
            longitude: typeof x.longitude === 'number' ? x.longitude : undefined,
            isPublic: Boolean(x.isPublic),
            createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
            updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
          };
        });
        setCommunityProfiles(items);
      },
      () => {}
    );

    const unsubRecruitmentPosts = onSnapshot(
      query(collection(db, 'recruitment_posts'), where('isPublic', '==', true)),
      (snap) => {
        const items: RecruitmentPost[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              teamId: String(x.teamId || ''),
              teamName: String(x.teamName || 'Đội bóng'),
              teamLogoUrl: String(x.teamLogoUrl || HUB_IMAGES.teamCrest),
              ownerId: String(x.ownerId || ''),
              authorUid: String(x.authorUid || ''),
              authorName: String(x.authorName || 'Chủ đội'),
              title: String(x.title || ''),
              positionsNeeded: (Array.isArray(x.positionsNeeded)
                ? x.positionsNeeded.map(String)
                : ['CM']) as PlayerPositionCode[],
              quantityNeeded: Math.max(1, Number(x.quantityNeeded || 1)),
              quantityFilled: Math.max(0, Number(x.quantityFilled || 0)),
              fieldType: (x.fieldType as FieldType) || '7v7',
              skillLevel: (x.skillLevel as SkillLevel) || 'Phong trào',
              area: String(x.area || ''),
              scheduleText: String(x.scheduleText || ''),
              memberFee: Math.max(0, Number(x.memberFee || 0)),
              description: String(x.description || ''),
              status: (x.status === 'closed' ? 'closed' : 'open') as RecruitmentPost['status'],
              isPublic: Boolean(x.isPublic),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatTs(x.createdAt),
              updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setRecruitmentPosts(items);
      },
      () => {}
    );

    return () => {
      unsubMatches();
      unsubTeams();
      unsubReviews();
      unsubSettings();
      unsubShopProducts();
      unsubLineups();
      unsubCombines();
      unsubCombineSessions();
      unsubRewardLeaderboard();
      unsubCommunityProfiles();
      unsubRecruitmentPosts();
    };
  }, []);

  // User-scoped Firestore Listeners
  useEffect(() => {
    if (!user) {
      setMyApplications([]);
      setOwnerApplications([]);
      setMyCombineRegistrations([]);
      setOrganizerCombineRegistrations([]);
      setNotifications([]);
      setWalletTransactions([]);
      setWalletOrders([]);
      setMyWithdrawals([]);
      setShopOrders([]);
      setPublicUsers([]);
      setFriendships([]);
      setMyTeamCancelRequests([]);
      setMyRewardWallet(null);
      setMyRewardTransactions([]);
      setMyRecruitmentApps([]);
      setOwnerRecruitmentApps([]);
      setMyInvitations([]);
      setSentInvitations([]);
      setConversations([]);
      setUserNotifications([]);
      return;
    }

    const mapApp = (d: { id: string; data: () => Record<string, unknown> }): MatchApplication => {
      const x = d.data();
      return {
        id: d.id,
        matchId: String(x.matchId || ''),
        matchTitle: String(x.matchTitle || ''),
        teamId: String(x.teamId || ''),
        teamName: String(x.teamName || ''),
        ownerId: String(x.ownerId || ''),
        playerUid: String(x.playerUid || ''),
        playerName: String(x.playerName || ''),
        playerAvatarUrl: String(x.playerAvatarUrl || HUB_IMAGES.playerStriker),
        playerAge: Number(x.playerAge || 24),
        playerPosition: String(x.playerPosition || ''),
        playerSkillLevel: String(x.playerSkillLevel || 'Phong trào'),
        playerMatchesPlayed: Number(x.playerMatchesPlayed || 0),
        note: x.note ? String(x.note) : undefined,
        status: (x.status as MatchApplication['status']) || 'pending',
        paymentStatus: (x.paymentStatus as MatchApplication['paymentStatus']) || 'unpaid',
        ticketPrice: Number(x.ticketPrice || 0),
        platformFeeRate: typeof x.platformFeeRate === 'number' ? x.platformFeeRate : undefined,
        platformFeeAmount: typeof x.platformFeeAmount === 'number' ? x.platformFeeAmount : undefined,
        totalPayable: typeof x.totalPayable === 'number' ? x.totalPayable : undefined,
        ownerShareAmount: typeof x.ownerShareAmount === 'number' ? x.ownerShareAmount : undefined,
        appliedAt: x.appliedAt instanceof Timestamp ? x.appliedAt.toDate().toISOString() : '',
        appliedAtFormatted: formatTs(x.appliedAt),
        refundStatus: x.refundStatus
          ? (String(x.refundStatus) as MatchApplication['refundStatus'])
          : undefined,
        refundPercent: typeof x.refundPercent === 'number' ? x.refundPercent : undefined,
        refundAmount: typeof x.refundAmount === 'number' ? x.refundAmount : undefined,
        initialRefundAmount:
          typeof x.initialRefundAmount === 'number' ? x.initialRefundAmount : undefined,
        replacementRefundAmount:
          typeof x.replacementRefundAmount === 'number' ? x.replacementRefundAmount : undefined,
        cancellationFeeAmount:
          typeof x.cancellationFeeAmount === 'number' ? x.cancellationFeeAmount : undefined,
        ownerRetainedFeeAmount:
          typeof x.ownerRetainedFeeAmount === 'number' ? x.ownerRetainedFeeAmount : undefined,
        hoursBeforeMatchAtWithdraw:
          typeof x.hoursBeforeMatchAtWithdraw === 'number'
            ? x.hoursBeforeMatchAtWithdraw
            : undefined,
        withdrawReason: x.withdrawReason ? String(x.withdrawReason) : undefined,
        withdrawnAt:
          x.withdrawnAt instanceof Timestamp ? x.withdrawnAt.toDate().toISOString() : undefined,
        withdrawnAtFormatted: x.withdrawnAt ? formatTs(x.withdrawnAt) : undefined,
        replacementStatus: x.replacementStatus
          ? (String(x.replacementStatus) as MatchApplication['replacementStatus'])
          : undefined,
        replacedByApplicationId: x.replacedByApplicationId
          ? String(x.replacedByApplicationId)
          : undefined,
        replacedByPlayerUid: x.replacedByPlayerUid ? String(x.replacedByPlayerUid) : undefined,
        replacedByPlayerName: x.replacedByPlayerName ? String(x.replacedByPlayerName) : undefined,
        replacedAt:
          x.replacedAt instanceof Timestamp ? x.replacedAt.toDate().toISOString() : undefined,
        replacedAtFormatted: x.replacedAt ? formatTs(x.replacedAt) : undefined,
        replacesApplicationId: x.replacesApplicationId
          ? String(x.replacesApplicationId)
          : undefined,
        replacedPlayerName: x.replacedPlayerName ? String(x.replacedPlayerName) : undefined,
      };
    };

    const unsubMyApps = onSnapshot(
      query(collection(db, 'match_applications'), where('playerUid', '==', user.uid)),
      (snap) => {
        setMyApplications(
          snap.docs
            .map((d) => mapApp(d))
            .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
        );
      },
      () => {}
    );

    const unsubOwnerApps = onSnapshot(
      query(collection(db, 'match_applications'), where('ownerId', '==', user.uid)),
      (snap) => {
        setOwnerApplications(
          snap.docs
            .map((d) => mapApp(d))
            .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
        );
      },
      () => {}
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('recipientUid', '==', user.uid)),
      (snap) => {
        const items: HubNotification[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              recipientUid: String(x.recipientUid || ''),
              title: String(x.title || ''),
              message: String(x.message || ''),
              type: (x.type as HubNotification['type']) || 'system',
              matchId: x.matchId ? String(x.matchId) : undefined,
              roomCode: x.roomCode ? String(x.roomCode) : undefined,
              hostName: x.hostName ? String(x.hostName) : undefined,
              gameMode: x.gameMode ? String(x.gameMode) : undefined,
              read: Boolean(x.read),
              createdAtFormatted: formatTs(x.createdAt),
              _iso: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
            };
          })
          .sort((a, b) => b._iso.localeCompare(a._iso))
          .map(({ _iso: _unused, ...rest }) => rest);
        setNotifications(items);
      },
      () => {}
    );

    const unsubTx = onSnapshot(
      query(collection(db, 'wallet_transactions'), where('uid', '==', user.uid)),
      (snap) => {
        const items: WalletTransaction[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              uid: String(x.uid || ''),
              type: (x.type as WalletTransaction['type']) || 'topup',
              title: String(x.title || ''),
              amount: Number(x.amount || 0),
              timestamp: formatTs(x.createdAt),
              status: (x.status as WalletTransaction['status']) || 'completed',
              matchId: x.matchId ? String(x.matchId) : undefined,
              orderCode: x.orderCode ? String(x.orderCode) : undefined,
              isSandbox: Boolean(x.isSandbox),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setWalletTransactions(items);
      },
      () => {}
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'wallet_orders'), where('uid', '==', user.uid)),
      (snap) => {
        const items: WalletTopUpOrder[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              orderCode: Number(x.orderCode || d.id),
              uid: String(x.uid || ''),
              amount: Number(x.amount || 0),
              description: String(x.description || ''),
              status: (x.status as WalletTopUpOrder['status']) || 'PENDING',
              checkoutUrl: x.checkoutUrl ? String(x.checkoutUrl) : undefined,
              expiredAt: Number(x.expiredAt || 0),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatTs(x.createdAt),
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setWalletOrders(items);
      },
      () => {}
    );

    let buyerOrderList: ShopOrder[] = [];
    let sellerOrderList: ShopOrder[] = [];
    const syncMergedShopOrders = () => {
      const merged = new Map<string, ShopOrder>();
      for (const o of [...buyerOrderList, ...sellerOrderList]) {
        merged.set(o.id, o);
      }
      setShopOrders(
        Array.from(merged.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || '')
        )
      );
    };

    const mapShopOrder = (d: { id: string; data: () => Record<string, unknown> }): ShopOrder => {
      const x = d.data();
      return {
        id: d.id,
        orderCode: String(x.orderCode || d.id),
        buyerUid: String(x.buyerUid || ''),
        buyerName: String(x.buyerName || 'Cầu thủ'),
        buyerPhone: String(x.buyerPhone || ''),
        shippingAddress: String(x.shippingAddress || ''),
        productId: String(x.productId || ''),
        productTitle: String(x.productTitle || ''),
        sellerUid: String(x.sellerUid || ''),
        sellerName: String(x.sellerName || ''),
        quantity: Number(x.quantity || 1),
        unitPrice: Number(x.unitPrice || 0),
        totalAmount: Number(x.totalAmount || 0),
        platformFeeAmount: Number(x.platformFeeAmount || 0),
        netSellerAmount: Number(x.netSellerAmount || 0),
        status: (x.status as ShopOrder['status']) || 'paid',
        createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
        createdAtFormatted: formatTs(x.createdAt),
      };
    };

    const unsubBuyerOrders = onSnapshot(
      query(collection(db, 'shop_orders'), where('buyerUid', '==', user.uid)),
      (snap) => {
        buyerOrderList = snap.docs.map((d) => mapShopOrder(d));
        syncMergedShopOrders();
      },
      () => {}
    );

    const unsubSellerOrders = onSnapshot(
      query(collection(db, 'shop_orders'), where('sellerUid', '==', user.uid)),
      (snap) => {
        sellerOrderList = snap.docs.map((d) => mapShopOrder(d));
        syncMergedShopOrders();
      },
      () => {}
    );

    const unsubPublicUsers = onSnapshot(
      query(collection(db, 'users'), where('isPublic', '==', true)),
      (snap) => {
        const list: UserProfile[] = snap.docs.map((d) => {
          const x = d.data();
          return {
            uid: String(x.uid || d.id),
            displayName: String(x.displayName || 'Cầu thủ'),
            avatarUrl: typeof x.avatarUrl === 'string' ? x.avatarUrl : '',
            role: (x.role as UserProfile['role']) || 'PLAYER',
            ownerStatus: (x.ownerStatus as UserProfile['ownerStatus']) || 'none',
            age: Number(x.age || 24),
            preferredPosition: String(x.preferredPosition || 'Tiền vệ'),
            skillLevel: (x.skillLevel as SkillLevel) || 'Phong trào',
            district: String(x.district || 'Quận 1, TP.HCM'),
            matchesPlayed: Number(x.matchesPlayed || 0),
            isBanned: Boolean(x.isBanned),
            walletBalance: Number(x.walletBalance || 0),
          };
        });
        setPublicUsers(list);
      },
      () => {}
    );

    const mapCombineReg = (d: {
      id: string;
      data: () => Record<string, unknown>;
    }): CombineRegistration => {
      const x = d.data();
      return {
        id: d.id,
        sessionId: String(x.sessionId || ''),
        sessionTitle: String(x.sessionTitle || ''),
        sessionDate: String(x.sessionDate || ''),
        pitchName: String(x.pitchName || ''),
        organizerUid: String(x.organizerUid || ''),
        playerUid: String(x.playerUid || ''),
        playerName: String(x.playerName || 'Cầu thủ'),
        playerAvatarUrl: x.playerAvatarUrl ? String(x.playerAvatarUrl) : undefined,
        preferredPosition: String(x.preferredPosition || 'CM'),
        jerseyNumber: Number(x.jerseyNumber || 10),
        note: x.note ? String(x.note) : undefined,
        status: (x.status as CombineRegistration['status']) || 'registered',
        createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
        createdAtFormatted: formatTs(x.createdAt),
      };
    };

    const unsubMyCombineRegs = onSnapshot(
      query(collection(db, 'combine_registrations'), where('playerUid', '==', user.uid)),
      (snap) => {
        setMyCombineRegistrations(
          snap.docs
            .map((d) => mapCombineReg(d))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      () => {}
    );

    const unsubOrgCombineRegs = onSnapshot(
      query(collection(db, 'combine_registrations'), where('organizerUid', '==', user.uid)),
      (snap) => {
        setOrganizerCombineRegistrations(
          snap.docs
            .map((d) => mapCombineReg(d))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      () => {}
    );

    const unsubTeamCancelReqs = onSnapshot(
      query(collection(db, 'team_cancellation_requests'), where('ownerId', '==', user.uid)),
      (snap) => {
        const items: TeamCancellationRequest[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              teamId: String(x.teamId || ''),
              teamName: String(x.teamName || ''),
              shortCode: String(x.shortCode || 'FC'),
              ownerId: String(x.ownerId || ''),
              ownerName: String(x.ownerName || ''),
              reason: String(x.reason || ''),
              noRefundAcknowledged: Boolean(x.noRefundAcknowledged),
              status: (x.status as TeamCancellationRequest['status']) || 'pending',
              adminUid: x.adminUid ? String(x.adminUid) : undefined,
              adminEmail: x.adminEmail ? String(x.adminEmail) : undefined,
              adminNote: x.adminNote ? String(x.adminNote) : undefined,
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatTs(x.createdAt),
              reviewedAt: x.reviewedAt instanceof Timestamp ? x.reviewedAt.toDate().toISOString() : null,
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setMyTeamCancelRequests(items);
      },
      () => {}
    );

    const unsubWithdrawals = onSnapshot(
      query(collection(db, 'withdrawals'), where('ownerUid', '==', user.uid)),
      (snap) => {
        const items: WithdrawalRequest[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              ownerUid: String(x.ownerUid || ''),
              ownerName: String(x.ownerName || 'Thành viên'),
              amount: Number(x.amount || 0),
              bankName: String(x.bankName || ''),
              bankAccountNumber: String(x.bankAccountNumber || ''),
              accountHolderName: String(x.accountHolderName || ''),
              status: (x.status as WithdrawalRequest['status']) || 'pending',
              adminNote: x.adminNote ? String(x.adminNote) : undefined,
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatTs(x.createdAt),
              processedAt: x.processedAt instanceof Timestamp ? x.processedAt.toDate().toISOString() : null,
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setMyWithdrawals(items);
      },
      () => {}
    );

    const unsubFriendships = onSnapshot(
      query(collection(db, 'friendships'), where('userIds', 'array-contains', user.uid)),
      (snap) => {
        const items: Friendship[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              userIds: Array.isArray(x.userIds) ? x.userIds.map(String) : [],
              requesterUid: String(x.requesterUid || ''),
              requesterName: String(x.requesterName || 'Cầu thủ'),
              requesterAvatarUrl: x.requesterAvatarUrl ? String(x.requesterAvatarUrl) : undefined,
              requesterPosition: x.requesterPosition ? String(x.requesterPosition) : undefined,
              recipientUid: String(x.recipientUid || ''),
              recipientName: String(x.recipientName || 'Cầu thủ'),
              recipientAvatarUrl: x.recipientAvatarUrl ? String(x.recipientAvatarUrl) : undefined,
              recipientPosition: x.recipientPosition ? String(x.recipientPosition) : undefined,
              status: (x.status as Friendship['status']) || 'pending',
              blockedByUid: x.blockedByUid ? String(x.blockedByUid) : undefined,
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : '',
            };
          })
          .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        setFriendships(items);
      },
      () => {}
    );

    const unsubMyRewardWallet = onSnapshot(
      doc(db, 'user_reward_wallets', user.uid),
      (snap) => {
        if (!snap.exists()) {
          setMyRewardWallet(null);
          return;
        }
        const x = snap.data();
        const availVnd = Math.max(0, Math.round(Number(x.availableVnd || 0)));
        const earnedVnd = Math.max(0, Math.round(Number(x.totalEarnedVnd || 0)));
        const spentVnd = Math.max(0, Math.round(Number(x.totalSpentVnd || 0)));
        setMyRewardWallet({
          uid: snap.id,
          displayName: String(x.displayName || 'Cầu thủ'),
          avatarUrl: x.avatarUrl ? String(x.avatarUrl) : undefined,
          preferredPosition: x.preferredPosition ? String(x.preferredPosition) : undefined,
          district: x.district ? String(x.district) : undefined,
          availableVnd: availVnd,
          availablePoints: Math.round(availVnd) / 1000,
          totalEarnedVnd: earnedVnd,
          totalPointsEarned: Math.round(earnedVnd) / 1000,
          totalSpentVnd: spentVnd,
          completedMatchesCount: Math.max(0, Math.round(Number(x.completedMatchesCount || 0))),
          isPublic: Boolean(x.isPublic),
          updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
        });
      },
      () => {}
    );

    const unsubMyRewardTx = onSnapshot(
      query(collection(db, 'reward_transactions'), where('uid', '==', user.uid)),
      (snap) => {
        const items: RewardTransaction[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              uid: String(x.uid || ''),
              displayName: x.displayName ? String(x.displayName) : undefined,
              type: (x.type as RewardTransaction['type']) || 'match_earn',
              pointsDelta: Number(x.pointsDelta || 0),
              vndDelta: Number(x.vndDelta || 0),
              balancePointsBefore: Number(x.balancePointsBefore || 0),
              balancePointsAfter: Number(x.balancePointsAfter || 0),
              balanceVndBefore: Number(x.balanceVndBefore || 0),
              balanceVndAfter: Number(x.balanceVndAfter || 0),
              matchId: x.matchId ? String(x.matchId) : undefined,
              matchTitle: x.matchTitle ? String(x.matchTitle) : undefined,
              applicationId: x.applicationId ? String(x.applicationId) : undefined,
              reason: x.reason ? String(x.reason) : undefined,
              adminUid: x.adminUid ? String(x.adminUid) : undefined,
              adminEmail: x.adminEmail ? String(x.adminEmail) : undefined,
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatTs(x.createdAt),
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setMyRewardTransactions(items);
      },
      () => {}
    );

    const mapRecruitApp = (d: {
      id: string;
      data: () => Record<string, unknown>;
    }): RecruitmentApplication => {
      const x = d.data();
      return {
        id: d.id,
        postId: String(x.postId || ''),
        postTitle: String(x.postTitle || ''),
        teamId: String(x.teamId || ''),
        teamName: String(x.teamName || ''),
        ownerId: String(x.ownerId || ''),
        playerUid: String(x.playerUid || ''),
        playerName: String(x.playerName || 'Cầu thủ'),
        playerAvatarUrl: x.playerAvatarUrl ? String(x.playerAvatarUrl) : undefined,
        playerPosition: x.playerPosition ? String(x.playerPosition) : undefined,
        playerSkillLevel: x.playerSkillLevel ? String(x.playerSkillLevel) : undefined,
        playerDistrict: x.playerDistrict ? String(x.playerDistrict) : undefined,
        appliedPosition: x.appliedPosition ? String(x.appliedPosition) : undefined,
        note: x.note ? String(x.note) : undefined,
        status: (x.status as RecruitmentApplication['status']) || 'pending',
        reviewedByUid: x.reviewedByUid ? String(x.reviewedByUid) : undefined,
        createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
        createdAtFormatted: formatTs(x.createdAt),
        updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
      };
    };

    const unsubMyRecruitApps = onSnapshot(
      query(collection(db, 'recruitment_applications'), where('playerUid', '==', user.uid)),
      (snap) => {
        setMyRecruitmentApps(
          snap.docs
            .map(mapRecruitApp)
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      () => {}
    );

    const unsubOwnerRecruitApps = onSnapshot(
      query(collection(db, 'recruitment_applications'), where('ownerId', '==', user.uid)),
      (snap) => {
        setOwnerRecruitmentApps(
          snap.docs
            .map(mapRecruitApp)
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      () => {}
    );

    const mapInvite = (d: {
      id: string;
      data: () => Record<string, unknown>;
    }): PlayerInvitation => {
      const x = d.data();
      return {
        id: d.id,
        teamId: String(x.teamId || ''),
        teamName: String(x.teamName || ''),
        teamLogoUrl: x.teamLogoUrl ? String(x.teamLogoUrl) : undefined,
        ownerId: String(x.ownerId || ''),
        inviterUid: String(x.inviterUid || ''),
        inviterName: String(x.inviterName || 'Chủ đội'),
        playerUid: String(x.playerUid || ''),
        playerName: String(x.playerName || 'Cầu thủ'),
        positionOffered: x.positionOffered ? String(x.positionOffered) : undefined,
        message: x.message ? String(x.message) : undefined,
        status: (x.status as PlayerInvitation['status']) || 'pending',
        createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
        createdAtFormatted: formatTs(x.createdAt),
        updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
      };
    };

    const unsubMyInvites = onSnapshot(
      query(collection(db, 'player_invitations'), where('playerUid', '==', user.uid)),
      (snap) => {
        setMyInvitations(
          snap.docs
            .map(mapInvite)
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      () => {}
    );

    const unsubSentInvites = onSnapshot(
      query(collection(db, 'player_invitations'), where('inviterUid', '==', user.uid)),
      (snap) => {
        setSentInvitations(
          snap.docs
            .map(mapInvite)
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      () => {}
    );

    const unsubConversations = onSnapshot(
      query(collection(db, 'conversations'), where('participants', 'array-contains', user.uid)),
      (snap) => {
        const items: CommunityConversation[] = snap.docs
          .map((d) => {
            const x = d.data();
            const iso =
              x.lastMessageAt instanceof Timestamp
                ? x.lastMessageAt.toDate().toISOString()
                : x.updatedAt instanceof Timestamp
                ? x.updatedAt.toDate().toISOString()
                : '';
            return {
              id: d.id,
              participants: Array.isArray(x.participants) ? x.participants.map(String) : [],
              participantNames:
                x.participantNames && typeof x.participantNames === 'object'
                  ? (x.participantNames as Record<string, string>)
                  : {},
              participantAvatars:
                x.participantAvatars && typeof x.participantAvatars === 'object'
                  ? (x.participantAvatars as Record<string, string>)
                  : {},
              lastMessage: String(x.lastMessage || ''),
              lastSenderUid: String(x.lastSenderUid || ''),
              lastMessageAt: iso,
              lastMessageAtFormatted: formatTs(x.lastMessageAt || x.updatedAt),
              updatedAt: iso,
            };
          })
          .sort((a, b) => (b.lastMessageAt || '').localeCompare(a.lastMessageAt || ''));
        setConversations(items);
      },
      () => {}
    );

    const unsubUserNotifs = onSnapshot(
      query(collection(db, 'user_notifications'), where('recipientUid', '==', user.uid)),
      (snap) => {
        const items: UserNotificationRecord[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              recipientUid: String(x.recipientUid || ''),
              title: String(x.title || ''),
              message: String(x.message || ''),
              category: (x.category as UserNotificationRecord['category']) || 'system',
              refId: x.refId ? String(x.refId) : undefined,
              read: Boolean(x.read),
              createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : '',
              createdAtFormatted: formatTs(x.createdAt),
            };
          })
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setUserNotifications(items);
      },
      () => {}
    );

    const unsubMyCombine = onSnapshot(
      doc(db, 'player_combines', user.uid),
      (snap) => {
        if (!snap.exists()) {
          setMyOwnCombine(null);
          return;
        }
        const x = snap.data();
        setMyOwnCombine({
          uid: String(x.uid || snap.id),
          overall: Number(x.overall || 70),
          pace: Number(x.pace || 70),
          shooting: Number(x.shooting || 70),
          passing: Number(x.passing || 70),
          dribbling: Number(x.dribbling || 70),
          defending: Number(x.defending || 70),
          physical: Number(x.physical || 70),
          sprint40mSec: typeof x.sprint40mSec === 'number' ? x.sprint40mSec : undefined,
          staminaBeepLevel: typeof x.staminaBeepLevel === 'number' ? x.staminaBeepLevel : undefined,
          measuredByUid: String(x.measuredByUid || ''),
          measuredByName: String(x.measuredByName || 'Người đo'),
          isPublic: Boolean(x.isPublic),
          updatedAt: x.updatedAt instanceof Timestamp ? x.updatedAt.toDate().toISOString() : null,
        });
      },
      () => {}
    );

    return () => {
      unsubMyApps();
      unsubOwnerApps();
      unsubNotifs();
      unsubTx();
      unsubOrders();
      unsubWithdrawals();
      unsubBuyerOrders();
      unsubSellerOrders();
      unsubPublicUsers();
      unsubMyCombineRegs();
      unsubOrgCombineRegs();
      unsubTeamCancelReqs();
      unsubFriendships();
      unsubMyRewardWallet();
      unsubMyRewardTx();
      unsubMyRecruitApps();
      unsubOwnerRecruitApps();
      unsubMyInvites();
      unsubSentInvites();
      unsubConversations();
      unsubUserNotifs();
      unsubMyCombine();
    };
  }, [user]);

  const [urgentClockMs, setUrgentClockMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setUrgentClockMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const displayMatches = firestoreMatches.length > 0 ? firestoreMatches : SHOWCASE_MATCHES;
  const displayTeams = firestoreTeams.length > 0 ? firestoreTeams : SHOWCASE_TEAMS;
  const urgent24hCount = displayMatches.filter(
    (m) => getMatchTimingInfo(m, urgentClockMs).isActiveUrgent24h
  ).length;
  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const incomingFriendReqCount = user
    ? friendships.filter((f) => f.status === 'pending' && f.recipientUid === user.uid).length +
      myInvitations.filter((i) => i.status === 'pending').length
    : 0;
  const walletBalance = wallet?.availableBalance ?? profile?.walletBalance ?? 0;
  const rewardAvailableVnd = myRewardWallet?.availableVnd ?? 0;

  const acceptedGameFriends = useMemo(() => {
    if (!user) return [];
    const profileByUid = new Map(publicUsers.map((u) => [u.uid, u]));
    const seen = new Set<string>();
    const list: { uid: string; displayName: string; avatarUrl?: string; district?: string }[] = [];

    for (const f of friendships) {
      if (f.status !== 'accepted') continue;
      const isRequester = f.requesterUid === user.uid;
      const friendUid = isRequester ? f.recipientUid : f.requesterUid;
      if (!friendUid || friendUid === user.uid || seen.has(friendUid)) continue;
      seen.add(friendUid);
      const pub = profileByUid.get(friendUid);
      list.push({
        uid: friendUid,
        displayName:
          pub?.displayName || (isRequester ? f.recipientName : f.requesterName) || 'Bạn bè',
        avatarUrl:
          pub?.avatarUrl || (isRequester ? f.recipientAvatarUrl : f.requesterAvatarUrl) || '',
        district: pub?.district || undefined,
      });
    }
    return list;
  }, [friendships, publicUsers, user]);

  const mergedPlayerCombines = useMemo(() => {
    if (!user || !myOwnCombine) return playerCombines;
    return {
      ...playerCombines,
      [user.uid]: myOwnCombine,
    };
  }, [playerCombines, myOwnCombine, user]);

  const activeGameInvite = useMemo(
    () =>
      notifications.find(
        (n) =>
          n.type === 'game_invite' &&
          Boolean(n.roomCode) &&
          !n.read &&
          !dismissedGameInviteIds[n.id],
      ) || null,
    [notifications, dismissedGameInviteIds],
  );

  const handleAcceptGameInvite = (notif: HubNotification) => {
    if (!notif.roomCode) return;
    setDismissedGameInviteIds((prev) => ({ ...prev, [notif.id]: true }));
    void updateDoc(doc(db, 'notifications', notif.id), { read: true }).catch(() => {});
    setPendingGameRoomCode(notif.roomCode);
    setSection('game');
    setMobileMenuOpen(false);
    setMoreMenuOpen(false);
  };

  const handleDismissGameInvite = (notif: HubNotification) => {
    setDismissedGameInviteIds((prev) => ({ ...prev, [notif.id]: true }));
    void updateDoc(doc(db, 'notifications', notif.id), { read: true }).catch(() => {});
  };

  const openAuth = (mode: 'login' | 'register') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
    setMobileMenuOpen(false);
  };

  const navigate = (target: AppSection) => {
    if (target === 'social') {
      setMatchesSubTab('social');
      setSection('matches');
    } else if (target === 'urgent24h') {
      setMatchesSubTab('urgent24h');
      setSection('matches');
    } else if (target === 'matches') {
      setMatchesSubTab('all');
      setSection('matches');
    } else if (target === 'owner') {
      setOwnerSubTab('team');
      setSection('owner');
    } else {
      setSection(target);
    }
    setMobileMenuOpen(false);
    setMoreMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems: { id: AppSection; label: string }[] = [
    { id: 'home', label: 'Trang chủ' },
    { id: 'matches', label: 'Tìm trận' },
    { id: 'teams', label: 'Đội bóng' },
    { id: 'friends', label: 'Cộng đồng' },
    { id: 'owner', label: 'Tạo trận' },
    { id: 'game', label: 'Game 3D' },
    { id: 'combine', label: 'Đo chỉ số' },
    { id: 'shop', label: 'Shop' },
    { id: 'reward', label: 'Thưởng' },
    { id: 'wallet', label: 'Ví' },
    { id: 'profile', label: 'Hồ sơ' },
  ];

  const desktopPrimaryNav: { id: AppSection; label: string }[] = [
    { id: 'home', label: 'Trang chủ' },
    { id: 'matches', label: 'Tìm trận' },
    { id: 'teams', label: 'Đội bóng' },
    { id: 'friends', label: 'Cộng đồng' },
    { id: 'owner', label: 'Tạo trận' },
    { id: 'game', label: 'Game' },
  ];

  const desktopMoreNav: { id: AppSection; label: string; desc: string }[] = [
    { id: 'combine', label: 'Đo chỉ số Combine', desc: 'Chấm điểm & thẻ cầu thủ' },
    { id: 'shop', label: 'Shop bóng đá', desc: 'Áo đấu, giày & phụ kiện' },
    { id: 'reward', label: 'Football Reward', desc: 'Tích điểm đổi phí đá bóng' },
  ];

  const isMoreSectionActive =
    section === 'combine' || section === 'shop' || section === 'reward';

  const userAvatarMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const cp of communityProfiles) {
      if (cp.uid) {
        map[cp.uid] = typeof cp.avatarUrl === 'string' ? cp.avatarUrl : '';
      }
    }
    for (const pu of publicUsers) {
      if (pu.uid) {
        map[pu.uid] = typeof pu.avatarUrl === 'string' ? pu.avatarUrl : '';
      }
    }
    if (profile?.uid) {
      map[profile.uid] = typeof profile.avatarUrl === 'string' ? profile.avatarUrl : '';
    }
    return map;
  }, [communityProfiles, publicUsers, profile?.uid, profile?.avatarUrl]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-zinc-950">
      {/* Banned Account Banner */}
      {profile?.isBanned && (
        <div className="bg-red-700 text-white text-xs font-semibold px-4 py-2.5 text-center">
          Tài khoản của bạn đang bị tạm khóa: {profile.banReason || 'Vi phạm quy định nền tảng'}.
        </div>
      )}

      {/* 3-Zone Top Bar Navigation */}
      <header className="sticky top-0 z-40 bg-zinc-950 text-white border-b border-emerald-900/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2 text-left shrink-0 cursor-pointer"
          >
            <span className="w-9 h-9 rounded-lg overflow-hidden shrink-0 flex items-center justify-center bg-slate-900">
              <img
                src="/assets/aistudio/Gemini_Generated_Image_eez3pmeez3pmeez3_7a754fbe.png"
                alt="Logo Football Match Hub"
                className="w-full h-full object-cover scale-[1.22]"
              />
            </span>
            <span className="font-display font-extrabold text-sm xl:text-base tracking-tight whitespace-nowrap">
              Football Match Hub
            </span>
          </button>

          {/* Zone 2: Primary Nav Links */}
          <nav className="hidden lg:flex items-center gap-1 xl:gap-1.5 shrink-0">
            {desktopPrimaryNav.map((item) => {
              const isActive = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`px-2.5 xl:px-3 py-1.5 rounded-lg text-xs xl:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {item.id === 'game' && <Gamepad2 className="w-3.5 h-3.5 shrink-0" />}
                  <span>{item.label}</span>
                  {item.id === 'matches' && urgent24hCount > 0 && (
                    <span
                      title={`${urgent24hCount} trận Gấp 24H`}
                      className="px-1.5 py-0.5 bg-red-600 text-white rounded text-[10px] font-black tabular-nums leading-none inline-flex items-center gap-0.5"
                    >
                      <Flame className="w-2.5 h-2.5" />
                      {urgent24hCount}
                    </span>
                  )}
                  {item.id === 'friends' && user && incomingFriendReqCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-amber-400 text-zinc-950 rounded text-[10px] font-black tabular-nums leading-none">
                      {incomingFriendReqCount}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Secondary Services Dropdown (Đo chỉ số, Shop, Thưởng) */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className={`px-2.5 xl:px-3 py-1.5 rounded-lg text-xs xl:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  isMoreSectionActive
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <span>
                  {section === 'combine'
                    ? 'Đo chỉ số'
                    : section === 'shop'
                    ? 'Shop'
                    : section === 'reward'
                    ? 'Thưởng'
                    : 'Tiện ích'}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    moreMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {moreMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-zinc-900 border border-white/15 rounded-xl shadow-xl py-1.5 z-50">
                  {desktopMoreNav.map((sub) => {
                    const active = section === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => navigate(sub.id)}
                        className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer block ${
                          active
                            ? 'bg-emerald-700/30 text-emerald-300'
                            : 'text-slate-200 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <span className="block text-xs font-bold">{sub.label}</span>
                        <span className="block text-[11px] text-slate-400 mt-0.5">
                          {sub.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </nav>

          {/* Zone 3: Auth & Account Actions */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate('wallet')}
                  title="Ví nội bộ & Nạp rút"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                    section === 'wallet'
                      ? 'bg-emerald-700 border-emerald-500 text-white'
                      : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>{formatVND(walletBalance)}</span>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('profile')}
                  title="Thông báo & Hồ sơ cá nhân"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                    section === 'profile'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white/10 hover:bg-white/15 text-white'
                  }`}
                >
                  <UserAvatar
                    src={profile?.avatarUrl}
                    name={profile?.displayName || user.displayName || 'Cầu thủ'}
                    sizeClass="w-5 h-5"
                    className="border border-white/30"
                  />
                  <span>Hồ sơ</span>
                  {unreadNotifCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-emerald-500 text-zinc-950 rounded text-[10px] font-black tabular-nums leading-none">
                      {unreadNotifCount}
                    </span>
                  )}
                </button>

                {isAdminUser && (
                  <button
                    type="button"
                    onClick={() => navigate('admin')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                      section === 'admin'
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>Admin</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void logout()}
                  title="Đăng xuất"
                  aria-label="Đăng xuất"
                  className="p-2 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg shrink-0 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => openAuth('login')}
                  className="px-3 py-1.5 text-xs xl:text-sm font-semibold text-slate-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => openAuth('register')}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs xl:text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  Đăng ký
                </button>
              </>
            )}
          </div>

          {/* Mobile & Tablet Hamburger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-2 text-slate-200 hover:text-white rounded-lg"
            aria-label="Menu"
          >
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {/* Mobile & Tablet Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-zinc-900 border-t border-white/10 px-4 py-4 space-y-2">
            {navItems.map((item) => {
              const isActive = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`flex items-center justify-between w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold ${
                    isActive
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    {item.id === 'game' && <Gamepad2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                    {item.id === 'wallet' && user
                      ? `Ví (${formatVND(walletBalance)})`
                      : item.label}
                  </span>
                  {item.id === 'matches' && urgent24hCount > 0 && (
                    <span className="px-2 py-0.5 bg-red-600 text-white rounded text-xs font-black tabular-nums inline-flex items-center gap-1">
                      <Flame className="w-3 h-3" /> {urgent24hCount} Gấp 24H
                    </span>
                  )}
                  {item.id === 'friends' && user && incomingFriendReqCount > 0 && (
                    <span className="px-2 py-0.5 bg-amber-400 text-zinc-950 rounded text-xs font-black tabular-nums">
                      {incomingFriendReqCount} lời mời
                    </span>
                  )}
                  {item.id === 'profile' && user && unreadNotifCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                      <Bell className="w-3.5 h-3.5" /> {unreadNotifCount}
                    </span>
                  )}
                </button>
              );
            })}
            {user ? (
              <>
                {isAdminUser && (
                  <button
                    type="button"
                    onClick={() => navigate('admin')}
                    className="block w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold text-amber-300"
                  >
                    Quản trị viên (Admin)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void logout();
                  }}
                  className="block w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold text-red-400"
                >
                  Đăng xuất
                </button>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => openAuth('login')}
                  className="py-2.5 border border-white/20 rounded-lg text-sm font-semibold text-white"
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => openAuth('register')}
                  className="py-2.5 bg-emerald-600 rounded-lg text-sm font-semibold text-white"
                >
                  Đăng ký
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {section === 'home' && (
          <HomePageView
            matches={displayMatches}
            teams={displayTeams}
            onNavigate={navigate}
            onSearchMatches={(f) => {
              setMatchFilters(f);
              navigate('matches');
            }}
            onSelectMatch={(match) => {
              setSelectedMatch(match);
              navigate('matches');
            }}
            onSelectTeam={(team) => {
              setSelectedTeam(team);
              navigate('teams');
            }}
          />
        )}

        {section === 'matches' && (
          <div>
            {/* Unified Match Discovery Switcher (Tìm trận · Football Social · Gấp 24H) */}
            <div className="bg-white border-b border-zinc-200">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center gap-2 overflow-x-auto py-3">
                <button
                  type="button"
                  onClick={() => setMatchesSubTab('all')}
                  className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    matchesSubTab === 'all'
                      ? 'bg-zinc-950 text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <Search className="w-4 h-4" />
                  <span>Tìm trận đấu</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMatchesSubTab('social')}
                  className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    matchesSubTab === 'social'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Football Social</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMatchesSubTab('urgent24h')}
                  className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    matchesSubTab === 'urgent24h'
                      ? 'bg-red-600 text-white'
                      : 'bg-red-50 text-red-700 hover:bg-red-100 border border-red-200'
                  }`}
                >
                  <Flame className="w-4 h-4" />
                  <span>Tìm trận Gấp 24H</span>
                  {urgent24hCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-black tabular-nums leading-none ${
                        matchesSubTab === 'urgent24h'
                          ? 'bg-white text-red-600'
                          : 'bg-red-600 text-white'
                      }`}
                    >
                      {urgent24hCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {matchesSubTab === 'all' && (
              <FindMatchesView
                matches={displayMatches}
                teams={displayTeams}
                myApplications={myApplications}
                lineupSlots={lineupSlots}
                settings={settings}
                initialFilters={matchFilters}
                selectedMatch={
                  selectedMatch
                    ? displayMatches.find((m) => m.id === selectedMatch.id) || selectedMatch
                    : null
                }
                walletBalance={walletBalance}
                rewardAvailableVnd={rewardAvailableVnd}
                onSelectMatch={setSelectedMatch}
                onOpenTopup={() => {
                  setSelectedMatch(null);
                  setCheckoutState({ open: true, mode: 'wallet_topup', application: null });
                }}
                onOpenUrgent24h={() => setMatchesSubTab('urgent24h')}
                onRequireAuth={() => openAuth('login')}
                onPayApplication={(app) => {
                  setSelectedMatch(null);
                  setCheckoutState({ open: true, mode: 'match_payment', application: app });
                }}
                onNotify={showNotify}
              />
            )}

            {matchesSubTab === 'social' && (
              <FootballSocialView
                settings={settings}
                mode="discover"
                userAvatarMap={userAvatarMap}
                onOpenSocialCreator={() => {
                  setOwnerSubTab('social');
                  setSection('owner');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onOpenWallet={() => navigate('wallet')}
                onOpenTopup={() =>
                  setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
                }
                onRequireAuth={() => openAuth('login')}
                onNotify={showSocialNotify}
              />
            )}

            {matchesSubTab === 'urgent24h' && (
              <UrgentMatchesView
                matches={displayMatches}
                myApplications={myApplications}
                settings={settings}
                walletBalance={walletBalance}
                rewardAvailableVnd={rewardAvailableVnd}
                isTeamOwner={Boolean(isTeamOwner)}
                onOpenMatchDetail={(match) => {
                  setSelectedMatch(match);
                  setMatchesSubTab('all');
                }}
                onOpenTopup={() => {
                  setCheckoutState({ open: true, mode: 'wallet_topup', application: null });
                }}
                onGoOwnerSchedule={() => navigate('owner')}
                onRequireAuth={() => openAuth('login')}
                onNotify={showNotify}
              />
            )}
          </div>
        )}

        {section === 'teams' && (
          <TeamsView
            teams={displayTeams}
            matches={displayMatches}
            myApplications={myApplications}
            reviews={reviews}
            userAvatarMap={userAvatarMap}
            playerCombines={playerCombines}
            publicUsers={publicUsers}
            communityProfiles={communityProfiles}
            settings={settings}
            selectedTeam={selectedTeam}
            onSelectTeam={setSelectedTeam}
            onSelectMatch={(match) => {
              setSelectedMatch(match);
              navigate('matches');
            }}
            onOpenOwnerWorkspace={() => navigate('owner')}
            onOpenTopup={() =>
              setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
            }
            onRequireAuth={() => openAuth('login')}
            onNotify={showNotify}
          />
        )}

        {section === 'friends' && (
          <PlayerCommunityView
            publicUsers={publicUsers}
            communityProfiles={communityProfiles}
            friendships={friendships}
            playerCombines={playerCombines}
            teams={displayTeams}
            recruitmentPosts={recruitmentPosts}
            myRecruitmentApps={myRecruitmentApps}
            ownerRecruitmentApps={ownerRecruitmentApps}
            myInvitations={myInvitations}
            sentInvitations={sentInvitations}
            conversations={conversations}
            userNotifications={userNotifications}
            urgent24hCount={urgent24hCount}
            onNavigate={navigate}
            onOpenTeam={(team) => {
              setSelectedTeam(team);
              navigate('teams');
            }}
            onRequireAuth={() => openAuth('login')}
            onNotify={showNotify}
          />
        )}

        {section === 'owner' && (
          <div>
            {/* Unified Create Match Switcher (Tạo trận Đội bóng · Tạo trận Social) */}
            <div className="bg-white border-b border-zinc-200">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center gap-2 overflow-x-auto py-3">
                <button
                  type="button"
                  onClick={() => setOwnerSubTab('team')}
                  className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    ownerSubTab === 'team'
                      ? 'bg-zinc-950 text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <span>Tạo trận & Quản lý Đội bóng</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOwnerSubTab('social')}
                  className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    ownerSubTab === 'social'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Tạo trận Social</span>
                </button>
              </div>
            </div>

            {ownerSubTab === 'team' && (
              <TeamOwnerWorkspaceView
                teams={firestoreTeams}
                matches={firestoreMatches}
                ownerApplications={ownerApplications}
                lineupSlots={lineupSlots}
                teamCancellationRequests={myTeamCancelRequests}
                settings={settings}
                onOpenTopup={() =>
                  setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
                }
                onOpenMatch={(match) => {
                  setSelectedMatch(match);
                  navigate('matches');
                }}
                onRequireAuth={() => openAuth('login')}
                onNotify={showNotify}
              />
            )}

            {ownerSubTab === 'social' && (
              <FootballSocialView
                settings={settings}
                mode="organizer"
                userAvatarMap={userAvatarMap}
                onOpenSocialDiscover={() => navigate('social')}
                onOpenWallet={() => navigate('wallet')}
                onOpenTopup={() =>
                  setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
                }
                onRequireAuth={() => openAuth('login')}
                onNotify={showSocialNotify}
              />
            )}
          </div>
        )}

        {section === 'combine' && (
          <CombineView
            sessions={combineSessions}
            myRegistrations={myCombineRegistrations}
            organizerRegistrations={organizerCombineRegistrations}
            playerCombines={playerCombines}
            publicUsers={publicUsers}
            onRequireAuth={() => openAuth('login')}
            onOpenProfile={() => navigate('profile')}
            onNotify={showNotify}
          />
        )}

        {section === 'shop' && (
          <ShopView
            products={shopProducts}
            orders={shopOrders}
            settings={settings}
            payosConfigured={payosConfigured}
            onOpenWallet={() => navigate('wallet')}
            onOpenTopup={() =>
              setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
            }
            onRequireAuth={() => openAuth('login')}
            onNotify={showNotify}
          />
        )}

        {section === 'reward' && (
          <FootballRewardView
            rewardWallet={myRewardWallet}
            rewardTransactions={myRewardTransactions}
            leaderboard={rewardLeaderboard}
            onFindMatches={() => navigate('matches')}
            onOpenWallet={() => navigate('wallet')}
            onRequireAuth={() => openAuth('login')}
            onNotify={showNotify}
          />
        )}

        {section === 'wallet' && (
          <WalletView
            transactions={walletTransactions}
            orders={walletOrders}
            withdrawals={myWithdrawals}
            settings={settings}
            payosConfigured={payosConfigured}
            rewardWallet={myRewardWallet}
            onOpenReward={() => navigate('reward')}
            onOpenTopup={() =>
              setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
            }
            onRequireAuth={() => openAuth('login')}
            onNotify={showNotify}
          />
        )}

        {section === 'profile' && (
          <ProfileView
            myApplications={myApplications}
            matches={displayMatches}
            settings={settings}
            notifications={notifications}
            combineStats={user ? playerCombines[user.uid] || null : null}
            allCombines={playerCombines}
            combineRegistrations={myCombineRegistrations}
            allPlayers={publicUsers}
            communityProfiles={communityProfiles}
            urgent24hCount={urgent24hCount}
            onNavigate={navigate}
            onPayApplication={(app) =>
              setCheckoutState({ open: true, mode: 'match_payment', application: app })
            }
            onOpenWallet={() => navigate('wallet')}
            onOpenTopup={() =>
              setCheckoutState({ open: true, mode: 'wallet_topup', application: null })
            }
            onOpenCombine={() => navigate('combine')}
            onRequireAuth={() => openAuth('login')}
            onNotify={showNotify}
          />
        )}

        {section === 'game' && (
          <SoccerGameView
            friends={acceptedGameFriends}
            publicUsers={publicUsers}
            playerCombines={mergedPlayerCombines}
            initialRoomCode={pendingGameRoomCode}
            onClearInitialRoom={() => setPendingGameRoomCode(null)}
            onNotify={showNotify}
          />
        )}

        {section === 'admin' && (
          <AdminHubView
            teams={firestoreTeams}
            shopProducts={shopProducts}
            onNotify={showNotify}
          />
        )}
      </main>

      {/* Footer */}
      {section !== 'game' && (
      <footer className="bg-zinc-950 text-slate-400 border-t border-emerald-900/50 py-10 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs">
          <div>
            <p className="text-sm font-bold text-white">
              DUGball ·{' '}
              <a
                href="https://dugball.com"
                className="text-emerald-400 hover:text-emerald-300 font-semibold"
              >
                dugball.com
              </a>
            </p>
            <p className="mt-1">
              Nền tảng kết nối chủ đội bóng & cầu thủ phong trào · Mở đội:{' '}
              <strong className="text-emerald-400 tabular-nums">
                {new Intl.NumberFormat('vi-VN').format(settings.teamCreationFee ?? 49000)} đ
              </strong>{' '}
              (1 lần, không phí duy trì) · Phí giao dịch:{' '}
              <strong className="text-emerald-400 tabular-nums">{settings.platformFeePercent}%</strong>{' '}
              lợi nhuận sau tiền sân
            </p>
          </div>
          <div className="flex flex-wrap gap-5">
            <button type="button" onClick={() => navigate('matches')} className="hover:text-white">
              Tìm trận bóng
            </button>
            <button type="button" onClick={() => navigate('social')} className="hover:text-white">
              Football Social
            </button>
            <button type="button" onClick={() => navigate('teams')} className="hover:text-white">
              Đội bóng
            </button>
            <button type="button" onClick={() => navigate('friends')} className="hover:text-white">
              Cộng đồng cầu thủ
            </button>
            <button type="button" onClick={() => navigate('game')} className="hover:text-white">
              Game bóng đá 3D
            </button>
            <button type="button" onClick={() => navigate('combine')} className="hover:text-white">
              Đo chỉ số Combine
            </button>
            <button type="button" onClick={() => navigate('shop')} className="hover:text-white">
              Shop bóng đá
            </button>
            <button type="button" onClick={() => navigate('reward')} className="hover:text-white">
              Football Reward
            </button>
            <button type="button" onClick={() => navigate('wallet')} className="hover:text-white">
              Ví nội bộ
            </button>
            <button type="button" onClick={() => navigate('profile')} className="hover:text-white">
              Hồ sơ cá nhân
            </button>
            <button type="button" onClick={() => navigate('owner')} className="hover:text-white">
              Dành cho Chủ đội
            </button>
          </div>
        </div>
      </footer>
      )}

      {/* Auth Modal */}
      <AuthModal
        isOpen={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(msg) => showNotify(msg)}
      />

      {/* Global Mandatory Phone Number Gate */}
      <PhoneRequiredGateModal onSuccess={(msg) => showNotify(msg)} />

      {/* Checkout / Top-up Modal */}
      <CheckoutModal
        open={checkoutState.open}
        mode={checkoutState.mode}
        application={checkoutState.application}
        settings={settings}
        payosConfigured={payosConfigured}
        rewardAvailableVnd={rewardAvailableVnd}
        onClose={() => setCheckoutState((prev) => ({ ...prev, open: false }))}
        onSuccess={(msg) => showNotify(msg)}
      />

      {/* Incoming DUGBALLS 3D Friend Game Invite Popup */}
      {activeGameInvite && (
        <div className="fixed top-20 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl bg-zinc-950 text-white border border-amber-400/60 shadow-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-400 text-zinc-950 flex items-center justify-center shrink-0">
                <Gamepad2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold uppercase tracking-wider text-amber-400">
                  Lời mời chơi DUGBALLS 3D
                </div>
                <div className="text-sm font-bold text-white truncate">
                  {activeGameInvite.hostName || 'Bạn bè DUGball'} · Phòng #{activeGameInvite.roomCode}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleDismissGameInvite(activeGameInvite)}
              className="text-slate-400 hover:text-white p-1 cursor-pointer"
              aria-label="Đóng lời mời"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">{activeGameInvite.message}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleAcceptGameInvite(activeGameInvite)}
              className="flex-1 py-2 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-extrabold text-xs cursor-pointer"
            >
              Vào phòng ngay
            </button>
            <button
              type="button"
              onClick={() => handleDismissGameInvite(activeGameInvite)}
              className="py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 font-semibold text-xs cursor-pointer"
            >
              Để sau
            </button>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl shadow-xl border text-xs font-semibold flex items-center gap-3 ${
            toast.isError
              ? 'bg-red-700 text-white border-red-800'
              : 'bg-zinc-950 text-white border-emerald-700'
          }`}
        >
          <span className="flex-1 leading-relaxed">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-white/70 hover:text-white"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
