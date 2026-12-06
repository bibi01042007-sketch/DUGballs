/**
 * Shared phone number normalization & validation for Football Match Hub.
 * Enforces a valid Vietnamese or international phone number before participating.
 */

export function normalizePhoneNumber(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\s\-().]+/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('00')) {
    return `+${cleaned.slice(2)}`;
  }
  return cleaned;
}

export function isValidPhoneNumber(raw?: string | null): boolean {
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) return false;
  if (!/^\+?\d{9,15}$/.test(normalized)) return false;

  const digitsOnly = normalized.replace(/\D/g, '');
  // Reject repeated identical digits like 0000000000 or 1111111111
  if (/^(\d)\1+$/.test(digitsOnly)) return false;

  // Vietnamese domestic format: starts with 0 and has 9-11 digits
  if (normalized.startsWith('0')) {
    return digitsOnly.length >= 9 && digitsOnly.length <= 11;
  }

  // International +84 or other country code
  return digitsOnly.length >= 9 && digitsOnly.length <= 15;
}

export function validatePhoneOrError(raw?: string | null): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      error: 'Vui lòng nhập số điện thoại của bạn (bắt buộc).',
    };
  }
  if (!isValidPhoneNumber(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Số điện thoại không hợp lệ. Vui lòng nhập đúng định dạng (VD: 0901234567).',
    };
  }
  return { valid: true, normalized };
}
