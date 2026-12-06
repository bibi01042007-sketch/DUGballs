import type {
  FieldType,
  PlayerAvailabilityStatus,
  PlayerCommunityProfile,
  PlayerExperienceLabel,
  PlayerPositionCode,
  PlayerPositionMeta,
  PreferredFoot,
  SkillLevel,
  UserProfile,
} from '../types/football';
import { getAreaCoordinates } from './pitchLocations';

export const PLAYER_POSITIONS: PlayerPositionMeta[] = [
  { code: 'GK', nameVi: 'Thủ môn', group: 'Thủ môn', format: 'outdoor', sortOrder: 1 },
  { code: 'CB', nameVi: 'Trung vệ', group: 'Hậu vệ', format: 'outdoor', sortOrder: 2 },
  { code: 'LB', nameVi: 'Hậu vệ trái', group: 'Hậu vệ', format: 'outdoor', sortOrder: 3 },
  { code: 'RB', nameVi: 'Hậu vệ phải', group: 'Hậu vệ', format: 'outdoor', sortOrder: 4 },
  { code: 'CDM', nameVi: 'Tiền vệ phòng ngự', group: 'Tiền vệ', format: 'outdoor', sortOrder: 5 },
  { code: 'CM', nameVi: 'Tiền vệ trung tâm', group: 'Tiền vệ', format: 'outdoor', sortOrder: 6 },
  { code: 'CAM', nameVi: 'Tiền vệ tấn công', group: 'Tiền vệ', format: 'outdoor', sortOrder: 7 },
  { code: 'LM', nameVi: 'Tiền vệ trái', group: 'Tiền vệ', format: 'outdoor', sortOrder: 8 },
  { code: 'RM', nameVi: 'Tiền vệ phải', group: 'Tiền vệ', format: 'outdoor', sortOrder: 9 },
  { code: 'LW', nameVi: 'Tiền đạo cánh trái', group: 'Tiền đạo', format: 'outdoor', sortOrder: 10 },
  { code: 'RW', nameVi: 'Tiền đạo cánh phải', group: 'Tiền đạo', format: 'outdoor', sortOrder: 11 },
  { code: 'ST', nameVi: 'Tiền đạo cắm', group: 'Tiền đạo', format: 'outdoor', sortOrder: 12 },
  { code: 'FIXO', nameVi: 'Fixo (Hậu vệ sân 5)', group: 'Futsal sân 5', format: 'futsal', sortOrder: 13 },
  { code: 'ALA', nameVi: 'Ala (Cánh sân 5)', group: 'Futsal sân 5', format: 'futsal', sortOrder: 14 },
  { code: 'PIVOT', nameVi: 'Pivot (Tiền đạo sân 5)', group: 'Futsal sân 5', format: 'futsal', sortOrder: 15 },
];

export const POSITION_GROUPS = [
  'Thủ môn',
  'Hậu vệ',
  'Tiền vệ',
  'Tiền đạo',
  'Futsal sân 5',
] as const;

export const PREFERRED_FOOT_OPTIONS: PreferredFoot[] = ['Phải', 'Trái', 'Hai chân'];

export const EXPERIENCE_OPTIONS: PlayerExperienceLabel[] = [
  'Dưới 1 năm',
  '1 - 3 năm',
  '3 - 5 năm',
  'Trên 5 năm',
];

export const SKILL_LEVEL_OPTIONS: SkillLevel[] = [
  'Mới chơi',
  'Phong trào',
  'Khá',
  'Bán chuyên',
];

export const FIELD_TYPE_OPTIONS: { value: FieldType; label: string }[] = [
  { value: '5v5', label: 'Sân 5' },
  { value: '7v7', label: 'Sân 7' },
  { value: '11v11', label: 'Sân 11' },
];

export const AVAILABLE_TIME_SLOTS: string[] = [
  'Sáng (6h - 11h)',
  'Chiều (14h - 17h)',
  'Tối T2 - T6 (17h30 - 22h)',
  'Cuối tuần (T7 - CN)',
];

export const PLAYER_STATUS_META: Record<
  PlayerAvailabilityStatus,
  { label: string; toneClass: string }
> = {
  looking_for_team: {
    label: 'Đang tìm đội',
    toneClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  in_team: {
    label: 'Đã có đội',
    toneClass: 'bg-slate-100 text-slate-800 border-slate-200',
  },
  taking_break: {
    label: 'Tạm nghỉ',
    toneClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export const POSITION_MAP: Record<PlayerPositionCode, PlayerPositionMeta> = PLAYER_POSITIONS.reduce(
  (acc, pos) => {
    acc[pos.code] = pos;
    return acc;
  },
  {} as Record<PlayerPositionCode, PlayerPositionMeta>
);

export function inferPositionCode(rawPosition?: string): PlayerPositionCode {
  const s = (rawPosition || '').trim().toUpperCase();
  if (s in POSITION_MAP) return s as PlayerPositionCode;
  if (s.includes('GK') || s.includes('THỦ MÔN') || s.includes('THU MON')) return 'GK';
  if (s.includes('FIXO')) return 'FIXO';
  if (s.includes('ALA')) return 'ALA';
  if (s.includes('PIVOT')) return 'PIVOT';
  if (s.includes('LB') || s.includes('HẬU VỆ TRÁI')) return 'LB';
  if (s.includes('RB') || s.includes('HẬU VỆ PHẢI') || s.includes('HẬU VỆ CÁNH')) return 'RB';
  if (s.includes('CB') || s.includes('TRUNG VỆ') || s.includes('HẬU VỆ')) return 'CB';
  if (s.includes('CDM') || s.includes('PHÒNG NGỰ')) return 'CDM';
  if (s.includes('CAM') || s.includes('TẤN CÔNG')) return 'CAM';
  if (s.includes('LM') || s.includes('RM') || s.includes('TIỀN VỆ CÁNH')) return 'RM';
  if (s.includes('LW') || s.includes('RW') || s.includes('TIỀN ĐẠO CÁNH')) return 'RW';
  if (s.includes('ST') || s.includes('TIỀN ĐẠO')) return 'ST';
  return 'CM';
}

export function formatPositionBadge(code?: string): string {
  const safe = inferPositionCode(code);
  const meta = POSITION_MAP[safe];
  return meta ? `${meta.code} · ${meta.nameVi}` : safe;
}

export function buildCommunityProfileFallback(user: UserProfile): PlayerCommunityProfile {
  const coords = getAreaCoordinates(user.district || 'Quận 1');
  return {
    uid: user.uid,
    displayName: user.displayName || 'Cầu thủ',
    avatarUrl: user.avatarUrl || '',
    age: user.age || 24,
    district: user.district || 'Quận 1',
    primaryPosition: inferPositionCode(user.preferredPosition),
    secondaryPositions: [],
    preferredFoot: 'Phải',
    skillLevel: user.skillLevel || 'Phong trào',
    experienceLabel: '1 - 3 năm',
    preferredFieldTypes: ['7v7'],
    usualPitch: '',
    availableTimes: ['Tối T2 - T6 (17h30 - 22h)', 'Cuối tuần (T7 - CN)'],
    status: 'looking_for_team',
    messagePrivacy: 'friends_only',
    bio: '',
    latitude: coords.lat,
    longitude: coords.lng,
    isPublic: true,
  };
}
