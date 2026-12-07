import type { PlayerCombineStats, SkillLevel, UserProfile } from '../types/football';
import type { Difficulty, SoccerPlayerCard, TeamRosterCards } from './types';

function clampStat(val: unknown, fallback = 70): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(40, Math.min(99, Math.round(n)));
}

function baseStatFromSkill(skill?: SkillLevel): number {
  switch (skill) {
    case 'Bán chuyên':
      return 84;
    case 'Khá':
      return 76;
    case 'Phong trào':
      return 69;
    case 'Mới chơi':
      return 61;
    default:
      return 70;
  }
}

function jerseyFromSeed(seed: string, preferredPosition?: string): number {
  const pos = (preferredPosition || '').toUpperCase();
  if (pos.includes('GK') || pos.includes('THỦ MÔN')) return 1;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const classic = [7, 8, 9, 10, 11, 14, 17, 19, 20, 21, 23, 6, 4, 5, 18];
  return classic[Math.abs(hash) % classic.length];
}

export function normalizePlayerCard(
  raw: Partial<SoccerPlayerCard> | null | undefined,
  fallbackName: string,
  fallbackJersey = 10,
): SoccerPlayerCard {
  const pace = clampStat(raw?.pace, 72);
  const shooting = clampStat(raw?.shooting, 72);
  const passing = clampStat(raw?.passing, 72);
  const dribbling = clampStat(raw?.dribbling, 72);
  const defending = clampStat(raw?.defending, 70);
  const physical = clampStat(raw?.physical, 72);
  const computedOvr = Math.round((pace + shooting + passing + dribbling + defending + physical) / 6);
  return {
    uid: raw?.uid ?? null,
    name: String(raw?.name || fallbackName).trim().slice(0, 28) || fallbackName,
    jerseyNumber: Math.max(1, Math.min(99, Math.round(Number(raw?.jerseyNumber) || fallbackJersey))),
    position: raw?.position ? String(raw.position).slice(0, 20) : undefined,
    avatarUrl: raw?.avatarUrl ? String(raw.avatarUrl).slice(0, 400) : undefined,
    overall: clampStat(raw?.overall, computedOvr),
    pace,
    shooting,
    passing,
    dribbling,
    defending,
    physical,
    isMeasured: Boolean(raw?.isMeasured),
  };
}

export function buildCardFromUserProfile(
  userProfile: Pick<
    UserProfile,
    'uid' | 'displayName' | 'avatarUrl' | 'preferredPosition' | 'skillLevel'
  >,
  combine?: PlayerCombineStats | null,
): SoccerPlayerCard {
  const jerseyNumber = jerseyFromSeed(userProfile.uid || userProfile.displayName, userProfile.preferredPosition);
  if (combine) {
    return normalizePlayerCard(
      {
        uid: userProfile.uid,
        name: userProfile.displayName,
        jerseyNumber,
        position: userProfile.preferredPosition || 'ST',
        avatarUrl: userProfile.avatarUrl,
        overall: combine.overall,
        pace: combine.pace,
        shooting: combine.shooting,
        passing: combine.passing,
        dribbling: combine.dribbling,
        defending: combine.defending,
        physical: combine.physical,
        isMeasured: true,
      },
      userProfile.displayName,
      jerseyNumber,
    );
  }

  // Fallback derived smoothly from profile skillLevel + preferredPosition when not yet Combine-measured
  const base = baseStatFromSkill(userProfile.skillLevel);
  const pos = (userProfile.preferredPosition || '').toLowerCase();
  let pac = base;
  let sho = base;
  let pas = base;
  let dri = base;
  let def = base - 2;
  let phy = base;

  if (pos.includes('tiền đạo') || pos.includes('st') || pos.includes('cf') || pos.includes('cánh') || pos.includes('lw') || pos.includes('rw')) {
    pac += 3;
    sho += 4;
    dri += 2;
    def -= 5;
  } else if (pos.includes('tiền vệ') || pos.includes('cm') || pos.includes('cam') || pos.includes('cdm')) {
    pas += 4;
    dri += 3;
    phy += 1;
  } else if (pos.includes('hậu vệ') || pos.includes('cb') || pos.includes('lb') || pos.includes('rb')) {
    def += 6;
    phy += 4;
    sho -= 4;
  } else if (pos.includes('thủ môn') || pos.includes('gk')) {
    def += 7;
    phy += 4;
    pac -= 3;
    sho -= 6;
  }

  return normalizePlayerCard(
    {
      uid: userProfile.uid,
      name: userProfile.displayName,
      jerseyNumber,
      position: userProfile.preferredPosition || 'Cầu thủ',
      avatarUrl: userProfile.avatarUrl,
      overall: base,
      pace: pac,
      shooting: sho,
      passing: pas,
      dribbling: dri,
      defending: def,
      physical: phy,
      isMeasured: false,
    },
    userProfile.displayName,
    jerseyNumber,
  );
}

