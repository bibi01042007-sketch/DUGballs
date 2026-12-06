import type { Express, NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Auth } from 'firebase-admin/auth';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import {
  calculateMatchFeeBreakdown,
  DEFAULT_PROFIT_FEE_PERCENT,
} from '../utils/feeCalculator.ts';
import {
  balanceSocialTeams,
  computeLiveSocialStatus,
  computeRecruitingStatus,
  getSocialRankTier,
  getSocialSkillScore,
  parseDateTimeToMs,
  parseDeadlineToMs,
  SOCIAL_FIELD_DEFAULT_PLAYERS,
  SOCIAL_POINTS_PER_MATCH,
  SOCIAL_POSITIONS,
  SOCIAL_SKILL_LEVELS,
  summarizeBalancedTeam,
} from '../utils/socialTeamBalancer.ts';
import {
  validateMatchBookingLeadTime,
  validatePitchPhoneOrError,
} from '../utils/matchBookingRules.ts';
import type { FieldType } from '../types/football.ts';
import type {
  SocialMatch,
  SocialMatchStatus,
  SocialPosition,
  SocialRegistration,
  SocialSkillLevel,
  SocialTeamSide,
} from '../types/social.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
}

export interface SocialRoutesDeps {
  adminDb: Firestore;
  adminAuth: Auth;
  requireAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
  isAdminDecodedUser: (decoded: DecodedIdToken) => Promise<boolean>;
  handleBackendError: (res: Response, err: unknown, fallbackMessage: string) => void;
}

const VALID_FIELD_TYPES = new Set<FieldType>(['5v5', '7v7', '11v11']);
const VALID_POSITIONS = new Set<SocialPosition>(SOCIAL_POSITIONS);
const VALID_SKILLS = new Set<SocialSkillLevel>(SOCIAL_SKILL_LEVELS);
const DEFAULT_SOCIAL_PITCH_IMAGE = '/src/assets/images/pitch_card_turf_1796170050835.jpg';

function toIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return null;
}

