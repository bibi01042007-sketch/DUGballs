import type { FieldType } from './football';

export type SocialSkillLevel = 'Người mới' | 'Trung bình' | 'Khá' | 'Giỏi';

export type SocialPosition = 'Thủ môn' | 'Hậu vệ' | 'Tiền vệ' | 'Tiền đạo';

export type SocialMatchStatus =
  | 'recruiting'
  | 'almost_full'
  | 'full'
  | 'teams_assigned'
  | 'upcoming'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type SocialTeamSide = 'A' | 'B';

export type SocialTimeSlotFilter = 'all' | 'morning' | 'afternoon' | 'evening';

export interface SocialMatch {
  id: string;
  title: string;
  imageUrl: string;
  pitchName: string;
  pitchAddress: string;
  pitchPhone?: string;
  area: string;
  matchDate: string; // YYYY-MM-DD or DD/MM/YYYY
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  matchStartTimestamp: number;
  registrationDeadline: string; // YYYY-MM-DDTHH:mm
  registrationDeadlineMs: number;
  fieldType: FieldType;
  maxPlayers: number;
  registeredCount: number;
  pricePerPlayer: number;
  pitchRentalCost: number;
  skillLevel: SocialSkillLevel;
  positionsNeeded: SocialPosition[];
  description: string;
  cancellationPolicy: string;
  freeRefundHoursBeforeMatch: number;
  status: SocialMatchStatus;
  registrationClosed: boolean;
  urgentMode: boolean;
  urgentEnabledAt?: string | null;
  teamsSplitAt?: string | null;
  organizerUid: string;
  organizerName: string;
  organizerAvatarUrl?: string;
  totalCollected?: number;
  platformFee?: number;
  organizerNetIncome?: number;
  isPublic: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SocialRegistration {
  id: string;
  matchId: string;
  matchTitle?: string;
  matchDate?: string;
  startTime?: string;
  pitchName?: string;
  area?: string;
  organizerUid: string;
  playerUid: string;
  playerName: string;
  playerAvatarUrl?: string;
  position: SocialPosition;
  skillLevel: SocialSkillLevel;
  note?: string;
  amountPaid: number;
  paymentStatus: 'paid' | 'refunded';
  registrationStatus: 'confirmed' | 'withdrawn' | 'cancelled_by_organizer';
  assignedTeam: '' | SocialTeamSide;
  paymentId?: string;
  refundAmount?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SocialTeam {
  id: string;
  matchId: string;
  organizerUid: string;
  side: SocialTeamSide;
  name: string;
  jerseyColor: string;
  playerCount: number;
  avgSkillScore: number;
  totalSkillScore: number;
  hasGoalkeeper: boolean;
  isPublic: boolean;
  updatedAt?: string | null;
}

export interface SocialTeamMember {
  id: string;
  matchId: string;
  teamId: string;
  side: SocialTeamSide;
  organizerUid: string;
  playerUid: string;
  playerName: string;
  playerAvatarUrl?: string;
  position: SocialPosition;
  skillLevel: SocialSkillLevel;
  skillScore: number;
  isPublic: boolean;
  updatedAt?: string | null;
}

export interface SocialPayment {
  id: string;
  matchId: string;
  matchTitle?: string;
  organizerUid: string;
  playerUid: string;
  playerName?: string;
  type:
    | 'registration_payment'
    | 'player_refund'
    | 'organizer_cancel_refund'
    | 'organizer_settlement';
  amount: number;
  platformFee?: number;
  netAmount?: number;
  status: 'paid' | 'refunded' | 'settled';
  idempotencyKey: string;
  description?: string;
  createdAt?: string | null;
}

export interface SocialAttendance {
  id: string;
  matchId: string;
  organizerUid: string;
  playerUid: string;
  playerName?: string;
  present: boolean;
  pointsAwarded: number;
  markedAt?: string | null;
}

export interface SocialReview {
  id: string;
  matchId: string;
  matchTitle?: string;
  organizerUid: string;
  reviewerUid: string;
  reviewerName: string;
  reviewerAvatarUrl?: string;
  organizerRating: number;
  pitchRating: number;
  matchRating: number;
  comment: string;
  isPublic: boolean;
  createdAt?: string | null;
}

export interface SocialPointProfile {
  uid: string;
  displayName: string;
  avatarUrl?: string;
  totalPoints: number;
  completedMatches: number;
  organizedMatches: number;
  reviewsSubmitted: number;
  rankTier: string;
  isPublic: boolean;
  updatedAt?: string | null;
}

export interface SocialNotification {
  id: string;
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
  read: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SocialMatchDetailResponse {
  match: SocialMatch;
  teams: SocialTeam[];
  teamMembers: SocialTeamMember[];
  reviews: SocialReview[];
  myRegistration: SocialRegistration | null;
  myAttendance: SocialAttendance | null;
  myReview: SocialReview | null;
  organizerStats: {
    avgOrganizerRating: number;
    avgPitchRating: number;
    avgMatchRating: number;
    reviewCount: number;
  };
  // Only populated when requester is the match organizer or admin
  registrations?: SocialRegistration[];
  attendance?: SocialAttendance[];
  payments?: SocialPayment[];
  financialPreview?: {
    totalCollected: number;
    pitchRentalFee: number;
    teamProfit: number;
    platformFeeRate: number;
    platformFee: number;
    ownerReceives: number;
    ownerWalletPayout: number;
  };
}

export interface SocialOrganizerDashboardResponse {
  canOrganize: boolean;
  metrics: {
    totalCreated: number;
    recruitingCount: number;
    fullOrAssignedCount: number;
    completedCount: number;
    totalRegisteredPlayers: number;
    totalRevenue: number;
    totalPlatformFee: number;
    totalNetIncome: number;
  };
  matches: Array<
    SocialMatch & {
      paidCount: number;
      estimatedRevenue: number;
      estimatedPlatformFee: number;
      estimatedNetIncome: number;
    }
  >;
}

export interface SocialPlayerProfileResponse {
  points: SocialPointProfile;
  registrations: Array<SocialRegistration & { match?: SocialMatch | null }>;
  payments: SocialPayment[];
  notifications: SocialNotification[];
  unreadNotificationCount: number;
}
