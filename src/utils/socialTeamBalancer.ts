import type { FieldType } from '../types/football';
import type {
  SocialMatch,
  SocialMatchStatus,
  SocialPosition,
  SocialSkillLevel,
  SocialTeamSide,
} from '../types/social';

export const SOCIAL_SKILL_LEVELS: SocialSkillLevel[] = [
  'Người mới',
  'Trung bình',
  'Khá',
  'Giỏi',
];

export const SOCIAL_POSITIONS: SocialPosition[] = [
  'Thủ môn',
  'Hậu vệ',
  'Tiền vệ',
  'Tiền đạo',
];

export const SOCIAL_SKILL_SCORE: Record<SocialSkillLevel, number> = {
  'Người mới': 1,
  'Trung bình': 2,
  'Khá': 3,
  'Giỏi': 4,
};

export const SOCIAL_FIELD_DEFAULT_PLAYERS: Record<FieldType, number> = {
  '5v5': 10,
  '7v7': 14,
  '11v11': 22,
};

export const SOCIAL_POINTS_PER_MATCH = 10;

export const SOCIAL_STATUS_META: Record<
  SocialMatchStatus,
  { label: string; shortLabel: string; tone: 'emerald' | 'amber' | 'slate' | 'rose' | 'sky' }
> = {
  recruiting: {
    label: 'Đang tuyển người',
    shortLabel: 'Đang tuyển',
    tone: 'emerald',
  },
  almost_full: {
    label: 'Sắp đủ người',
    shortLabel: 'Sắp đủ',
    tone: 'amber',
  },
  full: {
    label: 'Đã đủ người',
    shortLabel: 'Đủ người',
    tone: 'sky',
  },
  teams_assigned: {
    label: 'Đã chia đội',
    shortLabel: 'Đã chia đội',
    tone: 'emerald',
  },
  upcoming: {
    label: 'Đang chờ thi đấu',
    shortLabel: 'Chờ thi đấu',
    tone: 'sky',
  },
  in_progress: {
    label: 'Đang diễn ra',
    shortLabel: 'Đang diễn ra',
    tone: 'amber',
  },
  completed: {
    label: 'Hoàn thành',
    shortLabel: 'Hoàn thành',
    tone: 'slate',
  },
  cancelled: {
    label: 'Đã hủy',
    shortLabel: 'Đã hủy',
    tone: 'rose',
  },
};

export function getSocialSkillScore(level: string): number {
  if (level in SOCIAL_SKILL_SCORE) {
    return SOCIAL_SKILL_SCORE[level as SocialSkillLevel];
  }
  return 2;
}

export function getSocialRankTier(totalPoints: number): string {
  if (totalPoints >= 500) return 'Huyền thoại Social';
  if (totalPoints >= 250) return 'Đội trưởng Cộng đồng';
  if (totalPoints >= 100) return 'Cầu thủ Nòng cốt';
  if (totalPoints >= 30) return 'Thành viên Tích cực';
  return 'Tân binh Social';
}

export function parseDateTimeToMs(dateStr: string, timeStr: string): number {
  const cleanDate = String(dateStr || '').trim();
  const cleanTime = String(timeStr || '19:00').trim();
  const [hhRaw, mmRaw] = cleanTime.split(':');
  const hours = Number.isFinite(Number(hhRaw)) ? Math.max(0, Math.min(23, Number(hhRaw))) : 19;
  const mins = Number.isFinite(Number(mmRaw)) ? Math.max(0, Math.min(59, Number(mmRaw))) : 0;

  // Support YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    const [y, m, d] = cleanDate.split('-').map(Number);
    return new Date(y, m - 1, d, hours, mins, 0, 0).getTime();
  }
  // Support DD/MM/YYYY
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(cleanDate)) {
    const [d, m, y] = cleanDate.split('/').map(Number);
    return new Date(y, m - 1, d, hours, mins, 0, 0).getTime();
  }
  const fallback = Date.parse(`${cleanDate} ${cleanTime}`);
  return Number.isFinite(fallback) ? fallback : Date.now() + 24 * 60 * 60 * 1000;
}

export function parseDeadlineToMs(deadlineStr: string, matchStartMs: number): number {
  const clean = String(deadlineStr || '').trim();
  if (clean) {
    const parsed = Date.parse(clean);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(parsed, matchStartMs);
    }
  }
  // Default: 30 minutes before kickoff
  return Math.max(0, matchStartMs - 30 * 60 * 1000);
}

