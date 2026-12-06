export interface VietnamBankInfo {
  code: string;
  name: string;
  bin: string;
}

export const VIETNAM_BANKS: VietnamBankInfo[] = [
  { code: 'VCB', name: 'Vietcombank', bin: '970436' },
  { code: 'MB', name: 'MB Bank', bin: '970422' },
  { code: 'TCB', name: 'Techcombank', bin: '970407' },
  { code: 'ACB', name: 'ACB', bin: '970416' },
  { code: 'BIDV', name: 'BIDV', bin: '970418' },
  { code: 'CTG', name: 'VietinBank', bin: '970415' },
  { code: 'TPB', name: 'TPBank', bin: '970423' },
  { code: 'VPB', name: 'VPBank', bin: '970432' },
  { code: 'STB', name: 'Sacombank', bin: '970403' },
  { code: 'VBA', name: 'Agribank', bin: '970405' },
  { code: 'HDB', name: 'HDBank', bin: '970437' },
  { code: 'VIB', name: 'VIB', bin: '970441' },
  { code: 'SHB', name: 'SHB', bin: '970443' },
  { code: 'OCB', name: 'OCB', bin: '970448' },
  { code: 'MSB', name: 'MSB', bin: '970426' },
  { code: 'SEAB', name: 'SeABank', bin: '970440' },
  { code: 'EIB', name: 'Eximbank', bin: '970431' },
  { code: 'LPB', name: 'LPBank', bin: '970449' },
  { code: 'CAKE', name: 'CAKE by VPBank', bin: '546034' },
  { code: 'TIMO', name: 'Timo by BVBank', bin: '963388' },
];

export function resolveBankBin(bankNameOrBin: string): string | null {
  const raw = (bankNameOrBin || '').trim();
  if (/^\d{6}$/.test(raw)) return raw;
  const lower = raw.toLowerCase();
  const match = VIETNAM_BANKS.find(
    (b) =>
      b.name.toLowerCase() === lower ||
      b.code.toLowerCase() === lower ||
      lower.includes(b.name.toLowerCase())
  );
  return match ? match.bin : null;
}
