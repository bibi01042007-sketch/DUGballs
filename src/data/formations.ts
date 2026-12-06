import { FieldType } from '../types/football';

export interface FormationSlotTemplate {
  roleLabel: string;
  x: number;
  y: number;
  defaultJersey: number;
}

export interface FormationPreset {
  id: string;
  code: string;
  fieldType: FieldType;
  name: string;
  style: string;
  slots: FormationSlotTemplate[];
}

export const PITCH_ROLE_OPTIONS = [
  'GK',
  'CB',
  'LCB',
  'RCB',
  'LB',
  'RB',
  'LWB',
  'RWB',
  'CDM',
  'LDM',
  'RDM',
  'CM',
  'LCM',
  'RCM',
  'CAM',
  'LM',
  'RM',
  'LAM',
  'RAM',
  'LW',
  'RW',
  'LS',
  'RS',
  'ST',
] as const;

export const FORMATION_LIBRARY: Record<FieldType, FormationPreset[]> = {
  '5v5': [
    {
      id: '5v5_1-2-1',
      code: '1-2-1',
      fieldType: '5v5',
      name: 'Kim cương 1-2-1',
      style: 'Cân bằng công thủ, dễ xoay chuyển cự ly',
      slots: [
        { roleLabel: 'GK', x: 50, y: 88, defaultJersey: 1 },
        { roleLabel: 'CB', x: 50, y: 69, defaultJersey: 4 },
        { roleLabel: 'LW', x: 20, y: 45, defaultJersey: 7 },
        { roleLabel: 'RW', x: 80, y: 45, defaultJersey: 11 },
        { roleLabel: 'ST', x: 50, y: 20, defaultJersey: 9 },
      ],
    },
    {
      id: '5v5_1-1-2',
      code: '1-1-2',
      fieldType: '5v5',
      name: '2 mũi nhọn 1-1-2',
      style: 'Ưu tiên tấn công áp sát với cặp tiền đạo',
      slots: [
        { roleLabel: 'GK', x: 50, y: 88, defaultJersey: 1 },
        { roleLabel: 'CB', x: 50, y: 71, defaultJersey: 5 },
        { roleLabel: 'CM', x: 50, y: 49, defaultJersey: 8 },
        { roleLabel: 'LS', x: 30, y: 22, defaultJersey: 9 },
        { roleLabel: 'RS', x: 70, y: 22, defaultJersey: 10 },
      ],
    },
    {
      id: '5v5_2-2',
      code: '2-2',
      fieldType: '5v5',
      name: 'Đội hình hộp 2-2',
      style: 'Chắc chắn sân nhà, phản công tốc độ 2 biên',
      slots: [
        { roleLabel: 'GK', x: 50, y: 88, defaultJersey: 1 },
        { roleLabel: 'LCB', x: 28, y: 66, defaultJersey: 3 },
        { roleLabel: 'RCB', x: 72, y: 66, defaultJersey: 4 },
        { roleLabel: 'LW', x: 26, y: 28, defaultJersey: 7 },
        { roleLabel: 'RW', x: 74, y: 28, defaultJersey: 10 },
      ],
    },
    {
      id: '5v5_1-3',
      code: '1-3',
      fieldType: '5v5',
      name: 'Kiểm soát 1-3',
      style: 'Đẩy cao 3 tiền vệ giữ nhịp và dứt điểm tuyến hai',
      slots: [
        { roleLabel: 'GK', x: 50, y: 88, defaultJersey: 1 },
        { roleLabel: 'CB', x: 50, y: 69, defaultJersey: 6 },
        { roleLabel: 'LM', x: 18, y: 36, defaultJersey: 11 },
        { roleLabel: 'CM', x: 50, y: 31, defaultJersey: 10 },
        { roleLabel: 'RM', x: 82, y: 36, defaultJersey: 7 },
      ],
    },
  ],
  '7v7': [
    {
      id: '7v7_2-3-1',
      code: '2-3-1',
      fieldType: '7v7',
      name: 'Chuẩn sân 7 (2-3-1)',
      style: 'Phổ biến nhất, kiểm soát trung tuyến và 2 hành lang biên',
      slots: [
        { roleLabel: 'GK', x: 50, y: 89, defaultJersey: 1 },
        { roleLabel: 'LCB', x: 30, y: 72, defaultJersey: 4 },
        { roleLabel: 'RCB', x: 70, y: 72, defaultJersey: 5 },
        { roleLabel: 'LM', x: 18, y: 46, defaultJersey: 11 },
        { roleLabel: 'CM', x: 50, y: 49, defaultJersey: 8 },
        { roleLabel: 'RM', x: 82, y: 46, defaultJersey: 7 },
        { roleLabel: 'ST', x: 50, y: 20, defaultJersey: 9 },
      ],
    },
    {
      id: '7v7_3-2-1',
      code: '3-2-1',
      fieldType: '7v7',
      name: '3 hậu vệ 3-2-1',
      style: 'Khối phòng ngự 3 người vững chắc, bọc lót biên tốt',
      slots: [
        { roleLabel: 'GK', x: 50, y: 89, defaultJersey: 1 },
        { roleLabel: 'LB', x: 20, y: 70, defaultJersey: 3 },
        { roleLabel: 'CB', x: 50, y: 74, defaultJersey: 4 },
        { roleLabel: 'RB', x: 80, y: 70, defaultJersey: 2 },
        { roleLabel: 'LCM', x: 34, y: 46, defaultJersey: 6 },
        { roleLabel: 'RCM', x: 66, y: 46, defaultJersey: 8 },
        { roleLabel: 'ST', x: 50, y: 20, defaultJersey: 9 },
      ],
    },
    {
      id: '7v7_3-1-2',
      code: '3-1-2',
      fieldType: '7v7',
      name: 'Phản công 3-1-2',
      style: '1 tiền vệ mỏ neo điều phối cho cặp tiền đạo phía trên',
      slots: [
        { roleLabel: 'GK', x: 50, y: 89, defaultJersey: 1 },
        { roleLabel: 'LB', x: 20, y: 71, defaultJersey: 3 },
        { roleLabel: 'CB', x: 50, y: 75, defaultJersey: 5 },
        { roleLabel: 'RB', x: 80, y: 71, defaultJersey: 2 },
        { roleLabel: 'CDM', x: 50, y: 50, defaultJersey: 6 },
        { roleLabel: 'LS', x: 32, y: 22, defaultJersey: 9 },
        { roleLabel: 'RS', x: 68, y: 22, defaultJersey: 10 },
      ],
    },
    {
      id: '7v7_2-2-2',
      code: '2-2-2',
      fieldType: '7v7',
      name: 'Song sát 2-2-2',
      style: 'Đẩy cao đội hình gây áp lực liên tục với 2 tiền đạo',
      slots: [
        { roleLabel: 'GK', x: 50, y: 89, defaultJersey: 1 },
        { roleLabel: 'LCB', x: 30, y: 72, defaultJersey: 4 },
        { roleLabel: 'RCB', x: 70, y: 72, defaultJersey: 5 },
        { roleLabel: 'LCM', x: 30, y: 47, defaultJersey: 8 },
        { roleLabel: 'RCM', x: 70, y: 47, defaultJersey: 14 },
        { roleLabel: 'LS', x: 32, y: 22, defaultJersey: 9 },
        { roleLabel: 'RS', x: 68, y: 22, defaultJersey: 11 },
      ],
    },
  ],
  '11v11': [
    {
      id: '11v11_4-3-3',
      code: '4-3-3',
      fieldType: '11v11',
      name: 'Tấn công 4-3-3',
      style: 'Hiện đại, tạo tam giác phối hợp và đánh biên tốc độ',
      slots: [
        { roleLabel: 'GK', x: 50, y: 90, defaultJersey: 1 },
        { roleLabel: 'LB', x: 15, y: 72, defaultJersey: 3 },
        { roleLabel: 'LCB', x: 37, y: 75, defaultJersey: 4 },
        { roleLabel: 'RCB', x: 63, y: 75, defaultJersey: 5 },
        { roleLabel: 'RB', x: 85, y: 72, defaultJersey: 2 },
        { roleLabel: 'LCM', x: 29, y: 49, defaultJersey: 8 },
        { roleLabel: 'CDM', x: 50, y: 55, defaultJersey: 6 },
        { roleLabel: 'RCM', x: 71, y: 49, defaultJersey: 10 },
        { roleLabel: 'LW', x: 19, y: 24, defaultJersey: 11 },
        { roleLabel: 'ST', x: 50, y: 18, defaultJersey: 9 },
        { roleLabel: 'RW', x: 81, y: 24, defaultJersey: 7 },
      ],
    },
    {
      id: '11v11_4-4-2',
      code: '4-4-2',
      fieldType: '11v11',
      name: 'Cổ điển 4-4-2',
      style: '2 lớp phòng ngự cân đối cùng cặp tiền đạo song sát',
      slots: [
        { roleLabel: 'GK', x: 50, y: 90, defaultJersey: 1 },
        { roleLabel: 'LB', x: 15, y: 72, defaultJersey: 3 },
        { roleLabel: 'LCB', x: 37, y: 75, defaultJersey: 4 },
        { roleLabel: 'RCB', x: 63, y: 75, defaultJersey: 5 },
        { roleLabel: 'RB', x: 85, y: 72, defaultJersey: 2 },
        { roleLabel: 'LM', x: 15, y: 47, defaultJersey: 11 },
        { roleLabel: 'LCM', x: 38, y: 50, defaultJersey: 6 },
        { roleLabel: 'RCM', x: 62, y: 50, defaultJersey: 8 },
        { roleLabel: 'RM', x: 85, y: 47, defaultJersey: 7 },
        { roleLabel: 'LS', x: 36, y: 20, defaultJersey: 9 },
        { roleLabel: 'RS', x: 64, y: 20, defaultJersey: 10 },
      ],
    },
    {
      id: '11v11_4-2-3-1',
      code: '4-2-3-1',
      fieldType: '11v11',
      name: 'Kiểm soát 4-2-3-1',
      style: '2 tiền vệ trụ đánh chặn, số 10 sáng tạo sau lưng trung phong',
      slots: [
        { roleLabel: 'GK', x: 50, y: 90, defaultJersey: 1 },
        { roleLabel: 'LB', x: 15, y: 73, defaultJersey: 3 },
        { roleLabel: 'LCB', x: 37, y: 76, defaultJersey: 4 },
        { roleLabel: 'RCB', x: 63, y: 76, defaultJersey: 5 },
        { roleLabel: 'RB', x: 85, y: 73, defaultJersey: 2 },
        { roleLabel: 'LDM', x: 36, y: 57, defaultJersey: 6 },
        { roleLabel: 'RDM', x: 64, y: 57, defaultJersey: 8 },
        { roleLabel: 'LAM', x: 20, y: 36, defaultJersey: 11 },
        { roleLabel: 'CAM', x: 50, y: 37, defaultJersey: 10 },
        { roleLabel: 'RAM', x: 80, y: 36, defaultJersey: 7 },
        { roleLabel: 'ST', x: 50, y: 17, defaultJersey: 9 },
      ],
    },
    {
      id: '11v11_3-5-2',
      code: '3-5-2',
      fieldType: '11v11',
      name: 'Wing-back 3-5-2',
      style: 'Áp đảo quân số tuyến giữa, 2 hậu vệ biên lên công về thủ',
      slots: [
        { roleLabel: 'GK', x: 50, y: 90, defaultJersey: 1 },
        { roleLabel: 'LCB', x: 26, y: 74, defaultJersey: 4 },
        { roleLabel: 'CB', x: 50, y: 76, defaultJersey: 5 },
        { roleLabel: 'RCB', x: 74, y: 74, defaultJersey: 6 },
        { roleLabel: 'LWB', x: 12, y: 49, defaultJersey: 3 },
        { roleLabel: 'LCM', x: 34, y: 47, defaultJersey: 8 },
        { roleLabel: 'CDM', x: 50, y: 56, defaultJersey: 14 },
        { roleLabel: 'RCM', x: 66, y: 47, defaultJersey: 10 },
        { roleLabel: 'RWB', x: 88, y: 49, defaultJersey: 2 },
        { roleLabel: 'LS', x: 36, y: 20, defaultJersey: 9 },
        { roleLabel: 'RS', x: 64, y: 20, defaultJersey: 11 },
      ],
    },
    {
      id: '11v11_5-3-2',
      code: '5-3-2',
      fieldType: '11v11',
      name: 'Phòng ngự 5-3-2',
      style: 'Hàng thủ 5 người kỷ luật, chớp thời cơ phản công nhanh',
      slots: [
        { roleLabel: 'GK', x: 50, y: 90, defaultJersey: 1 },
        { roleLabel: 'LWB', x: 13, y: 67, defaultJersey: 3 },
        { roleLabel: 'LCB', x: 31, y: 75, defaultJersey: 4 },
        { roleLabel: 'CB', x: 50, y: 77, defaultJersey: 5 },
        { roleLabel: 'RCB', x: 69, y: 75, defaultJersey: 6 },
        { roleLabel: 'RWB', x: 87, y: 67, defaultJersey: 2 },
        { roleLabel: 'LCM', x: 29, y: 50, defaultJersey: 8 },
        { roleLabel: 'CM', x: 50, y: 52, defaultJersey: 16 },
        { roleLabel: 'RCM', x: 71, y: 50, defaultJersey: 10 },
        { roleLabel: 'LS', x: 37, y: 21, defaultJersey: 9 },
        { roleLabel: 'RS', x: 63, y: 21, defaultJersey: 11 },
      ],
    },
  ],
};

export function getFormationsByFieldType(fieldType: FieldType): FormationPreset[] {
  return FORMATION_LIBRARY[fieldType] || FORMATION_LIBRARY['7v7'];
}

export function getDefaultFormation(fieldType: FieldType): FormationPreset {
  return getFormationsByFieldType(fieldType)[0];
}