export function getSocialTimeSlot(startTime: string): 'morning' | 'afternoon' | 'evening' {
  const hour = Number(String(startTime || '19:00').split(':')[0]);
  if (!Number.isFinite(hour)) return 'evening';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export function computeRecruitingStatus(
  registeredCount: number,
  maxPlayers: number
): SocialMatchStatus {
  if (registeredCount >= maxPlayers) return 'full';
  const remaining = maxPlayers - registeredCount;
  if (remaining <= 2 || registeredCount / Math.max(1, maxPlayers) >= 0.75) {
    return 'almost_full';
  }
  return 'recruiting';
}

export function computeLiveSocialStatus(
  match: Pick<
    SocialMatch,
    'status' | 'registeredCount' | 'maxPlayers' | 'matchStartTimestamp' | 'startTime' | 'endTime' | 'matchDate'
  >,
  nowMs: number = Date.now()
): SocialMatchStatus {
  if (match.status === 'completed' || match.status === 'cancelled') {
    return match.status;
  }
  if (match.status === 'in_progress') return 'in_progress';

  const startMs =
    Number(match.matchStartTimestamp) > 0
      ? Number(match.matchStartTimestamp)
      : parseDateTimeToMs(match.matchDate, match.startTime);
  const endMs = parseDateTimeToMs(match.matchDate, match.endTime);
  const effectiveEndMs = endMs > startMs ? endMs : startMs + 90 * 60 * 1000;

  if (nowMs >= startMs && nowMs <= effectiveEndMs && match.registeredCount >= 2) {
    return 'in_progress';
  }
  if (match.status === 'upcoming') return 'upcoming';
  if (match.status === 'teams_assigned') {
    if (startMs - nowMs <= 2 * 60 * 60 * 1000 && startMs > nowMs) {
      return 'upcoming';
    }
    return 'teams_assigned';
  }
  return computeRecruitingStatus(match.registeredCount, match.maxPlayers);
}

export function formatCountdownRemaining(targetMs: number, nowMs: number = Date.now()): string {
  const diff = targetMs - nowMs;
  if (diff <= 0) return 'Đã đến giờ';
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `Còn ${days} ngày ${hours}g`;
  if (hours > 0) return `Còn ${hours}g ${mins}p`;
  return `Còn ${Math.max(1, mins)} phút`;
}

export interface BalancerPlayerInput {
  playerUid: string;
  playerName: string;
  playerAvatarUrl?: string;
  position: SocialPosition;
  skillLevel: SocialSkillLevel;
}

export interface BalancedPlayerOutput extends BalancerPlayerInput {
  side: SocialTeamSide;
  skillScore: number;
}

export interface TeamBalanceSummary {
  side: SocialTeamSide;
  name: string;
  jerseyColor: string;
  playerCount: number;
  totalSkillScore: number;
  avgSkillScore: number;
  hasGoalkeeper: boolean;
  positionCounts: Record<SocialPosition, number>;
}

export interface BalanceTeamsResult {
  teamA: BalancedPlayerOutput[];
  teamB: BalancedPlayerOutput[];
  summaryA: TeamBalanceSummary;
  summaryB: TeamBalanceSummary;
  skillDelta: number;
}

export function summarizeBalancedTeam(
  side: SocialTeamSide,
  members: Array<{ position: SocialPosition; skillScore: number }>
): TeamBalanceSummary {
  const counts: Record<SocialPosition, number> = {
    'Thủ môn': 0,
    'Hậu vệ': 0,
    'Tiền vệ': 0,
    'Tiền đạo': 0,
  };
  let totalSkill = 0;
  for (const m of members) {
    if (m.position in counts) {
      counts[m.position] += 1;
    }
    totalSkill += Number(m.skillScore) || 2;
  }
  const avg = members.length > 0 ? Math.round((totalSkill / members.length) * 100) / 100 : 0;
  return {
    side,
    name: side === 'A' ? 'Đội A' : 'Đội B',
    jerseyColor: side === 'A' ? 'Áo Đen / Xanh lá' : 'Áo Trắng',
    playerCount: members.length,
    totalSkillScore: totalSkill,
    avgSkillScore: avg,
    hasGoalkeeper: counts['Thủ môn'] > 0,
    positionCounts: counts,
  };
}

/**
 * Balanced Auto Team Splitting Algorithm for Football Social:
 * 1. Computes skillScore (1..4) for each paid player.
 * 2. Allocates Goalkeepers first so each team receives at least 1 GK whenever >=2 GKs exist.
 * 3. Groups remaining outfield positions (Hậu vệ, Tiền vệ, Tiền đạo), sorted highest skill first,
 *    assigning each player to the team that preserves headcount balance, position balance, and
 *    minimizes cumulative skill score difference (never stacking strong players on one side).
 * 4. Runs a local pairwise same-position swap optimization pass to further minimize skill delta.
 */
export function balanceSocialTeams(players: BalancerPlayerInput[]): BalanceTeamsResult {
  const enriched = players.map((p) => ({
    ...p,
    skillScore: getSocialSkillScore(p.skillLevel),
  }));

  const targetSizeA = Math.ceil(enriched.length / 2);
  const targetSizeB = Math.floor(enriched.length / 2);

  const teamA: Array<BalancerPlayerInput & { skillScore: number }> = [];
  const teamB: Array<BalancerPlayerInput & { skillScore: number }> = [];

  const sumSkill = (arr: Array<{ skillScore: number }>) =>
    arr.reduce((acc, item) => acc + item.skillScore, 0);

  const countPos = (arr: Array<{ position: SocialPosition }>, pos: SocialPosition) =>
    arr.reduce((acc, item) => acc + (item.position === pos ? 1 : 0), 0);

  const assignToBestTeam = (player: BalancerPlayerInput & { skillScore: number }) => {
    const canA = teamA.length < targetSizeA;
    const canB = teamB.length < targetSizeB;

    if (canA && !canB) {
      teamA.push(player);
      return;
    }
    if (!canA && canB) {
      teamB.push(player);
      return;
    }

    // Both teams have capacity: score preference based on position balance, total skill, and headcount
    const posA = countPos(teamA, player.position);
    const posB = countPos(teamB, player.position);
    if (posA !== posB) {
      if (posA < posB) {
        teamA.push(player);
      } else {
        teamB.push(player);
      }
      return;
    }

    const skillA = sumSkill(teamA);
    const skillB = sumSkill(teamB);
    if (skillA !== skillB) {
      if (skillA < skillB) {
        teamA.push(player);
      } else {
        teamB.push(player);
      }
      return;
    }

    if (teamA.length <= teamB.length) {
      teamA.push(player);
    } else {
      teamB.push(player);
    }
  };

  // Phase 1: Assign Goalkeepers first (highest skill first)
  const positionOrder: SocialPosition[] = ['Thủ môn', 'Hậu vệ', 'Tiền vệ', 'Tiền đạo'];
  for (const pos of positionOrder) {
    const bucket = enriched
      .filter((p) => p.position === pos)
      .sort((a, b) => {
        if (b.skillScore !== a.skillScore) return b.skillScore - a.skillScore;
        return a.playerUid.localeCompare(b.playerUid);
      });
    for (const player of bucket) {
      assignToBestTeam(player);
    }
  }

  // Phase 2: Local swap optimization (same-position swaps first, then outfield cross-position swaps if delta >= 2)
  let improved = true;
  let guard = 0;
  while (improved && guard < 40) {
    improved = false;
    guard += 1;
    const currentDelta = Math.abs(sumSkill(teamA) - sumSkill(teamB));
    if (currentDelta <= 0) break;

    let bestSwap: { i: number; j: number; newDelta: number } | null = null;
    for (let i = 0; i < teamA.length; i += 1) {
      for (let j = 0; j < teamB.length; j += 1) {
        const pA = teamA[i];
        const pB = teamB[j];
        // Never break goalkeeper balance
        if (pA.position === 'Thủ môn' || pB.position === 'Thủ môn') {
          if (pA.position !== pB.position) continue;
        } else if (pA.position !== pB.position && currentDelta <= 1) {
          continue;
        }
        const nextSumA = sumSkill(teamA) - pA.skillScore + pB.skillScore;
        const nextSumB = sumSkill(teamB) - pB.skillScore + pA.skillScore;
        const nextDelta = Math.abs(nextSumA - nextSumB);
        if (nextDelta < currentDelta && (!bestSwap || nextDelta < bestSwap.newDelta)) {
          bestSwap = { i, j, newDelta: nextDelta };
        }
      }
    }

    if (bestSwap) {
      const tmp = teamA[bestSwap.i];
      teamA[bestSwap.i] = teamB[bestSwap.j];
      teamB[bestSwap.j] = tmp;
      improved = true;
    }
  }

  const posRank: Record<SocialPosition, number> = {
    'Thủ môn': 0,
    'Hậu vệ': 1,
    'Tiền vệ': 2,
    'Tiền đạo': 3,
  };

  const sortRoster = (arr: Array<BalancerPlayerInput & { skillScore: number }>, side: SocialTeamSide) =>
    arr
      .sort((a, b) => {
        if (posRank[a.position] !== posRank[b.position]) {
          return posRank[a.position] - posRank[b.position];
        }
        return b.skillScore - a.skillScore;
      })
      .map((p) => ({ ...p, side }));

  const outA = sortRoster(teamA, 'A');
  const outB = sortRoster(teamB, 'B');
  const summaryA = summarizeBalancedTeam('A', outA);
  const summaryB = summarizeBalancedTeam('B', outB);

  return {
    teamA: outA,
    teamB: outB,
    summaryA,
    summaryB,
    skillDelta: Math.abs(summaryA.totalSkillScore - summaryB.totalSkillScore),
  };
}
