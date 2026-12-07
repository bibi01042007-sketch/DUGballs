export type UserRole = 'PLAYER' | 'TEAM_OWNER' | 'ADMIN';
export type OwnerStatus = 'none' | 'pending' | 'approved';
export type SkillLevel = 'Mới chơi' | 'Phong trào' | 'Khá' | 'Bán chuyên';
export type FieldType = '5v5' | '7v7' | '11v11';
export type MatchStatus = 'open' | 'full' | 'completed' | 'cancelled';
export type MatchPairingStatus = 'waiting_opponent' | 'matched';
export type PitchBookingStatus = 'pending_booking' | 'booked';
export type ApplicationStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'paid'
  | 'withdrawn'
  | 'cancelled'
  | 'refunded';
export type PaymentGateway = 'payos_vietqr' | 'vnpay_sandbox' | 'momo_sandbox' | 'wallet';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type WithdrawalStatus = 'pending' | 'approved' | 'rejected' | 'paid';

export type AppSection =
  | 'home'
  | 'matches'
  | 'social'
  | 'urgent24h'
  | 'teams'
  | 'friends'
  | 'owner'
  | 'combine'
  | 'shop'
  | 'game'
  | 'wallet'
  | 'reward'
  | 'profile'
  | 'admin';

export interface AdminSettings {
  platformFeePercent: number;
  teamCreationFee: number;
  sandboxModeEnabled: boolean;
  refundHoursBeforeMatch: number;
  refundTier72hPercent?: number;
  refundTier48hPercent?: number;
  refundTier24hPercent?: number;
  refundTier12hPercent?: number;
  refundTierUnder12hPercent?: number;
  replacementRefundPercent?: number;
  updatedBy?: string;
  updatedAt?: string | null;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  avatarUrl: string;
  role: UserRole;
  ownerStatus: OwnerStatus;
  isSocialOrganizer?: boolean;
  age: number;
  preferredPosition: string;
  skillLevel: SkillLevel;
  district: string;
  matchesPlayed: number;
  isBanned: boolean;
  banReason?: string;
  walletBalance: number;
  email?: string;
  phone?: string;
  createdAt?: string | null;
}

export interface WalletSummary {
  uid: string;
  availableBalance: number;
  pendingBalance: number;
  totalEarned: number;
  totalSpent: number;
  updatedAt?: string | null;
}

export type TeamStatus = 'active' | 'cancel_pending' | 'cancelled';

export interface HubTeam {
  id: string;
  name: string;
  shortCode: string;
  logoUrl: string;
  description: string;
  area: string;
  ownerId: string;
  ownerName: string;
  contactPhone?: string;
  contactEmail?: string;
  stars: number;
  reviewCount: number;
  matchesCount: number;
  joinFee?: number;
  memberCount?: number;
  status?: TeamStatus;
  cancelReason?: string;
  isPublic: boolean;
  createdAt?: string | null;
}

export interface TeamCancellationRequest {
  id: string;
  teamId: string;
  teamName: string;
  shortCode: string;
  ownerId: string;
  ownerName: string;
  reason: string;
  noRefundAcknowledged: boolean;
  status: 'pending' | 'approved' | 'rejected';
  adminUid?: string;
  adminEmail?: string;
  adminNote?: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
  reviewedAt?: string | null;
}

export interface TeamMember {
  uid: string;
  teamId: string;
  ownerId: string;
  name: string;
  position: string;
  skillLevel?: string;
  role: 'owner' | 'captain' | 'member';
  joinedAt?: string | null;
  joinedAtFormatted?: string;
}