function sanitizeImageUrl(url: unknown, fallback: string = DEFAULT_SOCIAL_PITCH_IMAGE): string {
  const raw = String(url || '').trim();
  if (!raw) return fallback;
  if (raw.length > 500) return fallback;
  if (raw.startsWith('/uploads/') || raw.startsWith('/src/assets/') || raw.startsWith('/assets/')) {
    return raw;
  }
  if (/^https?:\/\//i.test(raw)) return raw;
  return fallback;
}

function sanitizeText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeMultilineText(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function normalizeSkillLevel(raw: unknown): SocialSkillLevel {
  const str = String(raw || '').trim();
  if (VALID_SKILLS.has(str as SocialSkillLevel)) return str as SocialSkillLevel;
  if (str === 'Mới chơi') return 'Người mới';
  if (str === 'Phong trào') return 'Trung bình';
  if (str === 'Bán chuyên') return 'Giỏi';
  return 'Trung bình';
}

function normalizePosition(raw: unknown): SocialPosition {
  const str = String(raw || '').trim();
  if (VALID_POSITIONS.has(str as SocialPosition)) return str as SocialPosition;
  if (/thủ môn|gk/i.test(str)) return 'Thủ môn';
  if (/hậu vệ|trung vệ|cb|lb|rb|fixo/i.test(str)) return 'Hậu vệ';
  if (/tiền đạo|cánh|st|lw|rw|pivot/i.test(str)) return 'Tiền đạo';
  return 'Tiền vệ';
}

function serializeSocialMatch(id: string, data: Record<string, unknown>, nowMs: number = Date.now()): SocialMatch {
  const maxPlayers = Math.max(4, Math.min(30, Number(data.maxPlayers) || 14));
  const registeredCount = Math.max(0, Number(data.registeredCount) || 0);
  const matchDate = String(data.matchDate || '');
  const startTime = String(data.startTime || '19:00');
  const endTime = String(data.endTime || '20:30');
  const matchStartTimestamp =
    Number(data.matchStartTimestamp) > 0
      ? Number(data.matchStartTimestamp)
      : parseDateTimeToMs(matchDate, startTime);
  const registrationDeadline = String(data.registrationDeadline || '');
  const registrationDeadlineMs =
    Number(data.registrationDeadlineMs) > 0
      ? Number(data.registrationDeadlineMs)
      : parseDeadlineToMs(registrationDeadline, matchStartTimestamp);

  const rawStatus = (String(data.status || 'recruiting') as SocialMatchStatus);
  const liveStatus = computeLiveSocialStatus(
    {
      status: rawStatus,
      registeredCount,
      maxPlayers,
      matchStartTimestamp,
      startTime,
      endTime,
      matchDate,
    },
    nowMs
  );

  // Urgent mode auto-disables when full, closed, finished, cancelled, or past registration deadline
  const effectiveUrgent =
    Boolean(data.urgentMode) &&
    !Boolean(data.registrationClosed) &&
    registeredCount < maxPlayers &&
    liveStatus !== 'completed' &&
    liveStatus !== 'cancelled' &&
    liveStatus !== 'in_progress' &&
    nowMs < registrationDeadlineMs;

  return {
    id,
    title: String(data.title || 'Trận Football Social'),
    imageUrl: sanitizeImageUrl(data.imageUrl),
    pitchName: String(data.pitchName || ''),
    pitchAddress: String(data.pitchAddress || ''),
    pitchPhone: data.pitchPhone ? String(data.pitchPhone) : '',
    area: String(data.area || ''),
    matchDate,
    startTime,
    endTime,
    matchStartTimestamp,
    registrationDeadline,
    registrationDeadlineMs,
    fieldType: VALID_FIELD_TYPES.has(data.fieldType as FieldType)
      ? (data.fieldType as FieldType)
      : '7v7',
    maxPlayers,
    registeredCount,
    pricePerPlayer: Math.max(0, Number(data.pricePerPlayer) || 0),
    pitchRentalCost: Math.max(0, Number(data.pitchRentalCost) || 0),
    skillLevel: normalizeSkillLevel(data.skillLevel),
    positionsNeeded: Array.isArray(data.positionsNeeded)
      ? (data.positionsNeeded.filter((p) => VALID_POSITIONS.has(p as SocialPosition)) as SocialPosition[])
      : [...SOCIAL_POSITIONS],
    description: String(data.description || ''),
    cancellationPolicy: String(data.cancellationPolicy || ''),
    freeRefundHoursBeforeMatch: Math.max(0, Number(data.freeRefundHoursBeforeMatch ?? 12)),
    status: liveStatus,
    registrationClosed: Boolean(data.registrationClosed),
    urgentMode: effectiveUrgent,
    urgentEnabledAt: toIso(data.urgentEnabledAt),
    teamsSplitAt: toIso(data.teamsSplitAt),
    organizerUid: String(data.organizerUid || ''),
    organizerName: String(data.organizerName || 'Chủ trận'),
    organizerAvatarUrl: sanitizeImageUrl(data.organizerAvatarUrl, ''),
    totalCollected: Number(data.totalCollected || 0),
    platformFee: Number(data.platformFee || 0),
    organizerNetIncome: Number(data.organizerNetIncome || 0),
    isPublic: data.isPublic !== false,
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function serializeRegistration(id: string, data: Record<string, unknown>): SocialRegistration {
  return {
    id,
    matchId: String(data.matchId || ''),
    matchTitle: String(data.matchTitle || ''),
    organizerUid: String(data.organizerUid || ''),
    playerUid: String(data.playerUid || ''),
    playerName: String(data.playerName || 'Cầu thủ'),
    playerAvatarUrl: sanitizeImageUrl(data.playerAvatarUrl, ''),
    position: normalizePosition(data.position),
    skillLevel: normalizeSkillLevel(data.skillLevel),
    note: String(data.note || ''),
    amountPaid: Math.max(0, Number(data.amountPaid) || 0),
    paymentStatus: data.paymentStatus === 'refunded' ? 'refunded' : 'paid',
    registrationStatus:
      data.registrationStatus === 'withdrawn' || data.registrationStatus === 'cancelled_by_organizer'
        ? data.registrationStatus
        : 'confirmed',
    assignedTeam: data.assignedTeam === 'A' || data.assignedTeam === 'B' ? data.assignedTeam : '',
    paymentId: String(data.paymentId || ''),
    refundAmount: Math.max(0, Number(data.refundAmount) || 0),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function queueSocialNotification(
  adminDb: Firestore,
  tx: Transaction,
  payload: {
    recipientUid: string;
    matchId?: string;
    title: string;
    message: string;
    type:
      | 'registration'
      | 'team_split'
      | 'team_update'
      | 'urgent'
      | 'completed'
      | 'cancelled'
      | 'refund'
      | 'points';
  }
) {
  if (!payload.recipientUid) return;
  const notifRef = adminDb.collection('social_notifications').doc();
  tx.set(notifRef, {
    recipientUid: payload.recipientUid,
    matchId: String(payload.matchId || '').slice(0, 128),
    title: sanitizeText(payload.title, 160),
    message: sanitizeText(payload.message, 500),
    type: payload.type,
    read: false,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

async function getPlatformFeeRate(adminDb: Firestore): Promise<number> {
  try {
    const snap = await adminDb.collection('admin_settings').doc('global').get();
    if (snap.exists) {
      const rate = Number(snap.data()?.platformFeePercent);
      if (Number.isFinite(rate) && rate >= 0 && rate <= 100) return rate;
    }
  } catch {
    // fallback to default 5%
  }
  return DEFAULT_PROFIT_FEE_PERCENT;
}

async function canUserOrganizeSocial(
  adminDb: Firestore,
  decoded: DecodedIdToken,
  isAdminDecodedUser: (d: DecodedIdToken) => Promise<boolean>
): Promise<{ ok: boolean; isAdmin: boolean; userData: Record<string, unknown> }> {
  const isAdmin = await isAdminDecodedUser(decoded);
  const userSnap = await adminDb.collection('users').doc(decoded.uid).get();
  const userData = (userSnap.data() || {}) as Record<string, unknown>;
  const role = String(userData.role || 'PLAYER');
  const ok =
    isAdmin ||
    role === 'ADMIN' ||
    role === 'TEAM_OWNER' ||
    Boolean(userData.isSocialOrganizer);
  return { ok, isAdmin, userData };
}

export function registerSocialRoutes(app: Express, deps: SocialRoutesDeps) {
  const { adminDb, adminAuth, requireAuth, isAdminDecodedUser, handleBackendError } = deps;

  // Optional auth extractor for public detail route
  async function tryDecodeAuth(req: Request): Promise<DecodedIdToken | null> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice('Bearer '.length).trim();
    if (!token) return null;
    try {
      return await adminAuth.verifyIdToken(token);
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // 1. POST /api/social/organizer/enable — Activate Social Organizer permission
  // ---------------------------------------------------------------------------
  app.post('/api/social/organizer/enable', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const userRef = adminDb.collection('users').doc(uid);
      const snap = await userRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Không tìm thấy hồ sơ tài khoản.' });
        return;
      }
      if (snap.data()?.isBanned) {
        res.status(403).json({ error: 'Tài khoản đang bị tạm khóa.' });
        return;
      }
      await userRef.update({
        isSocialOrganizer: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
      res.json({ ok: true, isSocialOrganizer: true });
    } catch (err) {
      handleBackendError(res, err, 'Không thể kích hoạt quyền Chủ trận Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 2. GET /api/social/matches — Public list of Football Social matches
  // ---------------------------------------------------------------------------
  app.get('/api/social/matches', async (_req: Request, res: Response) => {
    try {
      const nowMs = Date.now();
      const snap = await adminDb
        .collection('social_matches')
        .where('isPublic', '==', true)
        .limit(120)
        .get();

      const matches = snap.docs
        .map((d) => serializeSocialMatch(d.id, d.data() as Record<string, unknown>, nowMs))
        .sort((a, b) => {
          // Urgent open matches always pinned at the top
          if (a.urgentMode !== b.urgentMode) return a.urgentMode ? -1 : 1;
          // Active open matches before completed/cancelled
          const aDone = a.status === 'completed' || a.status === 'cancelled' ? 1 : 0;
          const bDone = b.status === 'completed' || b.status === 'cancelled' ? 1 : 0;
          if (aDone !== bDone) return aDone - bDone;
          // Soonest kickoff first for active matches
          if (aDone === 0) {
            return a.matchStartTimestamp - b.matchStartTimestamp;
          }
          return b.matchStartTimestamp - a.matchStartTimestamp;
        });

      res.json({ matches });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải danh sách trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 3. GET /api/social/matches/:matchId — Detailed view (with RBAC scoping)
  // ---------------------------------------------------------------------------
  app.get('/api/social/matches/:matchId', async (req: Request, res: Response) => {
    try {
      const matchId = sanitizeText(req.params.matchId, 128);
      if (!matchId) {
        res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
        return;
      }

      const matchSnap = await adminDb.collection('social_matches').doc(matchId).get();
      if (!matchSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy trận Football Social này.' });
        return;
      }

      const match = serializeSocialMatch(matchSnap.id, matchSnap.data() as Record<string, unknown>);
      const decoded = await tryDecodeAuth(req);
      const isAdmin = decoded ? await isAdminDecodedUser(decoded) : false;
      const isOrganizer = Boolean(decoded && (match.organizerUid === decoded.uid || isAdmin));

      const [teamsSnap, membersSnap, reviewsSnap, orgReviewsSnap] = await Promise.all([
        adminDb.collection('social_teams').where('matchId', '==', matchId).get(),
        adminDb.collection('social_team_members').where('matchId', '==', matchId).get(),
        adminDb.collection('social_reviews').where('matchId', '==', matchId).get(),
        adminDb.collection('social_reviews').where('organizerUid', '==', match.organizerUid).limit(100).get(),
      ]);

      const teams = teamsSnap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            matchId: String(data.matchId || matchId),
            organizerUid: String(data.organizerUid || match.organizerUid),
            side: (data.side === 'B' ? 'B' : 'A') as SocialTeamSide,
            name: String(data.name || (data.side === 'B' ? 'Đội B' : 'Đội A')),
            jerseyColor: String(data.jerseyColor || ''),
            playerCount: Number(data.playerCount || 0),
            avgSkillScore: Number(data.avgSkillScore || 0),
            totalSkillScore: Number(data.totalSkillScore || 0),
            hasGoalkeeper: Boolean(data.hasGoalkeeper),
            isPublic: data.isPublic !== false,
            updatedAt: toIso(data.updatedAt),
          };
        })
        .sort((a, b) => a.side.localeCompare(b.side));

      const teamMembers = membersSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          matchId: String(data.matchId || matchId),
          teamId: String(data.teamId || ''),
          side: (data.side === 'B' ? 'B' : 'A') as SocialTeamSide,
          organizerUid: String(data.organizerUid || match.organizerUid),
          playerUid: String(data.playerUid || ''),
          playerName: String(data.playerName || 'Cầu thủ'),
          playerAvatarUrl: sanitizeImageUrl(data.playerAvatarUrl, ''),
          position: normalizePosition(data.position),
          skillLevel: normalizeSkillLevel(data.skillLevel),
          skillScore: Number(data.skillScore || getSocialSkillScore(String(data.skillLevel || ''))),
          isPublic: data.isPublic !== false,
          updatedAt: toIso(data.updatedAt),
        };
      });

      const reviews = reviewsSnap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            matchId: String(data.matchId || matchId),
            matchTitle: String(data.matchTitle || match.title),
            organizerUid: String(data.organizerUid || match.organizerUid),
            reviewerUid: String(data.reviewerUid || ''),
            reviewerName: String(data.reviewerName || 'Cầu thủ'),
            reviewerAvatarUrl: sanitizeImageUrl(data.reviewerAvatarUrl, ''),
            organizerRating: Number(data.organizerRating || 5),
            pitchRating: Number(data.pitchRating || 5),
            matchRating: Number(data.matchRating || 5),
            comment: String(data.comment || ''),
            isPublic: data.isPublic !== false,
            createdAt: toIso(data.createdAt),
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      let orgSum = 0;
      let pitchSum = 0;
      let matchSum = 0;
      const orgReviewCount = orgReviewsSnap.docs.length;
      for (const d of orgReviewsSnap.docs) {
        const r = d.data();
        orgSum += Number(r.organizerRating || 0);
        pitchSum += Number(r.pitchRating || 0);
        matchSum += Number(r.matchRating || 0);
      }

      let myRegistration: SocialRegistration | null = null;
      let myAttendance = null;
      let myReview = null;

      if (decoded) {
        const regId = `${matchId}_${decoded.uid}`;
        const [myRegSnap, myAttSnap, myRevSnap] = await Promise.all([
          adminDb.collection('social_registrations').doc(regId).get(),
          adminDb.collection('social_attendance').doc(regId).get(),
          adminDb.collection('social_reviews').doc(regId).get(),
        ]);
        if (myRegSnap.exists) {
          myRegistration = serializeRegistration(myRegSnap.id, myRegSnap.data() as Record<string, unknown>);
        }
        if (myAttSnap.exists) {
          const att = myAttSnap.data()!;
          myAttendance = {
            id: myAttSnap.id,
            matchId,
            organizerUid: String(att.organizerUid || match.organizerUid),
            playerUid: decoded.uid,
            playerName: String(att.playerName || ''),
            present: Boolean(att.present),
            pointsAwarded: Number(att.pointsAwarded || 0),
            markedAt: toIso(att.markedAt),
          };
        }
        if (myRevSnap.exists) {
          const rev = myRevSnap.data()!;
          myReview = {
            id: myRevSnap.id,
            matchId,
            organizerUid: String(rev.organizerUid || match.organizerUid),
            reviewerUid: decoded.uid,
            reviewerName: String(rev.reviewerName || ''),
            organizerRating: Number(rev.organizerRating || 5),
            pitchRating: Number(rev.pitchRating || 5),
            matchRating: Number(rev.matchRating || 5),
            comment: String(rev.comment || ''),
            isPublic: rev.isPublic !== false,
            createdAt: toIso(rev.createdAt),
          };
        }
      }

      const payload: Record<string, unknown> = {
        match,
        teams,
        teamMembers,
        reviews,
        myRegistration,
        myAttendance,
        myReview,
        organizerStats: {
          avgOrganizerRating: orgReviewCount > 0 ? Math.round((orgSum / orgReviewCount) * 10) / 10 : 0,
          avgPitchRating: orgReviewCount > 0 ? Math.round((pitchSum / orgReviewCount) * 10) / 10 : 0,
          avgMatchRating: orgReviewCount > 0 ? Math.round((matchSum / orgReviewCount) * 10) / 10 : 0,
          reviewCount: orgReviewCount,
        },
      };

      if (isOrganizer) {
        const [regsSnap, attSnap, paysSnap, feeRate] = await Promise.all([
          adminDb.collection('social_registrations').where('matchId', '==', matchId).get(),
          adminDb.collection('social_attendance').where('matchId', '==', matchId).get(),
          adminDb.collection('social_payments').where('matchId', '==', matchId).get(),
          getPlatformFeeRate(adminDb),
        ]);

        const registrations = regsSnap.docs
          .map((d) => serializeRegistration(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

        const paidTotal = registrations
          .filter((r) => r.registrationStatus === 'confirmed' && r.paymentStatus === 'paid')
          .reduce((sum, r) => sum + r.amountPaid, 0);

        // Also include retained fees from late withdrawals (not refunded)
        const retainedTotal = registrations
          .filter((r) => r.registrationStatus === 'withdrawn' && r.paymentStatus === 'paid')
          .reduce((sum, r) => sum + Math.max(0, r.amountPaid - (r.refundAmount || 0)), 0);

        payload.registrations = registrations;
        payload.attendance = attSnap.docs.map((d) => {
          const att = d.data();
          return {
            id: d.id,
            matchId,
            organizerUid: String(att.organizerUid || match.organizerUid),
            playerUid: String(att.playerUid || ''),
            playerName: String(att.playerName || ''),
            present: Boolean(att.present),
            pointsAwarded: Number(att.pointsAwarded || 0),
            markedAt: toIso(att.markedAt),
          };
        });
        payload.payments = paysSnap.docs
          .map((d) => {
            const p = d.data();
            return {
              id: d.id,
              matchId,
              matchTitle: String(p.matchTitle || match.title),
              organizerUid: String(p.organizerUid || match.organizerUid),
              playerUid: String(p.playerUid || ''),
              playerName: String(p.playerName || ''),
              type: p.type,
              amount: Number(p.amount || 0),
              platformFee: Number(p.platformFee || 0),
              netAmount: Number(p.netAmount || 0),
              status: p.status,
              idempotencyKey: String(p.idempotencyKey || d.id),
              description: String(p.description || ''),
              createdAt: toIso(p.createdAt),
            };
          })
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        payload.financialPreview = calculateMatchFeeBreakdown({
          totalCollected: paidTotal + retainedTotal,
          pitchRentalFee: match.pitchRentalCost,
          platformFeeRate: feeRate,
        });
      }

      res.json(payload);
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải chi tiết trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 4. POST /api/social/matches — Create a new Football Social match (13 fields)
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const { ok, userData } = await canUserOrganizeSocial(adminDb, decoded, isAdminDecodedUser);
      if (userData.isBanned) {
        res.status(403).json({ error: 'Tài khoản đang bị tạm khóa.' });
        return;
      }
      if (!ok) {
        res.status(403).json({
          error: 'Bạn cần kích hoạt quyền Chủ trận Social trước khi tạo trận đấu.',
        });
        return;
      }

      const body = req.body || {};
      const title = sanitizeText(body.title, 140);
      const imageUrl = sanitizeImageUrl(body.imageUrl);
      const pitchName = sanitizeText(body.pitchName, 140);
      const pitchAddress = sanitizeText(body.pitchAddress, 240);
      const area = sanitizeText(body.area, 120);
      const matchDate = sanitizeText(body.matchDate, 20);
      const startTime = sanitizeText(body.startTime, 10);
      const endTime = sanitizeText(body.endTime, 10);
      const fieldType = VALID_FIELD_TYPES.has(body.fieldType)
        ? (body.fieldType as FieldType)
        : '7v7';
      const defaultPlayers = SOCIAL_FIELD_DEFAULT_PLAYERS[fieldType];
      const maxPlayers = Math.max(
        4,
        Math.min(30, Math.round(Number(body.maxPlayers) || defaultPlayers))
      );
      const pricePerPlayer = Math.max(0, Math.round(Number(body.pricePerPlayer) || 0));
      const pitchRentalCost = Math.max(0, Math.round(Number(body.pitchRentalCost) || 0));
      const skillLevel = normalizeSkillLevel(body.skillLevel);
      const rawPositions = Array.isArray(body.positionsNeeded) ? body.positionsNeeded : SOCIAL_POSITIONS;
      const positionsNeeded = Array.from(
        new Set(rawPositions.filter((p: unknown) => VALID_POSITIONS.has(p as SocialPosition)))
      ) as SocialPosition[];
      const finalPositions: SocialPosition[] =
        positionsNeeded.length > 0 ? positionsNeeded : [...SOCIAL_POSITIONS];
      const description = sanitizeMultilineText(body.description, 1500);
      const registrationDeadline = sanitizeText(body.registrationDeadline, 40);
      const cancellationPolicy =
        sanitizeMultilineText(body.cancellationPolicy, 600) ||
        'Hoàn 100% phí nếu hủy trước giờ thi đấu ít nhất 12 giờ. Chủ trận hủy trận sẽ hoàn tiền 100% tự động.';
      const freeRefundHoursBeforeMatch = Math.max(
        0,
        Math.min(168, Number(body.freeRefundHoursBeforeMatch ?? 12))
      );
      const urgentMode = Boolean(body.urgentMode);

      if (title.length < 3 || pitchName.length < 2 || pitchAddress.length < 3 || !area || !matchDate || !startTime || !endTime) {
        res.status(400).json({
          error: 'Vui lòng điền đầy đủ tên trận, sân bóng, địa chỉ, khu vực, ngày và khung giờ thi đấu.',
        });
        return;
      }

      const pitchPhoneCheck = validatePitchPhoneOrError(body.pitchPhone);
      if (!pitchPhoneCheck.valid) {
        res.status(400).json({
          error: pitchPhoneCheck.error || 'Vui lòng nhập số điện thoại sân bóng hợp lệ (bắt buộc).',
        });
        return;
      }

      const leadTimeCheck = validateMatchBookingLeadTime(fieldType, matchDate, startTime);
      if (!leadTimeCheck.valid) {
        res.status(400).json({
          error:
            leadTimeCheck.error ||
            'Thời gian thi đấu chưa đáp ứng quy định đặt sân trước theo loại sân.',
        });
        return;
      }

      const matchStartTimestamp = parseDateTimeToMs(matchDate, startTime);
      const registrationDeadlineMs = parseDeadlineToMs(registrationDeadline, matchStartTimestamp);

      const matchRef = adminDb.collection('social_matches').doc();
      const pointRef = adminDb.collection('social_points').doc(decoded.uid);

      const organizerName = sanitizeText(
        userData.displayName || decoded.name || decoded.email?.split('@')[0] || 'Chủ trận',
        80
      );
      const organizerAvatarUrl = sanitizeImageUrl(userData.avatarUrl || decoded.picture, '');

      await adminDb.runTransaction(async (tx) => {
        const pointSnap = await tx.get(pointRef);

        tx.set(matchRef, {
          title,
          imageUrl,
          pitchName,
          pitchAddress,
          pitchPhone: pitchPhoneCheck.normalized,
          area,
          matchDate,
          startTime,
          endTime,
          matchStartTimestamp,
          registrationDeadline: registrationDeadline || new Date(registrationDeadlineMs).toISOString().slice(0, 16),
          registrationDeadlineMs,
          fieldType,
          maxPlayers,
          registeredCount: 0,
          pricePerPlayer,
          pitchRentalCost,
          skillLevel,
          positionsNeeded: finalPositions,
          description,
          cancellationPolicy,
          freeRefundHoursBeforeMatch,
          status: 'recruiting',
          registrationClosed: false,
          urgentMode,
          urgentEnabledAt: urgentMode ? FieldValue.serverTimestamp() : null,
          organizerUid: decoded.uid,
          organizerName,
          organizerAvatarUrl,
          totalCollected: 0,
          platformFee: 0,
          organizerNetIncome: 0,
          isPublic: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const existingPoints = pointSnap.exists ? Number(pointSnap.data()?.totalPoints || 0) : 0;
        const existingOrganized = pointSnap.exists ? Number(pointSnap.data()?.organizedMatches || 0) : 0;
        tx.set(
          pointRef,
          {
            uid: decoded.uid,
            displayName: organizerName,
            avatarUrl: organizerAvatarUrl,
            totalPoints: existingPoints,
            completedMatches: pointSnap.exists ? Number(pointSnap.data()?.completedMatches || 0) : 0,
            organizedMatches: existingOrganized + 1,
            reviewsSubmitted: pointSnap.exists ? Number(pointSnap.data()?.reviewsSubmitted || 0) : 0,
            rankTier: getSocialRankTier(existingPoints),
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });

      const createdSnap = await matchRef.get();
      res.status(201).json({
        match: serializeSocialMatch(createdSnap.id, createdSnap.data() as Record<string, unknown>),
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tạo trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 5. PATCH /api/social/matches/:matchId — Edit, Close/Reopen, Urgent, Status
  // ---------------------------------------------------------------------------
  app.patch('/api/social/matches/:matchId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const matchId = sanitizeText(req.params.matchId, 128);
      const isAdmin = await isAdminDecodedUser(decoded);
      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const snap = await matchRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }

      const current = snap.data() as Record<string, unknown>;
      if (String(current.organizerUid) !== decoded.uid && !isAdmin) {
        res.status(403).json({ error: 'Chỉ chủ trận mới có quyền chỉnh sửa trận đấu này.' });
        return;
      }
      if (current.status === 'completed' || current.status === 'cancelled') {
        res.status(400).json({ error: 'Không thể chỉnh sửa trận đã hoàn thành hoặc đã hủy.' });
        return;
      }

      const body = req.body || {};
      const updates: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (body.title !== undefined) {
        const title = sanitizeText(body.title, 140);
        if (title.length >= 3) updates.title = title;
      }
      if (body.imageUrl !== undefined) updates.imageUrl = sanitizeImageUrl(body.imageUrl);
      if (body.pitchName !== undefined) {
        const v = sanitizeText(body.pitchName, 140);
        if (v.length >= 2) updates.pitchName = v;
      }
      if (body.pitchAddress !== undefined) {
        const v = sanitizeText(body.pitchAddress, 240);
        if (v.length >= 3) updates.pitchAddress = v;
      }
      if (body.pitchPhone !== undefined) {
        const phoneCheck = validatePitchPhoneOrError(body.pitchPhone);
        if (!phoneCheck.valid) {
          res.status(400).json({
            error: phoneCheck.error || 'Số điện thoại sân bóng không hợp lệ.',
          });
          return;
        }
        updates.pitchPhone = phoneCheck.normalized;
      }
      if (body.area !== undefined) {
        const v = sanitizeText(body.area, 120);
        if (v.length >= 2) updates.area = v;
      }

      const nextMatchDate = body.matchDate !== undefined ? sanitizeText(body.matchDate, 20) : String(current.matchDate || '');
      const nextStartTime = body.startTime !== undefined ? sanitizeText(body.startTime, 10) : String(current.startTime || '19:00');
      const nextEndTime = body.endTime !== undefined ? sanitizeText(body.endTime, 10) : String(current.endTime || '20:30');
      const effectiveFieldType: FieldType =
        body.fieldType !== undefined && VALID_FIELD_TYPES.has(body.fieldType)
          ? (body.fieldType as FieldType)
          : VALID_FIELD_TYPES.has(current.fieldType as FieldType)
          ? (current.fieldType as FieldType)
          : '7v7';

      const scheduleChanged =
        (body.matchDate !== undefined && nextMatchDate !== String(current.matchDate || '')) ||
        (body.startTime !== undefined && nextStartTime !== String(current.startTime || '')) ||
        (body.fieldType !== undefined && effectiveFieldType !== current.fieldType);

      if (scheduleChanged && !isAdmin) {
        const leadCheck = validateMatchBookingLeadTime(
          effectiveFieldType,
          nextMatchDate,
          nextStartTime
        );
        if (!leadCheck.valid) {
          res.status(400).json({
            error:
              leadCheck.error ||
              'Thời gian thi đấu chưa đáp ứng quy định đặt sân trước theo loại sân.',
          });
          return;
        }
      }

      if (body.matchDate !== undefined || body.startTime !== undefined || body.endTime !== undefined) {
        updates.matchDate = nextMatchDate;
        updates.startTime = nextStartTime;
        updates.endTime = nextEndTime;
        updates.matchStartTimestamp = parseDateTimeToMs(nextMatchDate, nextStartTime);
      }

      if (body.registrationDeadline !== undefined) {
        const dl = sanitizeText(body.registrationDeadline, 40);
        const startMs = Number(updates.matchStartTimestamp || current.matchStartTimestamp || parseDateTimeToMs(nextMatchDate, nextStartTime));
        updates.registrationDeadline = dl;
        updates.registrationDeadlineMs = parseDeadlineToMs(dl, startMs);
      }

      const registeredCount = Number(current.registeredCount || 0);
      if (body.fieldType !== undefined && VALID_FIELD_TYPES.has(body.fieldType)) {
        updates.fieldType = body.fieldType;
      }
      if (body.maxPlayers !== undefined) {
        const nextMax = Math.max(4, Math.min(30, Math.round(Number(body.maxPlayers) || 14)));
        if (nextMax < registeredCount) {
          res.status(400).json({ error: `Số lượng tối đa không thể nhỏ hơn số cầu thủ đã đăng ký (${registeredCount}).` });
          return;
        }
        updates.maxPlayers = nextMax;
        if (current.status === 'recruiting' || current.status === 'almost_full' || current.status === 'full') {
          updates.status = computeRecruitingStatus(registeredCount, nextMax);
        }
        if (registeredCount >= nextMax) {
          updates.urgentMode = false;
        }
      }

      if (body.pricePerPlayer !== undefined) {
        if (registeredCount > 0) {
          res.status(400).json({ error: 'Không thể thay đổi giá tham gia khi đã có cầu thủ thanh toán.' });
          return;
        }
        updates.pricePerPlayer = Math.max(0, Math.round(Number(body.pricePerPlayer) || 0));
      }
      if (body.pitchRentalCost !== undefined) {
        updates.pitchRentalCost = Math.max(0, Math.round(Number(body.pitchRentalCost) || 0));
      }
      if (body.skillLevel !== undefined) updates.skillLevel = normalizeSkillLevel(body.skillLevel);
      if (Array.isArray(body.positionsNeeded)) {
        const pos = body.positionsNeeded.filter((p: unknown) => VALID_POSITIONS.has(p as SocialPosition));
        if (pos.length > 0) updates.positionsNeeded = Array.from(new Set(pos));
      }
      if (body.description !== undefined) updates.description = sanitizeMultilineText(body.description, 1500);
      if (body.cancellationPolicy !== undefined) {
        updates.cancellationPolicy = sanitizeMultilineText(body.cancellationPolicy, 600);
      }
      if (body.freeRefundHoursBeforeMatch !== undefined) {
        updates.freeRefundHoursBeforeMatch = Math.max(
          0,
          Math.min(168, Number(body.freeRefundHoursBeforeMatch) || 0)
        );
      }
      if (typeof body.registrationClosed === 'boolean') {
        updates.registrationClosed = body.registrationClosed;
        if (body.registrationClosed) {
          updates.urgentMode = false;
        }
      }
      if (typeof body.urgentMode === 'boolean') {
        const effectiveMax = Number(updates.maxPlayers || current.maxPlayers || 14);
        const effectiveClosed = typeof updates.registrationClosed === 'boolean'
          ? updates.registrationClosed
          : Boolean(current.registrationClosed);
        const effectiveDeadlineMs = Number(updates.registrationDeadlineMs || current.registrationDeadlineMs || 0);
        if (body.urgentMode) {
          if (registeredCount >= effectiveMax) {
            res.status(400).json({ error: 'Trận đấu đã đủ cầu thủ, không thể bật chế độ Tìm người gấp.' });
            return;
          }
          if (effectiveClosed) {
            res.status(400).json({ error: 'Vui lòng mở lại đăng ký trước khi bật Tìm người gấp.' });
            return;
          }
          if (effectiveDeadlineMs > 0 && Date.now() >= effectiveDeadlineMs) {
            res.status(400).json({ error: 'Đã quá thời hạn đăng ký của trận đấu.' });
            return;
          }
          updates.urgentMode = true;
          updates.urgentEnabledAt = FieldValue.serverTimestamp();
        } else {
          updates.urgentMode = false;
        }
      }

      if (body.status === 'upcoming' || body.status === 'in_progress') {
        updates.status = body.status;
        if (body.status === 'in_progress') {
          updates.urgentMode = false;
          updates.registrationClosed = true;
        }
      }

      await matchRef.update(updates);
      const updatedSnap = await matchRef.get();
      res.json({
        match: serializeSocialMatch(updatedSnap.id, updatedSnap.data() as Record<string, unknown>),
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể cập nhật thông tin trận Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 6. POST /api/social/matches/:matchId/register — Atomic Join + Pay + Auto-Split
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches/:matchId/register', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const uid = decoded.uid;
      const matchId = sanitizeText(req.params.matchId, 128);
      const position = normalizePosition(req.body?.position);
      const skillLevel = normalizeSkillLevel(req.body?.skillLevel);
      const note = sanitizeText(req.body?.note, 300);

      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regRef = adminDb.collection('social_registrations').doc(`${matchId}_${uid}`);
      const userRef = adminDb.collection('users').doc(uid);
      const playerWalletRef = adminDb.collection('wallets').doc(uid);
      const paidRegsQuery = adminDb
        .collection('social_registrations')
        .where('matchId', '==', matchId)
        .where('registrationStatus', '==', 'confirmed');

      let autoSplitTriggered = false;
      let myAssignedTeam: '' | SocialTeamSide = '';

      await adminDb.runTransaction(async (tx) => {
        // ALL READS FIRST (Firestore transaction strict requirement)
        const [matchSnap, userSnap, existingRegSnap, playerWalletSnap, activeRegsSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(userRef),
          tx.get(regRef),
          tx.get(playerWalletRef),
          tx.get(paidRegsQuery),
        ]);

        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        if (!userSnap.exists) throw new Error('USER_NOT_FOUND');

        const userData = userSnap.data() as Record<string, unknown>;
        if (userData.isBanned) throw new Error('USER_BANNED');

        const mData = matchSnap.data() as Record<string, unknown>;
        const organizerUid = String(mData.organizerUid || '');
        const organizerWalletRef = adminDb.collection('wallets').doc(organizerUid);
        const organizerWalletSnap =
          organizerUid && organizerUid !== uid ? await tx.get(organizerWalletRef) : playerWalletSnap;

        const status = String(mData.status || 'recruiting') as SocialMatchStatus;
        if (status === 'completed' || status === 'cancelled' || status === 'in_progress') {
          throw new Error('MATCH_UNAVAILABLE');
        }
        if (Boolean(mData.registrationClosed)) {
          throw new Error('REGISTRATION_CLOSED');
        }

        const startMs =
          Number(mData.matchStartTimestamp) > 0
            ? Number(mData.matchStartTimestamp)
            : parseDateTimeToMs(String(mData.matchDate || ''), String(mData.startTime || '19:00'));
        const deadlineMs =
          Number(mData.registrationDeadlineMs) > 0
            ? Number(mData.registrationDeadlineMs)
            : parseDeadlineToMs(String(mData.registrationDeadline || ''), startMs);
        if (Date.now() > deadlineMs) {
          throw new Error('DEADLINE_PASSED');
        }

        if (existingRegSnap.exists && existingRegSnap.data()?.registrationStatus === 'confirmed') {
          throw new Error('ALREADY_REGISTERED');
        }

        const maxPlayers = Math.max(4, Math.min(30, Number(mData.maxPlayers) || 14));
        const activePaidRegs = activeRegsSnap.docs
          .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
          .filter((r) => r.data.paymentStatus === 'paid' && r.data.playerUid !== uid);

        if (activePaidRegs.length >= maxPlayers) {
          throw new Error('MATCH_FULL');
        }

        const pricePerPlayer = Math.max(0, Math.round(Number(mData.pricePerPlayer) || 0));
        const currentAvailable = playerWalletSnap.exists
          ? Math.max(0, Number(playerWalletSnap.data()?.availableBalance || 0))
          : Math.max(0, Number(userData.walletBalance || 0));

        if (pricePerPlayer > 0 && currentAvailable < pricePerPlayer) {
          throw new Error(`INSUFFICIENT_BALANCE:${pricePerPlayer}:${currentAvailable}`);
        }

        // Deterministic idempotency key per match + player + attempt timestamp-bucket or sequence
        const prevAttempts = existingRegSnap.exists ? Number(existingRegSnap.data()?.attemptCount || 1) : 0;
        const attemptNum = prevAttempts + 1;
        const paymentId = `spay-reg-${matchId}-${uid}-${attemptNum}`;
        const paymentRef = adminDb.collection('social_payments').doc(paymentId);
        const existingPaymentSnap = await tx.get(paymentRef);
        if (existingPaymentSnap.exists) {
          throw new Error('DUPLICATE_PAYMENT');
        }

        // ALL WRITES BELOW THIS LINE
        const playerName = sanitizeText(
          userData.displayName || decoded.name || decoded.email?.split('@')[0] || 'Cầu thủ',
          80
        );
        const playerAvatarUrl = sanitizeImageUrl(userData.avatarUrl || decoded.picture, '');
        const matchTitle = String(mData.title || 'Trận Football Social');

        // 1. Wallet debit & organizer escrow credit (never allow negative balance)
        const nextPlayerAvailable = currentAvailable - pricePerPlayer;
        if (organizerUid === uid) {
          // Organizer joining their own Social match: keep escrow accounting clean without double-writing same wallet doc
          tx.set(
            playerWalletRef,
            {
              uid,
              availableBalance: nextPlayerAvailable,
              pendingBalance:
                (playerWalletSnap.exists ? Number(playerWalletSnap.data()?.pendingBalance || 0) : 0) +
                pricePerPlayer,
              totalEarned: playerWalletSnap.exists ? Number(playerWalletSnap.data()?.totalEarned || 0) : 0,
              totalSpent:
                (playerWalletSnap.exists ? Number(playerWalletSnap.data()?.totalSpent || 0) : 0) +
                pricePerPlayer,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          tx.set(
            playerWalletRef,
            {
              uid,
              availableBalance: nextPlayerAvailable,
              pendingBalance: playerWalletSnap.exists ? Number(playerWalletSnap.data()?.pendingBalance || 0) : 0,
              totalEarned: playerWalletSnap.exists ? Number(playerWalletSnap.data()?.totalEarned || 0) : 0,
              totalSpent:
                (playerWalletSnap.exists ? Number(playerWalletSnap.data()?.totalSpent || 0) : 0) +
                pricePerPlayer,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          if (organizerUid && pricePerPlayer > 0) {
            tx.set(
              organizerWalletRef,
              {
                uid: organizerUid,
                availableBalance: organizerWalletSnap.exists
                  ? Number(organizerWalletSnap.data()?.availableBalance || 0)
                  : 0,
                pendingBalance:
                  (organizerWalletSnap.exists ? Number(organizerWalletSnap.data()?.pendingBalance || 0) : 0) +
                  pricePerPlayer,
                totalEarned: organizerWalletSnap.exists ? Number(organizerWalletSnap.data()?.totalEarned || 0) : 0,
                totalSpent: organizerWalletSnap.exists ? Number(organizerWalletSnap.data()?.totalSpent || 0) : 0,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          }
        }

        tx.update(userRef, {
          walletBalance: nextPlayerAvailable,
          updatedAt: FieldValue.serverTimestamp(),
        });

        // 2. Payment ledger (social_payments + wallet_transactions)
        tx.set(paymentRef, {
          matchId,
          matchTitle,
          organizerUid,
          playerUid: uid,
          playerName,
          type: 'registration_payment',
          amount: pricePerPlayer,
          platformFee: 0,
          netAmount: pricePerPlayer,
          status: 'paid',
          idempotencyKey: paymentId,
          description: `Thanh toán giữ chỗ trận Social: ${matchTitle}`,
          createdAt: FieldValue.serverTimestamp(),
        });

        if (pricePerPlayer > 0) {
          const wTxRef = adminDb.collection('wallet_transactions').doc(`wtx-${paymentId}`);
          tx.set(wTxRef, {
            uid,
            type: 'debit',
            amount: pricePerPlayer,
            balanceAfter: nextPlayerAvailable,
            category: 'social_match_join',
            description: `Tham gia Football Social · ${matchTitle}`,
            refId: matchId,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        // 3. Determine whether match hits capacity -> AUTO TEAM SPLITTING!
        const nextCount = activePaidRegs.length + 1;
        const willAutoSplit = nextCount >= maxPlayers;
        autoSplitTriggered = willAutoSplit;

        let nextMatchStatus: SocialMatchStatus = computeRecruitingStatus(nextCount, maxPlayers);
        let assignedTeamForCurrent: '' | SocialTeamSide = '';

        if (willAutoSplit) {
          nextMatchStatus = 'teams_assigned';
          const allPlayers = [
            ...activePaidRegs.map((r) => ({
              playerUid: String(r.data.playerUid),
              playerName: String(r.data.playerName || 'Cầu thủ'),
              playerAvatarUrl: sanitizeImageUrl(r.data.playerAvatarUrl, ''),
              position: normalizePosition(r.data.position),
              skillLevel: normalizeSkillLevel(r.data.skillLevel),
            })),
            {
              playerUid: uid,
              playerName,
              playerAvatarUrl,
              position,
              skillLevel,
            },
          ];

          const splitResult = balanceSocialTeams(allPlayers);
          const teamARef = adminDb.collection('social_teams').doc(`${matchId}_A`);
          const teamBRef = adminDb.collection('social_teams').doc(`${matchId}_B`);

          tx.set(teamARef, {
            matchId,
            organizerUid,
            side: 'A',
            name: splitResult.summaryA.name,
            jerseyColor: splitResult.summaryA.jerseyColor,
            playerCount: splitResult.summaryA.playerCount,
            avgSkillScore: splitResult.summaryA.avgSkillScore,
            totalSkillScore: splitResult.summaryA.totalSkillScore,
            hasGoalkeeper: splitResult.summaryA.hasGoalkeeper,
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(teamBRef, {
            matchId,
            organizerUid,
            side: 'B',
            name: splitResult.summaryB.name,
            jerseyColor: splitResult.summaryB.jerseyColor,
            playerCount: splitResult.summaryB.playerCount,
            avgSkillScore: splitResult.summaryB.avgSkillScore,
            totalSkillScore: splitResult.summaryB.totalSkillScore,
            hasGoalkeeper: splitResult.summaryB.hasGoalkeeper,
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          });

          const allBalanced = [...splitResult.teamA, ...splitResult.teamB];
          for (const member of allBalanced) {
            if (member.playerUid === uid) {
              assignedTeamForCurrent = member.side;
            }
            const memberDocRef = adminDb
              .collection('social_team_members')
              .doc(`${matchId}_${member.playerUid}`);
            tx.set(memberDocRef, {
              matchId,
              teamId: `${matchId}_${member.side}`,
              side: member.side,
              organizerUid,
              playerUid: member.playerUid,
              playerName: member.playerName,
              playerAvatarUrl: member.playerAvatarUrl || '',
              position: member.position,
              skillLevel: member.skillLevel,
              skillScore: member.skillScore,
              isPublic: true,
              updatedAt: FieldValue.serverTimestamp(),
            });

            if (member.playerUid !== uid) {
              const otherRegRef = adminDb
                .collection('social_registrations')
                .doc(`${matchId}_${member.playerUid}`);
              tx.update(otherRegRef, {
                assignedTeam: member.side,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }

            // Notify every participant of their assigned team!
            queueSocialNotification(adminDb, tx, {
              recipientUid: member.playerUid,
              matchId,
              title: `Trận "${matchTitle}" đã đủ người & chia đội!`,
              message: `Hệ thống đã chia đội cân bằng: bạn thuộc Đội ${member.side} (${
                member.side === 'A' ? 'Áo Đen / Xanh lá' : 'Áo Trắng'
              }) ở vị trí ${member.position}.`,
              type: 'team_split',
            });
          }

          if (organizerUid && !allBalanced.some((m) => m.playerUid === organizerUid)) {
            queueSocialNotification(adminDb, tx, {
              recipientUid: organizerUid,
              matchId,
              title: `Trận "${matchTitle}" đã đủ ${maxPlayers}/${maxPlayers} cầu thủ!`,
              message: `Hệ thống đã tự động chia cân bằng Đội A (${splitResult.summaryA.playerCount} người) & Đội B (${splitResult.summaryB.playerCount} người).`,
              type: 'team_split',
            });
          }
        } else {
          // Regular join notifications
          queueSocialNotification(adminDb, tx, {
            recipientUid: uid,
            matchId,
            title: `Đăng ký thành công trận "${matchTitle}"`,
            message: `Bạn đã giữ chỗ thành công ở vị trí ${position} (${nextCount}/${maxPlayers} cầu thủ).`,
            type: 'registration',
          });
          if (organizerUid && organizerUid !== uid) {
            queueSocialNotification(adminDb, tx, {
              recipientUid: organizerUid,
              matchId,
              title: `${playerName} vừa tham gia trận "${matchTitle}"`,
              message: `Vị trí ${position} · Trình độ ${skillLevel}. Hiện có ${nextCount}/${maxPlayers} cầu thủ đã thanh toán.`,
              type: 'registration',
            });
          }
        }

        myAssignedTeam = assignedTeamForCurrent;

        // 4. Write confirmed registration
        tx.set(regRef, {
          matchId,
          matchTitle,
          organizerUid,
          playerUid: uid,
          playerName,
          playerAvatarUrl,
          position,
          skillLevel,
          note,
          amountPaid: pricePerPlayer,
          paymentStatus: 'paid',
          registrationStatus: 'confirmed',
          assignedTeam: assignedTeamForCurrent,
          paymentId,
          refundAmount: 0,
          attemptCount: attemptNum,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        // 5. Update Social match counter, status & disable urgentMode if full
        const matchUpdates: Record<string, unknown> = {
          registeredCount: nextCount,
          status: nextMatchStatus,
          totalCollected: Number(mData.totalCollected || 0) + pricePerPlayer,
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (willAutoSplit) {
          matchUpdates.urgentMode = false;
          matchUpdates.teamsSplitAt = FieldValue.serverTimestamp();
        }
        tx.update(matchRef, matchUpdates);
      });

      res.json({
        ok: true,
        autoSplitTriggered,
        assignedTeam: myAssignedTeam,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận Football Social.' });
        return;
      }
      if (msg === 'USER_BANNED') {
        res.status(403).json({ error: 'Tài khoản đang bị tạm khóa.' });
        return;
      }
      if (msg === 'MATCH_UNAVAILABLE' || msg === 'REGISTRATION_CLOSED') {
        res.status(400).json({ error: 'Trận đấu đã đóng đăng ký hoặc không còn nhận thêm cầu thủ.' });
        return;
      }
      if (msg === 'DEADLINE_PASSED') {
        res.status(400).json({ error: 'Đã quá thời hạn đăng ký cho trận đấu này.' });
        return;
      }
      if (msg === 'ALREADY_REGISTERED') {
        res.status(409).json({ error: 'Bạn đã đăng ký và thanh toán cho trận đấu này rồi.' });
        return;
      }
      if (msg === 'MATCH_FULL') {
        res.status(409).json({ error: 'Trận đấu đã đủ số lượng cầu thủ tối đa.' });
        return;
      }
      if (msg.startsWith('INSUFFICIENT_BALANCE:')) {
        const [, needed, avail] = msg.split(':');
        res.status(400).json({
          code: 'INSUFFICIENT_BALANCE',
          error: `Số dư ví không đủ (cần ${Number(needed).toLocaleString('vi-VN')} đ, hiện có ${Number(avail).toLocaleString('vi-VN')} đ). Vui lòng nạp thêm vào ví.`,
        });
        return;
      }
      handleBackendError(res, err, 'Không thể đăng ký tham gia trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 7. POST /api/social/matches/:matchId/withdraw — Player self-withdrawal
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches/:matchId/withdraw', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const uid = decoded.uid;
      const matchId = sanitizeText(req.params.matchId, 128);

      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regRef = adminDb.collection('social_registrations').doc(`${matchId}_${uid}`);
      const memberRef = adminDb.collection('social_team_members').doc(`${matchId}_${uid}`);
      const userRef = adminDb.collection('users').doc(uid);
      const playerWalletRef = adminDb.collection('wallets').doc(uid);

      let refundAmountOut = 0;

      await adminDb.runTransaction(async (tx) => {
        const [matchSnap, regSnap, userSnap, playerWalletSnap, memberSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(regRef),
          tx.get(userRef),
          tx.get(playerWalletRef),
          tx.get(memberRef),
        ]);

        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        if (!regSnap.exists || regSnap.data()?.registrationStatus !== 'confirmed') {
          throw new Error('NOT_REGISTERED');
        }

        const mData = matchSnap.data() as Record<string, unknown>;
        const rData = regSnap.data() as Record<string, unknown>;
        const status = String(mData.status || 'recruiting') as SocialMatchStatus;
        if (status === 'completed' || status === 'cancelled' || status === 'in_progress') {
          throw new Error('CANNOT_WITHDRAW');
        }

        const organizerUid = String(mData.organizerUid || '');
        const organizerWalletRef = adminDb.collection('wallets').doc(organizerUid);
        const organizerWalletSnap =
          organizerUid && organizerUid !== uid ? await tx.get(organizerWalletRef) : playerWalletSnap;

        const startMs =
          Number(mData.matchStartTimestamp) > 0
            ? Number(mData.matchStartTimestamp)
            : parseDateTimeToMs(String(mData.matchDate || ''), String(mData.startTime || '19:00'));
        const freeHours = Math.max(0, Number(mData.freeRefundHoursBeforeMatch ?? 12));
        const hoursLeft = (startMs - Date.now()) / (1000 * 60 * 60);
        const amountPaid = Math.max(0, Number(rData.amountPaid || 0));
        const eligibleForRefund = hoursLeft >= freeHours;
        const refundAmount = eligibleForRefund ? amountPaid : 0;
        refundAmountOut = refundAmount;

        const refundPaymentId = `spay-wdraw-${matchId}-${uid}-${Number(rData.attemptCount || 1)}`;
        const refundPayRef = adminDb.collection('social_payments').doc(refundPaymentId);
        const existingRefundSnap = await tx.get(refundPayRef);
        if (existingRefundSnap.exists) throw new Error('ALREADY_REFUNDED');

        const teamSide = memberSnap.exists ? (memberSnap.data()?.side as SocialTeamSide) : null;
        const teamDocRef = teamSide ? adminDb.collection('social_teams').doc(`${matchId}_${teamSide}`) : null;
        const teamDocSnap = teamDocRef ? await tx.get(teamDocRef) : null;

        // WRITES
        const currentAvailable = playerWalletSnap.exists
          ? Math.max(0, Number(playerWalletSnap.data()?.availableBalance || 0))
          : Math.max(0, Number(userSnap.data()?.walletBalance || 0));

        if (refundAmount > 0) {
          const nextAvailable = currentAvailable + refundAmount;
          if (organizerUid === uid) {
            tx.set(
              playerWalletRef,
              {
                availableBalance: nextAvailable,
                pendingBalance: Math.max(
                  0,
                  (playerWalletSnap.exists ? Number(playerWalletSnap.data()?.pendingBalance || 0) : 0) - refundAmount
                ),
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          } else {
            tx.set(
              playerWalletRef,
              {
                uid,
                availableBalance: nextAvailable,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
            if (organizerUid) {
              tx.set(
                organizerWalletRef,
                {
                  pendingBalance: Math.max(
                    0,
                    (organizerWalletSnap.exists ? Number(organizerWalletSnap.data()?.pendingBalance || 0) : 0) -
                      refundAmount
                  ),
                  updatedAt: FieldValue.serverTimestamp(),
                },
                { merge: true }
              );
            }
          }

          tx.update(userRef, {
            walletBalance: nextAvailable,
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(refundPayRef, {
            matchId,
            matchTitle: String(mData.title || ''),
            organizerUid,
            playerUid: uid,
            playerName: String(rData.playerName || 'Cầu thủ'),
            type: 'player_refund',
            amount: refundAmount,
            platformFee: 0,
            netAmount: refundAmount,
            status: 'refunded',
            idempotencyKey: refundPaymentId,
            description: `Hoàn tiền hủy chỗ đúng hạn trận Social: ${String(mData.title || '')}`,
            createdAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('wallet_transactions').doc(`wtx-${refundPaymentId}`), {
            uid,
            type: 'credit',
            amount: refundAmount,
            balanceAfter: nextAvailable,
            category: 'social_match_refund',
            description: `Hoàn tiền rút khỏi Football Social · ${String(mData.title || '')}`,
            refId: matchId,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        tx.update(regRef, {
          registrationStatus: 'withdrawn',
          paymentStatus: refundAmount > 0 ? 'refunded' : 'paid',
          assignedTeam: '',
          refundAmount,
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (memberSnap.exists) {
          tx.delete(memberRef);
          if (teamDocRef && teamDocSnap?.exists) {
            const tData = teamDocSnap.data()!;
            const nextTeamCount = Math.max(0, Number(tData.playerCount || 1) - 1);
            const removedSkill = Number(memberSnap.data()?.skillScore || 2);
            const nextTotalSkill = Math.max(0, Number(tData.totalSkillScore || 0) - removedSkill);
            tx.update(teamDocRef, {
              playerCount: nextTeamCount,
              totalSkillScore: nextTotalSkill,
              avgSkillScore: nextTeamCount > 0 ? Math.round((nextTotalSkill / nextTeamCount) * 100) / 100 : 0,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        const nextCount = Math.max(0, Number(mData.registeredCount || 1) - 1);
        const maxPlayers = Math.max(4, Number(mData.maxPlayers || 14));
        tx.update(matchRef, {
          registeredCount: nextCount,
          status: computeRecruitingStatus(nextCount, maxPlayers),
          totalCollected: Math.max(0, Number(mData.totalCollected || 0) - refundAmount),
          updatedAt: FieldValue.serverTimestamp(),
        });

        queueSocialNotification(adminDb, tx, {
          recipientUid: uid,
          matchId,
          title: `Đã rút khỏi trận "${String(mData.title || '')}"`,
          message:
            refundAmount > 0
              ? `Bạn được hoàn ${refundAmount.toLocaleString('vi-VN')} đ vào ví chính theo chính sách hủy trận.`
              : `Bạn rút sau mốc miễn phí hoàn tiền (${freeHours} giờ trước trận), phí giữ chỗ không được hoàn.`,
          type: 'refund',
        });

        if (organizerUid && organizerUid !== uid) {
          queueSocialNotification(adminDb, tx, {
            recipientUid: organizerUid,
            matchId,
            title: `${String(rData.playerName || 'Cầu thủ')} vừa rút khỏi trận "${String(mData.title || '')}"`,
            message: `Trận hiện còn ${nextCount}/${maxPlayers} cầu thủ. Bạn có thể bật Tìm người gấp nếu cần.`,
            type: 'refund',
          });
        }
      });

      res.json({ ok: true, refundAmount: refundAmountOut });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (msg === 'NOT_REGISTERED') {
        res.status(400).json({ error: 'Bạn hiện không có suất đăng ký hợp lệ ở trận đấu này.' });
        return;
      }
      if (msg === 'CANNOT_WITHDRAW') {
        res.status(400).json({ error: 'Không thể rút khỏi trận đang diễn ra, đã hoàn thành hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể rút khỏi trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 8. POST /api/social/matches/:matchId/auto-split — Organizer manual trigger
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches/:matchId/auto-split', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const isAdmin = await isAdminDecodedUser(decoded);
      const matchId = sanitizeText(req.params.matchId, 128);

      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regsQuery = adminDb
        .collection('social_registrations')
        .where('matchId', '==', matchId)
        .where('registrationStatus', '==', 'confirmed');
      const existingMembersQuery = adminDb
        .collection('social_team_members')
        .where('matchId', '==', matchId);

      let summaryOut: unknown = null;

      await adminDb.runTransaction(async (tx) => {
        const [matchSnap, regsSnap, existingMembersSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(regsQuery),
          tx.get(existingMembersQuery),
        ]);

        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        const mData = matchSnap.data() as Record<string, unknown>;
        const organizerUid = String(mData.organizerUid || '');
        if (organizerUid !== decoded.uid && !isAdmin) throw new Error('FORBIDDEN');
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_FINISHED');
        }

        const paidPlayers = regsSnap.docs
          .map((d) => d.data() as Record<string, unknown>)
          .filter((r) => r.paymentStatus === 'paid')
          .map((r) => ({
            playerUid: String(r.playerUid),
            playerName: String(r.playerName || 'Cầu thủ'),
            playerAvatarUrl: sanitizeImageUrl(r.playerAvatarUrl, ''),
            position: normalizePosition(r.position),
            skillLevel: normalizeSkillLevel(r.skillLevel),
          }));

        if (paidPlayers.length < 2) throw new Error('NOT_ENOUGH_PLAYERS');

        const splitResult = balanceSocialTeams(paidPlayers);
        summaryOut = {
          summaryA: splitResult.summaryA,
          summaryB: splitResult.summaryB,
          skillDelta: splitResult.skillDelta,
        };

        // Delete stale team member docs
        const activeUidSet = new Set(paidPlayers.map((p) => p.playerUid));
        for (const oldDoc of existingMembersSnap.docs) {
          if (!activeUidSet.has(String(oldDoc.data().playerUid))) {
            tx.delete(oldDoc.ref);
          }
        }

        tx.set(adminDb.collection('social_teams').doc(`${matchId}_A`), {
          matchId,
          organizerUid,
          side: 'A',
          name: splitResult.summaryA.name,
          jerseyColor: splitResult.summaryA.jerseyColor,
          playerCount: splitResult.summaryA.playerCount,
          avgSkillScore: splitResult.summaryA.avgSkillScore,
          totalSkillScore: splitResult.summaryA.totalSkillScore,
          hasGoalkeeper: splitResult.summaryA.hasGoalkeeper,
          isPublic: true,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('social_teams').doc(`${matchId}_B`), {
          matchId,
          organizerUid,
          side: 'B',
          name: splitResult.summaryB.name,
          jerseyColor: splitResult.summaryB.jerseyColor,
          playerCount: splitResult.summaryB.playerCount,
          avgSkillScore: splitResult.summaryB.avgSkillScore,
          totalSkillScore: splitResult.summaryB.totalSkillScore,
          hasGoalkeeper: splitResult.summaryB.hasGoalkeeper,
          isPublic: true,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const matchTitle = String(mData.title || 'Trận Football Social');
        for (const member of [...splitResult.teamA, ...splitResult.teamB]) {
          tx.set(adminDb.collection('social_team_members').doc(`${matchId}_${member.playerUid}`), {
            matchId,
            teamId: `${matchId}_${member.side}`,
            side: member.side,
            organizerUid,
            playerUid: member.playerUid,
            playerName: member.playerName,
            playerAvatarUrl: member.playerAvatarUrl || '',
            position: member.position,
            skillLevel: member.skillLevel,
            skillScore: member.skillScore,
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.update(adminDb.collection('social_registrations').doc(`${matchId}_${member.playerUid}`), {
            assignedTeam: member.side,
            updatedAt: FieldValue.serverTimestamp(),
          });
          queueSocialNotification(adminDb, tx, {
            recipientUid: member.playerUid,
            matchId,
            title: `Đội hình trận "${matchTitle}" đã được chia cân bằng`,
            message: `Bạn được xếp vào Đội ${member.side} (${
              member.side === 'A' ? 'Áo Đen / Xanh lá' : 'Áo Trắng'
            }) · Vị trí ${member.position}.`,
            type: 'team_split',
          });
        }

        tx.update(matchRef, {
          status: 'teams_assigned',
          teamsSplitAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      res.json({ ok: true, balance: summaryOut });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ trận mới có quyền chia đội.' });
        return;
      }
      if (msg === 'NOT_ENOUGH_PLAYERS') {
        res.status(400).json({ error: 'Cần ít nhất 2 cầu thủ đã thanh toán để chia đội.' });
        return;
      }
      if (msg === 'MATCH_FINISHED') {
        res.status(400).json({ error: 'Không thể chia đội cho trận đã kết thúc hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể chia đội tự động.');
    }
  });

  // ---------------------------------------------------------------------------
  // 9. PATCH /api/social/matches/:matchId/teams — Organizer manual team edit
  // ---------------------------------------------------------------------------
  app.patch('/api/social/matches/:matchId/teams', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const isAdmin = await isAdminDecodedUser(decoded);
      const matchId = sanitizeText(req.params.matchId, 128);
      const assignments = req.body?.assignments as Record<string, string> | undefined;

      if (!assignments || typeof assignments !== 'object') {
        res.status(400).json({ error: 'Dữ liệu phân chia đội hình không hợp lệ.' });
        return;
      }

      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regsQuery = adminDb
        .collection('social_registrations')
        .where('matchId', '==', matchId)
        .where('registrationStatus', '==', 'confirmed');

      await adminDb.runTransaction(async (tx) => {
        const [matchSnap, regsSnap] = await Promise.all([tx.get(matchRef), tx.get(regsQuery)]);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        const mData = matchSnap.data() as Record<string, unknown>;
        const organizerUid = String(mData.organizerUid || '');
        if (organizerUid !== decoded.uid && !isAdmin) throw new Error('FORBIDDEN');
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_FINISHED');
        }

        const paidRegs = regsSnap.docs
          .map((d) => ({ ref: d.ref, data: d.data() as Record<string, unknown> }))
          .filter((r) => r.data.paymentStatus === 'paid');

        const teamAMembers: Array<{ position: SocialPosition; skillScore: number }> = [];
        const teamBMembers: Array<{ position: SocialPosition; skillScore: number }> = [];
        const matchTitle = String(mData.title || 'Trận Football Social');

        for (const r of paidRegs) {
          const pUid = String(r.data.playerUid);
          const prevSide = r.data.assignedTeam === 'B' ? 'B' : r.data.assignedTeam === 'A' ? 'A' : '';
          const requestedSide = assignments[pUid];
          const nextSide: SocialTeamSide = requestedSide === 'B' ? 'B' : 'A';
          const position = normalizePosition(r.data.position);
          const skillLevel = normalizeSkillLevel(r.data.skillLevel);
          const skillScore = getSocialSkillScore(skillLevel);

          if (nextSide === 'A') teamAMembers.push({ position, skillScore });
          else teamBMembers.push({ position, skillScore });

          tx.set(adminDb.collection('social_team_members').doc(`${matchId}_${pUid}`), {
            matchId,
            teamId: `${matchId}_${nextSide}`,
            side: nextSide,
            organizerUid,
            playerUid: pUid,
            playerName: String(r.data.playerName || 'Cầu thủ'),
            playerAvatarUrl: sanitizeImageUrl(r.data.playerAvatarUrl, ''),
            position,
            skillLevel,
            skillScore,
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.update(r.ref, {
            assignedTeam: nextSide,
            updatedAt: FieldValue.serverTimestamp(),
          });

          if (prevSide !== nextSide) {
            queueSocialNotification(adminDb, tx, {
              recipientUid: pUid,
              matchId,
              title: `Chủ trận đã cập nhật đội hình "${matchTitle}"`,
              message: `Bạn được điều chỉnh sang Đội ${nextSide} (${
                nextSide === 'A' ? 'Áo Đen / Xanh lá' : 'Áo Trắng'
              }).`,
              type: 'team_update',
            });
          }
        }

        const sumA = summarizeBalancedTeam('A', teamAMembers);
        const sumB = summarizeBalancedTeam('B', teamBMembers);

        tx.set(adminDb.collection('social_teams').doc(`${matchId}_A`), {
          matchId,
          organizerUid,
          side: 'A',
          name: sumA.name,
          jerseyColor: sumA.jerseyColor,
          playerCount: sumA.playerCount,
          avgSkillScore: sumA.avgSkillScore,
          totalSkillScore: sumA.totalSkillScore,
          hasGoalkeeper: sumA.hasGoalkeeper,
          isPublic: true,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(adminDb.collection('social_teams').doc(`${matchId}_B`), {
          matchId,
          organizerUid,
          side: 'B',
          name: sumB.name,
          jerseyColor: sumB.jerseyColor,
          playerCount: sumB.playerCount,
          avgSkillScore: sumB.avgSkillScore,
          totalSkillScore: sumB.totalSkillScore,
          hasGoalkeeper: sumB.hasGoalkeeper,
          isPublic: true,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.update(matchRef, {
          status: 'teams_assigned',
          teamsSplitAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ trận mới có quyền chỉnh sửa đội hình.' });
        return;
      }
      if (msg === 'MATCH_FINISHED') {
        res.status(400).json({ error: 'Không thể điều chỉnh đội hình trận đã kết thúc hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể lưu thay đổi đội hình.');
    }
  });

  // ---------------------------------------------------------------------------
  // 10. POST /api/social/matches/:matchId/complete — Attendance + Points + Payout
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches/:matchId/complete', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const isAdmin = await isAdminDecodedUser(decoded);
      const matchId = sanitizeText(req.params.matchId, 128);
      const presentUidsRaw = Array.isArray(req.body?.presentUids) ? req.body.presentUids : null;
      const updatedPitchCost =
        req.body?.pitchRentalCost !== undefined
          ? Math.max(0, Math.round(Number(req.body.pitchRentalCost) || 0))
          : null;

      const feeRate = await getPlatformFeeRate(adminDb);
      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regsQuery = adminDb.collection('social_registrations').where('matchId', '==', matchId);

      let settlementOut: unknown = null;

      await adminDb.runTransaction(async (tx) => {
        const [matchSnap, regsSnap] = await Promise.all([tx.get(matchRef), tx.get(regsQuery)]);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() as Record<string, unknown>;
        const organizerUid = String(mData.organizerUid || '');
        if (organizerUid !== decoded.uid && !isAdmin) throw new Error('FORBIDDEN');
        if (mData.status === 'completed') throw new Error('ALREADY_COMPLETED');
        if (mData.status === 'cancelled') throw new Error('MATCH_CANCELLED');

        const settlePayId = `spay-settle-${matchId}`;
        const settlePayRef = adminDb.collection('social_payments').doc(settlePayId);
        const organizerWalletRef = adminDb.collection('wallets').doc(organizerUid);
        const organizerUserRef = adminDb.collection('users').doc(organizerUid);

        const confirmedPaidRegs = regsSnap.docs
          .map((d) => d.data() as Record<string, unknown>)
          .filter((r) => r.registrationStatus === 'confirmed' && r.paymentStatus === 'paid');

        const retainedLateWithdraws = regsSnap.docs
          .map((d) => d.data() as Record<string, unknown>)
          .filter((r) => r.registrationStatus === 'withdrawn' && r.paymentStatus === 'paid');

        const presentSet = presentUidsRaw
          ? new Set(presentUidsRaw.map((u: unknown) => String(u)))
          : new Set(confirmedPaidRegs.map((r) => String(r.playerUid)));

        // Read all needed user & social_points docs BEFORE writes
        const uniquePlayerUids = Array.from(
          new Set(confirmedPaidRegs.map((r) => String(r.playerUid)))
        );
        const [
          existingSettleSnap,
          organizerWalletSnap,
          organizerUserSnap,
          ...playerDocs
        ] = await Promise.all([
          tx.get(settlePayRef),
          tx.get(organizerWalletRef),
          tx.get(organizerUserRef),
          ...uniquePlayerUids.flatMap((pUid) => [
            tx.get(adminDb.collection('users').doc(pUid)),
            tx.get(adminDb.collection('social_points').doc(pUid)),
          ]),
        ]);

        if (existingSettleSnap.exists) throw new Error('ALREADY_COMPLETED');

        const playerUserMap = new Map<string, Record<string, unknown>>();
        const playerPointMap = new Map<string, Record<string, unknown>>();
        uniquePlayerUids.forEach((pUid, idx) => {
          const uSnap = playerDocs[idx * 2];
          const ptSnap = playerDocs[idx * 2 + 1];
          if (uSnap.exists) playerUserMap.set(pUid, uSnap.data() as Record<string, unknown>);
          if (ptSnap.exists) playerPointMap.set(pUid, ptSnap.data() as Record<string, unknown>);
        });

        const totalPaidFromActive = confirmedPaidRegs.reduce(
          (sum, r) => sum + Math.max(0, Number(r.amountPaid || 0)),
          0
        );
        const totalRetained = retainedLateWithdraws.reduce(
          (sum, r) => sum + Math.max(0, Number(r.amountPaid || 0) - Number(r.refundAmount || 0)),
          0
        );
        const totalCollected = totalPaidFromActive + totalRetained;
        const pitchRentalCost =
          updatedPitchCost !== null ? updatedPitchCost : Math.max(0, Number(mData.pitchRentalCost || 0));

        const breakdown = calculateMatchFeeBreakdown({
          totalCollected,
          pitchRentalFee: pitchRentalCost,
          platformFeeRate: feeRate,
        });
        settlementOut = breakdown;

        // WRITES:
        // 1. Settle organizer wallet
        const prevOrgAvail = organizerWalletSnap.exists
          ? Math.max(0, Number(organizerWalletSnap.data()?.availableBalance || 0))
          : Math.max(0, Number(organizerUserSnap.data()?.walletBalance || 0));
        const prevOrgPending = organizerWalletSnap.exists
          ? Math.max(0, Number(organizerWalletSnap.data()?.pendingBalance || 0))
          : 0;
        const prevOrgEarned = organizerWalletSnap.exists
          ? Math.max(0, Number(organizerWalletSnap.data()?.totalEarned || 0))
          : 0;

        const nextOrgAvail = prevOrgAvail + breakdown.ownerWalletPayout;
        const nextOrgPending = Math.max(0, prevOrgPending - totalCollected);

        tx.set(
          organizerWalletRef,
          {
            uid: organizerUid,
            availableBalance: nextOrgAvail,
            pendingBalance: nextOrgPending,
            totalEarned: prevOrgEarned + breakdown.ownerWalletPayout,
            totalSpent: organizerWalletSnap.exists ? Number(organizerWalletSnap.data()?.totalSpent || 0) : 0,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (organizerUserSnap.exists) {
          tx.update(organizerUserRef, {
            walletBalance: nextOrgAvail,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        const matchTitle = String(mData.title || 'Trận Football Social');

        // 2. Settlement ledger
        tx.set(settlePayRef, {
          matchId,
          matchTitle,
          organizerUid,
          playerUid: organizerUid,
          playerName: String(mData.organizerName || 'Chủ trận'),
          type: 'organizer_settlement',
          amount: totalCollected,
          platformFee: breakdown.platformFee,
          netAmount: breakdown.ownerWalletPayout,
          status: 'settled',
          idempotencyKey: settlePayId,
          description: `Đối soát hoàn thành trận Social: ${matchTitle} (Phí nền tảng ${breakdown.platformFeeRate}% lợi nhuận)`,
          createdAt: FieldValue.serverTimestamp(),
        });

        if (breakdown.ownerWalletPayout > 0) {
          tx.set(adminDb.collection('wallet_transactions').doc(`wtx-${settlePayId}`), {
            uid: organizerUid,
            type: 'credit',
            amount: breakdown.ownerWalletPayout,
            balanceAfter: nextOrgAvail,
            category: 'social_match_settlement',
            description: `Thu nhập đối soát trận Social · ${matchTitle}`,
            refId: matchId,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        if (breakdown.platformFee > 0) {
          tx.set(adminDb.collection('transactions').doc(`tx-social-fee-${matchId}`), {
            matchId,
            ownerId: organizerUid,
            type: 'platform_fee_social',
            amount: breakdown.platformFee,
            grossAmount: totalCollected,
            pitchRentalFee: pitchRentalCost,
            teamProfit: breakdown.teamProfit,
            platformFeeRate: breakdown.platformFeeRate,
            ownerReceives: breakdown.ownerReceives,
            status: 'completed',
            description: `Phí dịch vụ Football Social (${breakdown.platformFeeRate}% lợi nhuận) · ${matchTitle}`,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        // 3. Attendance + Social Points (+10 điểm Social for every verified present player)
        for (const reg of confirmedPaidRegs) {
          const pUid = String(reg.playerUid);
          const pName = String(reg.playerName || 'Cầu thủ');
          const pAvatar = sanitizeImageUrl(reg.playerAvatarUrl, '');
          const isPresent = presentSet.has(pUid);
          const pointsAwarded = isPresent ? SOCIAL_POINTS_PER_MATCH : 0;

          tx.set(adminDb.collection('social_attendance').doc(`${matchId}_${pUid}`), {
            matchId,
            organizerUid,
            playerUid: pUid,
            playerName: pName,
            present: isPresent,
            pointsAwarded,
            markedAt: FieldValue.serverTimestamp(),
          });

          if (isPresent) {
            const prevPt = playerPointMap.get(pUid);
            const nextTotalPoints = Number(prevPt?.totalPoints || 0) + pointsAwarded;
            const nextCompleted = Number(prevPt?.completedMatches || 0) + 1;
            tx.set(
              adminDb.collection('social_points').doc(pUid),
              {
                uid: pUid,
                displayName: pName,
                avatarUrl: pAvatar,
                totalPoints: nextTotalPoints,
                completedMatches: nextCompleted,
                organizedMatches: Number(prevPt?.organizedMatches || 0),
                reviewsSubmitted: Number(prevPt?.reviewsSubmitted || 0),
                rankTier: getSocialRankTier(nextTotalPoints),
                isPublic: true,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );

            const uData = playerUserMap.get(pUid);
            if (uData) {
              tx.update(adminDb.collection('users').doc(pUid), {
                matchesPlayed: Math.max(0, Number(uData.matchesPlayed || 0)) + 1,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }

            queueSocialNotification(adminDb, tx, {
              recipientUid: pUid,
              matchId,
              title: `+${pointsAwarded} điểm Social · Trận "${matchTitle}" hoàn thành!`,
              message: `Cảm ơn bạn đã tham gia! Bạn được cộng ${pointsAwarded} điểm Social và có thể đánh giá chủ trận, sân bóng ngay bây giờ.`,
              type: 'points',
            });
          }
        }

        // 4. Mark Social match completed
        tx.update(matchRef, {
          status: 'completed',
          registrationClosed: true,
          urgentMode: false,
          pitchRentalCost,
          totalCollected,
          platformFee: breakdown.platformFee,
          organizerNetIncome: breakdown.ownerReceives,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      res.json({ ok: true, settlement: settlementOut });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ trận mới có quyền xác nhận hoàn thành trận đấu.' });
        return;
      }
      if (msg === 'ALREADY_COMPLETED') {
        res.status(409).json({ error: 'Trận đấu này đã được xác nhận hoàn thành và đối soát trước đó.' });
        return;
      }
      if (msg === 'MATCH_CANCELLED') {
        res.status(400).json({ error: 'Không thể hoàn thành trận đấu đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể xác nhận hoàn thành trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 11. POST /api/social/matches/:matchId/cancel — Organizer cancel & 100% refund
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches/:matchId/cancel', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const isAdmin = await isAdminDecodedUser(decoded);
      const matchId = sanitizeText(req.params.matchId, 128);
      const reason = sanitizeText(req.body?.reason, 300) || 'Chủ trận thông báo hủy trận đấu.';

      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regsQuery = adminDb
        .collection('social_registrations')
        .where('matchId', '==', matchId)
        .where('registrationStatus', '==', 'confirmed');

      let refundedPlayersCount = 0;
      let totalRefunded = 0;

      await adminDb.runTransaction(async (tx) => {
        const [matchSnap, regsSnap] = await Promise.all([tx.get(matchRef), tx.get(regsQuery)]);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() as Record<string, unknown>;
        const organizerUid = String(mData.organizerUid || '');
        if (organizerUid !== decoded.uid && !isAdmin) throw new Error('FORBIDDEN');
        if (mData.status === 'completed') throw new Error('ALREADY_COMPLETED');
        if (mData.status === 'cancelled') throw new Error('ALREADY_CANCELLED');

        const paidRegs = regsSnap.docs
          .map((d) => ({ ref: d.ref, data: d.data() as Record<string, unknown> }))
          .filter((r) => r.data.paymentStatus === 'paid');

        const organizerWalletRef = adminDb.collection('wallets').doc(organizerUid);
        const uniquePlayerUids = Array.from(new Set(paidRegs.map((r) => String(r.data.playerUid))));

        // Read all wallets & user docs before writes
        const [organizerWalletSnap, ...playerSnaps] = await Promise.all([
          tx.get(organizerWalletRef),
          ...uniquePlayerUids.flatMap((pUid) => [
            tx.get(adminDb.collection('wallets').doc(pUid)),
            tx.get(adminDb.collection('users').doc(pUid)),
          ]),
        ]);

        const walletMap = new Map<string, Record<string, unknown>>();
        const userMap = new Map<string, Record<string, unknown>>();
        uniquePlayerUids.forEach((pUid, idx) => {
          const wSnap = playerSnaps[idx * 2];
          const uSnap = playerSnaps[idx * 2 + 1];
          if (wSnap.exists) walletMap.set(pUid, wSnap.data() as Record<string, unknown>);
          if (uSnap.exists) userMap.set(pUid, uSnap.data() as Record<string, unknown>);
        });

        const matchTitle = String(mData.title || 'Trận Football Social');
        let sumRefunds = 0;
        let orgSelfRefund = 0;

        for (const r of paidRegs) {
          const pUid = String(r.data.playerUid);
          const amt = Math.max(0, Number(r.data.amountPaid || 0));
          sumRefunds += amt;
          if (pUid === organizerUid) {
            orgSelfRefund += amt;
          }

          const refundPayId = `spay-cancel-${matchId}-${pUid}`;
          const prevAvail = walletMap.has(pUid)
            ? Math.max(0, Number(walletMap.get(pUid)?.availableBalance || 0))
            : Math.max(0, Number(userMap.get(pUid)?.walletBalance || 0));
          const nextAvail = prevAvail + amt;

          if (amt > 0) {
            if (pUid !== organizerUid) {
              tx.set(
                adminDb.collection('wallets').doc(pUid),
                {
                  uid: pUid,
                  availableBalance: nextAvail,
                  updatedAt: FieldValue.serverTimestamp(),
                },
                { merge: true }
              );
            }
            if (userMap.has(pUid)) {
              tx.update(adminDb.collection('users').doc(pUid), {
                walletBalance: nextAvail,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
            tx.set(adminDb.collection('social_payments').doc(refundPayId), {
              matchId,
              matchTitle,
              organizerUid,
              playerUid: pUid,
              playerName: String(r.data.playerName || 'Cầu thủ'),
              type: 'organizer_cancel_refund',
              amount: amt,
              platformFee: 0,
              netAmount: amt,
              status: 'refunded',
              idempotencyKey: refundPayId,
              description: `Hoàn tiền 100% do chủ trận hủy: ${matchTitle}`,
              createdAt: FieldValue.serverTimestamp(),
            });
            tx.set(adminDb.collection('wallet_transactions').doc(`wtx-${refundPayId}`), {
              uid: pUid,
              type: 'credit',
              amount: amt,
              balanceAfter: nextAvail,
              category: 'social_match_cancel_refund',
              description: `Hoàn tiền 100% trận Social bị hủy · ${matchTitle}`,
              refId: matchId,
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          tx.update(r.ref, {
            registrationStatus: 'cancelled_by_organizer',
            paymentStatus: 'refunded',
            refundAmount: amt,
            assignedTeam: '',
            updatedAt: FieldValue.serverTimestamp(),
          });

          queueSocialNotification(adminDb, tx, {
            recipientUid: pUid,
            matchId,
            title: `Trận "${matchTitle}" đã bị hủy · Hoàn tiền 100%`,
            message: `${reason} Hệ thống đã hoàn lại ${amt.toLocaleString('vi-VN')} đ vào ví chính của bạn.`,
            type: 'cancelled',
          });
        }

        // Release organizer pending escrow
        if (organizerUid && sumRefunds > 0) {
          const prevOrgAvail = organizerWalletSnap.exists
            ? Math.max(0, Number(organizerWalletSnap.data()?.availableBalance || 0))
            : 0;
          const prevOrgPending = organizerWalletSnap.exists
            ? Math.max(0, Number(organizerWalletSnap.data()?.pendingBalance || 0))
            : 0;
          tx.set(
            organizerWalletRef,
            {
              uid: organizerUid,
              availableBalance: prevOrgAvail + orgSelfRefund,
              pendingBalance: Math.max(0, prevOrgPending - sumRefunds),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }

        tx.update(matchRef, {
          status: 'cancelled',
          registrationClosed: true,
          urgentMode: false,
          registeredCount: 0,
          totalCollected: 0,
          updatedAt: FieldValue.serverTimestamp(),
        });

        refundedPlayersCount = paidRegs.length;
        totalRefunded = sumRefunds;
      });

      res.json({ ok: true, refundedPlayersCount, totalRefunded });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (msg === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ trận mới có quyền hủy trận đấu.' });
        return;
      }
      if (msg === 'ALREADY_COMPLETED') {
        res.status(400).json({ error: 'Không thể hủy trận đấu đã hoàn thành.' });
        return;
      }
      if (msg === 'ALREADY_CANCELLED') {
        res.status(409).json({ error: 'Trận đấu này đã được hủy trước đó.' });
        return;
      }
      handleBackendError(res, err, 'Không thể hủy trận Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 12. POST /api/social/matches/:matchId/reviews — Rate Organizer, Pitch, Match
  // ---------------------------------------------------------------------------
  app.post('/api/social/matches/:matchId/reviews', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const uid = decoded.uid;
      const matchId = sanitizeText(req.params.matchId, 128);
      const organizerRating = Math.max(1, Math.min(5, Math.round(Number(req.body?.organizerRating) || 5)));
      const pitchRating = Math.max(1, Math.min(5, Math.round(Number(req.body?.pitchRating) || 5)));
      const matchRating = Math.max(1, Math.min(5, Math.round(Number(req.body?.matchRating) || 5)));
      const comment = sanitizeMultilineText(req.body?.comment, 500);

      const matchRef = adminDb.collection('social_matches').doc(matchId);
      const regRef = adminDb.collection('social_registrations').doc(`${matchId}_${uid}`);
      const reviewRef = adminDb.collection('social_reviews').doc(`${matchId}_${uid}`);
      const pointRef = adminDb.collection('social_points').doc(uid);

      await adminDb.runTransaction(async (tx) => {
        const [matchSnap, regSnap, reviewSnap, pointSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(regRef),
          tx.get(reviewRef),
          tx.get(pointRef),
        ]);

        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        const mData = matchSnap.data() as Record<string, unknown>;
        if (mData.status !== 'completed') throw new Error('NOT_COMPLETED');
        if (!regSnap.exists || regSnap.data()?.registrationStatus !== 'confirmed') {
          throw new Error('NOT_PARTICIPANT');
        }
        if (reviewSnap.exists) throw new Error('ALREADY_REVIEWED');

        const rData = regSnap.data() as Record<string, unknown>;
        const reviewerName = String(rData.playerName || decoded.name || 'Cầu thủ');
        const reviewerAvatarUrl = sanitizeImageUrl(rData.playerAvatarUrl || decoded.picture, '');

        tx.set(reviewRef, {
          matchId,
          matchTitle: String(mData.title || ''),
          organizerUid: String(mData.organizerUid || ''),
          reviewerUid: uid,
          reviewerName,
          reviewerAvatarUrl,
          organizerRating,
          pitchRating,
          matchRating,
          comment,
          isPublic: true,
          createdAt: FieldValue.serverTimestamp(),
        });

        const prevPoints = pointSnap.exists ? Number(pointSnap.data()?.totalPoints || 0) : 0;
        tx.set(
          pointRef,
          {
            uid,
            displayName: reviewerName,
            avatarUrl: reviewerAvatarUrl,
            totalPoints: prevPoints,
            completedMatches: pointSnap.exists ? Number(pointSnap.data()?.completedMatches || 0) : 0,
            organizedMatches: pointSnap.exists ? Number(pointSnap.data()?.organizedMatches || 0) : 0,
            reviewsSubmitted: (pointSnap.exists ? Number(pointSnap.data()?.reviewsSubmitted || 0) : 0) + 1,
            rankTier: getSocialRankTier(prevPoints),
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });

      res.status(201).json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (msg === 'NOT_COMPLETED') {
        res.status(400).json({ error: 'Chỉ có thể đánh giá sau khi trận đấu đã hoàn thành.' });
        return;
      }
      if (msg === 'NOT_PARTICIPANT') {
        res.status(403).json({ error: 'Chỉ cầu thủ đã tham gia trận đấu mới được gửi đánh giá.' });
        return;
      }
      if (msg === 'ALREADY_REVIEWED') {
        res.status(409).json({ error: 'Bạn đã gửi đánh giá cho trận đấu này rồi.' });
        return;
      }
      handleBackendError(res, err, 'Không thể gửi đánh giá trận đấu.');
    }
  });

  // ---------------------------------------------------------------------------
  // 13. GET /api/social/organizer/dashboard — Organizer metrics & matches
  // ---------------------------------------------------------------------------
  app.get('/api/social/organizer/dashboard', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const { ok } = await canUserOrganizeSocial(adminDb, decoded, isAdminDecodedUser);
      const feeRate = await getPlatformFeeRate(adminDb);

      const snap = await adminDb
        .collection('social_matches')
        .where('organizerUid', '==', decoded.uid)
        .limit(100)
        .get();

      const nowMs = Date.now();
      let recruitingCount = 0;
      let fullOrAssignedCount = 0;
      let completedCount = 0;
      let totalRegisteredPlayers = 0;
      let totalRevenue = 0;
      let totalPlatformFee = 0;
      let totalNetIncome = 0;

      const matches = snap.docs
        .map((d) => {
          const m = serializeSocialMatch(d.id, d.data() as Record<string, unknown>, nowMs);
          const estCollected =
            m.status === 'completed'
              ? Number(m.totalCollected || 0)
              : m.status === 'cancelled'
                ? 0
                : Math.max(Number(m.totalCollected || 0), m.registeredCount * m.pricePerPlayer);
          const breakdown = calculateMatchFeeBreakdown({
            totalCollected: estCollected,
            pitchRentalFee: m.pitchRentalCost,
            platformFeeRate: feeRate,
          });
          const estFee = m.status === 'completed' ? Number(m.platformFee || breakdown.platformFee) : breakdown.platformFee;
          const estNet =
            m.status === 'completed'
              ? Number(m.organizerNetIncome ?? breakdown.ownerReceives)
              : m.status === 'cancelled'
                ? 0
                : breakdown.ownerReceives;

          if (m.status === 'recruiting' || m.status === 'almost_full') recruitingCount += 1;
          if (m.status === 'full' || m.status === 'teams_assigned' || m.status === 'upcoming' || m.status === 'in_progress') {
            fullOrAssignedCount += 1;
          }
          if (m.status === 'completed') completedCount += 1;
          if (m.status !== 'cancelled') {
            totalRegisteredPlayers += m.registeredCount;
            totalRevenue += estCollected;
            totalPlatformFee += estFee;
            totalNetIncome += estNet;
          }

          return {
            ...m,
            paidCount: m.registeredCount,
            estimatedRevenue: estCollected,
            estimatedPlatformFee: estFee,
            estimatedNetIncome: estNet,
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      res.json({
        canOrganize: ok,
        metrics: {
          totalCreated: matches.length,
          recruitingCount,
          fullOrAssignedCount,
          completedCount,
          totalRegisteredPlayers,
          totalRevenue,
          totalPlatformFee,
          totalNetIncome,
        },
        matches,
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải Dashboard Chủ trận Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 14. GET /api/social/profile — Player Social points, history, payments, alerts
  // ---------------------------------------------------------------------------
  app.get('/api/social/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const decoded = req.authUser!;
      const uid = decoded.uid;

      const [userSnap, pointSnap, regsSnap, paysSnap, notifsSnap] = await Promise.all([
        adminDb.collection('users').doc(uid).get(),
        adminDb.collection('social_points').doc(uid).get(),
        adminDb.collection('social_registrations').where('playerUid', '==', uid).limit(60).get(),
        adminDb.collection('social_payments').where('playerUid', '==', uid).limit(60).get(),
        adminDb.collection('social_notifications').where('recipientUid', '==', uid).limit(50).get(),
      ]);

      const uData = (userSnap.data() || {}) as Record<string, unknown>;
      const ptData = (pointSnap.data() || {}) as Record<string, unknown>;
      const totalPoints = Number(ptData.totalPoints || 0);

      const regs = regsSnap.docs
        .map((d) => serializeRegistration(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      // Hydrate match summaries for player's joined matches
      const matchIds = Array.from(new Set(regs.map((r) => r.matchId).filter(Boolean))).slice(0, 30);
      const matchMap = new Map<string, SocialMatch>();
      if (matchIds.length > 0) {
        const matchSnaps = await Promise.all(
          matchIds.map((mId) => adminDb.collection('social_matches').doc(mId).get())
        );
        for (const ms of matchSnaps) {
          if (ms.exists) {
            matchMap.set(ms.id, serializeSocialMatch(ms.id, ms.data() as Record<string, unknown>));
          }
        }
      }

      const hydratedRegs = regs.map((r) => ({
        ...r,
        match: matchMap.get(r.matchId) || null,
      }));

      const payments = paysSnap.docs
        .map((d) => {
          const p = d.data();
          return {
            id: d.id,
            matchId: String(p.matchId || ''),
            matchTitle: String(p.matchTitle || ''),
            organizerUid: String(p.organizerUid || ''),
            playerUid: String(p.playerUid || uid),
            playerName: String(p.playerName || ''),
            type: p.type,
            amount: Number(p.amount || 0),
            platformFee: Number(p.platformFee || 0),
            netAmount: Number(p.netAmount || 0),
            status: p.status,
            idempotencyKey: String(p.idempotencyKey || d.id),
            description: String(p.description || ''),
            createdAt: toIso(p.createdAt),
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      const notifications = notifsSnap.docs
        .map((d) => {
          const n = d.data();
          return {
            id: d.id,
            recipientUid: String(n.recipientUid || uid),
            matchId: String(n.matchId || ''),
            title: String(n.title || ''),
            message: String(n.message || ''),
            type: n.type || 'registration',
            read: Boolean(n.read),
            createdAt: toIso(n.createdAt),
            updatedAt: toIso(n.updatedAt),
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      res.json({
        points: {
          uid,
          displayName: String(ptData.displayName || uData.displayName || decoded.name || 'Cầu thủ'),
          avatarUrl: sanitizeImageUrl(ptData.avatarUrl || uData.avatarUrl || decoded.picture, ''),
          totalPoints,
          completedMatches: Number(ptData.completedMatches || 0),
          organizedMatches: Number(ptData.organizedMatches || 0),
          reviewsSubmitted: Number(ptData.reviewsSubmitted || 0),
          rankTier: String(ptData.rankTier || getSocialRankTier(totalPoints)),
          isPublic: true,
          updatedAt: toIso(ptData.updatedAt),
        },
        registrations: hydratedRegs,
        payments,
        notifications,
        unreadNotificationCount: notifications.filter((n) => !n.read).length,
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải hồ sơ Football Social.');
    }
  });

  // ---------------------------------------------------------------------------
  // 15. POST /api/social/notifications/read — Mark Social notifications as read
  // ---------------------------------------------------------------------------
  app.post('/api/social/notifications/read', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const snap = await adminDb
        .collection('social_notifications')
        .where('recipientUid', '==', uid)
        .where('read', '==', false)
        .limit(50)
        .get();

      if (!snap.empty) {
        const batch = adminDb.batch();
        for (const docSnap of snap.docs) {
          batch.update(docSnap.ref, {
            read: true,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        await batch.commit();
      }
      res.json({ ok: true, markedCount: snap.size });
    } catch (err) {
      handleBackendError(res, err, 'Không thể đánh dấu thông báo đã đọc.');
    }
  });
}
