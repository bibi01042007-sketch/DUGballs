import type { HubMatch } from '../types/football';

export const URGENT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const WARN_6H_MS = 6 * 60 * 60 * 1000;
export const WARN_2H_MS = 2 * 60 * 60 * 1000;

/**
 * Parses a match kickoff timestamp in Vietnam local time (+07:00),
 * matching the exact server-side kickoff calculation.
 */
export function parseMatchKickoffMs(matchDate: string, startTime: string): number | null {
  const datePart = String(matchDate || '').trim();
  const timePart = String(startTime || '').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(timePart);
  if (!dateMatch || !timeMatch) return null;
  const hh = timeMatch[1].padStart(2, '0');
  const mm = timeMatch[2].padStart(2, '0');
  const parsed = Date.parse(`${datePart}T${hh}:${mm}:00+07:00`);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getMatchTimingInfo(
  match: Pick<HubMatch, 'matchDate' | 'startTime' | 'slotsNeeded' | 'slotsFilled' | 'status' | 'urgent24h'>,
  nowMs: number = Date.now()
) {
  const kickoffMs = parseMatchKickoffMs(match.matchDate, match.startTime);
  const diffMs = kickoffMs !== null ? kickoffMs - nowMs : -1;
  const hoursRemaining = diffMs / 3600000;
  const missingSlots = Math.max(0, Number(match.slotsNeeded || 0) - Number(match.slotsFilled || 0));

  const within24h = kickoffMs !== null && diffMs > 0 && diffMs <= URGENT_WINDOW_MS;
  const isOpenAndShort = match.status === 'open' && missingSlots > 0;
  const canEnableUrgent24h = isOpenAndShort && within24h;
  const isActiveUrgent24h = Boolean(match.urgent24h) && isOpenAndShort && within24h;
  const isShortageUnder2h = isOpenAndShort && kickoffMs !== null && diffMs > 0 && diffMs <= WARN_2H_MS;
  const isShortageUnder6h =
    isOpenAndShort && kickoffMs !== null && diffMs > WARN_2H_MS && diffMs <= WARN_6H_MS;

  return {
    kickoffMs,
    diffMs,
    hoursRemaining,
    missingSlots,
    within24h,
    isOpenAndShort,
    canEnableUrgent24h,
    isActiveUrgent24h,
    isShortageUnder2h,
    isShortageUnder6h,
    remainingText: formatCountdownVi(diffMs),
  };
}

export function formatCountdownVi(diffMs: number): string {
  if (diffMs <= 0) return 'Đã đến giờ thi đấu';
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} giờ ${minutes} phút` : `${hours} giờ`;
  }
  return `${Math.max(1, minutes)} phút`;
}

export function formatFieldTypeVi(fieldType: HubMatch['fieldType']): string {
  if (fieldType === '5v5') return 'Sân 5';
  if (fieldType === '7v7') return 'Sân 7';
  if (fieldType === '11v11') return 'Sân 11';
  return fieldType;
}

/**
 * Comparator for Urgent 24H matches:
 * Soonest kickoff first; when kickoff times are within 30 minutes of each other,
 * prioritize matches with more open/missing slots.
 */
export function compareUrgentMatches(a: HubMatch, b: HubMatch, nowMs: number = Date.now()): number {
  const ta = getMatchTimingInfo(a, nowMs);
  const tb = getMatchTimingInfo(b, nowMs);
  const diffDelta = ta.diffMs - tb.diffMs;
  if (Math.abs(diffDelta) > 30 * 60 * 1000) {
    return diffDelta;
  }
  if (tb.missingSlots !== ta.missingSlots) {
    return tb.missingSlots - ta.missingSlots;
  }
  return diffDelta;
}