export function buildAllCommunityPlayerCards(
  publicUsers: UserProfile[],
  playerCombines: Record<string, PlayerCombineStats>,
  currentProfile?: UserProfile | null,
): SoccerPlayerCard[] {
  const byUid = new Map<string, SoccerPlayerCard>();

  if (currentProfile?.uid) {
    byUid.set(
      currentProfile.uid,
      buildCardFromUserProfile(currentProfile, playerCombines[currentProfile.uid]),
    );
  }

  for (const u of publicUsers) {
    if (!u.uid || byUid.has(u.uid)) continue;
    byUid.set(u.uid, buildCardFromUserProfile(u, playerCombines[u.uid]));
  }

  // Also include any public combine records whose user profile wasn't in publicUsers yet
  for (const [uid, comb] of Object.entries(playerCombines)) {
    if (byUid.has(uid)) continue;
    byUid.set(
      uid,
      normalizePlayerCard(
        {
          uid,
          name: `Cầu thủ #${uid.slice(0, 4).toUpperCase()}`,
          jerseyNumber: jerseyFromSeed(uid),
          position: 'ST',
          overall: comb.overall,
          pace: comb.pace,
          shooting: comb.shooting,
          passing: comb.passing,
          dribbling: comb.dribbling,
          defending: comb.defending,
          physical: comb.physical,
          isMeasured: true,
        },
        'Cầu thủ DUGball',
        10,
      ),
    );
  }

  // Prioritize Combine-measured players first, then highest OVR
  return Array.from(byUid.values()).sort((a, b) => {
    if (Boolean(a.isMeasured) !== Boolean(b.isMeasured)) {
      return a.isMeasured ? -1 : 1;
    }
    return b.overall - a.overall;
  });
}

export const DEFAULT_HOME_ROSTER: TeamRosterCards = {
  striker: normalizePlayerCard(
    { name: 'Quang Hải', jerseyNumber: 19, position: 'CAM', overall: 78, pace: 78, shooting: 80, passing: 82, dribbling: 83, defending: 62, physical: 72 },
    'Quang Hải',
    19,
  ),
  winger1: normalizePlayerCard(
    { name: 'Tiến Linh', jerseyNumber: 9, position: 'ST', overall: 77, pace: 79, shooting: 81, passing: 72, dribbling: 75, defending: 58, physical: 79 },
    'Tiến Linh',
    9,
  ),
  winger2: normalizePlayerCard(
    { name: 'Hoàng Đức', jerseyNumber: 14, position: 'CM', overall: 78, pace: 76, shooting: 75, passing: 83, dribbling: 80, defending: 73, physical: 78 },
    'Hoàng Đức',
    14,
  ),
  keeper: normalizePlayerCard(
    { name: 'Văn Lâm', jerseyNumber: 1, position: 'GK', overall: 78, pace: 72, shooting: 55, passing: 73, dribbling: 65, defending: 82, physical: 81 },
    'Văn Lâm',
    1,
  ),
};

export const DEFAULT_AWAY_ROSTER: TeamRosterCards = {
  striker: normalizePlayerCard(
    { name: 'Kylian AI', jerseyNumber: 10, position: 'ST', overall: 80, pace: 84, shooting: 81, passing: 76, dribbling: 82, defending: 58, physical: 76 },
    'Kylian AI',
    10,
  ),
  winger1: normalizePlayerCard(
    { name: 'Leo AI', jerseyNumber: 7, position: 'RW', overall: 80, pace: 78, shooting: 82, passing: 84, dribbling: 85, defending: 56, physical: 70 },
    'Leo AI',
    7,
  ),
  winger2: normalizePlayerCard(
    { name: 'Jude AI', jerseyNumber: 8, position: 'CM', overall: 79, pace: 77, shooting: 78, passing: 80, dribbling: 79, defending: 77, physical: 81 },
    'Jude AI',
    8,
  ),
  keeper: normalizePlayerCard(
    { name: 'Neuer AI', jerseyNumber: 1, position: 'GK', overall: 79, pace: 72, shooting: 58, passing: 78, dribbling: 66, defending: 83, physical: 80 },
    'Neuer AI',
    1,
  ),
};

