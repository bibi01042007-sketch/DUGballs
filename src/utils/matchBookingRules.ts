import type { FieldType } from '../types/football.ts';
import { isValidPhoneNumber, normalizePhoneNumber } from './phoneValidation.ts';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface BookingLeadTimeRule {
  fieldType: FieldType;
  fieldLabel: string;
  minHours: number;
  leadLabel: string;
  shortRule: string;
}

export const BOOKING_LEAD_TIME_RULES: Record<FieldType, BookingLeadTimeRule> = {
  '5v5': {
    fieldType: '5v5',
    fieldLabel: 'Sân 5',
    minHours: 8,
    leadLabel: '8 tiếng',
    shortRule: 'Sân 5 phải đặt trước ít nhất 8 tiếng',
  },
  '7v7': {
    fieldType: '7v7',
    fieldLabel: 'Sân 7',
    minHours: 48,
    leadLabel: '2 ngày',
    shortRule: 'Sân 7 phải đặt trước ít nhất 2 ngày',
  },
  '11v11': {
    fieldType: '11v11',
    fieldLabel: 'Sân 11',
    minHours: 120,
    leadLabel: '5 ngày',
    shortRule: 'Sân 11 phải đặt trước ít nhất 5 ngày',
  },
};

export const ALL_BOOKING_LEAD_RULES: BookingLeadTimeRule[] = [
  BOOKING_LEAD_TIME_RULES['5v5'],
  BOOKING_LEAD_TIME_RULES['7v7'],
  BOOKING_LEAD_TIME_RULES['11v11'],
];

export function getBookingLeadTimeRule(fieldType: FieldType): BookingLeadTimeRule {
  return BOOKING_LEAD_TIME_RULES[fieldType] || BOOKING_LEAD_TIME_RULES['7v7'];
}

export function toVietnamDateParts(tsMs: number): {
  isoDate: string;
  displayDate: string;
  time: string;
  hour: number;
  minute: number;
} {
  const d = new Date(tsMs + VN_OFFSET_MS);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return {
    isoDate: `${yyyy}-${mm}-${dd}`,
    displayDate: `${dd}/${mm}/${yyyy}`,
    time: `${hh}:${min}`,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

/**
 * Parses a match kickoff timestamp in Vietnam local time (+07:00).
 * Accepts YYYY-MM-DD or DD/MM/YYYY and HH:mm.
 */
export function parseBookingKickoffMs(matchDate: string, startTime: string): number | null {
  const rawDate = String(matchDate || '').trim();
  const rawTime = String(startTime || '').trim();
  let isoDate = '';

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  if (isoMatch) {
    isoDate = rawDate;
  } else {
    const vnMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(rawDate);
    if (vnMatch) {
      isoDate = `${vnMatch[3]}-${vnMatch[2].padStart(2, '0')}-${vnMatch[1].padStart(2, '0')}`;
    }
  }

  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(rawTime);
  if (!isoDate || !timeMatch) return null;

  const hh = timeMatch[1].padStart(2, '0');
  const mm = timeMatch[2].padStart(2, '0');
  const parsed = Date.parse(`${isoDate}T${hh}:${mm}:00+07:00`);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface BookingLeadTimeValidationResult {
  valid: boolean;
  rule: BookingLeadTimeRule;
  kickoffMs: number | null;
  earliestAllowedMs: number;
  earliestDateIso: string;
  earliestDateTimeLabel: string;
  error?: string;
}

export function validateMatchBookingLeadTime(
  fieldType: FieldType,
  matchDate: string,
  startTime: string,
  nowMs: number = Date.now()
): BookingLeadTimeValidationResult {
  const rule = getBookingLeadTimeRule(fieldType);
  const earliestAllowedMs = nowMs + rule.minHours * HOUR_MS;
  const earliestParts = toVietnamDateParts(earliestAllowedMs);
  const earliestDateTimeLabel = `${earliestParts.time} ngày ${earliestParts.displayDate}`;

  const kickoffMs = parseBookingKickoffMs(matchDate, startTime);
  if (kickoffMs === null) {
    return {
      valid: false,
      rule,
      kickoffMs: null,
      earliestAllowedMs,
      earliestDateIso: earliestParts.isoDate,
      earliestDateTimeLabel,
      error: 'Vui lòng chọn ngày thi đấu và giờ bắt đầu hợp lệ.',
    };
  }

  if (kickoffMs < earliestAllowedMs) {
    return {
      valid: false,
      rule,
      kickoffMs,
      earliestAllowedMs,
      earliestDateIso: earliestParts.isoDate,
      earliestDateTimeLabel,
      error: `${rule.fieldLabel} phải đặt trước ít nhất ${rule.leadLabel}. Thời gian thi đấu sớm nhất có thể đặt là từ ${earliestDateTimeLabel}.`,
    };
  }

  return {
    valid: true,
    rule,
    kickoffMs,
    earliestAllowedMs,
    earliestDateIso: earliestParts.isoDate,
    earliestDateTimeLabel,
  };
}

/**
 * Computes a valid suggested schedule (matchDate, startTime, endTime) that
 * comfortably satisfies the booking lead-time requirement for the given fieldType.
 */
export function getSuggestedMatchSchedule(
  fieldType: FieldType,
  nowMs: number = Date.now()
): { matchDate: string; startTime: string; endTime: string } {
  const rule = getBookingLeadTimeRule(fieldType);
  const earliestMs = nowMs + rule.minHours * HOUR_MS;

  // Prefer 19:30 - 21:00 evening slot on the earliest eligible date if valid, otherwise next day
  const earliestParts = toVietnamDateParts(earliestMs);
  const sameDayEveningMs = parseBookingKickoffMs(earliestParts.isoDate, '19:30');
  if (sameDayEveningMs !== null && sameDayEveningMs >= earliestMs + 15 * 60 * 1000) {
    return {
      matchDate: earliestParts.isoDate,
      startTime: '19:30',
      endTime: '21:00',
    };
  }

  // For 5v5, if earliestMs is past 19:30 or evening is too tight, suggest next day 19:30 or rounded hour
  const nextDayParts = toVietnamDateParts(earliestMs + 24 * HOUR_MS);
  if (fieldType === '5v5') {
    // Round up earliestMs + 30m to next whole hour if between 07:00 and 21:00
    const bufferedMs = earliestMs + 60 * 60 * 1000;
    const rounded = toVietnamDateParts(bufferedMs);
    if (rounded.hour >= 7 && rounded.hour <= 20) {
      const startH = String(rounded.hour).padStart(2, '0');
      const endH = String(Math.min(23, rounded.hour + 1)).padStart(2, '0');
      return {
        matchDate: rounded.isoDate,
        startTime: `${startH}:00`,
        endTime: `${endH}:30`,
      };
    }
  }

  return {
    matchDate: nextDayParts.isoDate,
    startTime: '19:30',
    endTime: '21:00',
  };
}

export function validatePitchPhoneOrError(raw?: string | null): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      error: 'Vui lòng nhập số điện thoại sân bóng (bắt buộc).',
    };
  }
  if (!isValidPhoneNumber(normalized)) {
    return {
      valid: false,
      normalized,
      error:
        'Số điện thoại sân bóng không hợp lệ. Vui lòng nhập đúng định dạng (VD: 0901234567 hoặc 02838123456).',
    };
  }
  return { valid: true, normalized };
}