export interface TeamPhoto {
  id: string;
  teamId: string;
  ownerId: string;
  authorUid: string;
  authorName: string;
  imageUrl: string;
  caption?: string;
  isPublic: boolean;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface TeamChatMessage {
  id: string;
  teamId: string;
  ownerId: string;
  channelType: 'group' | 'direct';
  participants: string[];
  senderUid: string;
  senderName: string;
  senderRole: 'owner' | 'captain' | 'member';
  senderPosition?: string;
  recipientUid?: string;
  recipientName?: string;
  text: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface TeamLineupSlot {
  id: string;
  teamId: string;
  ownerId: string;
  formation: FieldType;
  formationName?: string;
  roleLabel: string;
  x: number;
  y: number;
  playerUid?: string;
  playerName: string;
  playerAvatarUrl?: string;
  jerseyNumber: number;
  isPublic: boolean;
  updatedAt?: string | null;
}

export interface HubMatch {
  id: string;
  title: string;
  teamId: string;
  teamName: string;
  ownerId: string;
  ownerName: string;
  pitchImageUrl: string;
  pitchAddress: string;
  pitchPhone?: string;
  area: string;
  latitude?: number;
  longitude?: number;
  matchDate: string;
  startTime: string;
  endTime: string;
  fieldType: FieldType;
  slotsNeeded: number;
  slotsFilled: number;
  pricePerPlayer: number;
  organizationCost: number;
  skillLevel: SkillLevel;
  ageRange: string;
  specialRequirements?: string;
  description?: string;
  status: MatchStatus;
  allowGuestPlayers?: boolean;
  pairingStatus?: MatchPairingStatus;
  opponentTeamId?: string;
  opponentTeamName?: string;
  opponentOwnerId?: string;
  opponentOwnerName?: string;
  matchedAt?: string | null;
  pitchBookingStatus?: PitchBookingStatus;
  pitchBookingNote?: string;
  pitchBookedAt?: string | null;
  urgent24h?: boolean;
  urgentActivatedAt?: string | null;
  urgentNote?: string;
  urgentAlert6hSent?: boolean;
  urgentAlert2hSent?: boolean;
  isPublic: boolean;
  createdAt?: string | null;
}

export interface MatchOwnerChatMessage {
  id: string;
  matchId: string;
  participants: string[];
  senderUid: string;
  senderName: string;
  senderTeamName: string;
  senderRole: 'host' | 'opponent';
  text: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface MatchApplication {
  id: string;
  matchId: string;
  matchTitle: string;
  teamId: string;
  teamName: string;
  ownerId: string;
  playerUid: string;
  playerName: string;
  playerAvatarUrl: string;
  playerAge: number;
  playerPosition: string;
  playerSkillLevel: SkillLevel | string;
  playerMatchesPlayed: number;
  note?: string;
  status: ApplicationStatus;
  paymentStatus: 'unpaid' | 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'forfeited';
  ticketPrice: number;
  platformFeeRate?: number;
  platformFeeAmount?: number;
  totalPayable?: number;
  ownerShareAmount?: number;
  refundStatus?:
    | 'none'
    | 'completed'
    | 'waiting_replacement'
    | 'replaced_refunded'
    | 'no_refund'
    | 'disputed';
  refundPercent?: number;
  refundAmount?: number;
  initialRefundAmount?: number;
  replacementRefundAmount?: number;
  cancellationFeeAmount?: number;
  ownerRetainedFeeAmount?: number;
  hoursBeforeMatchAtWithdraw?: number;
  withdrawReason?: string;
  withdrawnAt?: string | null;
  withdrawnAtFormatted?: string;
  replacementStatus?: 'none' | 'waiting_replacement' | 'replaced';
  replacedByApplicationId?: string;
  replacedByPlayerUid?: string;
  replacedByPlayerName?: string;
  replacedAt?: string | null;
  replacedAtFormatted?: string;
  replacesApplicationId?: string;
  replacedPlayerName?: string;
  rewardUsedVnd?: number;
  mainWalletUsedVnd?: number;
  appliedAt: string;
  appliedAtFormatted: string;
  reviewedAt?: string | null;
}

export interface WithdrawQuote {
  applicationId: string;
  matchId: string;
  serverTimeIso: string;
  kickoffIso: string;
  paidAmount: number;
  hoursRemaining: number;
  remainingFormatted: string;
  tierLabel: string;
  refundPercent: number;
  refundAmount: number;
  cancellationFeeAmount: number;
  replacementRefundPercent: number;
  potentialReplacementBonus: number;
  canWithdraw: boolean;
  blockedReason?: string;
}

export interface HubPaymentRecord {
  id: string;
  uid: string;
  applicationId?: string;
  matchId?: string;
  teamId?: string;
  ownerId?: string;
  gateway: PaymentGateway;
  isSandbox: boolean;
  grossAmount: number;
  platformFeeRate: number;
  platformFeeAmount: number;
  netOwnerAmount: number;
  status: PaymentStatus;
  externalOrderCode?: string;
  paymentUrl?: string;
  qrCode?: string;
  qrDataUrl?: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
  paidAt?: string | null;
}

export type TransactionType =
  | 'topup'
  | 'match_fee'
  | 'team_creation_fee'
  | 'team_join_fee'
  | 'owner_earning'
  | 'platform_fee'
  | 'refund'
  | 'replacement_refund'
  | 'cancellation_fee'
  | 'withdrawal'
  | 'admin_adjustment';

export interface WalletTransaction {
  id: string;
  uid?: string;
  type: TransactionType;
  title: string;
  amount: number;
  timestamp: string;
  status: 'pending' | 'completed' | 'refunded' | 'failed';
  matchId?: string;
  orderCode?: string;
  balanceBefore?: number;
  balanceAfter?: number;
  adminReason?: string;
  isSandbox?: boolean;
  createdAt?: string | null;
}

export interface SystemTransaction {
  id: string;
  uid: string;
  ownerId?: string;
  matchId?: string;
  applicationId?: string;
  paymentId?: string;
  type:
    | 'match_payment'
    | 'match_settlement'
    | 'team_creation'
    | 'team_join'
    | 'refund'
    | 'replacement_refund'
    | 'cancellation_fee'
    | 'topup'
    | 'withdrawal';
  grossAmount: number;
  pitchRentalFee?: number;
  teamProfit?: number;
  platformFeeRate?: number;
  platformFeeAmount: number;
  ownerReceives?: number;
  netOwnerAmount: number;
  status: 'pending' | 'completed' | 'refunded' | 'failed';
  isSandbox?: boolean;
  description: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export type PayOSOrderStatus = 'PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';

export interface WalletTopUpOrder {
  orderCode: number;
  uid: string;
  userEmail?: string;
  userDisplayName?: string;
  amount: number;
  description: string;
  status: PayOSOrderStatus;
  gateway?: 'payos_vietqr' | 'vnpay_sandbox' | 'momo_sandbox';
  isSandbox?: boolean;
  purpose?: 'wallet_topup' | 'match_payment' | 'shop_payment' | 'team_join';
  applicationId?: string;
  paymentId?: string;
  paymentLinkId?: string;
  checkoutUrl?: string;
  qrCode?: string;
  qrDataUrl?: string;
  bin?: string;
  accountNumber?: string;
  accountName?: string;
  expiredAt: number;
  payosReference?: string;
  paidAt?: string | null;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface WithdrawalRequest {
  id: string;
  ownerUid: string;
  ownerName: string;
  amount: number;
  bankName: string;
  bankBin?: string;
  bankAccountNumber: string;
  accountHolderName: string;
  status: WithdrawalStatus;
  adminNote?: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
  processedAt?: string | null;
}

export interface TeamReview {
  id: string;
  teamId: string;
  teamName: string;
  matchId?: string;
  authorUid: string;
  authorName: string;
  rating: number;
  comment: string;
  createdAtFormatted: string;
}

export interface HubNotification {
  id: string;
  recipientUid: string;
  title: string;
  message: string;
  type:
    | 'application_approved'
    | 'application_rejected'
    | 'payment_confirmed'
    | 'match_cancelled'
    | 'withdrawal_updated'
    | 'game_invite'
    | 'system';
  matchId?: string;
  roomCode?: string;
  hostName?: string;
  gameMode?: string;
  read: boolean;
  createdAtFormatted: string;
}

export interface DisputeReport {
  id: string;
  reporterUid: string;
  reporterName: string;
  targetType: 'match' | 'team' | 'user';
  targetId: string;
  targetLabel: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  adminResolution?: string;
  createdAtFormatted: string;
}

export interface OwnerDashboardData {
  wallet: WalletSummary;
  metrics: {
    grossRevenue: number;
    totalPlatformFees: number;
    totalOrganizationCost: number;
    totalCancellationFeeRevenue?: number;
    totalRefundedToPlayers?: number;
    withdrawnCount?: number;
    replacedCount?: number;
    openSlotsTotal?: number;
    netProfit: number;
    completedMatches: number;
    totalParticipants: number;
    pendingBalance: number;
    availableBalance: number;
  };
  withdrawals: WithdrawalRequest[];
  recentTransactions: SystemTransaction[];
  completedMatchSettlements?: CompletedMatchRecord[];
}

export interface AdminWalletUserSummary {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  role: UserRole;
  ownerStatus: OwnerStatus;
  isBanned: boolean;
  banReason?: string;
  district: string;
  preferredPosition: string;
  walletBalance: number;
  pendingBalance: number;
}

export interface WalletAdjustmentLog {
  id: string;
  targetUid: string;
  targetName: string;
  targetEmail: string;
  adminUid: string;
  adminEmail: string;
  delta: number;
  balanceBefore: number;
  balanceAfter: number;
  reason: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface WebsiteRevenueSummary {
  teamCreationFeeRevenue: number;
  teamCreationCount: number;
  matchProfitFeeRevenue: number;
  completedMatchesSettledCount: number;
  otherFeeRevenue: number;
  totalWebsiteRevenue: number;
  recentSettlements: CompletedMatchRecord[];
  recentFeeTransactions: SystemTransaction[];
}

export interface AdminHubOverview {
  payosConfigured?: boolean;
  settings: AdminSettings;
  users: AdminWalletUserSummary[];
  teams?: HubTeam[];
  shopProducts?: ShopProduct[];
  matches: HubMatch[];
  payments: HubPaymentRecord[];
  orders: WalletTopUpOrder[];
  withdrawals: WithdrawalRequest[];
  reports: DisputeReport[];
  adjustments: WalletAdjustmentLog[];
  walletTransactions: (WalletTransaction & { userName: string; userEmail: string })[];
  teamCancellationRequests: TeamCancellationRequest[];
  websiteRevenueSummary?: WebsiteRevenueSummary;
}

export type ShopCategory =
  | 'Giày đá bóng'
  | 'Áo đấu & Quần tất'
  | 'Găng tay thủ môn'
  | 'Bóng & Phụ kiện'
  | 'Đồ cũ'
  | 'Dịch vụ quay phim'
  | 'Thuê sân';

export type ShopCondition = 'Mới 100%' | 'Đã qua sử dụng' | 'Dịch vụ';

export interface ShopProduct {
  id: string;
  title: string;
  category: ShopCategory;
  condition: ShopCondition;
  price: number;
  stock: number;
  imageUrl: string;
  description: string;
  area: string;
  sellerUid: string;
  sellerName: string;
  soldCount: number;
  isPublic: boolean;
  createdAt?: string | null;
}

export interface ShopOrder {
  id: string;
  orderCode: string;
  buyerUid: string;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: string;
  productId: string;
  productTitle: string;
  sellerUid: string;
  sellerName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  platformFeeAmount: number;
  netSellerAmount: number;
  status: 'paid' | 'shipping' | 'completed' | 'cancelled';
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface MatchLineupSlot {
  id: string;
  matchId: string;
  ownerId: string;
  formation: FieldType;
  formationName?: string;
  teamSide: 'blue' | 'red';
  roleLabel: string;
  x: number;
  y: number;
  playerUid?: string;
  playerName: string;
  playerAvatarUrl?: string;
  jerseyNumber: number;
  confirmed: boolean;
  isPublic: boolean;
}

export interface PlayerCombineStats {
  uid: string;
  overall: number;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  sprint40mSec?: number;
  staminaBeepLevel?: number;
  measuredByUid: string;
  measuredByName: string;
  isPublic: boolean;
  updatedAt?: string | null;
}

export type CombineSessionStatus = 'open' | 'full' | 'completed' | 'cancelled';
export type CombineRegistrationStatus = 'registered' | 'measured' | 'cancelled';

export interface CombineSession {
  id: string;
  title: string;
  pitchName: string;
  pitchAddress: string;
  area: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  organizerUid: string;
  organizerName: string;
  maxParticipants: number;
  registeredCount: number;
  feeAmount: number;
  description?: string;
  status: CombineSessionStatus;
  isPublic: boolean;
  createdAt?: string | null;
}

export interface CombineRegistration {
  id: string;
  sessionId: string;
  sessionTitle: string;
  sessionDate: string;
  pitchName: string;
  organizerUid: string;
  playerUid: string;
  playerName: string;
  playerAvatarUrl?: string;
  preferredPosition: string;
  jerseyNumber: number;
  note?: string;
  status: CombineRegistrationStatus;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export type FriendshipStatus = 'pending' | 'accepted' | 'rejected' | 'blocked';

export interface Friendship {
  id: string;
  userIds: string[];
  requesterUid: string;
  requesterName: string;
  requesterAvatarUrl?: string;
  requesterPosition?: string;
  recipientUid: string;
  recipientName: string;
  recipientAvatarUrl?: string;
  recipientPosition?: string;
  status: FriendshipStatus;
  blockedByUid?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type RewardPaymentSource = 'main_wallet' | 'reward_wallet' | 'combined';
export type RewardTransactionType = 'match_earn' | 'match_spend' | 'admin_adjust';

export interface UserRewardWallet {
  uid: string;
  displayName: string;
  avatarUrl?: string;
  preferredPosition?: string;
  district?: string;
  availablePoints: number;
  totalPointsEarned: number;
  availableVnd: number;
  totalEarnedVnd: number;
  totalSpentVnd: number;
  completedMatchesCount: number;
  isPublic: boolean;
  updatedAt?: string | null;
}

export interface RewardTransaction {
  id: string;
  uid: string;
  displayName?: string;
  type: RewardTransactionType;
  pointsDelta: number;
  vndDelta: number;
  balancePointsBefore: number;
  balancePointsAfter: number;
  balanceVndBefore: number;
  balanceVndAfter: number;
  matchId?: string;
  matchTitle?: string;
  applicationId?: string;
  reason?: string;
  adminUid?: string;
  adminEmail?: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface MatchAttendance {
  id: string;
  matchId: string;
  matchTitle: string;
  ownerId: string;
  playerUid: string;
  playerName: string;
  applicationId: string;
  status: 'present' | 'absent' | 'withdrawn';
  paidConfirmed: boolean;
  rewardGranted: boolean;
  rewardPoints: number;
  rewardVnd: number;
  rewardTxId?: string;
  confirmedByUid: string;
  confirmedAt?: string | null;
  confirmedAtFormatted?: string;
}

export interface CompletedMatchRecord {
  id: string;
  matchId: string;
  matchTitle: string;
  teamId?: string;
  teamName?: string;
  ownerId: string;
  completedByUid: string;
  paidPlayersCount: number;
  presentPlayersCount: number;
  absentPlayersCount: number;
  rewardedPlayersCount: number;
  totalPointsIssued: number;
  totalVndIssued: number;
  totalCollected?: number;
  pitchRentalFee?: number;
  teamProfit?: number;
  platformFeeRate?: number;
  platformFeeAmount?: number;
  ownerReceives?: number;
  settledAmount: number;
  completedAt?: string | null;
  completedAtFormatted?: string;
}

export interface AdminRewardOverview {
  summary: {
    totalPointsIssued: number;
    totalVndIssued: number;
    totalUnusedPoints: number;
    totalUnusedVnd: number;
    totalSpentPoints: number;
    totalSpentVnd: number;
    totalCompletedMatchesCount: number;
    activeRewardUsersCount: number;
  };
  wallets: (UserRewardWallet & { email?: string })[];
  transactions: RewardTransaction[];
  completedMatches: CompletedMatchRecord[];
}

// ============================================================================
// PLAYER COMMUNITY MODULE TYPES
// ============================================================================

export type PlayerPositionCode =
  | 'GK'
  | 'CB'
  | 'LB'
  | 'RB'
  | 'CDM'
  | 'CM'
  | 'CAM'
  | 'LM'
  | 'RM'
  | 'LW'
  | 'RW'
  | 'ST'
  | 'FIXO'
  | 'ALA'
  | 'PIVOT';

export type PreferredFoot = 'Phải' | 'Trái' | 'Hai chân';
export type PlayerExperienceLabel = 'Dưới 1 năm' | '1 - 3 năm' | '3 - 5 năm' | 'Trên 5 năm';
export type PlayerAvailabilityStatus = 'looking_for_team' | 'in_team' | 'taking_break';
export type MessagePrivacyPolicy = 'everyone' | 'friends_only';

export interface PlayerPositionMeta {
  code: PlayerPositionCode;
  nameVi: string;
  group: 'Thủ môn' | 'Hậu vệ' | 'Tiền vệ' | 'Tiền đạo' | 'Futsal sân 5';
  format: 'outdoor' | 'futsal';
  sortOrder: number;
}

export interface PlayerCommunityProfile {
  uid: string;
  displayName: string;
  avatarUrl: string;
  age?: number;
  birthDate?: string;
  district: string;
  heightCm?: number;
  primaryPosition: PlayerPositionCode;
  secondaryPositions: PlayerPositionCode[];
  preferredFoot: PreferredFoot;
  skillLevel: SkillLevel;
  experienceYears?: number;
  experienceLabel: PlayerExperienceLabel;
  preferredFieldTypes: FieldType[];
  usualPitch?: string;
  availableTimes: string[];
  currentTeamId?: string;
  currentTeamName?: string;
  status: PlayerAvailabilityStatus;
  messagePrivacy: MessagePrivacyPolicy;
  bio?: string;
  latitude?: number;
  longitude?: number;
  isPublic: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface FriendRequestRecord {
  id: string;
  pairId: string;
  senderUid: string;
  senderName: string;
  senderAvatarUrl?: string;
  senderPosition?: string;
  recipientUid: string;
  recipientName: string;
  recipientAvatarUrl?: string;
  recipientPosition?: string;
  message?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt?: string | null;
  createdAtFormatted?: string;
  updatedAt?: string | null;
}

export interface RecruitmentPost {
  id: string;
  teamId: string;
  teamName: string;
  teamLogoUrl: string;
  ownerId: string;
  authorUid: string;
  authorName: string;
  title: string;
  positionsNeeded: PlayerPositionCode[];
  quantityNeeded: number;
  quantityFilled: number;
  fieldType: FieldType;
  skillLevel: SkillLevel;
  area: string;
  scheduleText: string;
  memberFee: number;
  description: string;
  status: 'open' | 'closed';
  isPublic: boolean;
  createdAt?: string | null;
  createdAtFormatted?: string;
  updatedAt?: string | null;
}

export interface RecruitmentApplication {
  id: string;
  postId: string;
  postTitle: string;
  teamId: string;
  teamName: string;
  ownerId: string;
  playerUid: string;
  playerName: string;
  playerAvatarUrl?: string;
  playerPosition?: string;
  playerSkillLevel?: string;
  playerDistrict?: string;
  appliedPosition?: PlayerPositionCode | string;
  note?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  reviewedByUid?: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
  updatedAt?: string | null;
}

export interface PlayerInvitation {
  id: string;
  teamId: string;
  teamName: string;
  teamLogoUrl?: string;
  ownerId: string;
  inviterUid: string;
  inviterName: string;
  playerUid: string;
  playerName: string;
  positionOffered?: PlayerPositionCode | string;
  message?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt?: string | null;
  createdAtFormatted?: string;
  updatedAt?: string | null;
}

export interface UserNotificationRecord {
  id: string;
  recipientUid: string;
  title: string;
  message: string;
  category: 'friend' | 'recruitment' | 'invitation' | 'message' | 'urgent' | 'system';
  refId?: string;
  read: boolean;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

export interface CommunityConversation {
  id: string;
  participants: string[];
  participantNames: Record<string, string>;
  participantAvatars: Record<string, string>;
  lastMessage: string;
  lastSenderUid: string;
  lastMessageAt?: string | null;
  lastMessageAtFormatted?: string;
  updatedAt?: string | null;
}

export interface DirectChatMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  senderName: string;
  senderAvatarUrl?: string;
  recipientUid: string;
  text: string;
  createdAt?: string | null;
  createdAtFormatted?: string;
}

