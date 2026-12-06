import { CombineSession, HubMatch, HubTeam, ShopCategory, ShopProduct } from '../types/football';

export const HUB_IMAGES = {
  heroStadium: '/src/assets/images/hub_hero_stadium_1796170051056.jpg',
  pitchTurf: '/src/assets/images/pitch_card_turf_1796170050835.jpg',
  pitchNight: '/src/assets/images/hero_night_pitch_1796138109031.jpg',
  pitchAerial: '/src/assets/images/pitch_aerial_turf_1796138110076.jpg',
  matchAction: '/src/assets/images/match_action_1_1796138109230.jpg',
  playerMain: '/src/assets/images/player_avatar_main_1796138109210.jpg',
  playerStriker: '/src/assets/images/player_card_striker_1796170051395.jpg',
  playerMidfielder: '/src/assets/images/player_card_midfielder_1796170051047.jpg',
  teamCrest: '/src/assets/images/team_crest_saigon_1796138108839.jpg',
  marketBoots: '/src/assets/images/market_football_boots_1796140646996.jpg',
  marketGloves: '/src/assets/images/market_gk_gloves_1796140647195.jpg',
  marketJersey: '/src/assets/images/market_jersey_kit_1796140646408.jpg',
  cameramanSideline: '/src/assets/images/cameraman_sideline_1796138109454.jpg',
  combineStation: '/src/assets/images/combine_testing_station_1796140647820.jpg',
};

export const PITCH_PRESET_OPTIONS = [
  { label: 'Sân cỏ nhân tạo chuẩn 7v7', url: HUB_IMAGES.pitchTurf },
  { label: 'Sân đêm đèn pha Đô thị', url: HUB_IMAGES.heroStadium },
  { label: 'Sân 5v5 / 7v7 nhìn từ trên cao', url: HUB_IMAGES.pitchAerial },
  { label: 'Sân thi đấu giao hữu buổi tối', url: HUB_IMAGES.pitchNight },
];

export function formatVND(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(Math.round(amount)) + ' đ';
}

export const AREAS_LIST = [
  'Quận 1, TP.HCM',
  'Quận 3, TP.HCM',
  'Quận 7, TP.HCM',
  'Quận Phú Nhuận, TP.HCM',
  'Quận Tân Bình, TP.HCM',
  'TP. Thủ Đức, TP.HCM',
  'Quận Cầu Giấy, Hà Nội',
  'Quận Thanh Xuân, Hà Nội',
];

export const POSITIONS_LIST = [
  'Thủ môn (GK)',
  'Trung vệ (CB)',
  'Hậu vệ cánh (RB/LB)',
  'Tiền vệ phòng ngự (CDM)',
  'Tiền vệ trung tâm (CM)',
  'Tiền vệ công (CAM)',
  'Chạy cánh (LW/RW)',
  'Tiền đạo cắm (ST)',
];

// Showcase reference teams/matches displayed only before real Firestore data exists
export const SHOWCASE_TEAMS: HubTeam[] = [
  {
    id: 'showcase-team-1',
    name: 'Sài Gòn United FC',
    shortCode: 'SGU',
    logoUrl: HUB_IMAGES.teamCrest,
    description:
      'Đội bóng phong trào sân 7 hoạt động đều tối Thứ 3 & Thứ 6. Ưu tiên lối đá kiểm soát, đúng giờ và văn minh.',
    area: 'Quận Tân Bình, TP.HCM',
    ownerId: 'showcase-owner',
    ownerName: 'Trần Quốc Bảo',
    stars: 4.9,
    reviewCount: 28,
    matchesCount: 46,
    joinFee: 100000,
    memberCount: 14,
    isPublic: true,
  },
  {
    id: 'showcase-team-2',
    name: 'Thảo Điền Athletic',
    shortCode: 'TDA',
    logoUrl: HUB_IMAGES.pitchAerial,
    description:
      'CLB giao hữu sân 7 & sân 11 khu vực Thủ Đức. Tiếp nhận cầu thủ từ trình độ phong trào đến khá.',
    area: 'TP. Thủ Đức, TP.HCM',
    ownerId: 'showcase-owner-2',
    ownerName: 'Lê Minh Khang',
    stars: 4.7,
    reviewCount: 19,
    matchesCount: 31,
    joinFee: 120000,
    memberCount: 11,
    isPublic: true,
  },
];

