import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Award,
  Calendar,
  Camera,
  CheckCircle2,
  FolderOpen,
  Globe,
  ImagePlus,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Search,
  Shield,
  Star,
  Swords,
  Trash2,
  Trophy,
  Upload,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREAS_LIST, HUB_IMAGES, POSITIONS_LIST, formatVND } from '../data/hubAssets';
import { BLUEPRINT_LIMITS, db, sanitizeText } from '../firebase';
import {
  AdminSettings,
  HubMatch,
  HubTeam,
  MatchApplication,
  PlayerCombineStats,
  PlayerCommunityProfile,
  TeamMember,
  TeamPhoto,
  TeamReview,
  UserProfile,
} from '../types/football';
import { ResilientImage } from './ResilientImage';
import { TeamChatPanel } from './TeamChatPanel';
import { TeamTacticalPitch } from './TeamTacticalPitch';
import {
  PlayerCardInspectTarget,
  PlayerStatsCardModal,
} from './PlayerStatsCardModal';
import { UserAvatar } from './UserAvatar';
import {
  ALLOWED_IMAGE_ACCEPT,
  deleteUploadedImage,
  uploadImageWithProgress,
  validateImageFile,
} from '../services/mediaUpload';

interface TeamsViewProps {
  teams: HubTeam[];
  matches: HubMatch[];
  myApplications?: MatchApplication[];
  reviews: TeamReview[];
  userAvatarMap?: Record<string, string>;
  playerCombines?: Record<string, PlayerCombineStats>;
  publicUsers?: UserProfile[];
  communityProfiles?: PlayerCommunityProfile[];
  settings: AdminSettings;
  selectedTeam: HubTeam | null;
  onSelectTeam: (team: HubTeam | null) => void;
  onSelectMatch: (match: HubMatch) => void;
  onOpenOwnerWorkspace: () => void;
  onOpenTopup: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type TeamFolderTab = 'my_team' | 'other_teams';
type TeamScheduleFilter = 'waiting' | 'matched' | 'completed';
type LeaderboardSort = 'combined' | 'reputation' | 'matches';

function formatTimestampShort(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) {
    return val.toDate().toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }
  return '';
}

function isSafePhotoUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return false;
  return (
    /^\/uploads\//.test(trimmed) ||
    /^https?:\/\//i.test(trimmed) ||
    /^\/assets\//.test(trimmed) ||
    /^\/src\/assets\//.test(trimmed)
  );
}

