import { resolveBankBin, VIETNAM_BANKS } from '../data/vietnamBanks.ts';

/**
 * Computes CRC-16/CCITT-FALSE checksum (polynomial 0x1021, initial value 0xFFFF)
 * as required by EMVCo / VietQR (NAPAS 247) QR specification.
 */
export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Strips Vietnamese diacritics and non-ASCII characters so every Vietnamese
 * banking app parses the VietQR transfer description reliably.
 */
export function sanitizeVietQrText(raw: string, maxLen = 40): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function cleanBankAccountNumber(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '');
}

export function resolveWithdrawalBankInfo(bankName: string, bankBin?: string | null): {
  bin: string | null;
  displayBankName: string;
} {
  const explicitBin = bankBin ? resolveBankBin(bankBin) : null;
  const matchedBin = explicitBin || resolveBankBin(bankName);
  const knownBank = matchedBin ? VIETNAM_BANKS.find((b) => b.bin === matchedBin) : undefined;
  return {
    bin: matchedBin,
    displayBankName: bankName || knownBank?.name || 'Ngân hàng',
  };
}

export function buildWithdrawalTransferMemo(withdrawalId: string, ownerName?: string): string {
  const shortId = String(withdrawalId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-6)
    .toUpperCase();
  const cleanOwner = sanitizeVietQrText(ownerName || '', 18).toUpperCase();
  const base = cleanOwner ? `DUGBALL RUT ${shortId} ${cleanOwner}` : `DUGBALL RUT ${shortId}`;
  return base.slice(0, 40).trim();
}

export interface VietQrParams {
  bankBin: string;
  accountNumber: string;
  amount?: number;
  description?: string;
}

/**
 * Builds a standard NAPAS 247 VietQR (EMVCo) payload string that can be scanned
 * by all Vietnamese banking apps with pre-filled beneficiary bank, account number,
 * exact VND amount, and transfer description.
 */
export function buildVietQrPayload(params: VietQrParams): string | null {
  const bin = String(params.bankBin || '').trim();
  const account = cleanBankAccountNumber(params.accountNumber);
  if (!/^\d{6}$/.test(bin) || account.length < 4 || account.length > 32) {
    return null;
  }

  const amountInt =
    typeof params.amount === 'number' && Number.isFinite(params.amount) && params.amount > 0
      ? Math.round(params.amount)
      : 0;
  const memo = sanitizeVietQrText(params.description || '', 50);

  // Tag 38: Merchant Account Information (NAPAS 247 Transfer to Account)
  const beneficiaryOrg = tlv('00', bin) + tlv('01', account);
  const merchantAccountInfo =
    tlv('00', 'A000000727') + tlv('01', beneficiaryOrg) + tlv('02', 'QRIBFTTA');

  let payload = '';
  payload += tlv('00', '01'); // Payload Format Indicator
  payload += tlv('01', amountInt > 0 ? '12' : '11'); // 12 = Dynamic (with amount), 11 = Static
  payload += tlv('38', merchantAccountInfo);
  payload += tlv('53', '704'); // Currency: VND
  if (amountInt > 0) {
    payload += tlv('54', String(amountInt));
  }
  payload += tlv('58', 'VN'); // Country Code
  if (memo) {
    payload += tlv('62', tlv('08', memo)); // Purpose of Transaction
  }

  const withCrcTag = `${payload}6304`;
  const crc = crc16CcittFalse(withCrcTag);
  return `${withCrcTag}${crc}`;
}