export const SHOWCASE_MATCHES: HubMatch[] = [
  {
    id: 'showcase-match-1',
    title: 'Trận Sân 7 Chảo Lửa · Tuyển 4 vị trí đá tối Thứ 5',
    teamId: 'showcase-team-1',
    teamName: 'Sài Gòn United FC',
    ownerId: 'showcase-owner',
    ownerName: 'Trần Quốc Bảo',
    pitchImageUrl: HUB_IMAGES.pitchTurf,
    pitchAddress: 'Sân Chảo Lửa, 30 Phan Thúc Duyện, P.4, Tân Bình',
    area: 'Quận Tân Bình, TP.HCM',
    latitude: 10.8027,
    longitude: 106.6584,
    matchDate: '04/12/2026',
    startTime: '19:30',
    endTime: '21:00',
    fieldType: '7v7',
    slotsNeeded: 6,
    slotsFilled: 2,
    pricePerPlayer: 80000,
    organizationCost: 650000,
    skillLevel: 'Phong trào',
    ageRange: '18 - 35 tuổi',
    specialRequirements: 'Mang giày đinh TF, có mặt trước 15 phút để chia áo tập.',
    description:
      'Trận giao hữu nhẹ nhàng sau giờ làm, có nước suối miễn phí và áo tập chia hai đội.',
    status: 'open',
    allowGuestPlayers: true,
    pairingStatus: 'waiting_opponent',
    isPublic: true,
  },
  {
    id: 'showcase-match-2',
    title: 'Giao hữu Sân 5 Phú Nhuận · Thi đấu nhanh 90 phút',
    teamId: 'showcase-team-2',
    teamName: 'Thảo Điền Athletic',
    ownerId: 'showcase-owner-2',
    ownerName: 'Lê Minh Khang',
    pitchImageUrl: HUB_IMAGES.pitchNight,
    pitchAddress: 'Cụm sân Gia Định, Hoàng Minh Giám, Phú Nhuận',
    area: 'Quận Phú Nhuận, TP.HCM',
    latitude: 10.8111,
    longitude: 106.6789,
    matchDate: '05/12/2026',
    startTime: '20:00',
    endTime: '21:30',
    fieldType: '5v5',
    slotsNeeded: 4,
    slotsFilled: 1,
    pricePerPlayer: 65000,
    organizationCost: 420000,
    skillLevel: 'Khá',
    ageRange: '20 - 38 tuổi',
    specialRequirements: 'Cần 1 thủ môn và 3 cầu thủ đá luân chuyển tốt.',
    description: 'Đá 3 đội xoay vòng 10 phút/trận, không vào bóng thô bạo.',
    status: 'open',
    allowGuestPlayers: true,
    pairingStatus: 'waiting_opponent',
    isPublic: true,
  },
];

export const SHOP_CATEGORIES: ShopCategory[] = [
  'Giày đá bóng',
  'Áo đấu & Quần tất',
  'Găng tay thủ môn',
  'Bóng & Phụ kiện',
  'Đồ cũ',
  'Dịch vụ quay phim',
  'Thuê sân',
];

export const SHOP_IMAGE_PRESETS = [
  { label: 'Giày đinh TF sân cỏ nhân tạo', url: HUB_IMAGES.marketBoots },
  { label: 'Bộ áo đấu & tất câu lạc bộ', url: HUB_IMAGES.marketJersey },
  { label: 'Găng tay thủ môn pro', url: HUB_IMAGES.marketGloves },
  { label: 'Dịch vụ quay phim trận đấu', url: HUB_IMAGES.cameramanSideline },
  { label: 'Gói thuê sân bóng tối', url: HUB_IMAGES.pitchNight },
];