export const TeamsView: React.FC<TeamsViewProps> = ({
  teams,
  matches,
  myApplications = [],
  reviews,
  userAvatarMap,
  playerCombines = {},
  publicUsers = [],
  communityProfiles = [],
  settings,
  selectedTeam,
  onSelectTeam,
  onSelectMatch,
  onOpenOwnerWorkspace,
  onOpenTopup,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, wallet, isAdminUser, isAccountVerified, getIdToken, refreshProfileFromServer } = useFirebase();
  const [rosterInspectTarget, setRosterInspectTarget] =
    useState<PlayerCardInspectTarget | null>(null);

  const openRosterPlayerCard = useCallback(
    (member: TeamMember, teamName: string) => {
      const liveAvatar =
        userAvatarMap?.[member.uid] ||
        publicUsers.find((u) => u.uid === member.uid)?.avatarUrl ||
        communityProfiles.find((p) => p.uid === member.uid)?.avatarUrl ||
        '';
      setRosterInspectTarget({
        uid: member.uid,
        name: member.name,
        avatarUrl: liveAvatar,
        positionLabel: member.position,
        teamRole: member.role,
        teamName,
        skillLevel: member.skillLevel,
      });
    },
    [userAvatarMap, publicUsers, communityProfiles],
  );

  // Folder & navigation state
  const [folderTab, setFolderTab] = useState<TeamFolderTab>('other_teams');
  const [myJoinedTeamIds, setMyJoinedTeamIds] = useState<string[]>([]);
  const [checkingJoinedTeams, setCheckingJoinedTeams] = useState(false);
  const [activeMyTeamId, setActiveMyTeamId] = useState<string>('');
  const initializedFolderUidRef = useRef<string | null>(null);

  // My Team Hub states
  const [scheduleFilter, setScheduleFilter] = useState<TeamScheduleFilter>('waiting');
  const [myTeamContact, setMyTeamContact] = useState<{ phone?: string; email?: string }>({});
  const [myTeamMembers, setMyTeamMembers] = useState<TeamMember[]>([]);
  const [myTeamPhotos, setMyTeamPhotos] = useState<TeamPhoto[]>([]);
  const [photoFormOpen, setPhotoFormOpen] = useState(false);
  const [photoUrlInput, setPhotoUrlInput] = useState('');
  const [photoCaption, setPhotoCaption] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<TeamPhoto | null>(null);
  const [confirmCancelMatchId, setConfirmCancelMatchId] = useState<string | null>(null);
  const [cancellingMatchId, setCancellingMatchId] = useState<string | null>(null);
  const [chatRecipientUid, setChatRecipientUid] = useState<string | null>(null);

  const scrollToTeamChat = useCallback((recipientUid: string | null = null) => {
    setChatRecipientUid(recipientUid);
    requestAnimationFrame(() => {
      document
        .getElementById('team-chat-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const handleCancelMatchSearch = async (match: HubMatch) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (match.id.startsWith('showcase-')) {
      onNotify('Đây là trận đấu mẫu minh họa.', true);
      return;
    }
    setCancellingMatchId(match.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/matches/${match.id}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 503 &&
          data?.code === 'FIRESTORE_IAM_REQUIRED' &&
          match.slotsFilled === 0
        ) {
          await updateDoc(doc(db, 'matches', match.id), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error(data.error || 'Không thể hủy tìm trận lúc này.');
        }
      }
      setConfirmCancelMatchId(null);
      await refreshProfileFromServer();
      const refundedCount = Number(data?.refundedCount || 0);
      onNotify(
        refundedCount > 0
          ? `Đã hủy tìm trận và hoàn tiền 100% cho ${refundedCount} cầu thủ đã tham gia.`
          : 'Đã hủy tìm trận thành công.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi hủy tìm trận.', true);
    } finally {
      setCancellingMatchId(null);
    }
  };

  // Other Teams + Leaderboard states
  const [searchQuery, setSearchQuery] = useState('');
  const [area, setArea] = useState('');
  const [leaderboardSort, setLeaderboardSort] = useState<LeaderboardSort>('combined');
  const [showAllTeamsInDirectory, setShowAllTeamsInDirectory] = useState(false);

  // Selected Team Modal states
  const [contactInfo, setContactInfo] = useState<{ phone?: string; email?: string }>({});
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [selectedTeamPhotos, setSelectedTeamPhotos] = useState<TeamPhoto[]>([]);
  const [isMember, setIsMember] = useState(false);
  const [joinPosition, setJoinPosition] = useState(profile?.preferredPosition || POSITIONS_LIST[4]);
  const [joiningTeam, setJoiningTeam] = useState(false);
  const [joinInsufficientError, setJoinInsufficientError] = useState(false);

  // Reviews (shared helper for active my team OR selected team modal)
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [myTeamRating, setMyTeamRating] = useState(5);
  const [myTeamComment, setMyTeamComment] = useState('');
  const [submittingMyTeamReview, setSubmittingMyTeamReview] = useState(false);

  // Admin delete states
  const [confirmDeleteTeamId, setConfirmDeleteTeamId] = useState<string | null>(null);
  const [deletingTeamId, setDeletingTeamId] = useState<string | null>(null);

  const activeTeams = useMemo(
    () => teams.filter((t) => t.status !== 'cancelled'),
    [teams]
  );

  // Detect all teams the signed-in user owns or has joined
  useEffect(() => {
    if (!user) {
      setMyJoinedTeamIds([]);
      setActiveMyTeamId('');
      setFolderTab('other_teams');
      initializedFolderUidRef.current = null;
      return;
    }

    let active = true;
    const realTeams = activeTeams.filter((t) => !t.id.startsWith('showcase-'));
    const ownedIds = realTeams.filter((t) => t.ownerId === user.uid).map((t) => t.id);
    const otherRealTeams = realTeams.filter((t) => t.ownerId !== user.uid);

    const detectMemberships = async () => {
      setCheckingJoinedTeams(true);
      try {
        const checks = await Promise.allSettled(
          otherRealTeams.map(async (t) => {
            const snap = await getDoc(doc(db, 'teams', t.id, 'members', user.uid));
            return snap.exists() ? t.id : null;
          })
        );
        if (!active) return;
        const memberIds = checks
          .filter(
            (r): r is PromiseFulfilledResult<string | null> =>
              r.status === 'fulfilled' && Boolean(r.value)
          )
          .map((r) => r.value as string);
        const combined = Array.from(new Set([...ownedIds, ...memberIds]));
        setMyJoinedTeamIds(combined);

        if (combined.length > 0) {
          setActiveMyTeamId((prev) => (prev && combined.includes(prev) ? prev : combined[0]));
          if (initializedFolderUidRef.current !== user.uid) {
            setFolderTab('my_team');
            initializedFolderUidRef.current = user.uid;
          }
        } else {
          setActiveMyTeamId('');
          if (initializedFolderUidRef.current !== user.uid) {
            setFolderTab('other_teams');
            initializedFolderUidRef.current = user.uid;
          }
        }
      } catch {
        if (!active) return;
        setMyJoinedTeamIds(ownedIds);
        if (ownedIds.length > 0 && initializedFolderUidRef.current !== user.uid) {
          setActiveMyTeamId(ownedIds[0]);
          setFolderTab('my_team');
          initializedFolderUidRef.current = user.uid;
        }
      } finally {
        if (active) setCheckingJoinedTeams(false);
      }
    };

    void detectMemberships();
    return () => {
      active = false;
    };
  }, [user, activeTeams]);

  const myJoinedTeams = useMemo(
    () => activeTeams.filter((t) => myJoinedTeamIds.includes(t.id)),
    [activeTeams, myJoinedTeamIds]
  );

  const activeMyTeam = useMemo(
    () => myJoinedTeams.find((t) => t.id === activeMyTeamId) || myJoinedTeams[0] || null,
    [myJoinedTeams, activeMyTeamId]
  );

  // Helper to compute stats (stars, reviews, completed matches) for any team
  const teamStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        avgStars: number;
        totalReviews: number;
        completedMatches: number;
        waitingMatches: number;
        matchedUpcoming: number;
        openMatches: number;
        reputationScore: number;
      }
    >();

    for (const team of activeTeams) {
      const teamReviews = reviews.filter((r) => r.teamId === team.id);
      const avgStars =
        teamReviews.length > 0
          ? teamReviews.reduce((s, r) => s + r.rating, 0) / teamReviews.length
          : team.stars;
      const totalReviews = teamReviews.length > 0 ? teamReviews.length : team.reviewCount;

      const teamMatches = matches.filter(
        (m) =>
          (m.teamId === team.id || m.opponentTeamId === team.id) && m.status !== 'cancelled'
      );
      const completedFromMatches = teamMatches.filter((m) => m.status === 'completed').length;
      const completedMatches = Math.max(Number(team.matchesCount || 0), completedFromMatches);
      const waitingMatches = teamMatches.filter(
        (m) =>
          m.status !== 'completed' &&
          (!m.pairingStatus || m.pairingStatus === 'waiting_opponent')
      ).length;
      const matchedUpcoming = teamMatches.filter(
        (m) => m.status !== 'completed' && m.pairingStatus === 'matched'
      ).length;
      const openMatches = teamMatches.filter((m) => m.status === 'open').length;

      // Balanced reputation & activity score: star rating + completed matches + review volume
      const reputationScore =
        avgStars * 20 + completedMatches * 6 + Math.min(totalReviews, 25) * 1.5;

      map.set(team.id, {
        avgStars,
        totalReviews,
        completedMatches,
        waitingMatches,
        matchedUpcoming,
        openMatches,
        reputationScore,
      });
    }
    return map;
  }, [activeTeams, matches, reviews]);

  // Fetch members + contact + photos for activeMyTeam
  const loadTeamMembersList = useCallback(
    async (team: HubTeam): Promise<TeamMember[]> => {
      if (team.id.startsWith('showcase-')) return [];
      try {
        const token = user ? await getIdToken() : null;
        const res = await fetch(`/api/teams/${team.id}/members`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (res.ok) {
          const json = (await res.json()) as { members?: TeamMember[] };
          return json.members || [];
        }
      } catch {
        // Ignore and return empty list
      }
      return [];
    },
    [user, getIdToken]
  );

  useEffect(() => {
    if (!activeMyTeam || activeMyTeam.id.startsWith('showcase-')) {
      setMyTeamMembers([]);
      setMyTeamContact({});
      setMyTeamPhotos([]);
      return;
    }

    let active = true;
    const loadMyTeamExtras = async () => {
      const membersList = await loadTeamMembersList(activeMyTeam);
      if (active) setMyTeamMembers(membersList);
      if (user) {
        try {
          const snap = await getDoc(doc(db, 'teams', activeMyTeam.id, 'private', 'contact'));
          if (active && snap.exists()) {
            const d = snap.data();
            setMyTeamContact({
              phone: typeof d.contactPhone === 'string' ? d.contactPhone : undefined,
              email: typeof d.contactEmail === 'string' ? d.contactEmail : undefined,
            });
          } else if (active) {
            setMyTeamContact({});
          }
        } catch {
          if (active) setMyTeamContact({});
        }
      }
    };
    void loadMyTeamExtras();

    const photosQ = query(
      collection(db, 'teams', activeMyTeam.id, 'photos'),
      where('isPublic', '==', true)
    );
    const unsubPhotos = onSnapshot(
      photosQ,
      (snap) => {
        const list: TeamPhoto[] = snap.docs
          .map((d) => {
            const x = d.data();
            const createdTs = x.createdAt instanceof Timestamp ? x.createdAt.toMillis() : 0;
            return {
              id: d.id,
              teamId: String(x.teamId || activeMyTeam.id),
              ownerId: String(x.ownerId || activeMyTeam.ownerId),
              authorUid: String(x.authorUid || ''),
              authorName: String(x.authorName || 'Thành viên'),
              imageUrl: String(x.imageUrl || ''),
              caption: typeof x.caption === 'string' ? x.caption : '',
              isPublic: Boolean(x.isPublic),
              createdAt: createdTs ? String(createdTs) : null,
              createdAtFormatted: formatTimestampShort(x.createdAt),
            };
          })
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        setMyTeamPhotos(list);
      },
      () => {
        setMyTeamPhotos([]);
      }
    );

    return () => {
      active = false;
      unsubPhotos();
    };
  }, [activeMyTeam, user, loadTeamMembersList]);

  // Load details for Selected Team Modal
  const loadMembersForModal = useCallback(
    async (team: HubTeam) => {
      if (team.id.startsWith('showcase-')) {
        setTeamMembers([]);
        setIsMember(false);
        return;
      }
      const list = await loadTeamMembersList(team);
      setTeamMembers(list);
      if (user) {
        if (list.some((m) => m.uid === user.uid) || myJoinedTeamIds.includes(team.id)) {
          setIsMember(true);
          return;
        }
        try {
          const mSnap = await getDoc(doc(db, 'teams', team.id, 'members', user.uid));
          setIsMember(mSnap.exists());
        } catch {
          setIsMember(false);
        }
      } else {
        setIsMember(false);
      }
    },
    [user, loadTeamMembersList, myJoinedTeamIds]
  );

  useEffect(() => {
    setJoinInsufficientError(false);
    if (profile?.preferredPosition) {
      setJoinPosition(profile.preferredPosition);
    }
  }, [selectedTeam?.id, profile?.preferredPosition]);

  useEffect(() => {
    if (!selectedTeam && !lightboxPhoto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxPhoto) {
          setLightboxPhoto(null);
        } else {
          onSelectTeam(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedTeam, lightboxPhoto, onSelectTeam]);

  useEffect(() => {
    let active = true;
    if (!selectedTeam) {
      setContactInfo({});
      setTeamMembers([]);
      setSelectedTeamPhotos([]);
      setIsMember(false);
      return;
    }

    async function loadModalDetails(team: HubTeam) {
      await loadMembersForModal(team);
      if (!user || team.id.startsWith('showcase-')) {
        if (active) setContactInfo({});
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'teams', team.id, 'private', 'contact'));
        if (active && snap.exists()) {
          const d = snap.data();
          setContactInfo({
            phone: typeof d.contactPhone === 'string' ? d.contactPhone : undefined,
            email: typeof d.contactEmail === 'string' ? d.contactEmail : undefined,
          });
        } else if (active) {
          setContactInfo({});
        }
      } catch {
        if (active) setContactInfo({});
      }
    }
    void loadModalDetails(selectedTeam);

    if (selectedTeam.id.startsWith('showcase-')) {
      setSelectedTeamPhotos([]);
      return () => {
        active = false;
      };
    }

    const photosQ = query(
      collection(db, 'teams', selectedTeam.id, 'photos'),
      where('isPublic', '==', true)
    );
    const unsub = onSnapshot(
      photosQ,
      (snap) => {
        const list: TeamPhoto[] = snap.docs
          .map((d) => {
            const x = d.data();
            const createdTs = x.createdAt instanceof Timestamp ? x.createdAt.toMillis() : 0;
            return {
              id: d.id,
              teamId: String(x.teamId || selectedTeam.id),
              ownerId: String(x.ownerId || selectedTeam.ownerId),
              authorUid: String(x.authorUid || ''),
              authorName: String(x.authorName || 'Thành viên'),
              imageUrl: String(x.imageUrl || ''),
              caption: typeof x.caption === 'string' ? x.caption : '',
              isPublic: Boolean(x.isPublic),
              createdAt: createdTs ? String(createdTs) : null,
              createdAtFormatted: formatTimestampShort(x.createdAt),
            };
          })
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        setSelectedTeamPhotos(list);
      },
      () => {
        setSelectedTeamPhotos([]);
      }
    );

    return () => {
      active = false;
      unsub();
    };
  }, [selectedTeam, user, loadMembersForModal]);

  // Leaderboard sorted teams
  const rankedTeams = useMemo(() => {
    const list = [...activeTeams];
    list.sort((a, b) => {
      const sa = teamStatsMap.get(a.id) || {
        avgStars: a.stars,
        totalReviews: a.reviewCount,
        completedMatches: a.matchesCount || 0,
        reputationScore: 0,
      };
      const sb = teamStatsMap.get(b.id) || {
        avgStars: b.stars,
        totalReviews: b.reviewCount,
        completedMatches: b.matchesCount || 0,
        reputationScore: 0,
      };
      if (leaderboardSort === 'reputation') {
        if (sb.avgStars !== sa.avgStars) return sb.avgStars - sa.avgStars;
        if (sb.totalReviews !== sa.totalReviews) return sb.totalReviews - sa.totalReviews;
        return sb.completedMatches - sa.completedMatches;
      }
      if (leaderboardSort === 'matches') {
        if (sb.completedMatches !== sa.completedMatches)
          return sb.completedMatches - sa.completedMatches;
        return sb.avgStars - sa.avgStars;
      }
      if (sb.reputationScore !== sa.reputationScore) return sb.reputationScore - sa.reputationScore;
      return sb.completedMatches - sa.completedMatches;
    });
    return list;
  }, [activeTeams, teamStatsMap, leaderboardSort]);

  // Directory teams in Folder 2 ("Các đội khác")
  const otherTeamsDirectory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rankedTeams.filter((t) => {
      if (myJoinedTeams.length > 0 && !showAllTeamsInDirectory && myJoinedTeamIds.includes(t.id)) {
        return false;
      }
      if (q && !`${t.name} ${t.area} ${t.ownerName} ${t.shortCode}`.toLowerCase().includes(q)) {
        return false;
      }
      if (area && t.area !== area) return false;
      return true;
    });
  }, [rankedTeams, myJoinedTeams.length, showAllTeamsInDirectory, myJoinedTeamIds, searchQuery, area]);

  // Active My Team matches categorized by Waiting / Matched / Completed
  const activeMyTeamMatches = useMemo(() => {
    if (!activeMyTeam) {
      return { waiting: [] as HubMatch[], matched: [] as HubMatch[], completed: [] as HubMatch[] };
    }
    const all = matches.filter(
      (m) =>
        (m.teamId === activeMyTeam.id || m.opponentTeamId === activeMyTeam.id) &&
        m.status !== 'cancelled'
    );
    return {
      waiting: all.filter(
        (m) =>
          m.status !== 'completed' &&
          (!m.pairingStatus || m.pairingStatus === 'waiting_opponent')
      ),
      matched: all.filter((m) => m.status !== 'completed' && m.pairingStatus === 'matched'),
      completed: all.filter((m) => m.status === 'completed'),
    };
  }, [activeMyTeam, matches]);

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!user) {
      onRequireAuth();
      e.target.value = '';
      return;
    }
    try {
      validateImageFile(file);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Vui lòng chọn ảnh JPG, PNG, WEBP tối đa 10 MB.', true);
      e.target.value = '';
      return;
    }
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadImageWithProgress({
        folder: 'teams',
        file,
      });
      setPhotoUrlInput(uploaded.url);
      onNotify('Đã tải ảnh đội bóng lên hệ thống lưu trữ. Bấm Đăng ảnh để hoàn tất.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải ảnh lên hệ thống.', true);
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleUploadTeamPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeMyTeam) {
      onRequireAuth();
      return;
    }
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi đăng hình đội bóng.', true);
      return;
    }
    const cleanUrl = photoUrlInput.trim();
    if (!isSafePhotoUrl(cleanUrl)) {
      onNotify('Vui lòng chọn ảnh từ thiết bị hoặc nhập đường dẫn ảnh hợp lệ.', true);
      return;
    }
    setUploadingPhoto(true);
    try {
      await addDoc(collection(db, 'teams', activeMyTeam.id, 'photos'), {
        teamId: activeMyTeam.id,
        ownerId: activeMyTeam.ownerId,
        authorUid: user.uid,
        authorName: sanitizeText(
          profile?.displayName || user.displayName || 'Thành viên',
          BLUEPRINT_LIMITS.displayNameMax
        ),
        imageUrl: cleanUrl,
        caption: sanitizeText(photoCaption, 240),
        isPublic: true,
        createdAt: serverTimestamp(),
      });
      setPhotoUrlInput('');
      setPhotoCaption('');
      setPhotoFormOpen(false);
      onNotify('Đã đăng hình ảnh lên hồ sơ đội bóng!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đăng hình ảnh lúc này.', true);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDeleteTeamPhoto = async (teamId: string, photoId: string) => {
    if (!user) return;
    setDeletingPhotoId(photoId);
    try {
      const target = myTeamPhotos.find((p) => p.id === photoId);
      await deleteDoc(doc(db, 'teams', teamId, 'photos', photoId));
      if (target?.imageUrl) {
        void deleteUploadedImage(target.imageUrl);
      }
      if (lightboxPhoto?.id === photoId) setLightboxPhoto(null);
      onNotify('Đã xóa hình ảnh khỏi thư viện đội bóng.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa hình ảnh.', true);
    } finally {
      setDeletingPhotoId(null);
    }
  };

  const submitReviewForTeam = async (
    targetTeam: HubTeam,
    score: number,
    text: string,
    onDone: () => void,
    setBusy: (v: boolean) => void
  ) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (targetTeam.id.startsWith('showcase-')) {
      onNotify(
        'Đây là đội bóng mẫu minh họa, hãy đánh giá đội bóng thực tế sau khi tham gia trận.',
        true
      );
      return;
    }
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi đăng đánh giá.', true);
      return;
    }
    if (text.trim().length < 2) {
      onNotify('Vui lòng nhập nhận xét tối thiểu 2 ký tự.', true);
      return;
    }
    setBusy(true);
    try {
      await addDoc(collection(db, 'reviews'), {
        teamId: targetTeam.id,
        teamName: sanitizeText(targetTeam.name, BLUEPRINT_LIMITS.teamNameMax),
        authorUid: user.uid,
        authorName: sanitizeText(
          profile?.displayName || user.displayName || 'Cầu thủ',
          BLUEPRINT_LIMITS.displayNameMax
        ),
        rating: score,
        comment: sanitizeText(text, BLUEPRINT_LIMITS.reviewCommentMax),
        isPublic: true,
        createdAt: serverTimestamp(),
      });
      onDone();
      onNotify('Đã gửi đánh giá uy tín cho đội bóng.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gửi đánh giá.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeam) return;
    await submitReviewForTeam(
      selectedTeam,
      rating,
      comment,
      () => {
        setComment('');
        setRating(5);
      },
      setSubmittingReview
    );
  };

  const handleSubmitMyTeamReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMyTeam) return;
    await submitReviewForTeam(
      activeMyTeam,
      myTeamRating,
      myTeamComment,
      () => {
        setMyTeamComment('');
        setMyTeamRating(5);
      },
      setSubmittingMyTeamReview
    );
  };

  const handleJoinTeam = async () => {
    if (!selectedTeam) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    if (selectedTeam.id.startsWith('showcase-')) {
      onNotify(
        'Đây là đội bóng mẫu minh họa. Bạn có thể tạo đội bóng thật ở mục Tạo trận hoặc tham gia các đội bóng thật đã đăng ký.',
        true
      );
      return;
    }
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ trước khi thanh toán gia nhập đội.', true);
      return;
    }
    setJoiningTeam(true);
    setJoinInsufficientError(false);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/teams/${selectedTeam.id}/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ position: joinPosition }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'INSUFFICIENT_BALANCE') {
          setJoinInsufficientError(true);
        }
        throw new Error(data.error || 'Không thể thanh toán gia nhập đội bóng.');
      }
      await refreshProfileFromServer();
      const joinedId = selectedTeam.id;
      setMyJoinedTeamIds((prev) => Array.from(new Set([...prev, joinedId])));
      setActiveMyTeamId(joinedId);
      setFolderTab('my_team');
      onSelectTeam(null);
      onNotify(
        `Chào mừng! Bạn đã thanh toán ${formatVND(Number(data.feePaid || 0))} và trở thành thành viên của ${selectedTeam.name}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gia nhập đội bóng.', true);
    } finally {
      setJoiningTeam(false);
    }
  };

  const handleAdminDeleteTeam = async (team: HubTeam) => {
    if (!isAdminUser || team.id.startsWith('showcase-')) return;
    setDeletingTeamId(team.id);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/admin/teams/${team.id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { error?: string; code?: string };
      if (!res.ok) {
        if (res.status === 503 && json.code === 'FIRESTORE_IAM_REQUIRED') {
          await deleteDoc(doc(db, 'teams', team.id, 'private', 'contact')).catch(() => {});
          await deleteDoc(doc(db, 'teams', team.id));
        } else {
          throw new Error(json.error || 'Không thể xóa đội bóng.');
        }
      }
      setConfirmDeleteTeamId(null);
      if (selectedTeam?.id === team.id) {
        onSelectTeam(null);
      }
      onNotify(`Admin đã xóa đội bóng "${team.name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xóa đội bóng.', true);
    } finally {
      setDeletingTeamId(null);
    }
  };

  const walletBalance = wallet?.availableBalance ?? profile?.walletBalance ?? 0;

  const activeMyTeamStats = activeMyTeam
    ? teamStatsMap.get(activeMyTeam.id) || {
        avgStars: activeMyTeam.stars,
        totalReviews: activeMyTeam.reviewCount,
        completedMatches: activeMyTeam.matchesCount || 0,
        waitingMatches: 0,
        matchedUpcoming: 0,
        openMatches: 0,
        reputationScore: 0,
      }
    : null;

  const displayedScheduleMatches =
    scheduleFilter === 'waiting'
      ? activeMyTeamMatches.waiting
      : scheduleFilter === 'matched'
      ? activeMyTeamMatches.matched
      : activeMyTeamMatches.completed;

  const otherTeamsCount =
    myJoinedTeams.length > 0
      ? activeTeams.filter((t) => !myJoinedTeamIds.includes(t.id)).length
      : activeTeams.length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Câu lạc bộ bóng đá phong trào
          </p>
          <h1 className="text-3xl font-extrabold text-zinc-950 tracking-tight mt-1">
            {folderTab === 'my_team' && activeMyTeam
              ? `Hồ sơ đội bóng · ${activeMyTeam.name}`
              : 'Đội bóng & Bảng xếp hạng uy tín'}
          </h1>
        </div>
        <button
          type="button"
          onClick={onOpenOwnerWorkspace}
          className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
        >
          Tạo đội bóng (Phí {formatVND(settings.teamCreationFee ?? 49000)} · 1 lần)
        </button>
      </div>

      {/* Two-Folder Navigation inside Teams */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 gap-1 shadow-xs">
          {myJoinedTeams.length > 0 && (
            <button
              type="button"
              onClick={() => setFolderTab('my_team')}
              className={`px-4 py-2.5 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                folderTab === 'my_team'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Shield className="w-4 h-4" />
              Đội bóng của tôi
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-extrabold tabular-nums ${
                  folderTab === 'my_team'
                    ? 'bg-white/20 text-white'
                    : 'bg-emerald-50 text-emerald-800'
                }`}
              >
                {myJoinedTeams.length}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setFolderTab('other_teams')}
            className={`px-4 py-2.5 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              folderTab === 'other_teams'
                ? 'bg-zinc-950 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <FolderOpen className="w-4 h-4" />
            {myJoinedTeams.length > 0
              ? 'Các đội khác & Bảng xếp hạng'
              : 'Bảng xếp hạng & Khám phá đội bóng'}
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] font-extrabold tabular-nums ${
                folderTab === 'other_teams'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {otherTeamsCount}
            </span>
          </button>
        </div>

        {checkingJoinedTeams && (
          <span className="text-xs text-slate-500">Đang kiểm tra đội bóng bạn đã tham gia...</span>
        )}
      </div>

      {/* ===================================================================== */}
      {/* FOLDER 1: MY JOINED TEAM HUB                                          */}
      {/* ===================================================================== */}
      {folderTab === 'my_team' && activeMyTeam && activeMyTeamStats && (
        <div className="space-y-8">
          {/* Switcher if user joined multiple teams */}
          {myJoinedTeams.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-3">
              <span className="text-xs font-bold text-slate-600 px-1">Đội bạn tham gia:</span>
              {myJoinedTeams.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveMyTeamId(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    activeMyTeam.id === t.id
                      ? 'bg-zinc-950 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <span className="font-mono text-emerald-500">{t.shortCode}</span>
                  <span>{t.name}</span>
                </button>
              ))}
            </div>
          )}

          {/* 1. Team Profile Hero Banner */}
          <div className="bg-zinc-950 text-white rounded-2xl border border-emerald-900/70 overflow-hidden shadow-sm">
            <div className="p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="flex items-start gap-4 sm:gap-5">
                <div className="w-20 h-20 rounded-2xl overflow-hidden bg-zinc-900 border-2 border-emerald-500/40 shrink-0">
                  <ResilientImage
                    src={activeMyTeam.logoUrl || HUB_IMAGES.teamCrest}
                    alt={activeMyTeam.name}
                    title={activeMyTeam.shortCode}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono text-xs font-bold">
                      {activeMyTeam.shortCode}
                    </span>
                    <span className="px-2.5 py-0.5 rounded bg-white/10 text-emerald-300 text-xs font-bold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {user && activeMyTeam.ownerId === user.uid
                        ? 'Chủ đội bóng'
                        : 'Thành viên chính thức'}
                    </span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                    {activeMyTeam.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                      {activeMyTeam.area}
                    </span>
                    <span>Đội trưởng: {activeMyTeam.ownerName}</span>
                    {myTeamContact.phone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-emerald-400" />
                        {myTeamContact.phone}
                      </span>
                    )}
                    {myTeamContact.email && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5 text-emerald-400" />
                        {myTeamContact.email}
                      </span>
                    )}
                  </div>
                  {activeMyTeam.description && (
                    <p className="text-sm text-slate-300 max-w-2xl pt-1 leading-relaxed">
                      {activeMyTeam.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => scrollToTeamChat(null)}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  Chat với đội
                </button>
                {user && activeMyTeam.ownerId === user.uid && (
                  <button
                    type="button"
                    onClick={onOpenOwnerWorkspace}
                    className="px-4 py-2.5 bg-white text-zinc-950 hover:bg-slate-100 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                  >
                    Tạo trận & Quản lý đội
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFolderTab('other_teams')}
                  className="px-4 py-2.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trophy className="w-4 h-4 text-amber-400" />
                  Xem BXH các đội khác
                </button>
              </div>
            </div>

            {/* 4 Key Stats Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-white/10 bg-white/[0.03] divide-x divide-y lg:divide-y-0 divide-white/10">
              <div className="p-4 sm:px-6">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Uy tín đội bóng
                </span>
                <p className="text-lg font-extrabold mt-1 inline-flex items-center gap-1.5 tabular-nums">
                  <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                  {activeMyTeamStats.avgStars.toFixed(1)}
                  <span className="text-xs font-normal text-slate-400">
                    ({activeMyTeamStats.totalReviews} đánh giá)
                  </span>
                </p>
              </div>
              <div className="p-4 sm:px-6">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Trận đã hoàn thành
                </span>
                <p className="text-lg font-extrabold mt-1 text-emerald-400 tabular-nums">
                  {activeMyTeamStats.completedMatches} trận
                </p>
              </div>
              <div className="p-4 sm:px-6">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Lịch đấu sắp tới
                </span>
                <p className="text-lg font-extrabold mt-1 tabular-nums">
                  {activeMyTeamMatches.waiting.length} đang tìm ·{' '}
                  {activeMyTeamMatches.matched.length} đã ghép
                </p>
              </div>
              <div className="p-4 sm:px-6">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Quân số hiện tại
                </span>
                <p className="text-lg font-extrabold mt-1 tabular-nums">
                  {myTeamMembers.length || activeMyTeam.memberCount || 1} thành viên
                </p>
              </div>
            </div>
          </div>

          {/* 1.5 Internal Team Chat (Group + 1-on-1 Teammate Messaging) */}
          <TeamChatPanel
            team={activeMyTeam}
            members={myTeamMembers}
            selectedRecipientUid={chatRecipientUid}
            onSelectRecipient={setChatRecipientUid}
            onNotify={onNotify}
          />

          {/* 2. Team Match Schedule: Đang tìm trận & Đã tìm trận để tham gia */}
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  Lịch thi đấu của đội
                </p>
                <h3 className="text-xl font-extrabold text-zinc-950 mt-0.5">
                  Các trận đang tìm trận & đã tìm trận để tham gia
                </h3>
              </div>
              <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setScheduleFilter('waiting')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    scheduleFilter === 'waiting'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Swords className="w-3.5 h-3.5" />
                  Đang tìm trận ({activeMyTeamMatches.waiting.length})
                </button>
                <button
                  type="button"
                  onClick={() => setScheduleFilter('matched')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    scheduleFilter === 'matched'
                      ? 'bg-zinc-950 text-white'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đã tìm trận ({activeMyTeamMatches.matched.length})
                </button>
                <button
                  type="button"
                  onClick={() => setScheduleFilter('completed')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    scheduleFilter === 'completed'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5" />
                  Đã hoàn thành ({activeMyTeamMatches.completed.length})
                </button>
              </div>
            </div>

            {displayedScheduleMatches.length === 0 ? (
              <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-2">
                <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-zinc-900">
                  {scheduleFilter === 'waiting'
                    ? 'Đội hiện chưa có trận nào đang tìm đối thủ.'
                    : scheduleFilter === 'matched'
                    ? 'Đội hiện chưa có trận nào đã ghép kèo sắp tới.'
                    : 'Đội chưa có trận đấu nào hoàn thành trong lịch sử.'}
                </p>
                {user && activeMyTeam.ownerId === user.uid && scheduleFilter !== 'completed' && (
                  <button
                    type="button"
                    onClick={onOpenOwnerWorkspace}
                    className="mt-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    Tạo trận mới ngay
                  </button>
                )}
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {displayedScheduleMatches.map((m) => {
                  const remaining = Math.max(0, m.slotsNeeded - m.slotsFilled);
                  const isMatched = m.pairingStatus === 'matched' && Boolean(m.opponentTeamName);
                  const myApp = myApplications.find(
                    (a) =>
                      a.matchId === m.id && ['pending', 'approved', 'paid'].includes(a.status)
                  );
                  const isHostOwner = Boolean(user && m.ownerId === user.uid);
                  const isGuestOpen = m.allowGuestPlayers !== false;

                  return (
                    <div
                      key={m.id}
                      className="border border-slate-200 hover:border-emerald-700 rounded-xl p-4 flex flex-col justify-between gap-4 transition-colors bg-white"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              m.status === 'completed'
                                ? 'bg-slate-200 text-slate-800'
                                : isMatched
                                ? 'bg-zinc-950 text-emerald-400'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {m.status === 'completed'
                              ? 'Đã hoàn thành'
                              : isMatched
                              ? 'Đã tìm trận (Đã ghép kèo)'
                              : 'Đang tìm trận (Chờ đối thủ)'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                              isGuestOpen
                                ? 'bg-emerald-50 text-emerald-800'
                                : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {isGuestOpen ? (
                              <Globe className="w-3 h-3" />
                            ) : (
                              <Lock className="w-3 h-3" />
                            )}
                            {isGuestOpen ? 'Mở khách vãn lai' : 'Đá nội bộ'}
                          </span>
                        </div>

                        <div className="text-xs font-bold text-zinc-900 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                          <span className="truncate">{m.teamName}</span>
                          <span className="text-[10px] font-black text-emerald-700 uppercase shrink-0">
                            VS
                          </span>
                          <span
                            className={`truncate text-right ${
                              isMatched ? 'text-zinc-950' : 'text-amber-700 italic font-semibold'
                            }`}
                          >
                            {isMatched ? m.opponentTeamName : 'Đang chờ đội ghép'}
                          </span>
                        </div>

                        <h4 className="text-base font-extrabold text-zinc-950">{m.title}</h4>

                        <div className="text-xs text-slate-600 space-y-1">
                          <p className="flex items-center gap-2 tabular-nums">
                            <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>
                              {m.matchDate} · {m.startTime} - {m.endTime} · Sân {m.fieldType}
                            </span>
                          </p>
                          <p className="flex items-start gap-2">
                            <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                            <span className="line-clamp-1">{m.pitchAddress}</span>
                          </p>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs tabular-nums">
                          <span className="text-slate-500">
                            {m.slotsFilled}/{m.slotsNeeded} cầu thủ ·{' '}
                          </span>
                          <strong className="text-emerald-700 text-sm">
                            {formatVND(m.pricePerPlayer)}
                          </strong>
                        </div>

                        {m.status === 'completed' ? (
                          <button
                            type="button"
                            onClick={() => onSelectMatch(m)}
                            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg cursor-pointer"
                          >
                            Xem chi tiết
                          </button>
                        ) : myApp ? (
                          <button
                            type="button"
                            onClick={() => onSelectMatch(m)}
                            className="px-3.5 py-2 bg-emerald-100 text-emerald-900 text-xs font-bold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {myApp.status === 'paid' ? 'Đã tham gia & trả phí' : 'Xem suất của bạn'}
                          </button>
                        ) : isHostOwner ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {!isMatched && m.status === 'open' && !m.id.startsWith('showcase-') && (
                              confirmCancelMatchId === m.id ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={cancellingMatchId === m.id}
                                    onClick={() => void handleCancelMatchSearch(m)}
                                    className="px-3 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
                                  >
                                    {cancellingMatchId === m.id ? 'Đang hủy...' : 'Xác nhận hủy'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelMatchId(null)}
                                    className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                                  >
                                    Không
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelMatchId(m.id)}
                                  className="px-3 py-2 border border-red-300 text-red-700 hover:bg-red-50 text-xs font-bold rounded-lg cursor-pointer"
                                >
                                  Hủy tìm trận
                                </button>
                              )
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectMatch(m)}
                              className="px-3.5 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                            >
                              Chi tiết trận của bạn
                            </button>
                          </div>
                        ) : m.status === 'open' && remaining > 0 ? (
                          <button
                            type="button"
                            onClick={() => onSelectMatch(m)}
                            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                          >
                            Tham gia trận ({formatVND(m.pricePerPlayer)})
                          </button>
                        ) : (
                          <span className="px-3 py-1.5 bg-slate-100 text-slate-600 text-xs font-bold rounded-lg">
                            Đã đủ người
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. Team Posted Photos Gallery */}
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 inline-flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5" />
                  Khoảnh khắc câu lạc bộ
                </p>
                <h3 className="text-xl font-extrabold text-zinc-950 mt-0.5">
                  Hình đội bóng đăng ({myTeamPhotos.length})
                </h3>
              </div>
              {user && !activeMyTeam.id.startsWith('showcase-') && (
                <button
                  type="button"
                  onClick={() => setPhotoFormOpen((v) => !v)}
                  className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4" />
                  {photoFormOpen ? 'Đóng khung đăng ảnh' : 'Đăng hình đội bóng'}
                </button>
              )}
            </div>

            {photoFormOpen && (
              <form
                onSubmit={handleUploadTeamPhoto}
                className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
              >
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700">
                      Chọn ảnh từ thiết bị (tự động tối ưu dung lượng)
                    </label>
                    <label className="flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-slate-300 hover:border-emerald-700 rounded-xl bg-white text-xs font-bold text-slate-700 cursor-pointer transition-colors">
                      <Upload className="w-4 h-4 text-emerald-700" />
                      Tải ảnh từ máy tính / điện thoại
                      <input
                        type="file"
                        accept={ALLOWED_IMAGE_ACCEPT}
                        disabled={uploadingPhoto}
                        onChange={(e) => void handlePhotoFileChange(e)}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700">
                      Hoặc dán đường dẫn ảnh (https://...)
                    </label>
                    <input
                      type="url"
                      value={photoUrlInput.startsWith('data:') ? '' : photoUrlInput}
                      onChange={(e) => setPhotoUrlInput(e.target.value)}
                      placeholder="https://example.com/team-photo.jpg"
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>
                </div>

                {photoUrlInput && isSafePhotoUrl(photoUrlInput) && (
                  <div className="flex items-center gap-4 bg-white border border-slate-200 rounded-xl p-3">
                    <img
                      src={photoUrlInput}
                      alt="Xem trước hình đội bóng"
                      className="w-24 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                    />
                    <div className="text-xs text-slate-600 flex-1">
                      <p className="font-bold text-emerald-800">Ảnh đã sẵn sàng đăng lên hồ sơ đội</p>
                      <button
                        type="button"
                        onClick={() => setPhotoUrlInput('')}
                        className="text-red-600 font-semibold mt-1 hover:underline cursor-pointer"
                      >
                        Bỏ chọn ảnh này
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Chú thích hình ảnh (tuỳ chọn)
                  </label>
                  <input
                    type="text"
                    value={photoCaption}
                    onChange={(e) => setPhotoCaption(e.target.value)}
                    maxLength={240}
                    placeholder="VD: Ảnh chụp toàn đội sau trận thắng 5-3 tối thứ 7..."
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPhotoFormOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-zinc-950 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={uploadingPhoto || !photoUrlInput}
                    className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                  >
                    {uploadingPhoto ? 'Đang đăng ảnh...' : 'Đăng ảnh lên hồ sơ đội'}
                  </button>
                </div>
              </form>
            )}

            {myTeamPhotos.length === 0 ? (
              <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-2">
                <Camera className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-zinc-900">Đội bóng chưa đăng hình ảnh nào</p>
                <p className="text-xs text-slate-600">
                  Chủ đội hoặc thành viên có thể bấm <strong>Đăng hình đội bóng</strong> để lưu giữ khoảnh khắc thi đấu, áo đấu và hình tập thể.
                </p>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {myTeamPhotos.map((photo) => {
                  const canDelete = Boolean(
                    user &&
                      (isAdminUser ||
                        photo.ownerId === user.uid ||
                        photo.authorUid === user.uid)
                  );
                  return (
                    <div
                      key={photo.id}
                      className="group border border-slate-200 rounded-xl overflow-hidden bg-white flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxPhoto(photo)}
                        className="aspect-[4/3] w-full bg-zinc-900 overflow-hidden cursor-pointer relative"
                      >
                        <ResilientImage
                          src={photo.imageUrl}
                          alt={photo.caption || activeMyTeam.name}
                          title={activeMyTeam.name}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      </button>
                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                        {photo.caption ? (
                          <p className="text-xs text-slate-800 leading-relaxed line-clamp-2">
                            {photo.caption}
                          </p>
                        ) : (
                          <p className="text-xs text-slate-400 italic">Ảnh hoạt động của đội</p>
                        )}
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                          <span className="truncate">
                            Đăng bởi <strong className="text-slate-700">{photo.authorName}</strong>
                            {photo.createdAtFormatted ? ` · ${photo.createdAtFormatted}` : ''}
                          </span>
                          {canDelete && (
                            <button
                              type="button"
                              disabled={deletingPhotoId === photo.id}
                              onClick={() => void handleDeleteTeamPhoto(activeMyTeam.id, photo.id)}
                              className="text-red-600 hover:text-red-700 font-semibold inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Xóa
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3.5 Interactive Team Tactical Formation Pitch */}
          <TeamTacticalPitch
            team={activeMyTeam}
            teamMembers={myTeamMembers}
            userAvatarMap={userAvatarMap}
            playerCombines={playerCombines}
            publicUsers={publicUsers}
            communityProfiles={communityProfiles}
            onNotify={onNotify}
          />

          {/* 4. Squad Roster & Team Reviews */}
          <div className="grid lg:grid-cols-2 gap-6">
            {/* Roster */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-extrabold text-zinc-950 flex items-center gap-2">
                  <Users className="w-5 h-5 text-emerald-700" />
                  Thành viên đội bóng ({myTeamMembers.length || activeMyTeam.memberCount || 1})
                </h3>
                <span className="text-[11px] font-medium text-slate-500">
                  Bấm ảnh xem thẻ chỉ số
                </span>
              </div>
              {myTeamMembers.length === 0 ? (
                <p className="text-xs text-slate-500">Chưa có danh sách thành viên chi tiết.</p>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {myTeamMembers.map((m) => {
                    const ovr = playerCombines[m.uid]?.overall;
                    return (
                      <div
                        key={m.uid}
                        className="p-3 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => openRosterPlayerCard(m, activeMyTeam.name)}
                          className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
                          title={`Bấm xem thẻ chỉ số của ${m.name}`}
                        >
                          <div className="relative shrink-0">
                            <UserAvatar
                              src={userAvatarMap?.[m.uid]}
                              name={m.name}
                              sizeClass="w-8 h-8"
                              roundedClass="rounded-lg"
                              className="group-hover:ring-2 group-hover:ring-emerald-500 transition"
                            />
                            {ovr && (
                              <span className="absolute -top-1.5 -right-1.5 px-1 py-[1px] rounded bg-amber-400 text-zinc-950 text-[9px] font-black leading-tight tabular-nums">
                                {ovr}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-zinc-950 group-hover:text-emerald-700 truncate transition-colors">
                              {m.name}
                            </p>
                            <p className="text-slate-500 truncate">{m.position}</p>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                              m.role === 'owner'
                                ? 'bg-emerald-100 text-emerald-900'
                                : m.role === 'captain'
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {m.role === 'owner'
                              ? 'Chủ đội'
                              : m.role === 'captain'
                                ? 'Đội trưởng'
                                : 'Thành viên'}
                          </span>
                          {user && m.uid !== user.uid && (
                            <button
                              type="button"
                              onClick={() => scrollToTeamChat(m.uid)}
                              className="px-2 py-1 rounded-lg bg-zinc-950 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              title={`Nhắn riêng cho ${m.name}`}
                            >
                              <MessageSquare className="w-3 h-3" />
                              Nhắn
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Reviews */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <h3 className="text-lg font-extrabold text-zinc-950 flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-500 fill-amber-500" />
                Đánh giá uy tín đội ({reviews.filter((r) => r.teamId === activeMyTeam.id).length})
              </h3>
              <form
                onSubmit={handleSubmitMyTeamReview}
                className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Chấm điểm uy tín</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setMyTeamRating(s)}
                        className="p-0.5 cursor-pointer"
                        aria-label={`${s} sao`}
                      >
                        <Star
                          className={`w-5 h-5 ${
                            s <= myTeamRating
                              ? 'text-amber-500 fill-amber-500'
                              : 'text-slate-300'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={myTeamComment}
                  onChange={(e) => setMyTeamComment(e.target.value)}
                  placeholder="Chia sẻ nhận xét về tinh thần thi đấu và tổ chức của đội..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingMyTeamReview}
                    className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {submittingMyTeamReview ? 'Đang gửi...' : 'Gửi đánh giá'}
                  </button>
                </div>
              </form>

              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {reviews.filter((r) => r.teamId === activeMyTeam.id).length === 0 ? (
                  <p className="text-xs text-slate-500">Chưa có đánh giá nào cho đội bóng này.</p>
                ) : (
                  reviews
                    .filter((r) => r.teamId === activeMyTeam.id)
                    .map((r) => (
                      <div key={r.id} className="p-3 border border-slate-200 rounded-xl space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <UserAvatar
                              src={userAvatarMap?.[r.authorUid]}
                              name={r.authorName}
                              sizeClass="w-6 h-6"
                            />
                            <span className="font-bold text-zinc-950 truncate">{r.authorName}</span>
                          </div>
                          <span className="text-amber-600 font-bold tabular-nums shrink-0">
                            {r.rating} ★ · {r.createdAtFormatted}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700">{r.comment}</p>
                      </div>
                    ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* FOLDER 2: OTHER TEAMS & REPUTATION / COMPLETED-MATCHES LEADERBOARD    */}
      {/* ===================================================================== */}
      {folderTab === 'other_teams' && (
        <div className="space-y-8">
          {/* Leaderboard Section */}
          <section className="bg-zinc-950 text-white rounded-2xl border border-emerald-900/70 p-6 sm:p-7 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-amber-400 inline-flex items-center gap-1.5">
                  <Trophy className="w-4 h-4" />
                  Bảng xếp hạng câu lạc bộ
                </p>
                <h2 className="text-2xl font-extrabold tracking-tight mt-1">
                  Đội bóng uy tín & hoàn thành nhiều trận
                </h2>
              </div>

              <div className="inline-flex flex-wrap rounded-xl bg-white/10 p-1 gap-1 text-xs font-bold">
                {(
                  [
                    { id: 'combined', label: 'Tổng hợp uy tín' },
                    { id: 'reputation', label: 'Đánh giá ★ cao nhất' },
                    { id: 'matches', label: 'Nhiều trận hoàn thành nhất' },
                  ] as { id: LeaderboardSort; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLeaderboardSort(opt.id)}
                    className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                      leaderboardSort === opt.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Top 3 Podium Cards */}
            {rankedTeams.length > 0 && (
              <div className="grid md:grid-cols-3 gap-4">
                {rankedTeams.slice(0, 3).map((team, idx) => {
                  const stats = teamStatsMap.get(team.id);
                  const rankStyles = [
                    'border-amber-400/70 bg-amber-500/10',
                    'border-slate-300/40 bg-white/[0.06]',
                    'border-orange-400/40 bg-orange-500/10',
                  ];
                  const medalColors = [
                    'bg-amber-400 text-zinc-950',
                    'bg-slate-200 text-zinc-950',
                    'bg-orange-400 text-zinc-950',
                  ];
                  const isMine = myJoinedTeamIds.includes(team.id);

                  return (
                    <button
                      key={team.id}
                      type="button"
                      onClick={() => onSelectTeam(team)}
                      className={`text-left rounded-xl border p-4 space-y-3 hover:border-emerald-400 transition-colors cursor-pointer ${rankStyles[idx]}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-black tabular-nums ${medalColors[idx]}`}
                        >
                          <Award className="w-3.5 h-3.5" />
                          Hạng #{idx + 1}
                        </span>
                        {isMine && (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                            Đội của bạn
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl overflow-hidden bg-zinc-900 border border-white/15 shrink-0">
                          <ResilientImage
                            src={team.logoUrl || HUB_IMAGES.teamCrest}
                            alt={team.name}
                            title={team.shortCode}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-white truncate">{team.name}</p>
                          <p className="text-xs text-slate-300 truncate">{team.area}</p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10 text-xs tabular-nums">
                        <div>
                          <span className="text-slate-400 block text-[11px]">Uy tín</span>
                          <span className="font-extrabold text-amber-300 inline-flex items-center gap-1">
                            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                            {(stats?.avgStars ?? team.stars).toFixed(1)} ({stats?.totalReviews ?? 0})
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Đã hoàn thành</span>
                          <span className="font-extrabold text-emerald-400">
                            {stats?.completedMatches ?? 0} trận
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Full Leaderboard Table */}
            <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/[0.03]">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/5 text-slate-300 uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Hạng</th>
                    <th className="py-3 px-4">Đội bóng</th>
                    <th className="py-3 px-4">Khu vực</th>
                    <th className="py-3 px-4">Uy tín</th>
                    <th className="py-3 px-4">Hoàn thành</th>
                    <th className="py-3 px-4">Thành viên</th>
                    <th className="py-3 px-4 text-right">Hồ sơ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {rankedTeams.map((team, idx) => {
                    const stats = teamStatsMap.get(team.id);
                    const isMine = myJoinedTeamIds.includes(team.id);
                    return (
                      <tr
                        key={team.id}
                        onClick={() => onSelectTeam(team)}
                        className="hover:bg-white/5 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 font-black tabular-nums text-emerald-400">
                          #{idx + 1}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg overflow-hidden bg-zinc-900 border border-white/15 shrink-0">
                              <ResilientImage
                                src={team.logoUrl || HUB_IMAGES.teamCrest}
                                alt={team.name}
                                title={team.shortCode}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-white truncate flex items-center gap-1.5">
                                <span>{team.name}</span>
                                {isMine && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                                    Đội bạn
                                  </span>
                                )}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {team.shortCode} · {team.ownerName}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-300 whitespace-nowrap">{team.area}</td>
                        <td className="py-3 px-4 font-bold text-amber-300 tabular-nums whitespace-nowrap">
                          ★ {(stats?.avgStars ?? team.stars).toFixed(1)}{' '}
                          <span className="text-slate-400 font-normal">
                            ({stats?.totalReviews ?? 0})
                          </span>
                        </td>
                        <td className="py-3 px-4 font-extrabold text-emerald-400 tabular-nums whitespace-nowrap">
                          {stats?.completedMatches ?? 0} trận
                        </td>
                        <td className="py-3 px-4 text-slate-300 tabular-nums whitespace-nowrap">
                          {team.memberCount ?? 1} người
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <span className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-emerald-600 text-white font-semibold">
                            Xem đội
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Directory Filters & Cards */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xl font-extrabold text-zinc-950">
                  {myJoinedTeams.length > 0 && !showAllTeamsInDirectory
                    ? 'Danh sách các đội bóng khác'
                    : 'Tất cả đội bóng trong hệ thống'}
                </h3>
                <p className="text-xs text-slate-600">
                  Bấm vào từng đội để xem hồ sơ chi tiết, kho ảnh, đánh giá và đăng ký gia nhập.
                </p>
              </div>
              {myJoinedTeams.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllTeamsInDirectory((v) => !v)}
                  className="px-3.5 py-2 border border-slate-300 bg-white hover:border-emerald-700 text-xs font-bold text-slate-700 rounded-lg cursor-pointer"
                >
                  {showAllTeamsInDirectory ? 'Chỉ hiện các đội khác' : 'Hiện cả đội của tôi'}
                </button>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 grid sm:grid-cols-3 gap-3">
              <div className="relative sm:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm theo tên đội, đội trưởng, khu vực..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              <select
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
              >
                <option value="">Tất cả khu vực</option>
                {AREAS_LIST.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            {otherTeamsDirectory.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                <p className="text-base font-bold text-zinc-950">Không tìm thấy đội bóng phù hợp</p>
                <p className="text-xs text-slate-600">
                  Thử đổi bộ lọc khu vực hoặc từ khóa tìm kiếm để khám phá thêm các đội khác.
                </p>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {otherTeamsDirectory.map((team) => {
                  const stats = teamStatsMap.get(team.id);
                  const avgStars = stats?.avgStars ?? team.stars;
                  const totalReviews = stats?.totalReviews ?? team.reviewCount;
                  const completedCount = stats?.completedMatches ?? (team.matchesCount || 0);
                  const openCount = stats?.openMatches ?? 0;
                  const rankIndex = rankedTeams.findIndex((r) => r.id === team.id);

                  return (
                    <div
                      key={team.id}
                      onClick={() => onSelectTeam(team)}
                      className="bg-white border border-slate-200 hover:border-emerald-700 rounded-xl p-5 flex flex-col justify-between space-y-4 cursor-pointer transition-colors"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center gap-3.5">
                          <div className="w-14 h-14 rounded-xl overflow-hidden bg-zinc-900 border border-slate-200 shrink-0">
                            <ResilientImage
                              src={team.logoUrl || HUB_IMAGES.teamCrest}
                              alt={team.name}
                              title={team.shortCode}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono font-bold text-emerald-700 truncate">
                                {team.shortCode} · {team.ownerName}
                              </span>
                              {rankIndex >= 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-black shrink-0 tabular-nums">
                                  #{rankIndex + 1}
                                </span>
                              )}
                            </div>
                            <h3 className="text-base font-bold text-zinc-950 truncate">
                              {team.name}
                            </h3>
                            <p className="text-xs text-slate-600 flex items-center gap-1 mt-0.5 truncate">
                              <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              {team.area}
                            </p>
                          </div>
                        </div>
                        <p className="text-sm text-slate-600 line-clamp-2 leading-relaxed">
                          {team.description}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 font-bold text-zinc-950 tabular-nums">
                            <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                            {avgStars.toFixed(1)} ({totalReviews})
                          </span>
                          <span className="font-semibold text-emerald-800 tabular-nums">
                            {completedCount} hoàn thành · {openCount} đang mở
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200">
                          <span className="text-slate-600 tabular-nums">
                            {team.memberCount ?? 1} thành viên
                          </span>
                          <span className="font-extrabold text-zinc-950 tabular-nums">
                            Phí gia nhập: {formatVND(team.joinFee ?? 100000)}
                          </span>
                        </div>
                        {isAdminUser && !team.id.startsWith('showcase-') && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="pt-1 flex items-center justify-end gap-1.5"
                          >
                            {confirmDeleteTeamId === team.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={deletingTeamId === team.id}
                                  onClick={() => void handleAdminDeleteTeam(team)}
                                  className="px-2.5 py-1 bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold rounded-md cursor-pointer"
                                >
                                  {deletingTeamId === team.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTeamId(null)}
                                  className="px-2 py-1 border border-slate-300 text-slate-700 text-[11px] font-semibold rounded-md cursor-pointer"
                                >
                                  Hủy
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTeamId(team.id)}
                                className="px-2.5 py-1 border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                Xóa đội (Admin)
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TEAM DETAIL MODAL (FOR EXPLORING OTHER TEAMS & JOINING)               */}
      {/* ===================================================================== */}
      {selectedTeam && (
        <div
          onClick={() => onSelectTeam(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl border border-slate-200 my-6"
          >
            <div className="bg-zinc-950 text-white px-6 py-5 flex items-center justify-between border-b border-emerald-900">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-14 h-14 rounded-xl overflow-hidden bg-zinc-900 border border-white/15 shrink-0">
                  <ResilientImage
                    src={selectedTeam.logoUrl || HUB_IMAGES.teamCrest}
                    alt={selectedTeam.name}
                    title={selectedTeam.shortCode}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-emerald-400 font-semibold truncate">
                    {selectedTeam.shortCode} · Đội trưởng: {selectedTeam.ownerName}
                  </p>
                  <h2 className="text-xl font-extrabold truncate">{selectedTeam.name}</h2>
                  <p className="text-xs text-slate-300">
                    {selectedTeam.area} ·{' '}
                    {teamStatsMap.get(selectedTeam.id)?.completedMatches ??
                      selectedTeam.matchesCount ??
                      0}{' '}
                    trận đã hoàn thành
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isAdminUser &&
                  !selectedTeam.id.startsWith('showcase-') &&
                  (confirmDeleteTeamId === selectedTeam.id ? (
                    <>
                      <button
                        type="button"
                        disabled={deletingTeamId === selectedTeam.id}
                        onClick={() => void handleAdminDeleteTeam(selectedTeam)}
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold cursor-pointer"
                      >
                        {deletingTeamId === selectedTeam.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTeamId(null)}
                        className="px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        Hủy
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTeamId(selectedTeam.id)}
                      className="inline-flex items-center gap-1.5 text-red-200 bg-red-950/80 hover:bg-red-700 hover:text-white border border-red-800 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa đội
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => onSelectTeam(null)}
                  className="inline-flex items-center gap-1.5 text-white bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                  aria-label="Thoát"
                >
                  <X className="w-4 h-4" />
                  Thoát
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
              <p className="text-sm text-slate-700 leading-relaxed">{selectedTeam.description}</p>

              {/* Paid Team Membership Section */}
              {(() => {
                const fee = Math.max(10000, Number(selectedTeam.joinFee ?? 100000));
                const isOwnerOfTeam = Boolean(user && selectedTeam.ownerId === user.uid);
                const notEnough = Boolean(user && walletBalance < fee);
                return (
                  <div className="bg-zinc-950 text-white rounded-xl p-4 sm:p-5 border border-emerald-900 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                          Gia nhập đội bóng chính thức
                        </p>
                        <p className="text-lg font-extrabold mt-0.5 tabular-nums">
                          Phí gia nhập: {formatVND(fee)}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Thanh toán qua Ví nội bộ · Hỗ trợ nạp nhanh PayOS VietQR
                        </p>
                      </div>
                      {user && (
                        <div className="text-right text-xs">
                          <span className="text-slate-400 block">Số dư Ví hiện tại</span>
                          <span className="font-bold text-emerald-400 tabular-nums inline-flex items-center gap-1">
                            <Wallet className="w-3.5 h-3.5" />
                            {formatVND(walletBalance)}
                          </span>
                        </div>
                      )}
                    </div>

                    {selectedTeam.status === 'cancel_pending' ||
                    selectedTeam.status === 'cancelled' ? (
                      <div className="text-xs font-semibold text-amber-300 bg-amber-950/60 border border-amber-800 px-3 py-2 rounded-lg">
                        Đội bóng này đang chờ duyệt giải thể hoặc đã ngưng hoạt động, tạm thời không nhận thành viên mới.
                      </div>
                    ) : isOwnerOfTeam ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-2 text-xs font-bold text-emerald-300 bg-emerald-950/80 border border-emerald-800 px-3 py-2 rounded-lg">
                          <CheckCircle2 className="w-4 h-4" />
                          Bạn là Chủ đội bóng này
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveMyTeamId(selectedTeam.id);
                            setFolderTab('my_team');
                            onSelectTeam(null);
                          }}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg cursor-pointer"
                        >
                          Mở hồ sơ đội của tôi
                        </button>
                      </div>
                    ) : isMember ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-2 text-xs font-bold text-emerald-300 bg-emerald-950/80 border border-emerald-800 px-3 py-2 rounded-lg">
                          <CheckCircle2 className="w-4 h-4" />
                          Bạn đã là thành viên chính thức của đội bóng này
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveMyTeamId(selectedTeam.id);
                            setFolderTab('my_team');
                            onSelectTeam(null);
                            scrollToTeamChat(null);
                          }}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Mở hồ sơ &amp; Chat đội
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="grid sm:grid-cols-2 gap-3 items-end">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                              Vị trí bạn muốn đăng ký trong đội
                            </label>
                            <select
                              value={joinPosition}
                              onChange={(e) => setJoinPosition(e.target.value)}
                              className="w-full px-3 py-2 text-xs bg-zinc-900 border border-white/20 text-white rounded-lg"
                            >
                              {POSITIONS_LIST.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            disabled={joiningTeam}
                            onClick={() => void handleJoinTeam()}
                            className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <UserPlus className="w-4 h-4" />
                            {joiningTeam
                              ? 'Đang thanh toán...'
                              : user
                              ? `Trả ${formatVND(fee)} & Tham gia đội`
                              : 'Đăng nhập để trả phí & gia nhập'}
                          </button>
                        </div>
                        {(notEnough || joinInsufficientError) && user && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs text-amber-300">
                            <span>Số dư ví chưa đủ để thanh toán phí gia nhập đội.</span>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectTeam(null);
                                onOpenTopup();
                              }}
                              className="px-3 py-1.5 bg-amber-400 text-zinc-950 font-bold rounded-lg cursor-pointer"
                            >
                              Nạp tiền vào Ví ngay
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Team Posted Photos in Modal */}
              {selectedTeamPhotos.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
                    <Camera className="w-4 h-4 text-emerald-700" />
                    Hình đội bóng đăng ({selectedTeamPhotos.length})
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {selectedTeamPhotos.map((photo) => (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => setLightboxPhoto(photo)}
                        className="aspect-[4/3] rounded-lg overflow-hidden bg-zinc-900 border border-slate-200 cursor-pointer"
                      >
                        <ResilientImage
                          src={photo.imageUrl}
                          alt={photo.caption || selectedTeam.name}
                          title={selectedTeam.name}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Squad Roster */}
              {!selectedTeam.id.startsWith('showcase-') && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-700" />
                    Thành viên đội bóng ({teamMembers.length || selectedTeam.memberCount || 1})
                  </h3>
                  {teamMembers.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có danh sách thành viên chi tiết.</p>
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-2">
                      {teamMembers.map((m) => {
                        const ovr = playerCombines[m.uid]?.overall;
                        return (
                          <button
                            key={m.uid}
                            type="button"
                            onClick={() => openRosterPlayerCard(m, selectedTeam.name)}
                            className="p-2.5 border border-slate-200 hover:border-emerald-500 rounded-lg flex items-center justify-between gap-2 text-xs text-left transition cursor-pointer"
                            title={`Bấm xem thẻ chỉ số của ${m.name}`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="relative shrink-0">
                                <UserAvatar
                                  src={userAvatarMap?.[m.uid]}
                                  name={m.name}
                                  sizeClass="w-8 h-8"
                                  roundedClass="rounded-lg"
                                />
                                {ovr && (
                                  <span className="absolute -top-1 -right-1 px-1 rounded bg-amber-400 text-zinc-950 text-[9px] font-black leading-tight tabular-nums">
                                    {ovr}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-zinc-950 truncate">{m.name}</p>
                                <p className="text-slate-500 truncate">{m.position}</p>
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] shrink-0 ${
                                m.role === 'owner'
                                  ? 'bg-emerald-100 text-emerald-900'
                                  : m.role === 'captain'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {m.role === 'owner'
                                ? 'Chủ đội'
                                : m.role === 'captain'
                                  ? 'Đội trưởng'
                                  : 'Thành viên'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Team Tactical Formation Pitch (Read-only preview or editable if owner) */}
              {!selectedTeam.id.startsWith('showcase-') && (
                <TeamTacticalPitch
                  team={selectedTeam}
                  teamMembers={teamMembers}
                  userAvatarMap={userAvatarMap}
                  playerCombines={playerCombines}
                  publicUsers={publicUsers}
                  communityProfiles={communityProfiles}
                  readOnly={
                    !(
                      user &&
                      (isAdminUser ||
                        selectedTeam.ownerId === user.uid ||
                        teamMembers.some(
                          (m) =>
                            m.uid === user.uid &&
                            (m.role === 'owner' || m.role === 'captain'),
                        ))
                    )
                  }
                  onNotify={onNotify}
                />
              )}

              {/* Contact Info (Authenticated) */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-sm">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Thông tin liên hệ chủ đội
                </p>
                {user ? (
                  <div className="flex flex-wrap gap-6 text-slate-800">
                    <span className="inline-flex items-center gap-2">
                      <Phone className="w-4 h-4 text-emerald-700" />
                      {contactInfo.phone || 'Liên hệ qua trận đấu'}
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <Mail className="w-4 h-4 text-emerald-700" />
                      {contactInfo.email || 'Đã xác thực trên Football Match Hub'}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600">
                    Vui lòng{' '}
                    <button
                      type="button"
                      onClick={onRequireAuth}
                      className="text-emerald-700 font-semibold underline cursor-pointer"
                    >
                      đăng nhập
                    </button>{' '}
                    để xem thông tin liên hệ của chủ đội bóng.
                  </p>
                )}
              </div>

              {/* Team Upcoming Matches */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-700" />
                  Lịch trận đang tìm & đã ghép của đội
                </h3>
                {matches.filter(
                  (m) =>
                    (m.teamId === selectedTeam.id || m.opponentTeamId === selectedTeam.id) &&
                    (m.status === 'open' || m.status === 'full')
                ).length === 0 ? (
                  <p className="text-xs text-slate-500">Hiện đội chưa có lịch thi đấu sắp tới.</p>
                ) : (
                  <div className="space-y-2">
                    {matches
                      .filter(
                        (m) =>
                          (m.teamId === selectedTeam.id || m.opponentTeamId === selectedTeam.id) &&
                          (m.status === 'open' || m.status === 'full')
                      )
                      .map((m) => (
                        <div
                          key={m.id}
                          onClick={() => {
                            onSelectTeam(null);
                            onSelectMatch(m);
                          }}
                          className="p-3 border border-slate-200 hover:border-emerald-700 rounded-lg flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-zinc-950 truncate">{m.title}</p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {m.matchDate} · {m.startTime} · {m.fieldType} ·{' '}
                              {m.pairingStatus === 'matched' ? 'Đã ghép kèo' : 'Đang tìm trận'}
                            </p>
                          </div>
                          <span className="text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                            Còn {Math.max(0, m.slotsNeeded - m.slotsFilled)} chỗ
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {/* Reviews */}
              <div className="space-y-4 border-t border-slate-200 pt-5">
                <h3 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-700" />
                  Đánh giá từ người chơi
                </h3>

                <form
                  onSubmit={handleSubmitReview}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Chấm điểm uy tín đội
                    </span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setRating(s)}
                          className="p-0.5 cursor-pointer"
                          aria-label={`${s} sao`}
                        >
                          <Star
                            className={`w-5 h-5 ${
                              s <= rating ? 'text-amber-500 fill-amber-500' : 'text-slate-300'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Chia sẻ trải nghiệm tổ chức sân, đúng giờ, thái độ thi đấu..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      {submittingReview ? 'Đang gửi...' : 'Gửi đánh giá'}
                    </button>
                  </div>
                </form>

                <div className="space-y-2.5">
                  {reviews.filter((r) => r.teamId === selectedTeam.id).length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có đánh giá nào cho đội bóng này.</p>
                  ) : (
                    reviews
                      .filter((r) => r.teamId === selectedTeam.id)
                      .map((r) => (
                        <div
                          key={r.id}
                          className="p-3.5 border border-slate-200 rounded-lg space-y-1"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-zinc-950">{r.authorName}</span>
                            <span className="text-amber-600 font-bold tabular-nums">
                              {r.rating} ★ · {r.createdAtFormatted}
                            </span>
                          </div>
                          <p className="text-sm text-slate-700">{r.comment}</p>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-3xl w-full bg-zinc-950 rounded-2xl overflow-hidden border border-white/15 shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 text-white text-xs">
              <span className="truncate font-semibold">
                {lightboxPhoto.authorName}
                {lightboxPhoto.createdAtFormatted ? ` · ${lightboxPhoto.createdAtFormatted}` : ''}
              </span>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/10 hover:bg-white/20 rounded-lg font-bold cursor-pointer"
              >
                <X className="w-4 h-4" />
                Đóng
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[75vh] overflow-hidden">
              <img
                src={lightboxPhoto.imageUrl}
                alt={lightboxPhoto.caption || 'Hình đội bóng'}
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
            {lightboxPhoto.caption && (
              <div className="px-5 py-3 text-sm text-slate-200 border-t border-white/10">
                {lightboxPhoto.caption}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Clickable Roster Player Stats Card Modal */}
      <PlayerStatsCardModal
        target={rosterInspectTarget}
        onClose={() => setRosterInspectTarget(null)}
        userProfile={
          rosterInspectTarget?.uid
            ? publicUsers.find((u) => u.uid === rosterInspectTarget.uid) || null
            : null
        }
        communityProfile={
          rosterInspectTarget?.uid
            ? communityProfiles.find((p) => p.uid === rosterInspectTarget.uid) || null
            : null
        }
        combineStats={
          rosterInspectTarget?.uid
            ? playerCombines[rosterInspectTarget.uid] || null
            : null
        }
      />
    </div>
  );
};