function targetOvrForDifficulty(diff: Difficulty): number {
  if (diff === 'easy') return 66;
  if (diff === 'pro') return 86;
  return 76;
}

export function buildSoloMatchRosters(params: {
  myCard: SoccerPlayerCard;
  communityCards: SoccerPlayerCard[];
  selectedOpponentCard?: SoccerPlayerCard | null;
  difficulty: Difficulty;
}): { homeRoster: TeamRosterCards; awayRoster: TeamRosterCards } {
  const { myCard, communityCards, selectedOpponentCard, difficulty } = params;
  const usedUids = new Set<string>();
  if (myCard.uid) usedUids.add(myCard.uid);

  const others = communityCards.filter((c) => !c.uid || !usedUids.has(c.uid));

  // Pick Opponent Captain (either explicitly chosen or closest real community card to difficulty target)
  let awayStriker: SoccerPlayerCard;
  if (selectedOpponentCard) {
    awayStriker = selectedOpponentCard;
    if (awayStriker.uid) usedUids.add(awayStriker.uid);
  } else if (others.length > 0) {
    const targetOvr = targetOvrForDifficulty(difficulty);
    const sortedForDiff = [...others].sort((a, b) => {
      if (Boolean(a.isMeasured) !== Boolean(b.isMeasured)) return a.isMeasured ? -1 : 1;
      return Math.abs(a.overall - targetOvr) - Math.abs(b.overall - targetOvr);
    });
    awayStriker = sortedForDiff[0];
    if (awayStriker.uid) usedUids.add(awayStriker.uid);
  } else {
    awayStriker = DEFAULT_AWAY_ROSTER.striker;
  }

  const remaining = communityCards.filter((c) => !c.uid || !usedUids.has(c.uid));
  const pickNext = (fallback: SoccerPlayerCard): SoccerPlayerCard => {
    const next = remaining.shift();
    if (!next) return fallback;
    if (next.uid) usedUids.add(next.uid);
    return next;
  };

  // Prefer real GK cards for keeper slots if available
  const pickKeeper = (fallback: SoccerPlayerCard): SoccerPlayerCard => {
    const gkIdx = remaining.findIndex((c) => {
      const pos = (c.position || '').toLowerCase();
      return pos.includes('gk') || pos.includes('thủ môn');
    });
    if (gkIdx >= 0) {
      const [gk] = remaining.splice(gkIdx, 1);
      if (gk.uid) usedUids.add(gk.uid);
      return gk;
    }
    return fallback;
  };

  const homeRoster: TeamRosterCards = {
    striker: myCard,
    winger1: pickNext(DEFAULT_HOME_ROSTER.winger1!),
    winger2: pickNext(DEFAULT_HOME_ROSTER.winger2!),
    keeper: pickKeeper(DEFAULT_HOME_ROSTER.keeper!),
  };

  const awayRoster: TeamRosterCards = {
    striker: awayStriker,
    winger1: pickNext(DEFAULT_AWAY_ROSTER.winger1!),
    winger2: pickNext(DEFAULT_AWAY_ROSTER.winger2!),
    keeper: pickKeeper(DEFAULT_AWAY_ROSTER.keeper!),
  };

  return { homeRoster, awayRoster };
}

export function buildRosterForCaptain(
  captain: SoccerPlayerCard,
  communityCards: SoccerPlayerCard[],
  excludeUids: string[],
  fallback: TeamRosterCards,
): TeamRosterCards {
  const excluded = new Set(excludeUids.filter(Boolean));
  if (captain.uid) excluded.add(captain.uid);
  const pool = communityCards.filter((c) => !c.uid || !excluded.has(c.uid));
  const take = (fb: SoccerPlayerCard) => pool.shift() || fb;
  return {
    striker: captain,
    winger1: take(fallback.winger1 || DEFAULT_HOME_ROSTER.winger1!),
    winger2: take(fallback.winger2 || DEFAULT_HOME_ROSTER.winger2!),
    keeper: fallback.keeper || DEFAULT_HOME_ROSTER.keeper!,
  };
}