export const SHOWCASE_SHOP_PRODUCTS: ShopProduct[] = [
  {
    id: 'showcase-prod-1',
    title: 'Giày đá bóng đế TF SpeedPro Carbon · Size 40-43',
    category: 'Giày đá bóng',
    condition: 'Mới 100%',
    price: 780000,
    stock: 8,
    imageUrl: HUB_IMAGES.marketBoots,
    description: 'Upper da tổng hợp ôm chân, đế TF bám sân cỏ nhân tạo trời mưa cực tốt.',
    area: 'Quận Tân Bình, TP.HCM',
    sellerUid: 'showcase-seller',
    sellerName: 'Saigon Turf Gear',
    soldCount: 24,
    isPublic: true,
  },
  {
    id: 'showcase-prod-2',
    title: 'Bộ áo đấu phong trào MatchKit Pro (Áo + Quần + Tất)',
    category: 'Áo đấu & Quần tất',
    condition: 'Mới 100%',
    price: 240000,
    stock: 25,
    imageUrl: HUB_IMAGES.marketJersey,
    description: 'Vải mè lạnh thoáng khí, co giãn 4 chiều, hỗ trợ in số áo cho cả đội.',
    area: 'Quận 3, TP.HCM',
    sellerUid: 'showcase-seller',
    sellerName: 'KitHub Official',
    soldCount: 41,
    isPublic: true,
  },
  {
    id: 'showcase-prod-3',
    title: 'Găng tay thủ môn Latex 4mm chống trơn trượt',
    category: 'Găng tay thủ môn',
    condition: 'Mới 100%',
    price: 490000,
    stock: 6,
    imageUrl: HUB_IMAGES.marketGloves,
    description: 'Mút Đức bám bóng chắc chắn, đai cổ tay kép bảo vệ khớp cổ tay khi cản phá.',
    area: 'Quận Phú Nhuận, TP.HCM',
    sellerUid: 'showcase-seller',
    sellerName: 'Keeper Lab VN',
    soldCount: 15,
    isPublic: true,
  },
  {
    id: 'showcase-prod-4',
    title: 'Gói quay phim Full trận & Cắt Highlight 4K (90 phút)',
    category: 'Dịch vụ quay phim',
    condition: 'Dịch vụ',
    price: 350000,
    stock: 10,
    imageUrl: HUB_IMAGES.cameramanSideline,
    description: 'Cameraman quay trực tiếp đường biên, giao link video trận đấu & clip highlight bàn thắng trong 24h.',
    area: 'TP. Thủ Đức, TP.HCM',
    sellerUid: 'showcase-seller',
    sellerName: 'PitchCam Media',
    soldCount: 33,
    isPublic: true,
  },
];

export const COMBINE_TEST_RUBRIC = [
  {
    code: 'PAC',
    name: 'Tốc độ (Pace)',
    drill: 'Chạy nước rút 40m bấm giờ điện tử & 10m xuất phát',
  },
  {
    code: 'SHO',
    name: 'Dứt điểm (Shooting)',
    drill: '10 cú sút vào góc mục tiêu từ cự ly 16m50 & bóng bật tường',
  },
  {
    code: 'PAS',
    name: 'Chuyền bóng (Passing)',
    drill: 'Chuyền dài 30m rơi vùng đích & bật nhả 1 chạm áp lực cao',
  },
  {
    code: 'DRI',
    name: 'Rê dắt (Dribbling)',
    drill: 'Bài test qua cọc Zig-Zag tốc độ cao & khống chế bóng bổng',
  },
  {
    code: 'DEF',
    name: 'Phòng ngự (Defending)',
    drill: 'Tranh chấp 1v1, đọc đường chuyền & thu hồi bóng sân 7',
  },
  {
    code: 'PHY',
    name: 'Thể lực (Physical)',
    drill: 'Bài chạy bền Yo-Yo / Beep Test đa cấp độ & sức bền va chạm',
  },
];

export const SHOWCASE_COMBINE_SESSIONS: CombineSession[] = [
  {
    id: 'showcase-combine-1',
    title: 'Đo chỉ số Combine Sân 7 · Đợt tuyển quân Tháng 12',
    pitchName: 'Sân Chảo Lửa Tân Bình',
    pitchAddress: '30 Phan Thúc Duyện, P.4, Quận Tân Bình, TP.HCM',
    area: 'Quận Tân Bình, TP.HCM',
    sessionDate: '07/12/2026',
    startTime: '08:00',
    endTime: '10:30',
    organizerUid: 'showcase-owner',
    organizerName: 'Trần Quốc Bảo (Sài Gòn United FC)',
    maxParticipants: 24,
    registeredCount: 9,
    feeAmount: 0,
    description:
      'Đo đủ 6 nhóm bài test chuẩn Combine (Chạy 40m, Beep Test, Rê cọc, Chuyền đích, Dứt điểm, 1v1) và cấp thẻ FIFA chính thức.',
    status: 'open',
    isPublic: true,
  },
  {
    id: 'showcase-combine-2',
    title: 'Trạm kiểm tra thể lực & Kỹ thuật Thủ Đức',
    pitchName: 'Cụm sân Thảo Điền Athletic',
    pitchAddress: 'Đường số 12, Thảo Điền, TP. Thủ Đức, TP.HCM',
    area: 'TP. Thủ Đức, TP.HCM',
    sessionDate: '12/12/2026',
    startTime: '18:30',
    endTime: '20:30',
    organizerUid: 'showcase-owner-2',
    organizerName: 'Lê Minh Khang (Thảo Điền Athletic)',
    maxParticipants: 20,
    registeredCount: 6,
    feeAmount: 50000,
    description:
      'Đánh giá phong độ định kỳ cho cầu thủ tự do muốn tham gia giải phong trào sân 7 & sân 11.',
    status: 'open',
    isPublic: true,
  },
];


