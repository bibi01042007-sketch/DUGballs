import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { APIError, PayOS } from '@payos/node';
import QRCode from 'qrcode';
import { resolveBankBin } from './src/data/vietnamBanks.ts';
import {
  calculateMatchFeeBreakdown,
  DEFAULT_PROFIT_FEE_PERCENT,
  DEFAULT_TEAM_CREATION_FEE,
} from './src/utils/feeCalculator.ts';
import { registerSocialRoutes } from './src/server/socialRoutes.ts';
import { registerUploadRoutes } from './src/server/uploadRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });

const adminDb =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, firebaseConfig.firestoreDatabaseId)
    : getFirestore(adminApp);

const adminAuth = getAuth(adminApp);

const DEFAULT_ADMIN_EMAIL = 'bibi01042007@gmail.com';
const ADMIN_EMAIL_SET = new Set(
  (process.env.ADMIN_EMAILS || DEFAULT_ADMIN_EMAIL)
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
ADMIN_EMAIL_SET.add(DEFAULT_ADMIN_EMAIL);

interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

function isIamPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('PERMISSION_DENIED') || msg.includes('7 PERMISSION_DENIED');
}

function handleBackendError(res: Response, err: unknown, fallbackMessage: string) {
  if (isIamPermissionError(err)) {
    res.status(503).json({
      code: 'FIRESTORE_IAM_REQUIRED',
      error:
        'Backend chưa được cấp quyền Cloud Datastore User (roles/datastore.user) trên dự án Firebase. Vui lòng xem hướng dẫn cấu hình IAM.',
    });
    return;
  }
  console.error(fallbackMessage, err);
  res.status(500).json({ error: fallbackMessage });
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản để thực hiện thao tác này.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.authUser = decoded;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
  }
}

function isVerifiedDecodedUser(decoded: DecodedIdToken): boolean {
  return Boolean(decoded.email_verified);
}

async function isAdminDecodedUser(decoded: DecodedIdToken): Promise<boolean> {
  if (
    decoded.email_verified &&
    decoded.email &&
    ADMIN_EMAIL_SET.has(decoded.email.toLowerCase())
  ) {
    return true;
  }
  try {
    const snap = await adminDb.collection('admins').doc(decoded.uid).get();
    return snap.exists;
  } catch {
    return false;
  }
}

async function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  await requireAuth(req, res, async () => {
    if (!req.authUser) return;
    const ok = await isAdminDecodedUser(req.authUser);
    if (!ok) {
      res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền truy cập chức năng này.' });
      return;
    }
    next();
  });
}

function getPayOSConfig() {
  const clientId = (process.env.PAYOS_CLIENT_ID || '').trim();
  const apiKey = (process.env.PAYOS_API_KEY || '').trim();
  const checksumKey = (process.env.PAYOS_CHECKSUM_KEY || '').trim();
  const baseUrl = (process.env.PAYOS_API_BASE_URL || 'https://api-merchant.payos.vn').replace(
    /\/+$/,
    ''
  );
  const configured = Boolean(clientId && apiKey && checksumKey);
  return { clientId, apiKey, checksumKey, baseUrl, configured };
}

const AUTO_PAYOUT_MIN = 2000;
const AUTO_PAYOUT_MAX = 500000;
const AUTO_PAYOUT_DAILY_LIMIT = 2000000;
const AUTO_PAYOUT_COOLDOWN_MS = 30000;

function getPayOSPayoutConfig() {
  const dedicatedClientId = (process.env.PAYOS_PAYOUT_CLIENT_ID || '').trim();
  const dedicatedApiKey = (process.env.PAYOS_PAYOUT_API_KEY || '').trim();
  const dedicatedChecksum = (process.env.PAYOS_PAYOUT_CHECKSUM_KEY || '').trim();
  const dedicated = Boolean(dedicatedClientId && dedicatedApiKey && dedicatedChecksum);

  const clientId = dedicatedClientId || (process.env.PAYOS_CLIENT_ID || '').trim();
  const apiKey = dedicatedApiKey || (process.env.PAYOS_API_KEY || '').trim();
  const checksumKey = dedicatedChecksum || (process.env.PAYOS_CHECKSUM_KEY || '').trim();
  const baseUrl = (process.env.PAYOS_API_BASE_URL || 'https://api-merchant.payos.vn').replace(
    /\/+$/,
    ''
  );
  const configured = Boolean(clientId && apiKey && checksumKey);
  return { clientId, apiKey, checksumKey, baseUrl, configured, dedicated };
}

function createPayOSPayoutClient() {
  const cfg = getPayOSPayoutConfig();
  if (!cfg.configured) return null;
  return new PayOS({
    clientId: cfg.clientId,
    apiKey: cfg.apiKey,
    checksumKey: cfg.checksumKey,
    baseURL: cfg.baseUrl,
    maxRetries: 1,
    timeout: 15000,
  });
}

function extractPayoutIdFromNote(note?: string): string | null {
  if (!note) return null;
  const m = note.match(/PayOS Payout #([a-zA-Z0-9_\-]+)/);
  return m ? m[1] : null;
}

function formatPayOSPayoutErrorMessage(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (err instanceof APIError) {
    const rawMsg = String(err.message || '').trim();
    const errCode = String(err.code || err.status || 'PAYOS_PAYOUT_ERROR');
    if (err.status === 401 || err.status === 403 || errCode === '601') {
      return {
        status: 502,
        code: 'PAYOS_PAYOUT_NOT_ENABLED',
        message:
          `PayOS từ chối lệnh chi hộ (${rawMsg || errCode}). Vui lòng kích hoạt Kênh chi hộ (Payout) trên my.payos.vn và cấu hình PAYOS_PAYOUT_CLIENT_ID / PAYOS_PAYOUT_API_KEY / PAYOS_PAYOUT_CHECKSUM_KEY trong biến môi trường server. Số tiền đã được hoàn lại ví của bạn.`,
      };
    }
    return {
      status: 502,
      code: 'PAYOS_PAYOUT_FAILED',
      message: `PayOS Payout báo lỗi (${errCode}): ${rawMsg || 'Không thể chuyển khoản tự động lúc này'}. Số tiền đã được hoàn lại ví của bạn.`,
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    status: 502,
    code: 'PAYOS_PAYOUT_FAILED',
    message: `Không thể kết nối PayOS Payout (${msg}). Số tiền đã được hoàn lại ví của bạn.`,
  };
}

async function refundWithdrawalAtomically(
  uid: string,
  wId: string,
  txId: string,
  amount: number,
  reason: string
): Promise<number> {
  return adminDb.runTransaction(async (tx) => {
    const wRef = adminDb.collection('withdrawals').doc(wId);
    const txRef = adminDb.collection('wallet_transactions').doc(txId);
    const walletRef = adminDb.collection('wallets').doc(uid);
    const userRef = adminDb.collection('users').doc(uid);

    const [wSnap, txSnap, owSnap, ouSnap] = await Promise.all([
      tx.get(wRef),
      tx.get(txRef),
      tx.get(walletRef),
      tx.get(userRef),
    ]);

    const currentStatus = String(wSnap.data()?.status || '');
    if (currentStatus === 'rejected') {
      return owSnap.exists ? Number(owSnap.data()?.availableBalance || 0) : 0;
    }

    const before = owSnap.exists ? Number(owSnap.data()?.availableBalance || 0) : 0;
    const after = before + amount;

    if (wSnap.exists) {
      tx.update(wRef, {
        status: 'rejected',
        adminNote: reason.slice(0, 300),
        processedAt: FieldValue.serverTimestamp(),
      });
    }
    if (txSnap.exists) {
      tx.update(txRef, { status: 'failed' });
    }
    if (owSnap.exists) {
      tx.update(walletRef, {
        availableBalance: after,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      tx.set(walletRef, {
        uid,
        availableBalance: after,
        pendingBalance: 0,
        totalEarned: 0,
        totalSpent: 0,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    if (ouSnap.exists) {
      tx.update(userRef, {
        walletBalance: after,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const suffix = Math.floor(100 + Math.random() * 900);
    tx.set(adminDb.collection('wallet_transactions').doc(`tx-wd-rb-${Date.now()}-${suffix}`), {
      uid,
      type: 'refund',
      title: `Hoàn tiền do chi hộ tự động thất bại (#${wId})`.slice(0, 140),
      amount,
      status: 'refunded',
      balanceBefore: before,
      balanceAfter: after,
      createdAt: FieldValue.serverTimestamp(),
    });

    return after;
  });
}

async function executeAutoPayOSPayout(params: {
  uid: string;
  fallbackDisplayName: string;
  amount: number;
  bankName: string;
  bankBinInput?: string;
  bankAccountNumber: string;
  accountHolderName: string;
  requireOwnerRole?: boolean;
}) {
  const {
    uid,
    fallbackDisplayName,
    amount,
    bankName,
    bankBinInput,
    bankAccountNumber,
    accountHolderName,
    requireOwnerRole = false,
  } = params;

  const bankBin = resolveBankBin(bankBinInput || '') || resolveBankBin(bankName);
  if (!bankBin) {
    throw Object.assign(new Error('Không xác định được mã BIN ngân hàng nhận. Vui lòng chọn ngân hàng từ danh sách.'), {
      httpStatus: 400,
    });
  }

  const payosClient = createPayOSPayoutClient();
  const isAutoPayoutEnabled = Boolean(payosClient);

  // Enforce daily auto-payout cap & cooldown outside transaction before creating hold
  const recentSnap = await adminDb
    .collection('withdrawals')
    .where('ownerUid', '==', uid)
    .get();
  const nowMs = Date.now();
  const dayAgoMs = nowMs - 24 * 60 * 60 * 1000;
  let dailyUsed = 0;
  for (const d of recentSnap.docs) {
    const wd = d.data() || {};
    const createdMs =
      wd.createdAt instanceof Timestamp ? wd.createdAt.toMillis() : 0;
    if (createdMs > 0 && nowMs - createdMs < AUTO_PAYOUT_COOLDOWN_MS && wd.status !== 'rejected') {
      throw Object.assign(
        new Error('Bạn vừa gửi lệnh rút tiền. Vui lòng đợi 30 giây trước khi gửi lệnh tiếp theo.'),
        { httpStatus: 429 }
      );
    }
    if (
      createdMs >= dayAgoMs &&
      ['pending', 'approved', 'paid'].includes(String(wd.status || ''))
    ) {
      dailyUsed += Number(wd.amount || 0);
    }
  }
  if (dailyUsed + amount > AUTO_PAYOUT_DAILY_LIMIT) {
    const remaining = Math.max(0, AUTO_PAYOUT_DAILY_LIMIT - dailyUsed);
    throw Object.assign(
      new Error(
        `Vượt hạn mức rút tự động 24 giờ (${AUTO_PAYOUT_DAILY_LIMIT.toLocaleString('vi-VN')} đ/ngày). Hạn mức còn lại hôm nay: ${remaining.toLocaleString('vi-VN')} đ.`
      ),
      { httpStatus: 400 }
    );
  }

  // Phase A: Atomic pre-payout balance hold
  const suffix = Math.floor(100 + Math.random() * 900);
  const wId = `wd-${Date.now()}-${suffix}`;
  const txId = `tx-wd-${Date.now()}-${suffix}`;

  const holdResult = await adminDb.runTransaction(async (tx) => {
    const userRef = adminDb.collection('users').doc(uid);
    const walletRef = adminDb.collection('wallets').doc(uid);
    const [uSnap, wSnap] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);

    const uData = uSnap.data() || {};
    if (uData.isBanned === true) {
      throw Object.assign(new Error('Tài khoản đang bị tạm khóa, không thể rút tiền.'), {
        httpStatus: 403,
      });
    }
    if (requireOwnerRole && !['TEAM_OWNER', 'ADMIN'].includes(String(uData.role || ''))) {
      throw Object.assign(new Error('Chỉ Chủ đội bóng mới có quyền rút tại mục này.'), {
        httpStatus: 403,
      });
    }

    const avail = wSnap.exists ? Number(wSnap.data()?.availableBalance || 0) : 0;
    if (avail < amount) {
      throw Object.assign(new Error('Số dư khả dụng không đủ để thực hiện lệnh rút.'), {
        httpStatus: 400,
      });
    }

    const nextAvail = avail - amount;
    tx.update(walletRef, {
      availableBalance: nextAvail,
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (uSnap.exists) {
      tx.update(userRef, {
        walletBalance: nextAvail,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(adminDb.collection('withdrawals').doc(wId), {
      ownerUid: uid,
      ownerName: String(uData.displayName || fallbackDisplayName || 'Thành viên').slice(0, 80),
      amount,
      bankName,
      bankBin,
      bankAccountNumber,
      accountHolderName,
      status: 'pending',
      adminNote: isAutoPayoutEnabled
        ? `Đang gọi PayOS Payout tự động (BIN ${bankBin})...`
        : `Chờ Admin quét mã QR ngân hàng chuyển khoản (BIN ${bankBin}).`,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(adminDb.collection('wallet_transactions').doc(txId), {
      uid,
      type: 'withdrawal',
      title: `${isAutoPayoutEnabled ? 'Rút tự động' : 'Yêu cầu rút tiền'} về ${bankName} (${bankAccountNumber})`.slice(0, 140),
      amount: -amount,
      status: 'pending',
      balanceBefore: avail,
      balanceAfter: nextAvail,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { availableBalance: nextAvail };
  });

  // If PayOS Payout API keys are not configured, keep withdrawal in pending status for Admin VietQR manual transfer
  if (!payosClient) {
    return {
      withdrawalId: wId,
      payoutId: null,
      status: 'pending' as const,
      approvalState: 'PENDING_ADMIN_TRANSFER',
      txState: 'PENDING',
      availableBalance: holdResult.availableBalance,
      dailyRemaining: Math.max(0, AUTO_PAYOUT_DAILY_LIMIT - (dailyUsed + amount)),
      note: `Đã gửi yêu cầu rút ${amount.toLocaleString('vi-VN')} đ về ${bankName}. Admin sẽ quét mã QR ngân hàng và chuyển khoản cho bạn.`,
    };
  }

  // Phase B: Call PayOS Payouts API (with wId as x-idempotency-key)
  try {
    const cleanDesc = `Rut vi FMH ${wId.slice(-8)}`.slice(0, 25);
    const payout = await payosClient.payouts.create(
      {
        referenceId: wId,
        amount,
        description: cleanDesc,
        toBin: bankBin,
        toAccountNumber: bankAccountNumber.replace(/\s+/g, ''),
        category: ['withdrawal'],
      },
      wId
    );

    const firstTx = payout.transactions?.[0];
    const txState = String(firstTx?.state || '');
    const approvalState = String(payout.approvalState || '');

    if (
      ['FAILED', 'CANCELLED', 'REJECTED'].includes(approvalState) ||
      ['FAILED', 'CANCELLED', 'REVERSED'].includes(txState)
    ) {
      const failReason =
        firstTx?.errorMessage ||
        firstTx?.errorCode ||
        `PayOS Payout trả trạng thái ${approvalState}/${txState}`;
      const refundedBal = await refundWithdrawalAtomically(uid, wId, txId, amount, failReason);
      throw Object.assign(
        new Error(`Chi hộ tự động thất bại: ${failReason}. Số tiền đã được hoàn lại ví.`),
        { httpStatus: 502, availableBalance: refundedBal }
      );
    }

    const isSucceeded = approvalState === 'COMPLETED' || txState === 'SUCCEEDED';
    const nextStatus = isSucceeded ? 'paid' : 'approved';
    const refPart = firstTx?.reference ? ` · Ref: ${firstTx.reference}` : '';
    const noteText = isSucceeded
      ? `Đã tự động chuyển khoản qua PayOS Payout #${payout.id}${refPart}`
      : `Đang xử lý tự động PayOS Payout #${payout.id} (${approvalState})`;

    await adminDb.runTransaction(async (tx) => {
      const wRef = adminDb.collection('withdrawals').doc(wId);
      const txRef = adminDb.collection('wallet_transactions').doc(txId);
      tx.update(wRef, {
        status: nextStatus,
        adminNote: noteText.slice(0, 300),
        processedAt: FieldValue.serverTimestamp(),
      });
      if (isSucceeded) {
        tx.update(txRef, { status: 'completed' });
      }
      tx.set(adminDb.collection('notifications').doc(), {
        recipientUid: uid,
        title: isSucceeded
          ? 'Đã chuyển tiền tự động về ngân hàng'
          : 'Lệnh rút tự động đã gửi tới ngân hàng',
        message: `${noteText} · Số tiền: ${amount.toLocaleString('vi-VN')} đ.`,
        type: 'withdrawal_updated',
        read: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    return {
      withdrawalId: wId,
      payoutId: payout.id,
      status: nextStatus,
      approvalState,
      txState,
      availableBalance: holdResult.availableBalance,
      dailyRemaining: Math.max(0, AUTO_PAYOUT_DAILY_LIMIT - (dailyUsed + amount)),
      note: noteText,
    };
  } catch (err) {
    if ((err as { httpStatus?: number })?.httpStatus) {
      throw err;
    }
    const formatted = formatPayOSPayoutErrorMessage(err);
    await refundWithdrawalAtomically(uid, wId, txId, amount, formatted.message);
    throw Object.assign(new Error(formatted.message), {
      httpStatus: formatted.status,
      code: formatted.code,
    });
  }
}

function buildPayOSGatewayErrorResponse(payosJson?: { code?: string; desc?: string }) {
  const code = String(payosJson?.code || '').trim();
  const desc = String(payosJson?.desc || '').trim();
  const lower = desc.toLowerCase();
  const isChannelUnavailable =
    code === '231' ||
    code === '101' ||
    lower.includes('không tồn tại') ||
    lower.includes('tạm dừng') ||
    lower.includes('ngưng') ||
    lower.includes('not exist') ||
    lower.includes('suspend');

  if (isChannelUnavailable) {
    return {
      code: 'PAYOS_CHANNEL_UNAVAILABLE',
      payosCode: code || null,
      error:
        'PayOS báo: Cổng thanh toán không tồn tại hoặc đã tạm dừng. Hãy kiểm tra trên my.payos.vn xem Kênh thanh toán đã kích hoạt & liên kết tài khoản ngân hàng chưa, hoặc kiểm tra lại bộ khóa PAYOS_* trong Settings → Secrets (hoặc chọn VNPay/MoMo Sandbox để test).',
    };
  }

  return {
    code: 'PAYOS_API_ERROR',
    payosCode: code || null,
    error: desc || 'Không thể khởi tạo mã QR thanh toán từ PayOS.',
  };
}

function sortObjDataByKey<T extends Record<string, unknown>>(object: T): Record<string, unknown> {
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(object).sort()) {
    ordered[key] = object[key];
  }
  return ordered;
}

function convertObjToQueryStr(object: Record<string, unknown>): string {
  return Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .map((key) => {
      let value = object[key];
      if (Array.isArray(value)) {
        value = JSON.stringify(
          value.map((item) =>
            item && typeof item === 'object' ? sortObjDataByKey(item as Record<string, unknown>) : item
          )
        );
      } else if (value && typeof value === 'object') {
        value = JSON.stringify(sortObjDataByKey(value as Record<string, unknown>));
      } else if (value === null || value === undefined || value === 'null' || value === 'undefined') {
        value = '';
      }
      return `${key}=${String(value)}`;
    })
    .join('&');
}

function createPayOSSignature(data: Record<string, unknown>, checksumKey: string): string {
  const sorted = sortObjDataByKey(data);
  const queryStr = convertObjToQueryStr(sorted);
  return crypto.createHmac('sha256', checksumKey).update(queryStr).digest('hex');
}

function verifyPayOSSignature(
  data: Record<string, unknown>,
  signature: string,
  checksumKey: string
): boolean {
  if (!signature || typeof signature !== 'string') return false;
  const expected = createPayOSSignature(data, checksumKey);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function isValidSafeId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

function timestampToIso(ts: unknown): string | null {
  if (ts instanceof Timestamp) {
    return ts.toDate().toISOString();
  }
  return null;
}

function formatViDateTime(ts: unknown): string {
  const d = ts instanceof Timestamp ? ts.toDate() : new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} · ${hh}:${min}`;
}

const PRIMARY_CUSTOM_DOMAIN = 'dugball.com';

function getAppBaseUrl(req: Request): string {
  const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host || 'localhost:3000';
  const host = hostHeader.split(',')[0].trim().toLowerCase();
  if (host === PRIMARY_CUSTOM_DOMAIN || host === `www.${PRIMARY_CUSTOM_DOMAIN}`) {
    return `https://${PRIMARY_CUSTOM_DOMAIN}`;
  }
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl !== 'MY_APP_URL') return envUrl;
  const protoHeader = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const proto = protoHeader.split(',')[0].trim();
  return `${proto}://${host}`;
}

const DEFAULT_CANCELLATION_POLICY = {
  refundTier72hPercent: 100,
  refundTier48hPercent: 80,
  refundTier24hPercent: 60,
  refundTier12hPercent: 30,
  refundTierUnder12hPercent: 0,
  replacementRefundPercent: 90,
};

function clampPercent(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function parseMatchKickoffMs(matchDate: string, startTime: string): number | null {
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

function formatRemainingVietnamese(diffMs: number): string {
  if (diffMs <= 0) return 'Đã đến giờ bóng lăn';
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

function evaluateDynamicCancellation(params: {
  applicationId: string;
  matchId: string;
  matchTitle: string;
  matchDate: string;
  startTime: string;
  matchStatus: string;
  paidAmount: number;
  nowMs: number;
  policy: {
    refundTier72hPercent: number;
    refundTier48hPercent: number;
    refundTier24hPercent: number;
    refundTier12hPercent: number;
    refundTierUnder12hPercent: number;
    replacementRefundPercent: number;
  };
}) {
  const kickoffMs = parseMatchKickoffMs(params.matchDate, params.startTime);
  const diffMs = kickoffMs !== null ? kickoffMs - params.nowMs : -1;
  const hoursRemaining = Math.round((diffMs / 3600000) * 100) / 100;

  let refundPercent = params.policy.refundTierUnder12hPercent;
  let tierLabel = 'Còn dưới 12 giờ';
  if (hoursRemaining >= 72) {
    refundPercent = params.policy.refundTier72hPercent;
    tierLabel = 'Còn từ 72 giờ trở lên';
  } else if (hoursRemaining >= 48) {
    refundPercent = params.policy.refundTier48hPercent;
    tierLabel = 'Còn từ 48 đến dưới 72 giờ';
  } else if (hoursRemaining >= 24) {
    refundPercent = params.policy.refundTier24hPercent;
    tierLabel = 'Còn từ 24 đến dưới 48 giờ';
  } else if (hoursRemaining >= 12) {
    refundPercent = params.policy.refundTier12hPercent;
    tierLabel = 'Còn từ 12 đến dưới 24 giờ';
  }

  const paidAmount = Math.max(0, Math.round(params.paidAmount));
  const refundAmount = Math.round((paidAmount * refundPercent) / 100);
  const cancellationFeeAmount = Math.max(0, paidAmount - refundAmount);
  const targetReplacementRefund = Math.round(
    (paidAmount * params.policy.replacementRefundPercent) / 100
  );
  const potentialReplacementBonus = Math.max(0, targetReplacementRefund - refundAmount);

  let canWithdraw = true;
  let blockedReason: string | undefined;
  if (params.matchStatus === 'completed' || params.matchStatus === 'cancelled') {
    canWithdraw = false;
    blockedReason = 'Trận đấu đã kết thúc hoặc đã bị hủy, không thể rút chỗ.';
  } else if (kickoffMs === null) {
    canWithdraw = false;
    blockedReason = 'Không xác định được thời gian bắt đầu trận đấu trên máy chủ.';
  } else if (diffMs <= 0) {
    canWithdraw = false;
    blockedReason = 'Đã đến hoặc qua giờ bóng lăn, không thể tự rút khỏi trận.';
  }

  return {
    applicationId: params.applicationId,
    matchId: params.matchId,
    matchTitle: params.matchTitle,
    paidAmount,
    serverNowIso: new Date(params.nowMs).toISOString(),
    kickoffIso: kickoffMs !== null ? new Date(kickoffMs).toISOString() : '',
    hoursRemaining: Math.max(0, hoursRemaining),
    remainingFormatted: formatRemainingVietnamese(diffMs),
    tierLabel,
    refundPercent,
    refundAmount,
    cancellationFeeAmount,
    replacementRefundPercent: params.policy.replacementRefundPercent,
    potentialReplacementBonus,
    canWithdraw,
    blockedReason,
  };
}

function docTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

// Football Reward constants: 0.1 điểm = 100 VNĐ, 1 điểm = 1.000 VNĐ
// Integer VNĐ is stored as the authoritative unit to eliminate floating-point drift.
const REWARD_VND_PER_POINT = 1000;
const REWARD_VND_PER_MATCH = 100;
const REWARD_POINTS_PER_MATCH = 0.1;

function vndToRewardPoints(vnd: number): number {
  return Math.round(vnd) / REWARD_VND_PER_POINT;
}

function parseRewardPaymentSplit(params: {
  ticketPrice: number;
  paymentSourceRaw: unknown;
  rewardAmountToUseRaw: unknown;
  availableRewardVnd: number;
}): {
  paymentSource: 'main_wallet' | 'reward_wallet' | 'combined';
  rewardUsedVnd: number;
  mainWalletUsedVnd: number;
} {
  const { ticketPrice, paymentSourceRaw, rewardAmountToUseRaw, availableRewardVnd } = params;
  const safeAvailableReward = Math.max(0, Math.round(availableRewardVnd));
  const rawSource = String(paymentSourceRaw || 'main_wallet');
  const paymentSource: 'main_wallet' | 'reward_wallet' | 'combined' =
    rawSource === 'reward_wallet' || rawSource === 'combined' ? rawSource : 'main_wallet';

  if (ticketPrice <= 0 || paymentSource === 'main_wallet') {
    return {
      paymentSource: 'main_wallet',
      rewardUsedVnd: 0,
      mainWalletUsedVnd: Math.max(0, ticketPrice),
    };
  }

  if (paymentSource === 'reward_wallet') {
    if (safeAvailableReward < ticketPrice) {
      throw new Error(`INSUFFICIENT_REWARD_BALANCE:${ticketPrice}:${safeAvailableReward}`);
    }
    return {
      paymentSource: 'reward_wallet',
      rewardUsedVnd: ticketPrice,
      mainWalletUsedVnd: 0,
    };
  }

  // combined: player chooses how much reward money to apply (defaults to max usable)
  const hasExplicitAmount =
    rewardAmountToUseRaw !== undefined &&
    rewardAmountToUseRaw !== null &&
    String(rewardAmountToUseRaw).trim() !== '';
  const requested = hasExplicitAmount
    ? Math.floor(Number(rewardAmountToUseRaw))
    : Math.min(safeAvailableReward, ticketPrice);

  if (!Number.isFinite(requested) || requested < 0) {
    throw new Error('INVALID_REWARD_AMOUNT');
  }
  if (requested > safeAvailableReward) {
    throw new Error(`INSUFFICIENT_REWARD_BALANCE:${requested}:${safeAvailableReward}`);
  }

  const rewardUsedVnd = Math.min(safeAvailableReward, requested, ticketPrice);
  const mainWalletUsedVnd = Math.max(0, ticketPrice - rewardUsedVnd);
  return {
    paymentSource: rewardUsedVnd > 0 ? (mainWalletUsedVnd === 0 ? 'reward_wallet' : 'combined') : 'main_wallet',
    rewardUsedVnd,
    mainWalletUsedVnd,
  };
}

async function getPlatformSettings() {
  const defaults = {
    platformFeePercent: DEFAULT_PROFIT_FEE_PERCENT,
    teamCreationFee: DEFAULT_TEAM_CREATION_FEE,
    sandboxModeEnabled: true,
    refundHoursBeforeMatch: 6,
    ...DEFAULT_CANCELLATION_POLICY,
    updatedBy: 'system',
    updatedAt: null as string | null,
  };
  try {
    const settingsRef = adminDb.collection('admin_settings').doc('platform');
    const snap = await settingsRef.get();
    if (!snap.exists) return defaults;
    const d = snap.data() || {};
    let resolvedTeamCreationFee =
      typeof d.teamCreationFee === 'number' ? d.teamCreationFee : defaults.teamCreationFee;

    // One-time migration from legacy 200,000 VND default to new 49,000 VND fixed team creation fee
    if (resolvedTeamCreationFee === 200000 && d.feeModelV2Migrated !== true) {
      resolvedTeamCreationFee = DEFAULT_TEAM_CREATION_FEE;
      try {
        await settingsRef.set(
          {
            teamCreationFee: DEFAULT_TEAM_CREATION_FEE,
            feeModelV2Migrated: true,
            updatedBy: 'system_fee_v2',
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch {
        // Non-fatal: still return migrated fee value
      }
    }

    return {
      platformFeePercent:
        typeof d.platformFeePercent === 'number' ? d.platformFeePercent : defaults.platformFeePercent,
      teamCreationFee: resolvedTeamCreationFee,
      sandboxModeEnabled:
        typeof d.sandboxModeEnabled === 'boolean' ? d.sandboxModeEnabled : defaults.sandboxModeEnabled,
      refundHoursBeforeMatch:
        typeof d.refundHoursBeforeMatch === 'number'
          ? d.refundHoursBeforeMatch
          : defaults.refundHoursBeforeMatch,
      refundTier72hPercent: clampPercent(d.refundTier72hPercent, defaults.refundTier72hPercent),
      refundTier48hPercent: clampPercent(d.refundTier48hPercent, defaults.refundTier48hPercent),
      refundTier24hPercent: clampPercent(d.refundTier24hPercent, defaults.refundTier24hPercent),
      refundTier12hPercent: clampPercent(d.refundTier12hPercent, defaults.refundTier12hPercent),
      refundTierUnder12hPercent: clampPercent(
        d.refundTierUnder12hPercent,
        defaults.refundTierUnder12hPercent
      ),
      replacementRefundPercent: clampPercent(
        d.replacementRefundPercent,
        defaults.replacementRefundPercent
      ),
      updatedBy: d.updatedBy ? String(d.updatedBy) : 'system',
      updatedAt: timestampToIso(d.updatedAt),
    };
  } catch {
    return defaults;
  }
}

async function creditPayOSOrderAtomically(params: {
  orderCode: number;
  paidAmount: number;
  reference: string;
}): Promise<{ outcome: 'credited' | 'already_paid' | 'not_found' | 'amount_mismatch' }> {
  const orderKey = String(params.orderCode);
  const orderRef = adminDb.collection('wallet_orders').doc(orderKey);
  const eventRef = adminDb.collection('payos_webhook_events').doc(orderKey);

  return adminDb.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      return { outcome: 'not_found' as const };
    }

    const orderData = orderSnap.data() || {};
    const eventSnap = await tx.get(eventRef);

    if (orderData.status === 'PAID' || eventSnap.exists) {
      return { outcome: 'already_paid' as const };
    }

    const expectedAmount = Number(orderData.amount || 0);
    if (expectedAmount <= 0 || Number(params.paidAmount) !== expectedAmount) {
      return { outcome: 'amount_mismatch' as const };
    }

    const uid = String(orderData.uid || '');
    if (!isValidSafeId(uid)) {
      return { outcome: 'not_found' as const };
    }

    const safeReference = String(params.reference || `PAYOS-${orderKey}`).slice(0, 128);
    const purpose = String(orderData.purpose || 'wallet_topup');

    if (purpose === 'shop_payment' && orderData.shopOrderData) {
      const shopData = orderData.shopOrderData as {
        buyerName?: string;
        buyerPhone?: string;
        shippingAddress?: string;
        feeRate?: number;
        items?: { productId?: string; quantity?: number }[];
      };
      const shopItems = Array.isArray(shopData.items) ? shopData.items : [];
      const feeRate = Number.isFinite(Number(shopData.feeRate)) ? Number(shopData.feeRate) : 5;

      const payRef = isValidSafeId(orderData.paymentId)
        ? adminDb.collection('payments').doc(String(orderData.paymentId))
        : null;
      const buyerWalletRef = adminDb.collection('wallets').doc(uid);
      const buyerUserRef = adminDb.collection('users').doc(uid);

      const [paySnap, bwSnap, buSnap] = await Promise.all([
        payRef ? tx.get(payRef) : Promise.resolve(null),
        tx.get(buyerWalletRef),
        tx.get(buyerUserRef),
      ]);

      const productReads: {
        productId: string;
        qty: number;
        snap: FirebaseFirestore.DocumentSnapshot;
      }[] = [];

      for (const rawItem of shopItems) {
        const pId = String(rawItem?.productId || '');
        const qty = Number(rawItem?.quantity || 0);
        if (isValidSafeId(pId) && Number.isInteger(qty) && qty >= 1) {
          const snap = await tx.get(adminDb.collection('shop_products').doc(pId));
          productReads.push({ productId: pId, qty, snap });
        }
      }

      let stockOk = productReads.length > 0 && productReads.length === shopItems.length;
      const sellerCredits = new Map<string, number>();

      for (const entry of productReads) {
        if (!entry.snap.exists) {
          stockOk = false;
          break;
        }
        const pd = entry.snap.data() || {};
        if (Number(pd.stock || 0) < entry.qty) {
          stockOk = false;
          break;
        }
        const lineTotal = Number(pd.price || 0) * entry.qty;
        const fee = Math.round((lineTotal * feeRate) / 100);
        const netSeller = Math.max(0, lineTotal - fee);
        const sellerUid = String(pd.sellerUid || '');
        if (isValidSafeId(sellerUid) && sellerUid !== uid) {
          sellerCredits.set(sellerUid, (sellerCredits.get(sellerUid) || 0) + netSeller);
        }
      }

      const sellerWalletSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
      const sellerUserSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
      if (stockOk) {
        for (const sUid of sellerCredits.keys()) {
          const [sw, su] = await Promise.all([
            tx.get(adminDb.collection('wallets').doc(sUid)),
            tx.get(adminDb.collection('users').doc(sUid)),
          ]);
          sellerWalletSnaps.set(sUid, sw);
          sellerUserSnaps.set(sUid, su);
        }
      }

      tx.update(orderRef, {
        status: 'PAID',
        payosReference: safeReference,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(eventRef, {
        orderCode: params.orderCode,
        reference: safeReference,
        amount: expectedAmount,
        processedAt: FieldValue.serverTimestamp(),
      });

      if (payRef && paySnap?.exists) {
        tx.update(payRef, {
          status: 'paid',
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const buyerAvail = bwSnap.exists
        ? Number(bwSnap.data()?.availableBalance || 0)
        : buSnap.exists
        ? Number(buSnap.data()?.walletBalance || 0)
        : 0;

      if (!stockOk) {
        // Refund paid amount into buyer internal wallet if item went out of stock while QR was pending
        const nextBuyerAvail = buyerAvail + expectedAmount;
        tx.set(
          buyerWalletRef,
          {
            uid,
            availableBalance: nextBuyerAvail,
            pendingBalance: bwSnap.exists ? Number(bwSnap.data()?.pendingBalance || 0) : 0,
            totalEarned: bwSnap.exists ? Number(bwSnap.data()?.totalEarned || 0) : 0,
            totalSpent: bwSnap.exists ? Number(bwSnap.data()?.totalSpent || 0) : 0,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (buSnap.exists) {
          tx.update(buyerUserRef, {
            walletBalance: nextBuyerAvail,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        tx.set(adminDb.collection('wallet_transactions').doc(`tx-payos-shop-rf-${orderKey}`), {
          uid,
          type: 'refund',
          title: `Hoàn tiền về ví đơn Shop #${orderKey} do hết hàng`.slice(0, 140),
          amount: expectedAmount,
          status: 'completed',
          orderCode: orderKey,
          balanceBefore: buyerAvail,
          balanceAfter: nextBuyerAvail,
          isSandbox: false,
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: uid,
          title: 'Hoàn tiền đơn hàng Shop về Ví',
          message: `Sản phẩm trong đơn #${orderKey} đã hết hàng trước khi chuyển khoản xong. ${expectedAmount.toLocaleString('vi-VN')} đ đã được hoàn về Ví của bạn.`,
          type: 'payment_confirmed',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { outcome: 'credited' as const };
      }

      const prevBuyerSpent = bwSnap.exists ? Number(bwSnap.data()?.totalSpent || 0) : 0;
      tx.set(
        buyerWalletRef,
        {
          uid,
          availableBalance: buyerAvail,
          pendingBalance: bwSnap.exists ? Number(bwSnap.data()?.pendingBalance || 0) : 0,
          totalEarned: bwSnap.exists ? Number(bwSnap.data()?.totalEarned || 0) : 0,
          totalSpent: prevBuyerSpent + expectedAmount,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      for (const [sUid, creditAmt] of sellerCredits.entries()) {
        const sw = sellerWalletSnaps.get(sUid);
        const su = sellerUserSnaps.get(sUid);
        const prevAvail = sw?.exists
          ? Number(sw.data()?.availableBalance || 0)
          : su?.exists
          ? Number(su.data()?.walletBalance || 0)
          : 0;
        const prevEarned = sw?.exists ? Number(sw.data()?.totalEarned || 0) : 0;
        const nextSellerAvail = prevAvail + creditAmt;

        tx.set(
          adminDb.collection('wallets').doc(sUid),
          {
            uid: sUid,
            availableBalance: nextSellerAvail,
            pendingBalance: sw?.exists ? Number(sw.data()?.pendingBalance || 0) : 0,
            totalEarned: prevEarned + creditAmt,
            totalSpent: sw?.exists ? Number(sw.data()?.totalSpent || 0) : 0,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (su?.exists) {
          tx.update(adminDb.collection('users').doc(sUid), {
            walletBalance: nextSellerAvail,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        tx.set(
          adminDb
            .collection('wallet_transactions')
            .doc(`tx-payos-shopsell-${orderKey}-${sUid}`.slice(0, 128)),
          {
            uid: sUid,
            type: 'owner_earning',
            title: `Doanh thu Shop (PayOS) · #${orderKey}`.slice(0, 140),
            amount: creditAmt,
            status: 'completed',
            orderCode: orderKey,
            balanceBefore: prevAvail,
            balanceAfter: nextSellerAvail,
            isSandbox: false,
            createdAt: FieldValue.serverTimestamp(),
          }
        );
      }

      const shopOrderCode = `SHOP${orderKey.slice(-7)}`;
      const buyerName = String(
        shopData.buyerName || (buSnap.exists ? buSnap.data()?.displayName : '') || 'Cầu thủ'
      ).slice(0, 80);
      const buyerPhone = String(shopData.buyerPhone || '').slice(0, 32);
      const shippingAddress = String(shopData.shippingAddress || '').slice(0, 240);

      for (let i = 0; i < productReads.length; i += 1) {
        const entry = productReads[i];
        const pd = entry.snap.data() || {};
        const unitPrice = Number(pd.price || 0);
        const totalAmount = unitPrice * entry.qty;
        const platformFeeAmount = Math.round((totalAmount * feeRate) / 100);
        const netSellerAmount = Math.max(0, totalAmount - platformFeeAmount);
        const shopOrderId = `ord-payos-${orderKey}-${i}`.slice(0, 128);

        tx.update(entry.snap.ref, {
          stock: Number(pd.stock || 0) - entry.qty,
          soldCount: Number(pd.soldCount || 0) + entry.qty,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('shop_orders').doc(shopOrderId), {
          orderCode: shopOrderCode,
          buyerUid: uid,
          buyerName,
          buyerPhone,
          shippingAddress,
          productId: entry.productId,
          productTitle: String(pd.title || '').slice(0, 120),
          sellerUid: String(pd.sellerUid || ''),
          sellerName: String(pd.sellerName || 'Người bán').slice(0, 80),
          quantity: entry.qty,
          unitPrice,
          totalAmount,
          platformFeeAmount,
          netSellerAmount,
          status: 'paid',
          createdAt: FieldValue.serverTimestamp(),
        });

        if (isValidSafeId(pd.sellerUid) && String(pd.sellerUid) !== uid) {
          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: String(pd.sellerUid),
            title: 'Có đơn đặt hàng mới từ Shop (PayOS)',
            message: `${buyerName} vừa thanh toán PayOS ${entry.qty}x "${String(pd.title || '')}" (${totalAmount.toLocaleString('vi-VN')} đ).`,
            type: 'payment_confirmed',
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.set(adminDb.collection('wallet_transactions').doc(`tx-payos-shopbuy-${orderKey}`), {
        uid,
        type: 'match_fee',
        title: `Mua hàng Shop PayOS VietQR · #${shopOrderCode}`.slice(0, 140),
        amount: -expectedAmount,
        status: 'completed',
        orderCode: orderKey,
        isSandbox: false,
        createdAt: FieldValue.serverTimestamp(),
      });

      tx.set(adminDb.collection('notifications').doc(), {
        recipientUid: uid,
        title: 'Thanh toán đơn Shop thành công',
        message: `Đơn hàng #${shopOrderCode} (${expectedAmount.toLocaleString('vi-VN')} đ) đã được xác nhận qua PayOS VietQR.`,
        type: 'payment_confirmed',
        read: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return { outcome: 'credited' as const };
    }

    if (purpose === 'match_payment' && isValidSafeId(orderData.applicationId)) {
      const appRef = adminDb.collection('match_applications').doc(String(orderData.applicationId));
      const payRef = isValidSafeId(orderData.paymentId)
        ? adminDb.collection('payments').doc(String(orderData.paymentId))
        : null;
      const [appSnap, paySnap] = await Promise.all([
        tx.get(appRef),
        payRef ? tx.get(payRef) : Promise.resolve(null),
      ]);

      const appData = appSnap.exists ? appSnap.data() || {} : null;
      const ownerId = appData ? String(appData.ownerId || '') : '';
      const ownerWalletRef = isValidSafeId(ownerId)
        ? adminDb.collection('wallets').doc(ownerId)
        : null;
      const ownerWalletSnap = ownerWalletRef ? await tx.get(ownerWalletRef) : null;

      tx.update(orderRef, {
        status: 'PAID',
        payosReference: safeReference,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(eventRef, {
        orderCode: params.orderCode,
        reference: safeReference,
        amount: expectedAmount,
        processedAt: FieldValue.serverTimestamp(),
      });

      if (appSnap.exists && appData) {
        const ownerShare = Number(appData.ownerShareAmount || expectedAmount);
        const feeAmount = Number(appData.platformFeeAmount || 0);

        tx.update(appRef, {
          status: 'paid',
          paymentStatus: 'paid',
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (payRef && paySnap?.exists) {
          tx.update(payRef, {
            status: 'paid',
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        if (ownerWalletRef && ownerWalletSnap) {
          const prevPending = ownerWalletSnap.exists
            ? Number(ownerWalletSnap.data()?.pendingBalance || 0)
            : 0;
          if (ownerWalletSnap.exists) {
            tx.update(ownerWalletRef, {
              pendingBalance: prevPending + ownerShare,
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else {
            tx.set(ownerWalletRef, {
              uid: ownerId,
              availableBalance: 0,
              pendingBalance: ownerShare,
              totalEarned: 0,
              totalSpent: 0,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        const txDocId = `tx-payos-match-${orderKey}`;
        tx.set(adminDb.collection('transactions').doc(txDocId), {
          uid,
          ownerId: ownerId || uid,
          matchId: String(appData.matchId || ''),
          applicationId: String(orderData.applicationId),
          paymentId: String(orderData.paymentId || ''),
          type: 'match_payment',
          grossAmount: expectedAmount,
          platformFeeAmount: feeAmount,
          netOwnerAmount: ownerShare,
          status: 'completed',
          isSandbox: false,
          description: `Thanh toán PayOS trận ${String(appData.matchTitle || '')}`.slice(0, 200),
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('wallet_transactions').doc(txDocId), {
          uid,
          type: 'match_fee',
          title: `Thanh toán PayOS · ${String(appData.matchTitle || 'Trận bóng')}`.slice(0, 140),
          amount: -expectedAmount,
          status: 'completed',
          matchId: String(appData.matchId || ''),
          orderCode: orderKey,
          isSandbox: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        const notifRef = adminDb.collection('notifications').doc();
        tx.set(notifRef, {
          recipientUid: uid,
          title: 'Thanh toán trận bóng thành công',
          message: `Đã xác nhận thanh toán ${expectedAmount.toLocaleString('vi-VN')} đ qua PayOS cho trận "${String(appData.matchTitle || '')}".`,
          type: 'payment_confirmed',
          matchId: String(appData.matchId || ''),
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      return { outcome: 'credited' as const };
    }

    // Standard wallet top-up (all reads strictly before all writes)
    const userRef = adminDb.collection('users').doc(uid);
    const walletRef = adminDb.collection('wallets').doc(uid);
    const [userSnap, walletSnap] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);
    const balanceBefore = walletSnap.exists
      ? Number(walletSnap.data()?.availableBalance || 0)
      : userSnap.exists
      ? Number(userSnap.data()?.walletBalance || 0)
      : 0;
    const balanceAfter = balanceBefore + expectedAmount;
    const txId = `tx-payos-${orderKey}`;

    tx.update(orderRef, {
      status: 'PAID',
      payosReference: safeReference,
      paidAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(eventRef, {
      orderCode: params.orderCode,
      reference: safeReference,
      amount: expectedAmount,
      processedAt: FieldValue.serverTimestamp(),
    });

    if (walletSnap.exists) {
      tx.update(walletRef, {
        availableBalance: balanceAfter,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      tx.set(walletRef, {
        uid,
        availableBalance: balanceAfter,
        pendingBalance: 0,
        totalEarned: 0,
        totalSpent: 0,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    if (userSnap.exists) {
      tx.update(userRef, {
        walletBalance: balanceAfter,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(adminDb.collection('wallet_transactions').doc(txId), {
      uid,
      type: 'topup',
      title: `Nạp ví PayOS VietQR · #${orderKey}`,
      amount: expectedAmount,
      status: 'completed',
      orderCode: orderKey,
      balanceBefore,
      balanceAfter,
      isSandbox: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(userRef.collection('transactions').doc(txId), {
      uid,
      type: 'topup',
      title: `Nạp ví PayOS VietQR · #${orderKey}`,
      amount: expectedAmount,
      status: 'completed',
      orderCode: orderKey,
      balanceBefore,
      balanceAfter,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { outcome: 'credited' as const };
  });
}

async function fetchAndSyncPayOSOrder(orderCode: number) {
  const payos = getPayOSConfig();
  const orderKey = String(orderCode);
  const orderRef = adminDb.collection('wallet_orders').doc(orderKey);
  const orderSnap = await orderRef.get();

  if (!orderSnap.exists) {
    return null;
  }

  const orderData = orderSnap.data() || {};

  if (orderData.status === 'PENDING' && payos.configured) {
    try {
      const response = await fetch(`${payos.baseUrl}/v2/payment-requests/${orderCode}`, {
        method: 'GET',
        headers: {
          'x-client-id': payos.clientId,
          'x-api-key': payos.apiKey,
        },
      });
      if (response.ok) {
        const json = (await response.json()) as {
          code?: string;
          data?: {
            status?: string;
            amount?: number;
            amountPaid?: number;
            transactions?: { reference?: string; amount?: number }[];
          };
        };

        if (json.code === '00' && json.data) {
          const remoteStatus = String(json.data.status || '').toUpperCase();
          if (remoteStatus === 'PAID') {
            const paidAmount = Number(json.data.amountPaid ?? json.data.amount ?? orderData.amount);
            const ref = json.data.transactions?.[0]?.reference || `PAYOS-SYNC-${orderKey}`;
            await creditPayOSOrderAtomically({
              orderCode,
              paidAmount,
              reference: ref,
            });
          } else if (remoteStatus === 'CANCELLED' || remoteStatus === 'EXPIRED') {
            await orderRef.update({
              status: remoteStatus,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }
      }
    } catch (err) {
      console.error('PayOS status check error:', err);
    }
  } else if (
    orderData.status === 'PENDING' &&
    typeof orderData.expiredAt === 'number' &&
    Math.floor(Date.now() / 1000) > orderData.expiredAt
  ) {
    await orderRef.update({
      status: 'EXPIRED',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const freshSnap = await orderRef.get();
  const freshData = freshSnap.data() || {};
  let qrDataUrl: string | undefined;
  if (typeof freshData.qrCode === 'string' && freshData.qrCode.length > 0) {
    try {
      qrDataUrl = await QRCode.toDataURL(freshData.qrCode, { width: 320, margin: 2 });
    } catch {
      qrDataUrl = undefined;
    }
  }

  return {
    orderCode: Number(freshData.orderCode || orderCode),
    uid: String(freshData.uid || ''),
    userEmail: String(freshData.userEmail || ''),
    userDisplayName: String(freshData.userDisplayName || ''),
    amount: Number(freshData.amount || 0),
    description: String(freshData.description || ''),
    status: String(freshData.status || 'PENDING'),
    purpose: String(freshData.purpose || 'wallet_topup'),
    applicationId: freshData.applicationId ? String(freshData.applicationId) : undefined,
    paymentId: freshData.paymentId ? String(freshData.paymentId) : undefined,
    paymentLinkId: String(freshData.paymentLinkId || ''),
    checkoutUrl: String(freshData.checkoutUrl || ''),
    qrCode: String(freshData.qrCode || ''),
    qrDataUrl,
    bin: String(freshData.bin || ''),
    accountNumber: String(freshData.accountNumber || ''),
    accountName: String(freshData.accountName || ''),
    expiredAt: Number(freshData.expiredAt || 0),
    payosReference: freshData.payosReference ? String(freshData.payosReference) : undefined,
    paidAt: timestampToIso(freshData.paidAt),
    createdAt: timestampToIso(freshData.createdAt),
    createdAtFormatted: formatViDateTime(freshData.createdAt),
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Redirect www.dugball.com -> https://dugball.com for canonical SEO & consistent auth/payment cookies
  app.use((req, res, next) => {
    const rawHost = ((req.headers['x-forwarded-host'] as string) || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (rawHost === `www.${PRIMARY_CUSTOM_DOMAIN}`) {
      res.redirect(301, `https://${PRIMARY_CUSTOM_DOMAIN}${req.originalUrl}`);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/wallet/config-status', async (_req, res) => {
    const payos = getPayOSConfig();
    const payoutCfg = getPayOSPayoutConfig();
    const settings = await getPlatformSettings();
    res.json({
      payosConfigured: payos.configured,
      payoutConfigured: payoutCfg.configured,
      payoutDedicatedKeys: payoutCfg.dedicated,
      autoPayoutMin: AUTO_PAYOUT_MIN,
      autoPayoutMax: AUTO_PAYOUT_MAX,
      autoPayoutDailyLimit: AUTO_PAYOUT_DAILY_LIMIT,
      sandboxModeEnabled: settings.sandboxModeEnabled,
      platformFeePercent: settings.platformFeePercent,
      teamCreationFee: settings.teamCreationFee,
      refundHoursBeforeMatch: settings.refundHoursBeforeMatch,
      refundTier72hPercent: settings.refundTier72hPercent,
      refundTier48hPercent: settings.refundTier48hPercent,
      refundTier24hPercent: settings.refundTier24hPercent,
      refundTier12hPercent: settings.refundTier12hPercent,
      refundTierUnder12hPercent: settings.refundTierUnder12hPercent,
      replacementRefundPercent: settings.replacementRefundPercent,
      serverNowIso: new Date().toISOString(),
    });
  });

  // Bootstrap user profile, PII private doc, wallet doc, and default admin_settings
  app.post('/api/auth/bootstrap-profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const displayName = String(req.body?.displayName || authUser.name || 'Cầu thủ Football Hub')
      .trim()
      .slice(0, 80);
    const phone = String(req.body?.phone || '').trim().slice(0, 32);
    const age = Number(req.body?.age || 25);
    const preferredPosition = String(req.body?.preferredPosition || 'Tiền vệ trung tâm').slice(0, 60);
    const skillLevel = ['Mới chơi', 'Phong trào', 'Khá', 'Bán chuyên'].includes(
      String(req.body?.skillLevel || '')
    )
      ? String(req.body.skillLevel)
      : 'Phong trào';
    const district = String(req.body?.district || 'TP.HCM').slice(0, 60);
    const avatarUrl = String(req.body?.avatarUrl || authUser.picture || '').slice(0, 500);

    try {
      const isAdmin = await isAdminDecodedUser(authUser);
      const userRef = adminDb.collection('users').doc(authUser.uid);
      const privRef = userRef.collection('private').doc('info');
      const walletRef = adminDb.collection('wallets').doc(authUser.uid);
      const settingsRef = adminDb.collection('admin_settings').doc('platform');

      const [userSnap, privSnap, walletSnap, settingsSnap] = await Promise.all([
        userRef.get(),
        privRef.get(),
        walletRef.get(),
        settingsRef.get(),
      ]);

      if (!settingsSnap.exists) {
        await settingsRef.set({
          platformFeePercent: DEFAULT_PROFIT_FEE_PERCENT,
          teamCreationFee: DEFAULT_TEAM_CREATION_FEE,
          feeModelV2Migrated: true,
          sandboxModeEnabled: true,
          refundHoursBeforeMatch: 6,
          ...DEFAULT_CANCELLATION_POLICY,
          updatedBy: 'system',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      if (!userSnap.exists) {
        await userRef.set({
          uid: authUser.uid,
          displayName: displayName || 'Cầu thủ',
          avatarUrl,
          role: isAdmin ? 'ADMIN' : 'PLAYER',
          ownerStatus: isAdmin ? 'approved' : 'none',
          age: Number.isFinite(age) && age >= 12 && age <= 80 ? age : 25,
          preferredPosition,
          skillLevel,
          district,
          matchesPlayed: 0,
          isBanned: false,
          walletBalance: 0,
          isPublic: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else if (isAdmin && userSnap.data()?.role !== 'ADMIN') {
        await userRef.update({
          role: 'ADMIN',
          ownerStatus: 'approved',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      if (!privSnap.exists) {
        await privRef.set({
          uid: authUser.uid,
          email: String(authUser.email || '').slice(0, 160),
          phone,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else if (phone && !privSnap.data()?.phone) {
        await privRef.update({
          phone,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      if (!walletSnap.exists) {
        const legacyBal = userSnap.exists ? Number(userSnap.data()?.walletBalance || 0) : 0;
        await walletRef.set({
          uid: authUser.uid,
          availableBalance: legacyBal,
          pendingBalance: 0,
          totalEarned: 0,
          totalSpent: 0,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const freshUser = (await userRef.get()).data();
      const freshPriv = (await privRef.get()).data();
      const freshWallet = (await walletRef.get()).data();

      res.json({
        ok: true,
        profile: freshUser,
        privateInfo: { email: freshPriv?.email || '', phone: freshPriv?.phone || '' },
        wallet: freshWallet,
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể khởi tạo hồ sơ người dùng.');
    }
  });

  // Upgrade PLAYER account to TEAM_OWNER
  app.post('/api/users/become-team-owner', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const phone = String(req.body?.phone || '').trim().slice(0, 32);
    const area = String(req.body?.area || '').trim().slice(0, 60);

    try {
      const userRef = adminDb.collection('users').doc(authUser.uid);
      const privRef = userRef.collection('private').doc('info');
      const userSnap = await userRef.get();
      if (!userSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy hồ sơ người dùng.' });
        return;
      }
      const uData = userSnap.data() || {};
      if (uData.isBanned) {
        res.status(403).json({ error: 'Tài khoản đang bị khóa, không thể đăng ký chủ đội bóng.' });
        return;
      }

      const nextRole = uData.role === 'ADMIN' ? 'ADMIN' : 'TEAM_OWNER';
      await userRef.update({
        role: nextRole,
        ownerStatus: 'approved',
        ...(area ? { district: area } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (phone) {
        await privRef.set(
          {
            uid: authUser.uid,
            email: String(authUser.email || '').slice(0, 160),
            phone,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      res.json({ ok: true, role: nextRole, ownerStatus: 'approved' });
    } catch (err) {
      handleBackendError(res, err, 'Không thể nâng cấp tài khoản Chủ đội bóng.');
    }
  });

  // Public/Authorized Team Squad Roster (no PII)
  app.get('/api/teams/:teamId/members', async (req, res) => {
    const teamId = String(req.params.teamId || '');
    if (!isValidSafeId(teamId)) {
      res.status(400).json({ error: 'Mã đội bóng không hợp lệ.' });
      return;
    }

    try {
      const teamRef = adminDb.collection('teams').doc(teamId);
      const teamSnap = await teamRef.get();
      if (!teamSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đội bóng.' });
        return;
      }

      const teamData = teamSnap.data() || {};
      if (teamData.isPublic !== true) {
        const token = getBearerToken(req);
        if (!token) {
          res.status(403).json({ error: 'Đội bóng ở chế độ riêng tư.' });
          return;
        }
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          const isAdmin = await isAdminDecodedUser(decoded);
          if (String(teamData.ownerId) !== decoded.uid && !isAdmin) {
            res.status(403).json({ error: 'Bạn không có quyền xem thành viên đội này.' });
            return;
          }
        } catch {
          res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ.' });
          return;
        }
      }

      const membersSnap = await teamRef.collection('members').limit(100).get();
      const members = membersSnap.docs
        .map((d) => {
          const md = d.data() || {};
          return {
            uid: String(md.uid || d.id),
            teamId: String(md.teamId || teamId),
            ownerId: String(md.ownerId || ''),
            name: String(md.name || 'Thành viên'),
            position: String(md.position || 'Tiền vệ'),
            skillLevel: md.skillLevel ? String(md.skillLevel) : 'Phong trào',
            role: (md.role as 'owner' | 'captain' | 'member') || 'member',
            joinedAt: timestampToIso(md.joinedAt),
            joinedAtFormatted: formatViDateTime(md.joinedAt),
          };
        })
        .sort((a, b) => {
          if (a.role === 'owner' && b.role !== 'owner') return -1;
          if (b.role === 'owner' && a.role !== 'owner') return 1;
          return (a.joinedAt || '').localeCompare(b.joinedAt || '');
        });

      res.json({ ok: true, members });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải danh sách thành viên đội bóng.');
    }
  });

  // Paid Team Creation (atomic wallet deduction of teamCreationFee)
  app.post('/api/teams/create', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    if (!isVerifiedDecodedUser(authUser)) {
      res.status(403).json({ error: 'Vui lòng xác minh email trước khi tạo đội bóng.' });
      return;
    }

    const name = String(req.body?.name || '').trim().slice(0, 80);
    const shortCode = String(req.body?.shortCode || '').trim().toUpperCase().slice(0, 6);
    const area = String(req.body?.area || '').trim().slice(0, 80);
    const description = String(req.body?.description || 'Đội bóng phong trào').trim().slice(0, 400);
    const logoUrl = String(req.body?.logoUrl || '').trim().slice(0, 500);
    const contactPhone = String(req.body?.contactPhone || '').trim().slice(0, 32);
    const contactEmail = String(req.body?.contactEmail || authUser.email || '').trim().slice(0, 160);
    const rawJoinFee = Number(req.body?.joinFee ?? 100000);
    const joinFee = Number.isFinite(rawJoinFee) ? Math.round(rawJoinFee) : 100000;

    if (name.length < 2 || shortCode.length < 2 || area.length < 2) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ Tên đội bóng, Mã viết tắt (2-6 ký tự) và Khu vực.' });
      return;
    }
    if (!Number.isInteger(joinFee) || joinFee < 10000 || joinFee > 10000000) {
      res.status(400).json({ error: 'Phí gia nhập đội phải từ 10.000 đ đến 10.000.000 đ.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();
      const creationFee = Math.max(
        0,
        Math.round(Number(settings.teamCreationFee ?? DEFAULT_TEAM_CREATION_FEE))
      );
      const isAdminCaller = await isAdminDecodedUser(authUser);

      const result = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const walletRef = adminDb.collection('wallets').doc(authUser.uid);
        const [uSnap, wSnap] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);

        if (!uSnap.exists) throw new Error('USER_NOT_FOUND');
        const uData = uSnap.data() || {};
        if (uData.isBanned) throw new Error('USER_BANNED');
        if (!isAdminCaller && !['TEAM_OWNER', 'ADMIN'].includes(String(uData.role || ''))) {
          throw new Error('NOT_TEAM_OWNER');
        }

        const avail = wSnap.exists
          ? Number(wSnap.data()?.availableBalance || 0)
          : Number(uData.walletBalance || 0);
        if (avail < creationFee) {
          throw new Error('INSUFFICIENT_BALANCE');
        }

        const nextAvail = avail - creationFee;
        const prevSpent = wSnap.exists ? Number(wSnap.data()?.totalSpent || 0) : 0;
        const ownerName = String(uData.displayName || authUser.name || 'Chủ đội').slice(0, 80);
        const teamId = `team-${Date.now()}`;
        const teamRef = adminDb.collection('teams').doc(teamId);

        if (creationFee > 0) {
          tx.set(
            walletRef,
            {
              uid: authUser.uid,
              availableBalance: nextAvail,
              pendingBalance: wSnap.exists ? Number(wSnap.data()?.pendingBalance || 0) : 0,
              totalEarned: wSnap.exists ? Number(wSnap.data()?.totalEarned || 0) : 0,
              totalSpent: prevSpent + creationFee,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          tx.update(userRef, {
            walletBalance: nextAvail,
            updatedAt: FieldValue.serverTimestamp(),
          });

          const txId = `tx-team-create-${Date.now()}`;
          tx.set(adminDb.collection('wallet_transactions').doc(txId), {
            uid: authUser.uid,
            type: 'team_creation_fee',
            title: `Phí mở đội bóng · ${name}`.slice(0, 140),
            amount: -creationFee,
            status: 'completed',
            orderCode: teamId,
            balanceBefore: avail,
            balanceAfter: nextAvail,
            isSandbox: false,
            createdAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('transactions').doc(txId), {
            uid: authUser.uid,
            ownerId: authUser.uid,
            type: 'team_creation',
            grossAmount: creationFee,
            platformFeeAmount: creationFee,
            netOwnerAmount: 0,
            status: 'completed',
            isSandbox: false,
            description: `Phí thành lập đội bóng (thanh toán 1 lần, không phí duy trì) · ${name}`.slice(0, 200),
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        tx.set(teamRef, {
          name,
          shortCode,
          logoUrl,
          description: description || 'Đội bóng phong trào',
          area,
          ownerId: authUser.uid,
          ownerName,
          stars: 5,
          reviewCount: 0,
          matchesCount: 0,
          joinFee,
          memberCount: 1,
          status: 'active',
          isPublic: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(teamRef.collection('private').doc('contact'), {
          teamId,
          ownerId: authUser.uid,
          contactPhone,
          contactEmail,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(teamRef.collection('members').doc(authUser.uid), {
          uid: authUser.uid,
          teamId,
          ownerId: authUser.uid,
          name: ownerName,
          position: String(uData.preferredPosition || 'Đội trưởng').slice(0, 60),
          skillLevel: String(uData.skillLevel || 'Phong trào').slice(0, 40),
          role: 'owner',
          joinedAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: authUser.uid,
          title: 'Khởi tạo đội bóng thành công',
          message:
            creationFee > 0
              ? `Đội bóng "${name}" đã được mở với phí khởi tạo ${creationFee.toLocaleString('vi-VN')} đ. Phí gia nhập đội: ${joinFee.toLocaleString('vi-VN')} đ.`
              : `Đội bóng "${name}" đã được khởi tạo thành công.`,
          type: 'system',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return { teamId, feePaid: creationFee, balanceAfter: nextAvail, joinFee };
      });

      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_BANNED') {
        res.status(403).json({ error: 'Tài khoản của bạn đang bị khóa, không thể tạo đội bóng.' });
        return;
      }
      if (code === 'NOT_TEAM_OWNER') {
        res.status(403).json({ error: 'Vui lòng nâng cấp tài khoản thành Chủ đội bóng trước khi tạo đội.' });
        return;
      }
      if (code === 'INSUFFICIENT_BALANCE') {
        const settings = await getPlatformSettings();
        res.status(400).json({
          code: 'INSUFFICIENT_BALANCE',
          requiredAmount: settings.teamCreationFee,
          error: `Số dư ví không đủ để thanh toán phí tạo đội (${settings.teamCreationFee.toLocaleString('vi-VN')} đ). Vui lòng nạp thêm tiền vào ví.`,
        });
        return;
      }
      handleBackendError(res, err, 'Không thể khởi tạo đội bóng mới.');
    }
  });

  // Paid Team Membership Join (atomic wallet deduction + owner net credit + platform fee split)
  app.post('/api/teams/:teamId/join', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    if (!isVerifiedDecodedUser(authUser)) {
      res.status(403).json({ error: 'Vui lòng xác minh email trước khi thanh toán gia nhập đội bóng.' });
      return;
    }

    const teamId = String(req.params.teamId || '');
    const requestedPosition = String(req.body?.position || '').trim().slice(0, 60);

    if (!isValidSafeId(teamId)) {
      res.status(400).json({ error: 'Mã đội bóng không hợp lệ.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();
      const feeRate = settings.platformFeePercent;

      const result = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const playerWalletRef = adminDb.collection('wallets').doc(authUser.uid);
        const teamRef = adminDb.collection('teams').doc(teamId);
        const memberRef = teamRef.collection('members').doc(authUser.uid);

        const [uSnap, pWalletSnap, teamSnap, memberSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(playerWalletRef),
          tx.get(teamRef),
          tx.get(memberRef),
        ]);

        if (!uSnap.exists) throw new Error('USER_NOT_FOUND');
        const uData = uSnap.data() || {};
        if (uData.isBanned) throw new Error('USER_BANNED');
        if (!teamSnap.exists) throw new Error('TEAM_NOT_FOUND');

        const tData = teamSnap.data() || {};
        if (tData.isPublic === false) throw new Error('TEAM_PRIVATE');
        if (tData.status === 'cancelled' || tData.status === 'cancel_pending') {
          throw new Error('TEAM_INACTIVE');
        }

        const ownerId = String(tData.ownerId || '');
        if (ownerId === authUser.uid) throw new Error('ALREADY_OWNER');
        if (memberSnap.exists) throw new Error('ALREADY_MEMBER');

        const hasOwner = isValidSafeId(ownerId);
        const ownerWalletRef = hasOwner ? adminDb.collection('wallets').doc(ownerId) : null;
        const ownerUserRef = hasOwner ? adminDb.collection('users').doc(ownerId) : null;
        const [oWalletSnap, oUserSnap] = hasOwner
          ? await Promise.all([tx.get(ownerWalletRef!), tx.get(ownerUserRef!)])
          : [null, null];

        const joinFee = Math.max(10000, Math.round(Number(tData.joinFee || 100000)));
        const platformFeeAmount = Math.round((joinFee * feeRate) / 100);
        const netOwnerAmount = Math.max(0, joinFee - platformFeeAmount);

        const pAvail = pWalletSnap.exists
          ? Number(pWalletSnap.data()?.availableBalance || 0)
          : Number(uData.walletBalance || 0);
        if (pAvail < joinFee) {
          throw new Error(`INSUFFICIENT_BALANCE:${joinFee}`);
        }

        const nextPlayerAvail = pAvail - joinFee;
        const prevPlayerSpent = pWalletSnap.exists ? Number(pWalletSnap.data()?.totalSpent || 0) : 0;

        tx.set(
          playerWalletRef,
          {
            uid: authUser.uid,
            availableBalance: nextPlayerAvail,
            pendingBalance: pWalletSnap.exists ? Number(pWalletSnap.data()?.pendingBalance || 0) : 0,
            totalEarned: pWalletSnap.exists ? Number(pWalletSnap.data()?.totalEarned || 0) : 0,
            totalSpent: prevPlayerSpent + joinFee,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        tx.update(userRef, {
          walletBalance: nextPlayerAvail,
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (hasOwner && ownerWalletRef && ownerUserRef) {
          const oAvail = oWalletSnap?.exists
            ? Number(oWalletSnap.data()?.availableBalance || 0)
            : oUserSnap?.exists
            ? Number(oUserSnap.data()?.walletBalance || 0)
            : 0;
          const oEarned = oWalletSnap?.exists ? Number(oWalletSnap.data()?.totalEarned || 0) : 0;
          const nextOwnerAvail = oAvail + netOwnerAmount;

          tx.set(
            ownerWalletRef,
            {
              uid: ownerId,
              availableBalance: nextOwnerAvail,
              pendingBalance: oWalletSnap?.exists ? Number(oWalletSnap.data()?.pendingBalance || 0) : 0,
              totalEarned: oEarned + netOwnerAmount,
              totalSpent: oWalletSnap?.exists ? Number(oWalletSnap.data()?.totalSpent || 0) : 0,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );

          if (oUserSnap?.exists) {
            tx.update(ownerUserRef, {
              walletBalance: nextOwnerAvail,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (netOwnerAmount > 0) {
            tx.set(adminDb.collection('wallet_transactions').doc(`tx-team-own-${Date.now()}`), {
              uid: ownerId,
              type: 'owner_earning',
              title: `Phí gia nhập đội · ${String(tData.name || '')}`.slice(0, 140),
              amount: netOwnerAmount,
              status: 'completed',
              orderCode: teamId,
              balanceBefore: oAvail,
              balanceAfter: nextOwnerAvail,
              isSandbox: false,
              createdAt: FieldValue.serverTimestamp(),
            });
          }
        }

        const playerName = String(uData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
        const chosenPos =
          requestedPosition || String(uData.preferredPosition || 'Tiền vệ trung tâm (CM)').slice(0, 60);
        const skillLevel = String(uData.skillLevel || 'Phong trào').slice(0, 40);

        tx.set(memberRef, {
          uid: authUser.uid,
          teamId,
          ownerId: ownerId || authUser.uid,
          name: playerName,
          position: chosenPos,
          skillLevel,
          role: 'member',
          joinedAt: FieldValue.serverTimestamp(),
        });

        tx.update(teamRef, {
          memberCount: Math.max(1, Number(tData.memberCount || 1)) + 1,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const txId = `tx-team-join-${Date.now()}`;
        tx.set(adminDb.collection('wallet_transactions').doc(txId), {
          uid: authUser.uid,
          type: 'team_join_fee',
          title: `Gia nhập đội · ${String(tData.name || '')}`.slice(0, 140),
          amount: -joinFee,
          status: 'completed',
          orderCode: teamId,
          balanceBefore: pAvail,
          balanceAfter: nextPlayerAvail,
          isSandbox: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('transactions').doc(txId), {
          uid: authUser.uid,
          ownerId: ownerId || authUser.uid,
          type: 'team_join',
          grossAmount: joinFee,
          platformFeeAmount,
          netOwnerAmount,
          status: 'completed',
          isSandbox: false,
          description: `${playerName} gia nhập đội ${String(tData.name || '')}`.slice(0, 200),
          createdAt: FieldValue.serverTimestamp(),
        });

        if (hasOwner) {
          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: ownerId,
            title: 'Có thành viên mới gia nhập đội bóng',
            message: `${playerName} (${chosenPos}) đã thanh toán ${joinFee.toLocaleString('vi-VN')} đ để gia nhập ${String(tData.name || '')}. Thực nhận: ${netOwnerAmount.toLocaleString('vi-VN')} đ.`,
            type: 'payment_confirmed',
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: authUser.uid,
          title: 'Gia nhập đội bóng thành công',
          message: `Bạn đã trở thành thành viên chính thức của ${String(tData.name || '')} (phí ${joinFee.toLocaleString('vi-VN')} đ).`,
          type: 'payment_confirmed',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          teamId,
          teamName: String(tData.name || ''),
          feePaid: joinFee,
          platformFeeAmount,
          netOwnerAmount,
          balanceAfter: nextPlayerAvail,
        };
      });

      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_BANNED') {
        res.status(403).json({ error: 'Tài khoản của bạn đang bị khóa, không thể tham gia đội bóng.' });
        return;
      }
      if (code === 'TEAM_NOT_FOUND' || code === 'TEAM_PRIVATE') {
        res.status(404).json({ error: 'Không tìm thấy đội bóng hoặc đội đang đóng tuyển thành viên.' });
        return;
      }
      if (code === 'TEAM_INACTIVE') {
        res.status(400).json({ error: 'Đội bóng đang chờ hủy hoặc đã ngừng hoạt động, không thể gia nhập.' });
        return;
      }
      if (code === 'ALREADY_OWNER') {
        res.status(400).json({ error: 'Bạn là Chủ đội bóng này rồi.' });
        return;
      }
      if (code === 'ALREADY_MEMBER') {
        res.status(400).json({ error: 'Bạn đã là thành viên chính thức của đội bóng này.' });
        return;
      }
      if (code.startsWith('INSUFFICIENT_BALANCE:')) {
        const requiredAmount = Number(code.split(':')[1] || 100000);
        res.status(400).json({
          code: 'INSUFFICIENT_BALANCE',
          requiredAmount,
          error: `Số dư ví không đủ để thanh toán phí gia nhập đội (${requiredAmount.toLocaleString('vi-VN')} đ). Vui lòng nạp thêm tiền vào ví.`,
        });
        return;
      }
      handleBackendError(res, err, 'Không thể thanh toán gia nhập đội bóng.');
    }
  });

  // Team Owner requests team dissolution (requires reason + admin approval, NO refund)
  app.post('/api/teams/:teamId/cancel-request', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    if (!isVerifiedDecodedUser(authUser)) {
      res.status(403).json({ error: 'Vui lòng xác minh email trước khi gửi yêu cầu hủy đội bóng.' });
      return;
    }

    const teamId = String(req.params.teamId || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 400);
    const acknowledgeNoRefund = Boolean(req.body?.acknowledgeNoRefund);

    if (!isValidSafeId(teamId)) {
      res.status(400).json({ error: 'Mã đội bóng không hợp lệ.' });
      return;
    }
    if (reason.length < 5) {
      res.status(400).json({ error: 'Vui lòng nhập lý do hủy đội bóng (tối thiểu 5 ký tự).' });
      return;
    }
    if (!acknowledgeNoRefund) {
      res.status(400).json({
        error: 'Vui lòng xác nhận hiểu rõ chính sách hủy đội bóng sẽ KHÔNG hoàn tiền.',
      });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const teamRef = adminDb.collection('teams').doc(teamId);
        const activeMatchesQuery = adminDb
          .collection('matches')
          .where('teamId', '==', teamId)
          .where('status', 'in', ['open', 'full']);
        const pendingReqsQuery = adminDb
          .collection('team_cancellation_requests')
          .where('teamId', '==', teamId)
          .where('status', '==', 'pending');

        const [teamSnap, activeMatchesSnap, pendingReqsSnap] = await Promise.all([
          tx.get(teamRef),
          tx.get(activeMatchesQuery),
          tx.get(pendingReqsQuery),
        ]);

        if (!teamSnap.exists) throw new Error('TEAM_NOT_FOUND');
        const tData = teamSnap.data() || {};
        if (String(tData.ownerId || '') !== authUser.uid) throw new Error('FORBIDDEN');
        if (tData.status === 'cancelled') throw new Error('TEAM_ALREADY_CANCELLED');
        if (tData.status === 'cancel_pending' || !pendingReqsSnap.empty) {
          throw new Error('CANCEL_ALREADY_PENDING');
        }
        if (!activeMatchesSnap.empty) {
          throw new Error('OPEN_MATCHES_EXIST');
        }

        const requestId = `tcr-${Date.now()}`;
        const teamName = String(tData.name || 'Đội bóng').slice(0, 80);
        const shortCode = String(tData.shortCode || 'FC').slice(0, 6);
        const ownerName = String(tData.ownerName || authUser.name || 'Chủ đội').slice(0, 80);

        tx.set(adminDb.collection('team_cancellation_requests').doc(requestId), {
          teamId,
          teamName,
          shortCode,
          ownerId: authUser.uid,
          ownerName,
          reason,
          noRefundAcknowledged: true,
          status: 'pending',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.update(teamRef, {
          status: 'cancel_pending',
          cancelReason: reason,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: authUser.uid,
          title: 'Đã gửi yêu cầu hủy đội bóng',
          message: `Yêu cầu hủy đội "${teamName}" đã được ghi nhận và đang chờ Quản trị viên xét duyệt (không hoàn tiền theo quy định).`,
          type: 'system',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return { requestId, teamId, status: 'pending' as const };
      });

      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'TEAM_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy đội bóng.' });
        return;
      }
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ sở hữu đội bóng mới được gửi yêu cầu hủy đội.' });
        return;
      }
      if (code === 'TEAM_ALREADY_CANCELLED') {
        res.status(400).json({ error: 'Đội bóng này đã bị hủy trước đó.' });
        return;
      }
      if (code === 'CANCEL_ALREADY_PENDING') {
        res.status(400).json({ error: 'Đội bóng đang có yêu cầu hủy chờ Quản trị viên duyệt.' });
        return;
      }
      if (code === 'OPEN_MATCHES_EXIST') {
        res.status(400).json({
          error:
            'Đội bóng vẫn còn trận đấu đang mở hoặc đã đủ người. Vui lòng hoàn thành hoặc hủy các trận đó trước khi hủy đội.',
        });
        return;
      }
      handleBackendError(res, err, 'Không thể gửi yêu cầu hủy đội bóng.');
    }
  });

  // Player joins a match and automatically pays from internal wallet atomically
  app.post('/api/matches/:matchId/apply', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    const note = String(req.body?.note || '').trim().slice(0, 240);

    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();
      const feeRate = settings.platformFeePercent;

      const result = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const playerWalletRef = adminDb.collection('wallets').doc(authUser.uid);
        const playerRewardWalletRef = adminDb.collection('user_reward_wallets').doc(authUser.uid);
        const matchRef = adminDb.collection('matches').doc(matchId);
        // Single-field query avoids composite index requirement and returns both current user apps & withdrawn replacement queue
        const matchAppsQuery = adminDb
          .collection('match_applications')
          .where('matchId', '==', matchId);

        const [userSnap, pWalletSnap, pRewardSnap, matchSnap, matchAppsSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(playerWalletRef),
          tx.get(playerRewardWalletRef),
          tx.get(matchRef),
          tx.get(matchAppsQuery),
        ]);

        if (!userSnap.exists) throw new Error('USER_NOT_FOUND');
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const uData = userSnap.data() || {};
        if (uData.isBanned) throw new Error('USER_BANNED');

        const mData = matchSnap.data() || {};
        const ownerId = String(mData.ownerId || '');
        if (ownerId === authUser.uid) throw new Error('OWNER_CANNOT_JOIN');
        if (mData.status !== 'open') throw new Error('MATCH_NOT_OPEN');

        const slotsNeeded = Number(mData.slotsNeeded || 0);
        const slotsFilled = Number(mData.slotsFilled || 0);
        if (slotsFilled >= slotsNeeded) {
          throw new Error('MATCH_FULL');
        }

        const hasActiveApp = matchAppsSnap.docs.some((d) => {
          const data = d.data() || {};
          if (String(data.playerUid || '') !== authUser.uid) return false;
          const s = String(data.status || '');
          return s === 'pending' || s === 'approved' || s === 'paid';
        });
        if (hasActiveApp) throw new Error('ALREADY_APPLIED');

        // Identify earliest withdrawn player waiting for replacement (FIFO) to atomically replace
        const ticketPrice = Math.max(0, Math.round(Number(mData.pricePerPlayer || 0)));
        const replacementCandidates = matchAppsSnap.docs
          .filter((d) => {
            const data = d.data() || {};
            return (
              data.status === 'withdrawn' &&
              data.replacementStatus === 'waiting_replacement' &&
              !data.replacedByApplicationId &&
              String(data.playerUid || '') !== authUser.uid &&
              isValidSafeId(String(data.playerUid || ''))
            );
          })
          .sort((a, b) => docTimestampMs(a.data()?.withdrawnAt) - docTimestampMs(b.data()?.withdrawnAt));

        const replacementCandidate = ticketPrice > 0 ? replacementCandidates[0] || null : null;
        const oldPlayerUid = replacementCandidate
          ? String(replacementCandidate.data()?.playerUid || '')
          : '';
        const replaceTxId = replacementCandidate
          ? `tx-replace-refund-${replacementCandidate.id}`.slice(0, 128)
          : '';

        // Perform all remaining reads (owner wallet, optional internal-match membership, and replacement player wallet/user/idempotency tx) strictly BEFORE writes
        const hasOwner = isValidSafeId(ownerId);
        const ownerWalletRef = hasOwner ? adminDb.collection('wallets').doc(ownerId) : null;
        const ownerWalletSnapPromise = ownerWalletRef ? tx.get(ownerWalletRef) : Promise.resolve(null);

        const oldPlayerWalletRef =
          replacementCandidate && isValidSafeId(oldPlayerUid)
            ? adminDb.collection('wallets').doc(oldPlayerUid)
            : null;
        const oldPlayerUserRef =
          replacementCandidate && isValidSafeId(oldPlayerUid)
            ? adminDb.collection('users').doc(oldPlayerUid)
            : null;
        const replaceTxRef =
          replacementCandidate && replaceTxId
            ? adminDb.collection('wallet_transactions').doc(replaceTxId)
            : null;

        let memberReads: Promise<FirebaseFirestore.DocumentSnapshot>[] = [];
        let isTeamMember = true;
        if (mData.allowGuestPlayers === false) {
          const hostTeamId = String(mData.teamId || '');
          const oppTeamId = String(mData.opponentTeamId || '');
          isTeamMember = String(mData.opponentOwnerId || '') === authUser.uid;
          if (!isTeamMember) {
            if (isValidSafeId(hostTeamId)) {
              memberReads.push(
                tx.get(
                  adminDb
                    .collection('teams')
                    .doc(hostTeamId)
                    .collection('members')
                    .doc(authUser.uid)
                )
              );
            }
            if (isValidSafeId(oppTeamId)) {
              memberReads.push(
                tx.get(
                  adminDb
                    .collection('teams')
                    .doc(oppTeamId)
                    .collection('members')
                    .doc(authUser.uid)
                )
              );
            }
          }
        }

        const [
          oWalletSnap,
          oldWalletSnap,
          oldUserSnap,
          replaceTxSnap,
          ...memberSnaps
        ] = await Promise.all([
          ownerWalletSnapPromise,
          oldPlayerWalletRef ? tx.get(oldPlayerWalletRef) : Promise.resolve(null),
          oldPlayerUserRef ? tx.get(oldPlayerUserRef) : Promise.resolve(null),
          replaceTxRef ? tx.get(replaceTxRef) : Promise.resolve(null),
          ...memberReads,
        ]);

        if (mData.allowGuestPlayers === false && !isTeamMember) {
          isTeamMember = memberSnaps.some((s) => s.exists);
          if (!isTeamMember) {
            throw new Error('INTERNAL_MATCH_ONLY');
          }
        }

        // Hold 100% of player ticket in escrow; website 5% profit fee is calculated ONLY AFTER match completion
        const platformFeeAmount = 0;
        const ownerShareAmount = ticketPrice;

        const avail = pWalletSnap.exists
          ? Number(pWalletSnap.data()?.availableBalance || 0)
          : Number(uData.walletBalance || 0);

        const availableRewardVnd = pRewardSnap.exists
          ? Math.max(0, Math.round(Number(pRewardSnap.data()?.availableVnd || 0)))
          : 0;
        const { rewardUsedVnd, mainWalletUsedVnd } = parseRewardPaymentSplit({
          ticketPrice,
          paymentSourceRaw: req.body?.paymentSource,
          rewardAmountToUseRaw: req.body?.rewardAmountToUse,
          availableRewardVnd,
        });

        if (mainWalletUsedVnd > 0 && avail < mainWalletUsedVnd) {
          throw new Error(`INSUFFICIENT_BALANCE:${mainWalletUsedVnd}:${avail}`);
        }

        const nextPlayerBal = avail - mainWalletUsedVnd;
        const nextRewardVnd = availableRewardVnd - rewardUsedVnd;
        if (nextPlayerBal < 0) {
          throw new Error(`INSUFFICIENT_BALANCE:${mainWalletUsedVnd}:${avail}`);
        }
        if (nextRewardVnd < 0) {
          throw new Error(`INSUFFICIENT_REWARD_BALANCE:${rewardUsedVnd}:${availableRewardVnd}`);
        }
        const prevSpent = pWalletSnap.exists ? Number(pWalletSnap.data()?.totalSpent || 0) : 0;
        const prevRewardTotalEarnedVnd = pRewardSnap.exists
          ? Math.max(0, Math.round(Number(pRewardSnap.data()?.totalEarnedVnd || 0)))
          : 0;
        const prevRewardTotalSpentVnd = pRewardSnap.exists
          ? Math.max(0, Math.round(Number(pRewardSnap.data()?.totalSpentVnd || 0)))
          : 0;
        const prevRewardMatchesCount = pRewardSnap.exists
          ? Math.max(0, Math.round(Number(pRewardSnap.data()?.completedMatchesCount || 0)))
          : 0;
        const nextFilled = slotsFilled + 1;
        const nextMatchStatus = nextFilled >= slotsNeeded ? 'full' : 'open';

        const uniqueSuffix = `${Date.now()}-${authUser.uid.slice(0, 8)}`;
        const appId = `app-${matchId}-${uniqueSuffix}`.slice(0, 128);
        const payId = `pay-${uniqueSuffix}`.slice(0, 128);
        const txId = `tx-${uniqueSuffix}`.slice(0, 128);
        const rewardTxId = `rtx-spend-${uniqueSuffix}`.slice(0, 128);
        const appRef = adminDb.collection('match_applications').doc(appId);

        const matchTitle = String(mData.title || '');
        const playerName = String(uData.displayName || authUser.name || 'Cầu thủ');
        const playerPosition = String(uData.preferredPosition || 'Tiền vệ');

        // Calculate atomic replacement top-up refund (if an eligible withdrawn slot is waiting & not already refunded)
        let ownerPendingReductionForReplacement = 0;
        let replacedSummary: {
          oldAppId: string;
          oldPlayerUid: string;
          oldPlayerName: string;
          extraRefund: number;
          totalRefunded: number;
        } | null = null;

        if (
          replacementCandidate &&
          oldPlayerWalletRef &&
          replaceTxRef &&
          (!replaceTxSnap || !replaceTxSnap.exists)
        ) {
          const cData = replacementCandidate.data() || {};
          const oldTicketPrice = Math.max(
            0,
            Math.round(Number(cData.totalPayable || cData.ticketPrice || 0))
          );
          const oldFeeRate = Number(cData.platformFeeRate ?? feeRate);
          const prevRefundAmount = Math.max(0, Math.round(Number(cData.refundAmount || 0)));
          const prevOwnerRetainedFee = Math.max(
            0,
            Math.round(Number(cData.ownerRetainedFeeAmount || 0))
          );
          const targetReplacementRefund = Math.round(
            (oldTicketPrice * settings.replacementRefundPercent) / 100
          );
          const extraReplacementRefund = Math.max(0, targetReplacementRefund - prevRefundAmount);
          const finalRefundAmount = prevRefundAmount + extraReplacementRefund;
          const newCancellationFee = Math.max(0, oldTicketPrice - finalRefundAmount);
          const newRetainedPlatformFee = 0;
          const newOwnerRetainedFee = newCancellationFee;
          ownerPendingReductionForReplacement = Math.max(
            0,
            prevOwnerRetainedFee - newOwnerRetainedFee
          );

          const oldAvailBefore = oldWalletSnap?.exists
            ? Number(oldWalletSnap.data()?.availableBalance || 0)
            : Number(oldUserSnap?.data()?.walletBalance || 0);
          const oldAvailAfter = oldAvailBefore + extraReplacementRefund;

          if (extraReplacementRefund > 0) {
            tx.set(
              oldPlayerWalletRef,
              {
                uid: oldPlayerUid,
                availableBalance: oldAvailAfter,
                pendingBalance: oldWalletSnap?.exists
                  ? Number(oldWalletSnap.data()?.pendingBalance || 0)
                  : 0,
                totalEarned: oldWalletSnap?.exists ? Number(oldWalletSnap.data()?.totalEarned || 0) : 0,
                totalSpent: oldWalletSnap?.exists ? Number(oldWalletSnap.data()?.totalSpent || 0) : 0,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
            if (oldUserSnap?.exists && oldPlayerUserRef) {
              tx.update(oldPlayerUserRef, {
                walletBalance: oldAvailAfter,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }

          // Always write deterministic replacement tx doc to enforce strict idempotency
          tx.set(replaceTxRef, {
            uid: oldPlayerUid,
            type: 'replacement_refund',
            title: `Hoàn tiền bổ sung do có người thay thế · ${matchTitle}`.slice(0, 140),
            amount: extraReplacementRefund,
            status: 'refunded',
            matchId,
            balanceBefore: oldAvailBefore,
            balanceAfter: oldAvailAfter,
            isSandbox: false,
            createdAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('transactions').doc(replaceTxId), {
            uid: oldPlayerUid,
            ownerId,
            matchId,
            applicationId: replacementCandidate.id,
            type: 'replacement_refund',
            grossAmount: extraReplacementRefund,
            platformFeeAmount: newRetainedPlatformFee,
            netOwnerAmount: newOwnerRetainedFee,
            status: 'completed',
            isSandbox: false,
            description: `Hoàn bổ sung (${settings.replacementRefundPercent}% chính sách thay thế) khi ${playerName} thay thế vị trí · ${matchTitle}`.slice(
              0,
              200
            ),
            createdAt: FieldValue.serverTimestamp(),
          });

          tx.update(replacementCandidate.ref, {
            replacementStatus: 'replaced',
            refundStatus: 'replaced_refunded',
            refundAmount: finalRefundAmount,
            replacementRefundAmount: extraReplacementRefund,
            cancellationFeeAmount: newCancellationFee,
            ownerRetainedFeeAmount: newOwnerRetainedFee,
            paymentStatus: newCancellationFee === 0 ? 'refunded' : 'partially_refunded',
            replacedByApplicationId: appId,
            replacedByPlayerUid: authUser.uid,
            replacedByPlayerName: playerName,
            replacedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: oldPlayerUid,
            title: 'Đã có người thay thế & hoàn tiền bổ sung',
            message:
              extraReplacementRefund > 0
                ? `${playerName} đã đăng ký và thanh toán thay thế vị trí của bạn ở trận "${matchTitle}". Hệ thống đã hoàn bổ sung ${extraReplacementRefund.toLocaleString('vi-VN')} đ (tổng đã hoàn ${finalRefundAmount.toLocaleString('vi-VN')} đ).`
                : `${playerName} đã đăng ký thay thế vị trí của bạn ở trận "${matchTitle}".`,
            type: 'payment_confirmed',
            matchId,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          replacedSummary = {
            oldAppId: replacementCandidate.id,
            oldPlayerUid,
            oldPlayerName: String(cData.playerName || 'Cầu thủ trước'),
            extraRefund: extraReplacementRefund,
            totalRefunded: finalRefundAmount,
          };
        }

        // 1. Deduct from player main wallet and/or Football Reward wallet atomically
        if (ticketPrice > 0) {
          if (mainWalletUsedVnd > 0) {
            tx.set(
              playerWalletRef,
              {
                uid: authUser.uid,
                availableBalance: nextPlayerBal,
                pendingBalance: pWalletSnap.exists ? Number(pWalletSnap.data()?.pendingBalance || 0) : 0,
                totalEarned: pWalletSnap.exists ? Number(pWalletSnap.data()?.totalEarned || 0) : 0,
                totalSpent: prevSpent + mainWalletUsedVnd,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );

            tx.update(userRef, {
              walletBalance: nextPlayerBal,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (rewardUsedVnd > 0) {
            const rewardPointsUsed = vndToRewardPoints(rewardUsedVnd);
            const rewardPointsBefore = vndToRewardPoints(availableRewardVnd);
            const rewardPointsAfter = vndToRewardPoints(nextRewardVnd);

            tx.set(
              playerRewardWalletRef,
              {
                uid: authUser.uid,
                displayName: playerName,
                avatarUrl: String(uData.avatarUrl || authUser.picture || ''),
                preferredPosition: playerPosition,
                district: String(uData.district || ''),
                availableVnd: nextRewardVnd,
                availablePoints: rewardPointsAfter,
                totalEarnedVnd: prevRewardTotalEarnedVnd,
                totalPointsEarned: vndToRewardPoints(prevRewardTotalEarnedVnd),
                totalSpentVnd: prevRewardTotalSpentVnd + rewardUsedVnd,
                completedMatchesCount: prevRewardMatchesCount,
                isPublic: true,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );

            tx.set(adminDb.collection('reward_transactions').doc(rewardTxId), {
              uid: authUser.uid,
              displayName: playerName,
              type: 'match_spend',
              pointsDelta: -rewardPointsUsed,
              vndDelta: -rewardUsedVnd,
              balancePointsBefore: rewardPointsBefore,
              balancePointsAfter: rewardPointsAfter,
              balanceVndBefore: availableRewardVnd,
              balanceVndAfter: nextRewardVnd,
              matchId,
              matchTitle: matchTitle.slice(0, 140),
              applicationId: appId,
              reason: `Sử dụng tiền thưởng thanh toán phí trận · ${matchTitle}`.slice(0, 220),
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          // 2. Credit host owner pendingBalance (escrow: settled only on match completion, adjusted if replacement refunded previous owner fee)
          if (hasOwner && ownerWalletRef && (ownerShareAmount > 0 || ownerPendingReductionForReplacement > 0)) {
            const oPending = oWalletSnap?.exists ? Number(oWalletSnap.data()?.pendingBalance || 0) : 0;
            const nextOwnerPending = Math.max(
              0,
              oPending + ownerShareAmount - ownerPendingReductionForReplacement
            );
            tx.set(
              ownerWalletRef,
              {
                uid: ownerId,
                availableBalance: oWalletSnap?.exists
                  ? Number(oWalletSnap.data()?.availableBalance || 0)
                  : 0,
                pendingBalance: nextOwnerPending,
                totalEarned: oWalletSnap?.exists ? Number(oWalletSnap.data()?.totalEarned || 0) : 0,
                totalSpent: oWalletSnap?.exists ? Number(oWalletSnap.data()?.totalSpent || 0) : 0,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          }
        }

        // 3. Reserve slot immediately on match (auto-close urgent24h once roster is full)
        const matchUpdatePayload: Record<string, unknown> = {
          slotsFilled: nextFilled,
          status: nextMatchStatus,
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (nextMatchStatus === 'full') {
          matchUpdatePayload.urgent24h = false;
        }
        tx.update(matchRef, matchUpdatePayload);

        // 4. Create confirmed & paid match application (linked to replaced application if applicable)
        const appDoc: Record<string, unknown> = {
          matchId,
          matchTitle,
          teamId: String(mData.teamId || ''),
          teamName: String(mData.teamName || ''),
          ownerId,
          playerUid: authUser.uid,
          playerName,
          playerAvatarUrl: String(uData.avatarUrl || authUser.picture || ''),
          playerAge: Number(uData.age || 25),
          playerPosition,
          playerSkillLevel: String(uData.skillLevel || 'Phong trào'),
          playerMatchesPlayed: Number(uData.matchesPlayed || 0),
          note,
          status: 'paid',
          paymentStatus: 'paid',
          ticketPrice,
          platformFeeRate: feeRate,
          platformFeeAmount,
          totalPayable: ticketPrice,
          ownerShareAmount,
          rewardUsedVnd,
          mainWalletUsedVnd,
          refundStatus: 'none',
          replacementStatus: 'none',
          appliedAt: FieldValue.serverTimestamp(),
          reviewedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (replacedSummary) {
          appDoc.replacesApplicationId = replacedSummary.oldAppId;
          appDoc.replacedPlayerName = replacedSummary.oldPlayerName;
        }

        tx.set(appRef, appDoc);

        // 5. Write payment & transaction ledgers
        if (ticketPrice > 0) {
          tx.set(adminDb.collection('payments').doc(payId), {
            uid: authUser.uid,
            applicationId: appId,
            matchId,
            teamId: String(mData.teamId || ''),
            ownerId,
            gateway: 'wallet',
            isSandbox: false,
            grossAmount: ticketPrice,
            platformFeeRate: feeRate,
            platformFeeAmount,
            netOwnerAmount: ownerShareAmount,
            status: 'paid',
            createdAt: FieldValue.serverTimestamp(),
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('transactions').doc(txId), {
            uid: authUser.uid,
            ownerId,
            matchId,
            applicationId: appId,
            paymentId: payId,
            type: 'match_payment',
            grossAmount: ticketPrice,
            platformFeeAmount,
            netOwnerAmount: ownerShareAmount,
            status: 'completed',
            isSandbox: false,
            description: replacedSummary
              ? `Thanh toán thay thế chỗ cho ${replacedSummary.oldPlayerName} · ${matchTitle}`.slice(
                  0,
                  200
                )
              : `Thanh toán giữ chỗ trận (tạm giữ chờ đối soát): ${matchTitle}`.slice(0, 200),
            createdAt: FieldValue.serverTimestamp(),
          });

          if (mainWalletUsedVnd > 0) {
            tx.set(adminDb.collection('wallet_transactions').doc(txId), {
              uid: authUser.uid,
              type: 'match_fee',
              title:
                rewardUsedVnd > 0
                  ? `Tham gia trận (đã trừ ${rewardUsedVnd.toLocaleString('vi-VN')} đ thưởng) · ${matchTitle}`.slice(
                      0,
                      140
                    )
                  : `Tham gia & thanh toán trận · ${matchTitle}`.slice(0, 140),
              amount: -mainWalletUsedVnd,
              status: 'completed',
              matchId,
              balanceBefore: avail,
              balanceAfter: nextPlayerBal,
              isSandbox: false,
              createdAt: FieldValue.serverTimestamp(),
            });
          }
        }

        // 6. Notify both host owner and player
        if (hasOwner) {
          const isUrgentMatch = Boolean(mData.urgent24h);
          const urgentPrefix = isUrgentMatch ? '[GẤP 24H] ' : '';
          const rosterSuffix =
            nextMatchStatus === 'full'
              ? ` Trận đã ĐỦ ${nextFilled}/${slotsNeeded} người và tự động đóng đăng ký!`
              : ` Hiện có ${nextFilled}/${slotsNeeded} người (còn thiếu ${Math.max(0, slotsNeeded - nextFilled)} chỗ).`;
          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: ownerId,
            title: replacedSummary
              ? `${urgentPrefix}Có cầu thủ đăng ký thay thế chỗ trống`
              : `${urgentPrefix}Có cầu thủ mới tham gia & đã thanh toán`,
            message: replacedSummary
              ? `${playerName} (${playerPosition}) đã thanh toán ${ticketPrice.toLocaleString('vi-VN')} đ để thay thế vị trí của ${replacedSummary.oldPlayerName} tại trận "${matchTitle}".${rosterSuffix}`
              : ticketPrice > 0
                ? `${playerName} (${playerPosition}) đã tham gia trận "${matchTitle}" và thanh toán ${ticketPrice.toLocaleString('vi-VN')} đ (tiền tạm giữ chờ đối soát).${rosterSuffix}`
                : `${playerName} (${playerPosition}) vừa tham gia trận "${matchTitle}".${rosterSuffix}`,
            type: 'payment_confirmed',
            matchId,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        const paymentBreakdownMsg =
          rewardUsedVnd > 0 && mainWalletUsedVnd > 0
            ? `Ví thưởng trừ ${rewardUsedVnd.toLocaleString('vi-VN')} đ + Ví chính trừ ${mainWalletUsedVnd.toLocaleString('vi-VN')} đ (số dư ví chính còn: ${nextPlayerBal.toLocaleString('vi-VN')} đ).`
            : rewardUsedVnd > 0
              ? `Thanh toán 100% bằng Ví thưởng (${rewardUsedVnd.toLocaleString('vi-VN')} đ; ví thưởng còn ${nextRewardVnd.toLocaleString('vi-VN')} đ).`
              : `Ví chính đã trừ ${mainWalletUsedVnd.toLocaleString('vi-VN')} đ (tạm giữ chờ đối soát; số dư còn lại: ${nextPlayerBal.toLocaleString('vi-VN')} đ).`;

        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: authUser.uid,
          title: 'Tham gia trận & thanh toán thành công',
          message:
            ticketPrice > 0
              ? `Bạn đã giữ chỗ thành công trận "${matchTitle}". ${paymentBreakdownMsg}`
              : `Bạn đã tham gia và giữ chỗ thành công trận "${matchTitle}".`,
          type: 'payment_confirmed',
          matchId,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          id: appId,
          status: 'paid',
          paymentStatus: 'paid',
          chargedAmount: ticketPrice,
          rewardUsedVnd,
          mainWalletUsedVnd,
          balanceAfter: nextPlayerBal,
          rewardBalanceAfterVnd: nextRewardVnd,
          rewardBalanceAfterPoints: vndToRewardPoints(nextRewardVnd),
          slotsFilled: nextFilled,
          slotsNeeded,
          replacedPlayerName: replacedSummary?.oldPlayerName || null,
        };
      });

      res.status(201).json({ ok: true, applicationId: result.id, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_BANNED') {
        res.status(403).json({ error: 'Tài khoản của bạn đang bị khóa, không thể tham gia trận.' });
        return;
      }
      if (code === 'OWNER_CANNOT_JOIN') {
        res.status(400).json({ error: 'Bạn là chủ đội bóng tổ chức trận đấu này.' });
        return;
      }
      if (code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (code === 'MATCH_NOT_OPEN' || code === 'MATCH_FULL') {
        res.status(400).json({ error: 'Trận đấu đã đủ người hoặc không còn nhận thêm cầu thủ.' });
        return;
      }
      if (code === 'ALREADY_APPLIED') {
        res.status(400).json({ error: 'Bạn đã tham gia trận đấu này rồi.' });
        return;
      }
      if (code === 'INTERNAL_MATCH_ONLY') {
        res.status(403).json({
          error:
            'Trận đấu đang ở chế độ đá nội bộ — chỉ thành viên trong đội mới được tham gia. Hãy chờ chủ đội mở chế độ khách vãn lai.',
        });
        return;
      }
      if (code === 'INVALID_REWARD_AMOUNT') {
        res.status(400).json({ error: 'Số tiền thưởng sử dụng không hợp lệ.' });
        return;
      }
      if (code.startsWith('INSUFFICIENT_REWARD_BALANCE:')) {
        const parts = code.split(':');
        const requiredAmount = Number(parts[1] || 0);
        const availableReward = Number(parts[2] || 0);
        res.status(400).json({
          code: 'INSUFFICIENT_REWARD_BALANCE',
          requiredAmount,
          availableReward,
          error: `Số dư Ví thưởng không đủ (hiện có ${availableReward.toLocaleString('vi-VN')} đ, cần ${requiredAmount.toLocaleString('vi-VN')} đ). Hãy chọn Kết hợp Ví thưởng + Ví chính hoặc Ví chính.`,
        });
        return;
      }
      if (code.startsWith('INSUFFICIENT_BALANCE:')) {
        const parts = code.split(':');
        const requiredAmount = Number(parts[1] || 0);
        const availableBalance = Number(parts[2] || 0);
        res.status(400).json({
          code: 'INSUFFICIENT_BALANCE',
          requiredAmount,
          availableBalance,
          error: `Số dư ví chính không đủ (hiện có ${availableBalance.toLocaleString('vi-VN')} đ, cần ${requiredAmount.toLocaleString('vi-VN')} đ). Vui lòng nạp thêm tiền vào ví để tham gia trận.`,
        });
        return;
      }
      handleBackendError(res, err, 'Không thể tham gia trận và tự động thanh toán.');
    }
  });

  // Authoritative server-time dynamic cancellation quote for a player's paid match application
  app.get('/api/applications/:appId/withdraw-quote', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const appId = String(req.params.appId || '');
    if (!isValidSafeId(appId)) {
      res.status(400).json({ error: 'Mã đăng ký trận đấu không hợp lệ.' });
      return;
    }

    try {
      const [appSnap, settings, isAdmin] = await Promise.all([
        adminDb.collection('match_applications').doc(appId).get(),
        getPlatformSettings(),
        isAdminDecodedUser(authUser),
      ]);

      if (!appSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đơn đăng ký trận đấu.' });
        return;
      }

      const appData = appSnap.data() || {};
      if (String(appData.playerUid || '') !== authUser.uid && !isAdmin) {
        res.status(403).json({ error: 'Bạn không có quyền xem thông tin rút trận này.' });
        return;
      }

      const matchId = String(appData.matchId || '');
      const matchSnap = isValidSafeId(matchId)
        ? await adminDb.collection('matches').doc(matchId).get()
        : null;
      if (!matchSnap || !matchSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy trận đấu liên quan.' });
        return;
      }

      const mData = matchSnap.data() || {};
      const paidAmount = Math.max(
        0,
        Math.round(Number(appData.totalPayable || appData.ticketPrice || 0))
      );

      const quote = evaluateDynamicCancellation({
        applicationId: appId,
        matchId,
        matchTitle: String(mData.title || appData.matchTitle || ''),
        matchDate: String(mData.matchDate || ''),
        startTime: String(mData.startTime || ''),
        matchStatus: String(mData.status || ''),
        paidAmount,
        nowMs: Date.now(),
        policy: {
          refundTier72hPercent: settings.refundTier72hPercent,
          refundTier48hPercent: settings.refundTier48hPercent,
          refundTier24hPercent: settings.refundTier24hPercent,
          refundTier12hPercent: settings.refundTier12hPercent,
          refundTierUnder12hPercent: settings.refundTierUnder12hPercent,
          replacementRefundPercent: settings.replacementRefundPercent,
        },
      });

      if (appData.status !== 'paid' || appData.paymentStatus !== 'paid') {
        quote.canWithdraw = false;
        quote.blockedReason =
          appData.status === 'withdrawn'
            ? 'Bạn đã rút khỏi trận đấu này trước đó.'
            : 'Chỉ đơn đã xác nhận thanh toán mới có thể yêu cầu rút và hoàn tiền.';
      }

      res.json({ ok: true, quote });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tính toán mức hoàn tiền từ máy chủ.');
    }
  });

  // Player self-withdrawal with server-time dynamic cancellation fee & automatic slot reopening
  app.post('/api/applications/:appId/withdraw', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const appId = String(req.params.appId || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 240);

    if (!isValidSafeId(appId)) {
      res.status(400).json({ error: 'Mã đăng ký trận đấu không hợp lệ.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();

      const result = await adminDb.runTransaction(async (tx) => {
        // Phase 1: ALL READS BEFORE WRITES
        const appRef = adminDb.collection('match_applications').doc(appId);
        const idempotencyTxId = `tx-withdraw-refund-${appId}`.slice(0, 128);
        const idempotencyTxRef = adminDb.collection('wallet_transactions').doc(idempotencyTxId);

        const [appSnap, existingTxSnap] = await Promise.all([
          tx.get(appRef),
          tx.get(idempotencyTxRef),
        ]);

        if (!appSnap.exists) throw new Error('APP_NOT_FOUND');
        const appData = appSnap.data() || {};

        if (String(appData.playerUid || '') !== authUser.uid) throw new Error('FORBIDDEN');
        if (existingTxSnap.exists || appData.status === 'withdrawn') {
          throw new Error('ALREADY_WITHDRAWN');
        }
        if (appData.status !== 'paid' || appData.paymentStatus !== 'paid') {
          throw new Error('NOT_ELIGIBLE_FOR_WITHDRAW');
        }

        const matchId = String(appData.matchId || '');
        const ownerId = String(appData.ownerId || '');
        if (!isValidSafeId(matchId)) throw new Error('MATCH_NOT_FOUND');

        const matchRef = adminDb.collection('matches').doc(matchId);
        const playerWalletRef = adminDb.collection('wallets').doc(authUser.uid);
        const playerUserRef = adminDb.collection('users').doc(authUser.uid);
        const hasOwner = isValidSafeId(ownerId);
        const ownerWalletRef = hasOwner ? adminDb.collection('wallets').doc(ownerId) : null;

        const [matchSnap, pWalletSnap, pUserSnap, oWalletSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(playerWalletRef),
          tx.get(playerUserRef),
          ownerWalletRef ? tx.get(ownerWalletRef) : Promise.resolve(null),
        ]);

        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        const mData = matchSnap.data() || {};
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }

        const ticketPrice = Math.max(
          0,
          Math.round(Number(appData.totalPayable || appData.ticketPrice || 0))
        );
        const nowMs = Date.now();
        const quote = evaluateDynamicCancellation({
          applicationId: appId,
          matchId,
          matchTitle: String(mData.title || appData.matchTitle || ''),
          matchDate: String(mData.matchDate || ''),
          startTime: String(mData.startTime || ''),
          matchStatus: String(mData.status || ''),
          paidAmount: ticketPrice,
          nowMs,
          policy: {
            refundTier72hPercent: settings.refundTier72hPercent,
            refundTier48hPercent: settings.refundTier48hPercent,
            refundTier24hPercent: settings.refundTier24hPercent,
            refundTier12hPercent: settings.refundTier12hPercent,
            refundTierUnder12hPercent: settings.refundTierUnder12hPercent,
            replacementRefundPercent: settings.replacementRefundPercent,
          },
        });

        if (!quote.canWithdraw) {
          throw new Error(`CANNOT_WITHDRAW:${quote.blockedReason || 'Đã quá giờ rút khỏi trận.'}`);
        }

        // Phase 2: COMPUTE ESCROW ADJUSTMENTS & ALL WRITES
        const originalOwnerShare = Math.max(0, Math.round(Number(appData.ownerShareAmount || 0)));
        const refundAmount = quote.refundAmount;
        const cancellationFeeAmount = quote.cancellationFeeAmount;
        const retainedPlatformFee = 0;
        const ownerRetainedFeeAmount = cancellationFeeAmount;
        const ownerPendingRelease = Math.max(0, originalOwnerShare - ownerRetainedFeeAmount);

        const targetReplacementRefund = Math.round(
          (ticketPrice * settings.replacementRefundPercent) / 100
        );
        const waitsForReplacement = ticketPrice > 0 && refundAmount < targetReplacementRefund;
        const replacementStatus = waitsForReplacement ? 'waiting_replacement' : 'none';
        const refundStatus = waitsForReplacement
          ? 'waiting_replacement'
          : refundAmount > 0
            ? 'completed'
            : 'no_refund';
        const nextPaymentStatus =
          ticketPrice === 0 || refundAmount >= ticketPrice
            ? 'refunded'
            : refundAmount > 0
              ? 'partially_refunded'
              : 'forfeited';

        const playerAvailBefore = pWalletSnap.exists
          ? Number(pWalletSnap.data()?.availableBalance || 0)
          : Number(pUserSnap.data()?.walletBalance || 0);
        const playerAvailAfter = playerAvailBefore + refundAmount;

        if (refundAmount > 0) {
          tx.set(
            playerWalletRef,
            {
              uid: authUser.uid,
              availableBalance: playerAvailAfter,
              pendingBalance: pWalletSnap.exists ? Number(pWalletSnap.data()?.pendingBalance || 0) : 0,
              totalEarned: pWalletSnap.exists ? Number(pWalletSnap.data()?.totalEarned || 0) : 0,
              totalSpent: pWalletSnap.exists ? Number(pWalletSnap.data()?.totalSpent || 0) : 0,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          if (pUserSnap.exists) {
            tx.update(playerUserRef, {
              walletBalance: playerAvailAfter,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        if (hasOwner && ownerWalletRef && ownerPendingRelease > 0) {
          const currOwnerPending = oWalletSnap?.exists
            ? Number(oWalletSnap.data()?.pendingBalance || 0)
            : 0;
          tx.set(
            ownerWalletRef,
            {
              uid: ownerId,
              availableBalance: oWalletSnap?.exists
                ? Number(oWalletSnap.data()?.availableBalance || 0)
                : 0,
              pendingBalance: Math.max(0, currOwnerPending - ownerPendingRelease),
              totalEarned: oWalletSnap?.exists ? Number(oWalletSnap.data()?.totalEarned || 0) : 0,
              totalSpent: oWalletSnap?.exists ? Number(oWalletSnap.data()?.totalSpent || 0) : 0,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }

        const matchTitle = String(mData.title || appData.matchTitle || '');
        const playerName = String(appData.playerName || pUserSnap.data()?.displayName || 'Cầu thủ');

        // Always create deterministic wallet_transaction doc for strict duplicate-refund prevention & audit trail
        tx.set(idempotencyTxRef, {
          uid: authUser.uid,
          type: 'refund',
          title:
            refundAmount > 0
              ? `Hoàn tiền rút trận (${quote.refundPercent}%) · ${matchTitle}`.slice(0, 140)
              : `Rút khỏi trận (0% hoàn tiền · chờ thay thế) · ${matchTitle}`.slice(0, 140),
          amount: refundAmount,
          status: refundAmount > 0 ? 'refunded' : 'completed',
          matchId,
          balanceBefore: playerAvailBefore,
          balanceAfter: playerAvailAfter,
          isSandbox: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('transactions').doc(idempotencyTxId), {
          uid: authUser.uid,
          ownerId,
          matchId,
          applicationId: appId,
          type: 'refund',
          grossAmount: refundAmount,
          platformFeeAmount: 0,
          netOwnerAmount: 0,
          status: 'completed',
          isSandbox: false,
          description: `${playerName} rút khỏi trận "${matchTitle}" (còn ${quote.remainingFormatted}) · hoàn ${quote.refundPercent}% (${refundAmount.toLocaleString('vi-VN')} đ)`.slice(
            0,
            200
          ),
          createdAt: FieldValue.serverTimestamp(),
        });

        if (cancellationFeeAmount > 0) {
          const feeTxId = `tx-cancelfee-${appId}`.slice(0, 128);
          tx.set(adminDb.collection('transactions').doc(feeTxId), {
            uid: authUser.uid,
            ownerId,
            matchId,
            applicationId: appId,
            type: 'cancellation_fee',
            grossAmount: cancellationFeeAmount,
            platformFeeAmount: retainedPlatformFee,
            netOwnerAmount: ownerRetainedFeeAmount,
            status: 'completed',
            isSandbox: false,
            description: `Phí hủy chỗ từ ${playerName} (${100 - quote.refundPercent}%) · ${matchTitle}`.slice(
              0,
              200
            ),
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        // Reopen slot on match so a replacement player can register
        const nextFilled = Math.max(0, Number(mData.slotsFilled || 0) - 1);
        const nextMatchStatus = mData.status === 'full' ? 'open' : String(mData.status || 'open');
        tx.update(matchRef, {
          slotsFilled: nextFilled,
          status: nextMatchStatus,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.update(appRef, {
          status: 'withdrawn',
          paymentStatus: nextPaymentStatus,
          refundStatus,
          refundPercent: quote.refundPercent,
          refundAmount,
          initialRefundAmount: refundAmount,
          replacementRefundAmount: 0,
          cancellationFeeAmount,
          ownerRetainedFeeAmount,
          hoursBeforeMatchAtWithdraw: quote.hoursRemaining,
          withdrawReason: reason,
          withdrawnAt: FieldValue.serverTimestamp(),
          replacementStatus,
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (hasOwner) {
          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: ownerId,
            title: 'Cầu thủ rút khỏi trận · Đã mở lại chỗ trống',
            message: `${playerName} đã rút khỏi trận "${matchTitle}" (còn ${quote.remainingFormatted}). Hoàn ${quote.refundPercent}% (${refundAmount.toLocaleString('vi-VN')} đ), phí hủy giữ lại ${cancellationFeeAmount.toLocaleString('vi-VN')} đ. Vị trí trống đã tự động mở lại.`,
            type: 'match_cancelled',
            matchId,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: authUser.uid,
          title: 'Đã xử lý rút khỏi trận',
          message: waitsForReplacement
            ? `Bạn đã rút khỏi trận "${matchTitle}". Đã hoàn ngay ${refundAmount.toLocaleString('vi-VN')} đ (${quote.refundPercent}%). Nếu có người mới đăng ký thay thế chỗ trống, bạn sẽ được hoàn bổ sung tới ${settings.replacementRefundPercent}%.`
            : `Bạn đã rút khỏi trận "${matchTitle}". Hệ thống đã hoàn ${refundAmount.toLocaleString('vi-VN')} đ (${quote.refundPercent}%) về ví của bạn.`,
          type: 'payment_confirmed',
          matchId,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          applicationId: appId,
          matchId,
          refundPercent: quote.refundPercent,
          refundAmount,
          cancellationFeeAmount,
          ownerRetainedFeeAmount,
          refundStatus,
          replacementStatus,
          potentialReplacementBonus: quote.potentialReplacementBonus,
          balanceAfter: playerAvailAfter,
          slotsFilled: nextFilled,
        };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'APP_NOT_FOUND' || code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy đơn đăng ký hoặc trận đấu.' });
        return;
      }
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Bạn không có quyền rút khỏi đơn đăng ký này.' });
        return;
      }
      if (code === 'ALREADY_WITHDRAWN') {
        res.status(400).json({ error: 'Đơn đăng ký này đã được xử lý rút và hoàn tiền trước đó.' });
        return;
      }
      if (code === 'NOT_ELIGIBLE_FOR_WITHDRAW') {
        res.status(400).json({ error: 'Chỉ đơn đã xác nhận thanh toán mới có thể rút khỏi trận.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã hoàn tất hoặc đã hủy.' });
        return;
      }
      if (code.startsWith('CANNOT_WITHDRAW:')) {
        res.status(400).json({ error: code.slice('CANNOT_WITHDRAW:'.length) });
        return;
      }
      handleBackendError(res, err, 'Không thể xử lý yêu cầu rút khỏi trận.');
    }
  });

  // Toggle whether guest players (non-team members) can join a match
  app.post('/api/matches/:matchId/guest-access', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    const allowGuestPlayers = req.body?.allowGuestPlayers;

    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }
    if (typeof allowGuestPlayers !== 'boolean') {
      res.status(400).json({ error: 'Trạng thái khách vãn lai không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);

      const result = await adminDb.runTransaction(async (tx) => {
        const matchRef = adminDb.collection('matches').doc(matchId);
        const matchSnap = await tx.get(matchRef);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        if (String(mData.ownerId || '') !== authUser.uid && !isAdmin) {
          throw new Error('FORBIDDEN');
        }
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }

        tx.update(matchRef, {
          allowGuestPlayers,
          updatedAt: FieldValue.serverTimestamp(),
        });

        return { matchId, allowGuestPlayers };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ đội tổ chức trận mới được bật/tắt chế độ khách vãn lai.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã kết thúc hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể cập nhật chế độ khách vãn lai.');
    }
  });

  // Team Owner swipes Approve / Reject on a player application
  app.post('/api/applications/:appId/review', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const appId = String(req.params.appId || '');
    const decision = String(req.body?.decision || '');

    if (!isValidSafeId(appId) || !['approve', 'reject'].includes(decision)) {
      res.status(400).json({ error: 'Yêu cầu duyệt không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);

      const result = await adminDb.runTransaction(async (tx) => {
        const appRef = adminDb.collection('match_applications').doc(appId);
        const appSnap = await tx.get(appRef);
        if (!appSnap.exists) throw new Error('APP_NOT_FOUND');

        const appData = appSnap.data() || {};
        if (String(appData.ownerId) !== authUser.uid && !isAdmin) {
          throw new Error('FORBIDDEN');
        }
        if (appData.status !== 'pending') {
          throw new Error('ALREADY_REVIEWED');
        }

        const matchId = String(appData.matchId || '');
        const matchRef = adminDb.collection('matches').doc(matchId);
        const matchSnap = await tx.get(matchRef);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        const slotsNeeded = Number(mData.slotsNeeded || 0);
        const slotsFilled = Number(mData.slotsFilled || 0);

        if (decision === 'approve') {
          if (mData.status !== 'open' || slotsFilled >= slotsNeeded) {
            throw new Error('MATCH_FULL');
          }
          const nextFilled = slotsFilled + 1;
          const nextMatchStatus = nextFilled >= slotsNeeded ? 'full' : 'open';

          tx.update(matchRef, {
            slotsFilled: nextFilled,
            status: nextMatchStatus,
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.update(appRef, {
            status: 'approved',
            reviewedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          const notifRef = adminDb.collection('notifications').doc();
          tx.set(notifRef, {
            recipientUid: String(appData.playerUid || ''),
            title: 'Yêu cầu tham gia được CHẤP NHẬN',
            message: `Chủ đội đã duyệt bạn vào trận "${String(mData.title || '')}". Vui lòng thanh toán phí tham gia để giữ chỗ chính thức.`,
            type: 'application_approved',
            matchId,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          return { status: 'approved', slotsFilled: nextFilled, slotsNeeded };
        }

        tx.update(appRef, {
          status: 'rejected',
          reviewedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const notifRef = adminDb.collection('notifications').doc();
        tx.set(notifRef, {
          recipientUid: String(appData.playerUid || ''),
          title: 'Yêu cầu tham gia bị từ chối',
          message: `Yêu cầu tham gia trận "${String(mData.title || '')}" chưa được duyệt lần này. Hãy thử tìm trận khác nhé.`,
          type: 'application_rejected',
          matchId,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return { status: 'rejected', slotsFilled, slotsNeeded };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ đội bóng tổ chức trận mới có quyền duyệt.' });
        return;
      }
      if (code === 'MATCH_FULL') {
        res.status(400).json({ error: 'Trận đấu đã đủ số lượng chỗ, không thể duyệt thêm.' });
        return;
      }
      if (code === 'ALREADY_REVIEWED') {
        res.status(400).json({ error: 'Yêu cầu này đã được xử lý trước đó.' });
        return;
      }
      handleBackendError(res, err, 'Không thể xử lý yêu cầu tham gia.');
    }
  });

  // Pay for an approved match application (Wallet, PayOS VietQR, or Sandbox VNPay/MoMo)
  app.post('/api/applications/:appId/pay', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const appId = String(req.params.appId || '');
    const gateway = String(req.body?.gateway || 'wallet');

    if (
      !isValidSafeId(appId) ||
      !['wallet', 'payos_vietqr', 'vnpay_sandbox', 'momo_sandbox'].includes(gateway)
    ) {
      res.status(400).json({ error: 'Phương thức thanh toán không hợp lệ.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();
      const appSnap = await adminDb.collection('match_applications').doc(appId).get();
      if (!appSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đơn đăng ký tham gia trận.' });
        return;
      }
      const appData = appSnap.data() || {};
      if (String(appData.playerUid) !== authUser.uid) {
        res.status(403).json({ error: 'Bạn không có quyền thanh toán đơn này.' });
        return;
      }
      if (appData.status !== 'approved' || appData.paymentStatus === 'paid') {
        res.status(400).json({ error: 'Đơn đăng ký phải ở trạng thái Đã duyệt và chưa thanh toán.' });
        return;
      }

      const grossAmount = Number(appData.ticketPrice || 0);
      const feeRate = Number(appData.platformFeeRate ?? settings.platformFeePercent);
      // Hold 100% in escrow; 5% profit fee is charged strictly AFTER match completion
      const platformFeeAmount = 0;
      const netOwnerAmount = grossAmount;

      // 1. Pay from verified internal Wallet (supports main_wallet, combined, or reward_wallet)
      if (gateway === 'wallet') {
        const walletPayResult = await adminDb.runTransaction(async (tx) => {
          const playerWalletRef = adminDb.collection('wallets').doc(authUser.uid);
          const playerRewardWalletRef = adminDb.collection('user_reward_wallets').doc(authUser.uid);
          const playerUserRef = adminDb.collection('users').doc(authUser.uid);
          const ownerWalletRef = adminDb.collection('wallets').doc(String(appData.ownerId));
          const appRef = adminDb.collection('match_applications').doc(appId);

          const [pWalletSnap, pRewardSnap, pUserSnap, oWalletSnap, freshAppSnap] = await Promise.all([
            tx.get(playerWalletRef),
            tx.get(playerRewardWalletRef),
            tx.get(playerUserRef),
            tx.get(ownerWalletRef),
            tx.get(appRef),
          ]);

          const freshApp = freshAppSnap.data() || {};
          if (freshApp.status !== 'approved' || freshApp.paymentStatus === 'paid') {
            throw new Error('INVALID_APP_STATE');
          }

          const avail = pWalletSnap.exists
            ? Number(pWalletSnap.data()?.availableBalance || 0)
            : Number(pUserSnap.data()?.walletBalance || 0);
          const availableRewardVnd = pRewardSnap.exists
            ? Math.max(0, Math.round(Number(pRewardSnap.data()?.availableVnd || 0)))
            : 0;

          const { rewardUsedVnd, mainWalletUsedVnd } = parseRewardPaymentSplit({
            ticketPrice: grossAmount,
            paymentSourceRaw: req.body?.paymentSource,
            rewardAmountToUseRaw: req.body?.rewardAmountToUse,
            availableRewardVnd,
          });

          if (mainWalletUsedVnd > 0 && avail < mainWalletUsedVnd) {
            throw new Error('INSUFFICIENT_BALANCE');
          }

          const nextPlayerBal = avail - mainWalletUsedVnd;
          const nextRewardVnd = availableRewardVnd - rewardUsedVnd;
          if (nextPlayerBal < 0) throw new Error('INSUFFICIENT_BALANCE');
          if (nextRewardVnd < 0) {
            throw new Error(`INSUFFICIENT_REWARD_BALANCE:${rewardUsedVnd}:${availableRewardVnd}`);
          }

          const prevSpent = pWalletSnap.exists ? Number(pWalletSnap.data()?.totalSpent || 0) : 0;
          const prevRewardEarnedVnd = pRewardSnap.exists
            ? Math.max(0, Math.round(Number(pRewardSnap.data()?.totalEarnedVnd || 0)))
            : 0;
          const prevRewardSpentVnd = pRewardSnap.exists
            ? Math.max(0, Math.round(Number(pRewardSnap.data()?.totalSpentVnd || 0)))
            : 0;
          const prevRewardMatches = pRewardSnap.exists
            ? Math.max(0, Math.round(Number(pRewardSnap.data()?.completedMatchesCount || 0)))
            : 0;

          if (mainWalletUsedVnd > 0) {
            if (pWalletSnap.exists) {
              tx.update(playerWalletRef, {
                availableBalance: nextPlayerBal,
                totalSpent: prevSpent + mainWalletUsedVnd,
                updatedAt: FieldValue.serverTimestamp(),
              });
            } else {
              tx.set(playerWalletRef, {
                uid: authUser.uid,
                availableBalance: nextPlayerBal,
                pendingBalance: 0,
                totalEarned: 0,
                totalSpent: mainWalletUsedVnd,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }

            if (pUserSnap.exists) {
              tx.update(playerUserRef, {
                walletBalance: nextPlayerBal,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }

          const payId = `pay-${Date.now()}`;
          const txId = `tx-${Date.now()}`;
          const rewardTxId = `rtx-spend-${Date.now()}-${authUser.uid.slice(0, 8)}`.slice(0, 128);
          const pUserData = pUserSnap.data() || {};
          const pDisplayName = String(pUserData.displayName || appData.playerName || authUser.name || 'Cầu thủ');

          if (rewardUsedVnd > 0) {
            const rewardPointsUsed = vndToRewardPoints(rewardUsedVnd);
            const rewardPointsBefore = vndToRewardPoints(availableRewardVnd);
            const rewardPointsAfter = vndToRewardPoints(nextRewardVnd);

            tx.set(
              playerRewardWalletRef,
              {
                uid: authUser.uid,
                displayName: pDisplayName,
                avatarUrl: String(pUserData.avatarUrl || authUser.picture || ''),
                preferredPosition: String(pUserData.preferredPosition || 'Tiền vệ'),
                district: String(pUserData.district || ''),
                availableVnd: nextRewardVnd,
                availablePoints: rewardPointsAfter,
                totalEarnedVnd: prevRewardEarnedVnd,
                totalPointsEarned: vndToRewardPoints(prevRewardEarnedVnd),
                totalSpentVnd: prevRewardSpentVnd + rewardUsedVnd,
                completedMatchesCount: prevRewardMatches,
                isPublic: true,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );

            tx.set(adminDb.collection('reward_transactions').doc(rewardTxId), {
              uid: authUser.uid,
              displayName: pDisplayName,
              type: 'match_spend',
              pointsDelta: -rewardPointsUsed,
              vndDelta: -rewardUsedVnd,
              balancePointsBefore: rewardPointsBefore,
              balancePointsAfter: rewardPointsAfter,
              balanceVndBefore: availableRewardVnd,
              balanceVndAfter: nextRewardVnd,
              matchId: String(appData.matchId || ''),
              matchTitle: String(appData.matchTitle || '').slice(0, 140),
              applicationId: appId,
              reason: `Sử dụng tiền thưởng thanh toán phí trận · ${String(appData.matchTitle || '')}`.slice(0, 220),
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          const oPending = oWalletSnap.exists ? Number(oWalletSnap.data()?.pendingBalance || 0) : 0;
          if (oWalletSnap.exists) {
            tx.update(ownerWalletRef, {
              pendingBalance: oPending + netOwnerAmount,
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else {
            tx.set(ownerWalletRef, {
              uid: String(appData.ownerId),
              availableBalance: 0,
              pendingBalance: netOwnerAmount,
              totalEarned: 0,
              totalSpent: 0,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          tx.update(appRef, {
            status: 'paid',
            paymentStatus: 'paid',
            platformFeeRate: feeRate,
            platformFeeAmount,
            totalPayable: grossAmount,
            ownerShareAmount: netOwnerAmount,
            rewardUsedVnd,
            mainWalletUsedVnd,
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('payments').doc(payId), {
            uid: authUser.uid,
            applicationId: appId,
            matchId: String(appData.matchId || ''),
            teamId: String(appData.teamId || ''),
            ownerId: String(appData.ownerId || ''),
            gateway: 'wallet',
            isSandbox: false,
            grossAmount,
            platformFeeRate: feeRate,
            platformFeeAmount,
            netOwnerAmount,
            status: 'paid',
            createdAt: FieldValue.serverTimestamp(),
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('transactions').doc(txId), {
            uid: authUser.uid,
            ownerId: String(appData.ownerId || ''),
            matchId: String(appData.matchId || ''),
            applicationId: appId,
            paymentId: payId,
            type: 'match_payment',
            grossAmount,
            platformFeeAmount,
            netOwnerAmount,
            status: 'completed',
            isSandbox: false,
            description: `Phí tham gia trận: ${String(appData.matchTitle || '')}`.slice(0, 200),
            createdAt: FieldValue.serverTimestamp(),
          });

          if (mainWalletUsedVnd > 0) {
            tx.set(adminDb.collection('wallet_transactions').doc(txId), {
              uid: authUser.uid,
              type: 'match_fee',
              title:
                rewardUsedVnd > 0
                  ? `Thanh toán trận (đã trừ ${rewardUsedVnd.toLocaleString('vi-VN')} đ thưởng) · ${String(appData.matchTitle || '')}`.slice(
                      0,
                      140
                    )
                  : `Thanh toán trận · ${String(appData.matchTitle || '')}`.slice(0, 140),
              amount: -mainWalletUsedVnd,
              status: 'completed',
              matchId: String(appData.matchId || ''),
              balanceBefore: avail,
              balanceAfter: nextPlayerBal,
              isSandbox: false,
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: String(appData.ownerId || ''),
            title: 'Cầu thủ đã thanh toán phí trận',
            message: `${String(appData.playerName || 'Cầu thủ')} đã thanh toán ${grossAmount.toLocaleString('vi-VN')} đ cho trận "${String(appData.matchTitle || '')}".`,
            type: 'payment_confirmed',
            matchId: String(appData.matchId || ''),
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          return {
            paymentId: payId,
            balanceAfter: nextPlayerBal,
            rewardUsedVnd,
            mainWalletUsedVnd,
            rewardBalanceAfterVnd: nextRewardVnd,
          };
        });

        res.json({ ok: true, gateway: 'wallet', ...walletPayResult });
        return;
      }

      // 2. PayOS VietQR Official Gateway
      if (gateway === 'payos_vietqr') {
        const payos = getPayOSConfig();
        if (!payos.configured) {
          res.status(503).json({
            code: 'PAYOS_NOT_CONFIGURED',
            error:
              'PayOS chưa được cấu hình (PAYOS_CLIENT_ID, PAYOS_API_KEY, PAYOS_CHECKSUM_KEY). Vui lòng dùng chế độ Sandbox hoặc cấu hình API PayOS.',
          });
          return;
        }

        const randSuffix = Math.floor(100 + Math.random() * 900);
        const orderCode = Number(`${Math.floor(Date.now() / 1000)}${randSuffix}`);
        const description = `FMH ${String(orderCode).slice(-9)}`.slice(0, 25);
        const expiredAt = Math.floor(Date.now() / 1000) + 15 * 60;
        const baseUrl = getAppBaseUrl(req);
        const returnUrl = `${baseUrl}/?walletOrder=${orderCode}&status=return`;
        const cancelUrl = `${baseUrl}/?walletOrder=${orderCode}&status=cancel`;

        const signature = createPayOSSignature(
          { amount: grossAmount, cancelUrl, description, orderCode, returnUrl },
          payos.checksumKey
        );

        const payosRes = await fetch(`${payos.baseUrl}/v2/payment-requests`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-client-id': payos.clientId,
            'x-api-key': payos.apiKey,
          },
          body: JSON.stringify({
            orderCode,
            amount: grossAmount,
            description,
            buyerName: (authUser.name || 'Player Football Hub').slice(0, 80),
            buyerEmail: (authUser.email || '').slice(0, 160),
            items: [{ name: `Phi tran ${String(appData.matchTitle || '').slice(0, 30)}`, quantity: 1, price: grossAmount }],
            cancelUrl,
            returnUrl,
            expiredAt,
            signature,
          }),
        });

        const payosJson = (await payosRes.json()) as {
          code?: string;
          desc?: string;
          data?: {
            bin?: string;
            accountNumber?: string;
            accountName?: string;
            description?: string;
            paymentLinkId?: string;
            expiredAt?: number;
            checkoutUrl?: string;
            qrCode?: string;
          };
        };

        if (!payosRes.ok || payosJson.code !== '00' || !payosJson.data?.qrCode) {
          res.status(502).json(buildPayOSGatewayErrorResponse(payosJson));
          return;
        }

        const d = payosJson.data;
        const payId = `pay-${orderCode}`;

        await adminDb.collection('payments').doc(payId).set({
          uid: authUser.uid,
          applicationId: appId,
          matchId: String(appData.matchId || ''),
          teamId: String(appData.teamId || ''),
          ownerId: String(appData.ownerId || ''),
          gateway: 'payos_vietqr',
          isSandbox: false,
          grossAmount,
          platformFeeRate: feeRate,
          platformFeeAmount,
          netOwnerAmount,
          status: 'pending',
          externalOrderCode: String(orderCode),
          paymentUrl: String(d.checkoutUrl || '').slice(0, 500),
          qrCode: String(d.qrCode || '').slice(0, 1000),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const orderDoc = {
          orderCode,
          uid: authUser.uid,
          userEmail: String(authUser.email || '').slice(0, 160),
          userDisplayName: String(authUser.name || 'Cầu thủ').slice(0, 80),
          amount: grossAmount,
          description: String(d.description || description).slice(0, 120),
          status: 'PENDING',
          gateway: 'payos_vietqr',
          isSandbox: false,
          purpose: 'match_payment',
          applicationId: appId,
          paymentId: payId,
          paymentLinkId: String(d.paymentLinkId || '').slice(0, 128),
          checkoutUrl: String(d.checkoutUrl || '').slice(0, 500),
          qrCode: String(d.qrCode || '').slice(0, 1000),
          bin: String(d.bin || '').slice(0, 32),
          accountNumber: String(d.accountNumber || '').slice(0, 64),
          accountName: String(d.accountName || '').slice(0, 120),
          expiredAt: typeof d.expiredAt === 'number' ? d.expiredAt : expiredAt,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        await adminDb.collection('wallet_orders').doc(String(orderCode)).set(orderDoc);
        await adminDb.collection('match_applications').doc(appId).update({
          paymentStatus: 'pending',
          platformFeeRate: feeRate,
          platformFeeAmount,
          totalPayable: grossAmount,
          ownerShareAmount: netOwnerAmount,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const qrDataUrl = await QRCode.toDataURL(orderDoc.qrCode, { width: 320, margin: 2 });
        res.status(201).json({
          ok: true,
          gateway: 'payos_vietqr',
          order: { ...orderDoc, qrDataUrl, createdAt: new Date().toISOString() },
        });
        return;
      }

      // 3. Explicit Sandbox Mode for VNPay / MoMo Testing (remains PENDING until explicit callback)
      if (!settings.sandboxModeEnabled) {
        res.status(403).json({ error: 'Quản trị viên đã tắt chế độ Sandbox.' });
        return;
      }

      const payId = `pay-sbx-${Date.now()}`;
      const sandboxOrderCode = `SBX${Date.now().toString().slice(-8)}`;
      const paymentDoc = {
        uid: authUser.uid,
        applicationId: appId,
        matchId: String(appData.matchId || ''),
        teamId: String(appData.teamId || ''),
        ownerId: String(appData.ownerId || ''),
        gateway,
        isSandbox: true,
        grossAmount,
        platformFeeRate: feeRate,
        platformFeeAmount,
        netOwnerAmount,
        status: 'pending',
        externalOrderCode: sandboxOrderCode,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      await adminDb.collection('payments').doc(payId).set(paymentDoc);
      await adminDb.collection('match_applications').doc(appId).update({
        paymentStatus: 'pending',
        platformFeeRate: feeRate,
        platformFeeAmount,
        totalPayable: grossAmount,
        ownerShareAmount: netOwnerAmount,
        updatedAt: FieldValue.serverTimestamp(),
      });

      res.status(201).json({
        ok: true,
        gateway,
        isSandbox: true,
        payment: {
          id: payId,
          ...paymentDoc,
          createdAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_BALANCE') {
        res.status(400).json({ error: 'Số dư ví chính không đủ. Vui lòng nạp thêm hoặc chọn cổng thanh toán.' });
        return;
      }
      if (code === 'INVALID_REWARD_AMOUNT') {
        res.status(400).json({ error: 'Số tiền thưởng sử dụng không hợp lệ.' });
        return;
      }
      if (code.startsWith('INSUFFICIENT_REWARD_BALANCE:')) {
        res.status(400).json({ error: 'Số dư Ví thưởng không đủ để thanh toán phần đã chọn.' });
        return;
      }
      handleBackendError(res, err, 'Không thể khởi tạo thanh toán trận đấu.');
    }
  });

  // Sandbox top-up order (VNPay / MoMo Sandbox — requires explicit callback confirmation)
  app.post('/api/wallet/topup-sandbox', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const amount = Number(req.body?.amount);
    const gateway = String(req.body?.gateway || 'vnpay_sandbox');

    if (!Number.isInteger(amount) || amount < 2000 || amount > 500000) {
      res.status(400).json({ error: 'Số tiền nạp phải từ 2.000 đ đến 500.000 đ.' });
      return;
    }
    if (!['vnpay_sandbox', 'momo_sandbox'].includes(gateway)) {
      res.status(400).json({ error: 'Cổng Sandbox không hợp lệ.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();
      if (!settings.sandboxModeEnabled) {
        res.status(403).json({ error: 'Chế độ Sandbox đang tắt.' });
        return;
      }

      const payId = `pay-sbx-topup-${Date.now()}`;
      const orderCode = `SBX${Date.now().toString().slice(-8)}`;
      await adminDb.collection('payments').doc(payId).set({
        uid: authUser.uid,
        gateway,
        isSandbox: true,
        grossAmount: amount,
        platformFeeRate: 0,
        platformFeeAmount: 0,
        netOwnerAmount: 0,
        status: 'pending',
        externalOrderCode: orderCode,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      res.status(201).json({
        ok: true,
        payment: {
          id: payId,
          uid: authUser.uid,
          gateway,
          isSandbox: true,
          grossAmount: amount,
          status: 'pending',
          externalOrderCode: orderCode,
        },
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tạo giao dịch Sandbox.');
    }
  });

  // Explicit Sandbox Gateway Callback Confirmation
  app.post('/api/payments/sandbox/:paymentId/confirm', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const paymentId = String(req.params.paymentId || '');
    const outcome = String(req.body?.outcome || '');

    if (!isValidSafeId(paymentId) || !['success', 'failed'].includes(outcome)) {
      res.status(400).json({ error: 'Tham số xác nhận Sandbox không hợp lệ.' });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const payRef = adminDb.collection('payments').doc(paymentId);
        const paySnap = await tx.get(payRef);
        if (!paySnap.exists) throw new Error('PAYMENT_NOT_FOUND');

        const pData = paySnap.data() || {};
        if (!pData.isSandbox) throw new Error('NOT_SANDBOX');
        if (String(pData.uid) !== authUser.uid) throw new Error('FORBIDDEN');
        if (pData.status !== 'pending') throw new Error('ALREADY_PROCESSED');

        if (outcome === 'failed') {
          tx.update(payRef, {
            status: 'failed',
            updatedAt: FieldValue.serverTimestamp(),
          });
          if (isValidSafeId(pData.applicationId)) {
            tx.update(adminDb.collection('match_applications').doc(String(pData.applicationId)), {
              paymentStatus: 'unpaid',
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
          return { status: 'failed' };
        }

        const gross = Number(pData.grossAmount || 0);

        // Case S: Sandbox Shop Checkout
        if (pData.purpose === 'shop_payment' && pData.shopOrderData) {
          const shopData = pData.shopOrderData as {
            buyerName?: string;
            buyerPhone?: string;
            shippingAddress?: string;
            feeRate?: number;
            items?: { productId?: string; quantity?: number }[];
          };
          const shopItems = Array.isArray(shopData.items) ? shopData.items : [];
          const feeRate = Number.isFinite(Number(shopData.feeRate)) ? Number(shopData.feeRate) : 5;

          const buyerWalletRef = adminDb.collection('wallets').doc(authUser.uid);
          const buyerUserRef = adminDb.collection('users').doc(authUser.uid);
          const [bwSnap, buSnap] = await Promise.all([tx.get(buyerWalletRef), tx.get(buyerUserRef)]);

          const productReads: {
            productId: string;
            qty: number;
            snap: FirebaseFirestore.DocumentSnapshot;
          }[] = [];

          for (const rawItem of shopItems) {
            const pId = String(rawItem?.productId || '');
            const qty = Number(rawItem?.quantity || 0);
            if (!isValidSafeId(pId) || !Number.isInteger(qty) || qty < 1) {
              throw new Error('INVALID_CART_ITEM');
            }
            const snap = await tx.get(adminDb.collection('shop_products').doc(pId));
            if (!snap.exists) throw new Error('PRODUCT_NOT_FOUND');
            productReads.push({ productId: pId, qty, snap });
          }

          const sellerCredits = new Map<string, number>();
          for (const entry of productReads) {
            const pd = entry.snap.data() || {};
            if (Number(pd.stock || 0) < entry.qty) {
              throw new Error(`OUT_OF_STOCK:${String(pd.title || '')}`);
            }
            const lineTotal = Number(pd.price || 0) * entry.qty;
            const fee = Math.round((lineTotal * feeRate) / 100);
            const netSeller = Math.max(0, lineTotal - fee);
            const sellerUid = String(pd.sellerUid || '');
            if (isValidSafeId(sellerUid) && sellerUid !== authUser.uid) {
              sellerCredits.set(sellerUid, (sellerCredits.get(sellerUid) || 0) + netSeller);
            }
          }

          const sellerWalletSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
          const sellerUserSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
          for (const sUid of sellerCredits.keys()) {
            const [sw, su] = await Promise.all([
              tx.get(adminDb.collection('wallets').doc(sUid)),
              tx.get(adminDb.collection('users').doc(sUid)),
            ]);
            sellerWalletSnaps.set(sUid, sw);
            sellerUserSnaps.set(sUid, su);
          }

          tx.update(payRef, {
            status: 'paid',
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          const buyerAvail = bwSnap.exists
            ? Number(bwSnap.data()?.availableBalance || 0)
            : buSnap.exists
            ? Number(buSnap.data()?.walletBalance || 0)
            : 0;
          const prevBuyerSpent = bwSnap.exists ? Number(bwSnap.data()?.totalSpent || 0) : 0;

          tx.set(
            buyerWalletRef,
            {
              uid: authUser.uid,
              availableBalance: buyerAvail,
              pendingBalance: bwSnap.exists ? Number(bwSnap.data()?.pendingBalance || 0) : 0,
              totalEarned: bwSnap.exists ? Number(bwSnap.data()?.totalEarned || 0) : 0,
              totalSpent: prevBuyerSpent + gross,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );

          for (const [sUid, creditAmt] of sellerCredits.entries()) {
            const sw = sellerWalletSnaps.get(sUid);
            const su = sellerUserSnaps.get(sUid);
            const prevAvail = sw?.exists
              ? Number(sw.data()?.availableBalance || 0)
              : su?.exists
              ? Number(su.data()?.walletBalance || 0)
              : 0;
            const prevEarned = sw?.exists ? Number(sw.data()?.totalEarned || 0) : 0;
            const nextSellerAvail = prevAvail + creditAmt;

            tx.set(
              adminDb.collection('wallets').doc(sUid),
              {
                uid: sUid,
                availableBalance: nextSellerAvail,
                pendingBalance: sw?.exists ? Number(sw.data()?.pendingBalance || 0) : 0,
                totalEarned: prevEarned + creditAmt,
                totalSpent: sw?.exists ? Number(sw.data()?.totalSpent || 0) : 0,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
            if (su?.exists) {
              tx.update(adminDb.collection('users').doc(sUid), {
                walletBalance: nextSellerAvail,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
            tx.set(
              adminDb
                .collection('wallet_transactions')
                .doc(`tx-sbx-shopsell-${Date.now()}-${sUid}`.slice(0, 128)),
              {
                uid: sUid,
                type: 'owner_earning',
                title: `[SANDBOX] Doanh thu Shop · ${String(pData.externalOrderCode || '')}`.slice(0, 140),
                amount: creditAmt,
                status: 'completed',
                orderCode: String(pData.externalOrderCode || ''),
                balanceBefore: prevAvail,
                balanceAfter: nextSellerAvail,
                isSandbox: true,
                createdAt: FieldValue.serverTimestamp(),
              }
            );
          }

          const shopOrderCode = String(pData.externalOrderCode || `SBX${Date.now().toString().slice(-7)}`);
          const buyerName = String(
            shopData.buyerName || (buSnap.exists ? buSnap.data()?.displayName : '') || 'Cầu thủ'
          ).slice(0, 80);
          const buyerPhone = String(shopData.buyerPhone || '').slice(0, 32);
          const shippingAddress = String(shopData.shippingAddress || '').slice(0, 240);

          for (let i = 0; i < productReads.length; i += 1) {
            const entry = productReads[i];
            const pd = entry.snap.data() || {};
            const unitPrice = Number(pd.price || 0);
            const totalAmount = unitPrice * entry.qty;
            const platformFeeAmount = Math.round((totalAmount * feeRate) / 100);
            const netSellerAmount = Math.max(0, totalAmount - platformFeeAmount);
            const shopOrderId = `ord-sbx-${Date.now()}-${i}`.slice(0, 128);

            tx.update(entry.snap.ref, {
              stock: Number(pd.stock || 0) - entry.qty,
              soldCount: Number(pd.soldCount || 0) + entry.qty,
              updatedAt: FieldValue.serverTimestamp(),
            });

            tx.set(adminDb.collection('shop_orders').doc(shopOrderId), {
              orderCode: shopOrderCode,
              buyerUid: authUser.uid,
              buyerName,
              buyerPhone,
              shippingAddress,
              productId: entry.productId,
              productTitle: String(pd.title || '').slice(0, 120),
              sellerUid: String(pd.sellerUid || ''),
              sellerName: String(pd.sellerName || 'Người bán').slice(0, 80),
              quantity: entry.qty,
              unitPrice,
              totalAmount,
              platformFeeAmount,
              netSellerAmount,
              status: 'paid',
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          tx.set(adminDb.collection('wallet_transactions').doc(`tx-sbx-shopbuy-${Date.now()}`), {
            uid: authUser.uid,
            type: 'match_fee',
            title: `[SANDBOX] Mua hàng Shop (${String(pData.gateway)}) · #${shopOrderCode}`.slice(0, 140),
            amount: -gross,
            status: 'completed',
            orderCode: shopOrderCode,
            isSandbox: true,
            createdAt: FieldValue.serverTimestamp(),
          });

          return { status: 'paid', type: 'shop_payment', orderCode: shopOrderCode };
        }

        tx.update(payRef, {
          status: 'paid',
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        // Case A: Sandbox Match Payment
        if (isValidSafeId(pData.applicationId)) {
          const appRef = adminDb.collection('match_applications').doc(String(pData.applicationId));
          const appSnap = await tx.get(appRef);
          if (appSnap.exists) {
            const aData = appSnap.data() || {};
            const ownerId = String(aData.ownerId || pData.ownerId || '');
            const ownerShare = Number(pData.netOwnerAmount || 0);
            const feeAmount = Number(pData.platformFeeAmount || 0);

            tx.update(appRef, {
              status: 'paid',
              paymentStatus: 'paid',
              updatedAt: FieldValue.serverTimestamp(),
            });

            if (isValidSafeId(ownerId)) {
              const oWalletRef = adminDb.collection('wallets').doc(ownerId);
              const oWalletSnap = await tx.get(oWalletRef);
              const prevPending = oWalletSnap.exists
                ? Number(oWalletSnap.data()?.pendingBalance || 0)
                : 0;
              if (oWalletSnap.exists) {
                tx.update(oWalletRef, {
                  pendingBalance: prevPending + ownerShare,
                  updatedAt: FieldValue.serverTimestamp(),
                });
              } else {
                tx.set(oWalletRef, {
                  uid: ownerId,
                  availableBalance: 0,
                  pendingBalance: ownerShare,
                  totalEarned: 0,
                  totalSpent: 0,
                  updatedAt: FieldValue.serverTimestamp(),
                });
              }
            }

            const txId = `tx-sbx-${Date.now()}`;
            tx.set(adminDb.collection('transactions').doc(txId), {
              uid: authUser.uid,
              ownerId,
              matchId: String(aData.matchId || ''),
              applicationId: String(pData.applicationId),
              paymentId,
              type: 'match_payment',
              grossAmount: gross,
              platformFeeAmount: feeAmount,
              netOwnerAmount: ownerShare,
              status: 'completed',
              isSandbox: true,
              description: `[SANDBOX] Thanh toán ${String(pData.gateway)} · ${String(aData.matchTitle || '')}`.slice(0, 200),
              createdAt: FieldValue.serverTimestamp(),
            });

            tx.set(adminDb.collection('wallet_transactions').doc(txId), {
              uid: authUser.uid,
              type: 'match_fee',
              title: `[SANDBOX] Thanh toán ${String(pData.gateway)} · ${String(aData.matchTitle || '')}`.slice(0, 140),
              amount: -gross,
              status: 'completed',
              matchId: String(aData.matchId || ''),
              orderCode: String(pData.externalOrderCode || ''),
              isSandbox: true,
              createdAt: FieldValue.serverTimestamp(),
            });

            tx.set(adminDb.collection('notifications').doc(), {
              recipientUid: authUser.uid,
              title: '[Sandbox] Thanh toán thử nghiệm thành công',
              message: `Giao dịch thử nghiệm ${gross.toLocaleString('vi-VN')} đ qua ${String(pData.gateway)} cho trận "${String(aData.matchTitle || '')}" đã được xác nhận.`,
              type: 'payment_confirmed',
              matchId: String(aData.matchId || ''),
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
          return { status: 'paid', type: 'match_payment' };
        }

        // Case B: Sandbox Wallet Top-Up
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const walletRef = adminDb.collection('wallets').doc(authUser.uid);
        const [uSnap, wSnap] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);
        const before = wSnap.exists
          ? Number(wSnap.data()?.availableBalance || 0)
          : Number(uSnap.data()?.walletBalance || 0);
        const after = before + gross;

        if (wSnap.exists) {
          tx.update(walletRef, {
            availableBalance: after,
            updatedAt: FieldValue.serverTimestamp(),
          });
        } else {
          tx.set(walletRef, {
            uid: authUser.uid,
            availableBalance: after,
            pendingBalance: 0,
            totalEarned: 0,
            totalSpent: 0,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        if (uSnap.exists) {
          tx.update(userRef, {
            walletBalance: after,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        const txId = `tx-sbx-topup-${Date.now()}`;
        tx.set(adminDb.collection('wallet_transactions').doc(txId), {
          uid: authUser.uid,
          type: 'topup',
          title: `[SANDBOX] Nạp thử nghiệm ${String(pData.gateway)} · ${String(pData.externalOrderCode || '')}`.slice(0, 140),
          amount: gross,
          status: 'completed',
          orderCode: String(pData.externalOrderCode || ''),
          balanceBefore: before,
          balanceAfter: after,
          isSandbox: true,
          createdAt: FieldValue.serverTimestamp(),
        });

        return { status: 'paid', type: 'wallet_topup', balanceAfter: after };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'PAYMENT_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy giao dịch Sandbox.' });
        return;
      }
      if (code === 'ALREADY_PROCESSED') {
        res.status(400).json({ error: 'Giao dịch đã được xử lý trước đó.' });
        return;
      }
      handleBackendError(res, err, 'Không thể xác nhận giao dịch Sandbox.');
    }
  });

  // Create PayOS VietQR wallet top-up order
  app.post('/api/wallet/topup', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const rawAmount = Number(req.body?.amount);

    if (!Number.isInteger(rawAmount) || rawAmount < 2000 || rawAmount > 500000) {
      res.status(400).json({
        error: 'Số tiền nạp phải là số nguyên từ 2.000 VNĐ đến 500.000 VNĐ.',
      });
      return;
    }

    const payos = getPayOSConfig();
    if (!payos.configured) {
      res.status(503).json({
        code: 'PAYOS_NOT_CONFIGURED',
        error:
          'Cổng thanh toán PayOS chưa được cấu hình (PAYOS_CLIENT_ID, PAYOS_API_KEY, PAYOS_CHECKSUM_KEY). Bạn có thể chuyển sang tab Sandbox để thử nghiệm.',
      });
      return;
    }

    const randSuffix = Math.floor(100 + Math.random() * 900);
    const orderCode = Number(`${Math.floor(Date.now() / 1000)}${randSuffix}`);
    const description = `FMH ${String(orderCode).slice(-9)}`.slice(0, 25);
    const expiredAt = Math.floor(Date.now() / 1000) + 15 * 60;
    const baseUrl = getAppBaseUrl(req);
    const returnUrl = `${baseUrl}/?walletOrder=${orderCode}&status=return`;
    const cancelUrl = `${baseUrl}/?walletOrder=${orderCode}&status=cancel`;

    const signature = createPayOSSignature(
      { amount: rawAmount, cancelUrl, description, orderCode, returnUrl },
      payos.checksumKey
    );

    try {
      const payosRes = await fetch(`${payos.baseUrl}/v2/payment-requests`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': payos.clientId,
          'x-api-key': payos.apiKey,
        },
        body: JSON.stringify({
          orderCode,
          amount: rawAmount,
          description,
          buyerName: (authUser.name || 'Football Match Hub').slice(0, 80),
          buyerEmail: (authUser.email || '').slice(0, 160),
          items: [{ name: `Nap vi Football Match Hub #${orderCode}`, quantity: 1, price: rawAmount }],
          cancelUrl,
          returnUrl,
          expiredAt,
          signature,
        }),
      });

      const payosJson = (await payosRes.json()) as {
        code?: string;
        desc?: string;
        data?: {
          bin?: string;
          accountNumber?: string;
          accountName?: string;
          description?: string;
          paymentLinkId?: string;
          expiredAt?: number;
          checkoutUrl?: string;
          qrCode?: string;
        };
      };

      if (!payosRes.ok || payosJson.code !== '00' || !payosJson.data?.qrCode) {
        res.status(502).json(buildPayOSGatewayErrorResponse(payosJson));
        return;
      }

      const d = payosJson.data;
      const finalExpiredAt = typeof d.expiredAt === 'number' ? d.expiredAt : expiredAt;
      const orderDoc = {
        orderCode,
        uid: authUser.uid,
        userEmail: String(authUser.email || '').slice(0, 160),
        userDisplayName: String(authUser.name || 'Cầu thủ').slice(0, 80),
        amount: rawAmount,
        description: String(d.description || description).slice(0, 120),
        status: 'PENDING',
        gateway: 'payos_vietqr',
        isSandbox: false,
        purpose: 'wallet_topup',
        paymentLinkId: String(d.paymentLinkId || '').slice(0, 128),
        checkoutUrl: String(d.checkoutUrl || '').slice(0, 500),
        qrCode: String(d.qrCode || '').slice(0, 1000),
        bin: String(d.bin || '').slice(0, 32),
        accountNumber: String(d.accountNumber || '').slice(0, 64),
        accountName: String(d.accountName || '').slice(0, 120),
        expiredAt: finalExpiredAt,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      await adminDb.collection('wallet_orders').doc(String(orderCode)).set(orderDoc);
      const qrDataUrl = await QRCode.toDataURL(orderDoc.qrCode, { width: 320, margin: 2 });

      res.status(201).json({
        order: {
          ...orderDoc,
          qrDataUrl,
          createdAt: new Date().toISOString(),
          createdAtFormatted: formatViDateTime(null),
        },
      });
    } catch (err) {
      handleBackendError(res, err, 'Lỗi kết nối máy chủ khi tạo đơn nạp PayOS.');
    }
  });

  app.get('/api/wallet/orders/:orderCode/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const orderCodeNum = Number(req.params.orderCode);
    if (!Number.isInteger(orderCodeNum) || orderCodeNum <= 0) {
      res.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
      return;
    }

    try {
      const orderSnap = await adminDb.collection('wallet_orders').doc(String(orderCodeNum)).get();
      if (!orderSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đơn nạp tiền.' });
        return;
      }

      const orderOwnerUid = String(orderSnap.data()?.uid || '');
      const isAdmin = await isAdminDecodedUser(authUser);
      if (orderOwnerUid !== authUser.uid && !isAdmin) {
        res.status(403).json({ error: 'Bạn không có quyền xem đơn hàng này.' });
        return;
      }

      const synced = await fetchAndSyncPayOSOrder(orderCodeNum);
      res.json({ order: synced });
    } catch (err) {
      handleBackendError(res, err, 'Không thể kiểm tra trạng thái đơn PayOS.');
    }
  });

  app.post('/api/wallet/orders/:orderCode/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const orderCodeNum = Number(req.params.orderCode);
    if (!Number.isInteger(orderCodeNum) || orderCodeNum <= 0) {
      res.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
      return;
    }

    try {
      const orderRef = adminDb.collection('wallet_orders').doc(String(orderCodeNum));
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đơn nạp tiền.' });
        return;
      }

      const orderData = orderSnap.data() || {};
      const isAdmin = await isAdminDecodedUser(authUser);
      if (String(orderData.uid) !== authUser.uid && !isAdmin) {
        res.status(403).json({ error: 'Bạn không có quyền hủy đơn hàng này.' });
        return;
      }

      if (orderData.status !== 'PENDING') {
        res.status(400).json({ error: `Đơn hàng đang ở trạng thái ${orderData.status}, không thể hủy.` });
        return;
      }

      const payos = getPayOSConfig();
      if (payos.configured) {
        try {
          await fetch(`${payos.baseUrl}/v2/payment-requests/${orderCodeNum}/cancel`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-client-id': payos.clientId,
              'x-api-key': payos.apiKey,
            },
            body: JSON.stringify({ cancellationReason: 'Nguoi dung huy don' }),
          });
        } catch (err) {
          console.error('PayOS cancel error:', err);
        }
      }

      await orderRef.update({
        status: 'CANCELLED',
        updatedAt: FieldValue.serverTimestamp(),
      });

      const synced = await fetchAndSyncPayOSOrder(orderCodeNum);
      res.json({ order: synced });
    } catch (err) {
      handleBackendError(res, err, 'Không thể hủy đơn hàng.');
    }
  });

  // General Wallet Withdrawal — Automatic PayOS Payout (for any non-banned authenticated user)
  app.post('/api/wallet/withdrawals', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const amount = Number(req.body?.amount);
    const bankName = String(req.body?.bankName || '').trim().slice(0, 80);
    const bankBin = String(req.body?.bankBin || '').trim().slice(0, 12);
    const bankAccountNumber = String(req.body?.bankAccountNumber || '').trim().slice(0, 32);
    const accountHolderName = String(req.body?.accountHolderName || '').trim().slice(0, 80);

    if (!Number.isInteger(amount) || amount < AUTO_PAYOUT_MIN || amount > AUTO_PAYOUT_MAX) {
      res.status(400).json({
        error: `Số tiền rút tự động hợp lệ từ ${AUTO_PAYOUT_MIN.toLocaleString('vi-VN')} đ đến ${AUTO_PAYOUT_MAX.toLocaleString('vi-VN')} đ mỗi lần.`,
      });
      return;
    }
    if (
      bankName.length < 2 ||
      bankAccountNumber.length < 4 ||
      !/^[a-zA-Z0-9\- ]{4,32}$/.test(bankAccountNumber) ||
      accountHolderName.length < 2
    ) {
      res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Tên ngân hàng, Số tài khoản nhận hợp lệ và Tên chủ tài khoản.',
      });
      return;
    }

    try {
      const result = await executeAutoPayOSPayout({
        uid: authUser.uid,
        fallbackDisplayName: authUser.name || 'Thành viên',
        amount,
        bankName,
        bankBinInput: bankBin,
        bankAccountNumber,
        accountHolderName,
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number })?.httpStatus;
      const errCode = (err as { code?: string })?.code;
      if (httpStatus && err instanceof Error) {
        res.status(httpStatus).json({ code: errCode, error: err.message });
        return;
      }
      handleBackendError(res, err, 'Không thể thực hiện rút tiền tự động qua PayOS Payout.');
    }
  });

  // Sync live PayOS Payout status for a withdrawal currently in PROCESSING / APPROVED state
  app.post(
    '/api/wallet/withdrawals/:withdrawalId/sync-payout',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const withdrawalId = String(req.params.withdrawalId || '');
      if (!isValidSafeId(withdrawalId)) {
        res.status(400).json({ error: 'Mã yêu cầu rút tiền không hợp lệ.' });
        return;
      }

      const payosClient = createPayOSPayoutClient();
      if (!payosClient) {
        res.status(503).json({ error: 'PayOS Payout chưa được cấu hình.' });
        return;
      }

      try {
        const wRef = adminDb.collection('withdrawals').doc(withdrawalId);
        const wSnap = await wRef.get();
        if (!wSnap.exists) {
          res.status(404).json({ error: 'Không tìm thấy lệnh rút tiền.' });
          return;
        }
        const wd = wSnap.data() || {};
        const isAdmin = await isAdminDecodedUser(authUser);
        if (String(wd.ownerUid || '') !== authUser.uid && !isAdmin) {
          res.status(403).json({ error: 'Bạn không có quyền kiểm tra lệnh rút tiền này.' });
          return;
        }

        const payoutId = extractPayoutIdFromNote(String(wd.adminNote || ''));
        if (!payoutId) {
          res.status(400).json({ error: 'Lệnh rút này chưa gắn mã PayOS Payout.' });
          return;
        }

        const payout = await payosClient.payouts.get(payoutId);
        const firstTx = payout.transactions?.[0];
        const txState = String(firstTx?.state || '');
        const approvalState = String(payout.approvalState || '');

        if (approvalState === 'COMPLETED' || txState === 'SUCCEEDED') {
          const refPart = firstTx?.reference ? ` · Ref: ${firstTx.reference}` : '';
          await wRef.update({
            status: 'paid',
            adminNote: `Đã tự động chuyển khoản qua PayOS Payout #${payout.id}${refPart}`.slice(0, 300),
            processedAt: FieldValue.serverTimestamp(),
          });
          res.json({ ok: true, status: 'paid', approvalState, txState });
          return;
        }

        if (
          ['FAILED', 'CANCELLED', 'REJECTED'].includes(approvalState) ||
          ['FAILED', 'CANCELLED', 'REVERSED'].includes(txState)
        ) {
          const failMsg =
            firstTx?.errorMessage || firstTx?.errorCode || `${approvalState}/${txState}`;
          await adminDb.runTransaction(async (tx) => {
            const freshSnap = await tx.get(wRef);
            if (!freshSnap.exists || freshSnap.data()?.status === 'rejected') return;
            const ownerUid = String(wd.ownerUid || '');
            const amt = Number(wd.amount || 0);
            const walletRef = adminDb.collection('wallets').doc(ownerUid);
            const userRef = adminDb.collection('users').doc(ownerUid);
            const [owSnap, ouSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);
            const before = owSnap.exists ? Number(owSnap.data()?.availableBalance || 0) : 0;
            const after = before + amt;
            tx.update(wRef, {
              status: 'rejected',
              adminNote: `PayOS Payout thất bại (${failMsg}) · Đã hoàn ví`.slice(0, 300),
              processedAt: FieldValue.serverTimestamp(),
            });
            if (owSnap.exists) {
              tx.update(walletRef, { availableBalance: after, updatedAt: FieldValue.serverTimestamp() });
            }
            if (ouSnap.exists) {
              tx.update(userRef, { walletBalance: after, updatedAt: FieldValue.serverTimestamp() });
            }
            const suffix = Math.floor(100 + Math.random() * 900);
            tx.set(adminDb.collection('wallet_transactions').doc(`tx-wd-sync-${Date.now()}-${suffix}`), {
              uid: ownerUid,
              type: 'refund',
              title: `Hoàn tiền lệnh PayOS Payout thất bại (#${withdrawalId})`.slice(0, 140),
              amount: amt,
              status: 'refunded',
              balanceBefore: before,
              balanceAfter: after,
              createdAt: FieldValue.serverTimestamp(),
            });
          });
          res.json({ ok: true, status: 'rejected', approvalState, txState });
          return;
        }

        res.json({ ok: true, status: String(wd.status || 'approved'), approvalState, txState });
      } catch (err) {
        handleBackendError(res, err, 'Không thể đồng bộ trạng thái PayOS Payout.');
      }
    }
  );

  // Cancel user's own pending withdrawal & refund atomically
  app.post(
    '/api/wallet/withdrawals/:withdrawalId/cancel',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const withdrawalId = String(req.params.withdrawalId || '');
      if (!isValidSafeId(withdrawalId)) {
        res.status(400).json({ error: 'Mã yêu cầu rút tiền không hợp lệ.' });
        return;
      }

      try {
        const result = await adminDb.runTransaction(async (tx) => {
          const wRef = adminDb.collection('withdrawals').doc(withdrawalId);
          const wSnap = await tx.get(wRef);
          if (!wSnap.exists) throw new Error('NOT_FOUND');

          const wd = wSnap.data() || {};
          if (String(wd.ownerUid || '') !== authUser.uid) {
            throw new Error('FORBIDDEN');
          }
          if (wd.status !== 'pending') {
            throw new Error('NOT_PENDING');
          }

          const amount = Number(wd.amount || 0);
          const walletRef = adminDb.collection('wallets').doc(authUser.uid);
          const userRef = adminDb.collection('users').doc(authUser.uid);
          const [owSnap, ouSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);

          const before = owSnap.exists ? Number(owSnap.data()?.availableBalance || 0) : 0;
          const after = before + amount;

          tx.update(wRef, {
            status: 'rejected',
            adminNote: 'Người dùng tự hủy lệnh rút tiền',
            processedAt: FieldValue.serverTimestamp(),
          });

          if (owSnap.exists) {
            tx.update(walletRef, {
              availableBalance: after,
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else {
            tx.set(walletRef, {
              uid: authUser.uid,
              availableBalance: after,
              pendingBalance: 0,
              totalEarned: 0,
              totalSpent: 0,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (ouSnap.exists) {
            tx.update(userRef, {
              walletBalance: after,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          const suffix = Math.floor(100 + Math.random() * 900);
          tx.set(adminDb.collection('wallet_transactions').doc(`tx-wd-cancel-${Date.now()}-${suffix}`), {
            uid: authUser.uid,
            type: 'refund',
            title: `Hủy lệnh rút tiền #${withdrawalId} · Hoàn lại số dư`.slice(0, 140),
            amount,
            status: 'refunded',
            balanceBefore: before,
            balanceAfter: after,
            createdAt: FieldValue.serverTimestamp(),
          });

          return { availableBalance: after };
        });

        res.json({ ok: true, ...result });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'NOT_FOUND') {
          res.status(404).json({ error: 'Không tìm thấy yêu cầu rút tiền.' });
          return;
        }
        if (code === 'FORBIDDEN') {
          res.status(403).json({ error: 'Bạn không có quyền hủy yêu cầu này.' });
          return;
        }
        if (code === 'NOT_PENDING') {
          res.status(400).json({ error: 'Chỉ có thể hủy yêu cầu đang ở trạng thái chờ duyệt.' });
          return;
        }
        handleBackendError(res, err, 'Không thể hủy yêu cầu rút tiền.');
      }
    }
  );

  // Official PayOS Webhook
  app.post('/api/payos/webhook', async (req, res) => {
    const payos = getPayOSConfig();
    if (!payos.configured) {
      res.status(503).json({ error: 'PayOS chưa được cấu hình.' });
      return;
    }

    const body = req.body as {
      code?: string;
      desc?: string;
      success?: boolean;
      data?: Record<string, unknown>;
      signature?: string;
    };

    if (!body || typeof body !== 'object' || (!body.data && body.signature === undefined)) {
      res.status(200).json({ success: true, verifiedPing: true });
      return;
    }

    if (!body.data || typeof body.signature !== 'string') {
      res.status(400).json({ error: 'Dữ liệu webhook không hợp lệ.' });
      return;
    }

    if (!verifyPayOSSignature(body.data, body.signature, payos.checksumKey)) {
      res.status(401).json({ error: 'Chữ ký webhook PayOS không hợp lệ.' });
      return;
    }

    const orderCode = Number(body.data.orderCode);
    const amount = Number(body.data.amount);
    const dataCode = String(body.data.code || '');
    const reference = String(body.data.reference || `WH-${orderCode}`);

    if (!Number.isInteger(orderCode) || orderCode <= 0) {
      res.status(200).json({ success: true, ignored: true });
      return;
    }

    if (body.code !== '00' || body.success !== true || dataCode !== '00') {
      res.status(200).json({ success: true, status: 'not_paid' });
      return;
    }

    try {
      const result = await creditPayOSOrderAtomically({
        orderCode,
        paidAmount: amount,
        reference,
      });

      if (result.outcome === 'amount_mismatch') {
        res.status(400).json({ error: 'Số tiền thanh toán không khớp với đơn hàng.' });
        return;
      }

      res.status(200).json({ success: true, outcome: result.outcome });
    } catch (err) {
      handleBackendError(res, err, 'Lỗi xử lý giao dịch webhook.');
    }
  });

  // Pair another Team Owner's active team with a match currently waiting for an opponent
  app.post('/api/matches/:matchId/pair-team', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    const opponentTeamId = String(req.body?.opponentTeamId || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 200);

    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }
    if (!isValidSafeId(opponentTeamId)) {
      res.status(400).json({ error: 'Vui lòng chọn đội bóng hợp lệ để ghép trận.' });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const matchRef = adminDb.collection('matches').doc(matchId);
        const teamRef = adminDb.collection('teams').doc(opponentTeamId);

        const [userSnap, matchSnap, teamSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(matchRef),
          tx.get(teamRef),
        ]);

        if (!userSnap.exists) throw new Error('USER_NOT_FOUND');
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');
        if (!teamSnap.exists) throw new Error('TEAM_NOT_FOUND');

        const uData = userSnap.data() || {};
        if (uData.isBanned) throw new Error('USER_BANNED');

        const mData = matchSnap.data() || {};
        if (mData.status !== 'open') throw new Error('MATCH_NOT_OPEN');
        if (mData.pairingStatus && mData.pairingStatus !== 'waiting_opponent') {
          throw new Error('ALREADY_MATCHED');
        }
        if (String(mData.ownerId || '') === authUser.uid) {
          throw new Error('CANNOT_PAIR_OWN_MATCH');
        }
        if (String(mData.teamId || '') === opponentTeamId) {
          throw new Error('SAME_TEAM');
        }

        const tData = teamSnap.data() || {};
        if (String(tData.ownerId || '') !== authUser.uid) {
          throw new Error('TEAM_FORBIDDEN');
        }
        if (tData.status === 'cancelled' || tData.status === 'cancel_pending') {
          throw new Error('TEAM_INACTIVE');
        }

        const opponentTeamName = String(tData.name || 'Đội đối thủ').trim().slice(0, 80);
        const opponentOwnerName = String(uData.displayName || authUser.name || 'Chủ đội')
          .trim()
          .slice(0, 80);
        const hostOwnerId = String(mData.ownerId || '');
        const hostTeamName = String(mData.teamName || 'Đội chủ nhà').trim().slice(0, 80);
        const matchTitle = String(mData.title || '').trim().slice(0, 120);

        tx.update(matchRef, {
          pairingStatus: 'matched',
          opponentTeamId,
          opponentTeamName,
          opponentOwnerId: authUser.uid,
          opponentOwnerName,
          matchedAt: FieldValue.serverTimestamp(),
          pitchBookingStatus: 'pending_booking',
          updatedAt: FieldValue.serverTimestamp(),
        });

        const nowMs = Date.now();
        if (isValidSafeId(hostOwnerId)) {
          tx.set(adminDb.collection('notifications').doc(`notif-pair-host-${nowMs}-${matchId.slice(0, 16)}`), {
            recipientUid: hostOwnerId,
            title: 'Đã có đội xác nhận ghép trận — Hãy thống nhất & đặt sân!',
            message: `${opponentTeamName} (${opponentOwnerName}) đã xác nhận ghép trận "${matchTitle}". Hãy vào khung chat hai chủ đội để thống nhất sân và liên hệ sân bóng đặt sân.${note ? ` Lời nhắn: ${note}` : ''}`.slice(0, 300),
            type: 'system',
            matchId,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          if (note) {
            tx.set(matchRef.collection('owner_chat').doc(`msg-pair-${nowMs}`), {
              matchId,
              participants: [hostOwnerId, authUser.uid].sort(),
              senderUid: authUser.uid,
              senderName: opponentOwnerName,
              senderTeamName: opponentTeamName,
              senderRole: 'opponent',
              text: note.slice(0, 600),
              createdAt: FieldValue.serverTimestamp(),
            });
          }
        }

        tx.set(adminDb.collection('notifications').doc(`notif-pair-opp-${nowMs}-${matchId.slice(0, 16)}`), {
          recipientUid: authUser.uid,
          title: 'Xác nhận ghép trận thành công!',
          message: `Đội ${opponentTeamName} đã ghép kèo với ${hostTeamName} (${matchTitle}). Hãy vào khung chat với chủ đội chủ nhà để thống nhất sân bóng.`.slice(0, 300),
          type: 'system',
          matchId,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          matchId,
          pairingStatus: 'matched' as const,
          pitchBookingStatus: 'pending_booking' as const,
          opponentTeamId,
          opponentTeamName,
          opponentOwnerId: authUser.uid,
          opponentOwnerName,
        };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_BANNED') {
        res.status(403).json({ error: 'Tài khoản của bạn đang bị khóa.' });
        return;
      }
      if (code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (code === 'TEAM_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy đội bóng của bạn.' });
        return;
      }
      if (code === 'TEAM_FORBIDDEN') {
        res.status(403).json({ error: 'Bạn chỉ có thể dùng đội bóng do mình làm chủ để ghép trận.' });
        return;
      }
      if (code === 'TEAM_INACTIVE') {
        res.status(400).json({ error: 'Đội bóng này đang chờ hủy hoặc đã ngừng hoạt động.' });
        return;
      }
      if (code === 'MATCH_NOT_OPEN') {
        res.status(400).json({ error: 'Trận đấu này không còn ở trạng thái đang mở để ghép kèo.' });
        return;
      }
      if (code === 'ALREADY_MATCHED') {
        res.status(409).json({ error: 'Trận đấu này đã có đội khác ghép kèo trước đó.' });
        return;
      }
      if (code === 'CANNOT_PAIR_OWN_MATCH' || code === 'SAME_TEAM') {
        res.status(400).json({ error: 'Bạn không thể tự ghép trận với chính trận đấu của đội mình.' });
        return;
      }
      handleBackendError(res, err, 'Không thể ghép trận cho đội bóng lúc này.');
    }
  });

  // Unpair an opponent team and move the match back to waiting_opponent
  app.post('/api/matches/:matchId/unpair-team', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);

      const result = await adminDb.runTransaction(async (tx) => {
        const matchRef = adminDb.collection('matches').doc(matchId);
        const matchSnap = await tx.get(matchRef);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }
        if (mData.pairingStatus !== 'matched') {
          throw new Error('NOT_MATCHED');
        }

        const hostOwnerId = String(mData.ownerId || '');
        const opponentOwnerId = String(mData.opponentOwnerId || '');
        if (authUser.uid !== hostOwnerId && authUser.uid !== opponentOwnerId && !isAdmin) {
          throw new Error('FORBIDDEN');
        }

        tx.update(matchRef, {
          pairingStatus: 'waiting_opponent',
          opponentTeamId: '',
          opponentTeamName: '',
          opponentOwnerId: '',
          opponentOwnerName: '',
          matchedAt: null,
          pitchBookingStatus: 'pending_booking',
          pitchBookingNote: '',
          pitchBookedAt: null,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const matchTitle = String(mData.title || '').trim().slice(0, 120);
        const opponentTeamName = String(mData.opponentTeamName || 'Đội đối thủ').trim().slice(0, 80);
        const hostTeamName = String(mData.teamName || 'Đội chủ nhà').trim().slice(0, 80);
        const otherUid = authUser.uid === hostOwnerId ? opponentOwnerId : hostOwnerId;

        if (isValidSafeId(otherUid)) {
          tx.set(
            adminDb.collection('notifications').doc(`notif-unpair-${Date.now()}-${matchId.slice(0, 16)}`),
            {
              recipientUid: otherUid,
              title: 'Kèo ghép đội đã được hủy',
              message: `Kèo giữa ${hostTeamName} và ${opponentTeamName} cho trận "${matchTitle}" đã được hủy ghép. Trận đã quay lại mục Trận đang ghép.`.slice(0, 300),
              type: 'system',
              matchId,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            }
          );
        }

        return { matchId, pairingStatus: 'waiting_opponent' as const };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ đội tạo trận hoặc chủ đội đối thủ mới có quyền hủy ghép kèo.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã kết thúc hoặc đã hủy.' });
        return;
      }
      if (code === 'NOT_MATCHED') {
        res.status(400).json({ error: 'Trận đấu hiện đang ở trạng thái chờ ghép đội.' });
        return;
      }
      handleBackendError(res, err, 'Không thể hủy ghép kèo lúc này.');
    }
  });

  // Host Team Owner confirms contacting the pitch and booking the agreed venue after pairing
  app.post('/api/matches/:matchId/confirm-pitch-booking', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    const rawPitchAddress = String(req.body?.pitchAddress || '').trim().slice(0, 200);
    const rawPitchPhone = String(req.body?.pitchPhone || '').trim().slice(0, 32);
    const pitchBookingNote = String(req.body?.pitchBookingNote || '').trim().slice(0, 300);

    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const matchRef = adminDb.collection('matches').doc(matchId);
        const matchSnap = await tx.get(matchRef);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }
        if (String(mData.ownerId || '') !== authUser.uid) {
          throw new Error('HOST_ONLY');
        }
        if (mData.pairingStatus !== 'matched' || !mData.opponentOwnerId) {
          throw new Error('NOT_MATCHED');
        }

        const agreedAddress = rawPitchAddress || String(mData.pitchAddress || '').trim().slice(0, 200);
        const candidatePitchPhone = (rawPitchPhone || String(mData.pitchPhone || '')).replace(/[\s\-().]+/g, '');
        if (!/^\+?\d{9,15}$/.test(candidatePitchPhone)) {
          throw new Error('INVALID_PITCH_PHONE');
        }
        const hostOwnerName = String(mData.ownerName || authUser.name || 'Chủ đội chủ nhà')
          .trim()
          .slice(0, 80);
        const hostTeamName = String(mData.teamName || 'Đội chủ nhà').trim().slice(0, 80);
        const opponentOwnerId = String(mData.opponentOwnerId || '');
        const matchTitle = String(mData.title || '').trim().slice(0, 120);

        tx.update(matchRef, {
          pitchAddress: agreedAddress,
          pitchPhone: candidatePitchPhone,
          pitchBookingStatus: 'booked',
          pitchBookingNote,
          pitchBookedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const nowMs = Date.now();
        if (isValidSafeId(opponentOwnerId)) {
          tx.set(matchRef.collection('owner_chat').doc(`msg-booked-${nowMs}`), {
            matchId,
            participants: [authUser.uid, opponentOwnerId].sort(),
            senderUid: authUser.uid,
            senderName: hostOwnerName,
            senderTeamName: hostTeamName,
            senderRole: 'host',
            text: `Đã liên hệ sân (SĐT: ${candidatePitchPhone}) và xác nhận đặt sân: ${agreedAddress}${pitchBookingNote ? ` — Ghi chú: ${pitchBookingNote}` : ''}`.slice(0, 600),
            createdAt: FieldValue.serverTimestamp(),
          });

          tx.set(
            adminDb.collection('notifications').doc(`notif-booked-${nowMs}-${matchId.slice(0, 16)}`),
            {
              recipientUid: opponentOwnerId,
              title: 'Người tạo tìm trận đã đặt sân xong!',
              message: `${hostTeamName} đã xác nhận đặt sân cho trận "${matchTitle}" tại ${agreedAddress} (SĐT sân: ${candidatePitchPhone}).${pitchBookingNote ? ` (${pitchBookingNote})` : ''}`.slice(0, 300),
              type: 'system',
              matchId,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            }
          );
        }

        return {
          matchId,
          pitchAddress: agreedAddress,
          pitchPhone: candidatePitchPhone,
          pitchBookingStatus: 'booked' as const,
          pitchBookingNote,
        };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (code === 'HOST_ONLY') {
        res.status(403).json({ error: 'Chỉ người tạo tìm trận (đội chủ nhà) mới có quyền xác nhận đã đặt sân.' });
        return;
      }
      if (code === 'INVALID_PITCH_PHONE') {
        res.status(400).json({ error: 'Vui lòng nhập số điện thoại sân bóng hợp lệ (bắt buộc).' });
        return;
      }
      if (code === 'NOT_MATCHED') {
        res.status(400).json({ error: 'Cần có chủ đội khác xác nhận ghép trận trước khi chốt đặt sân.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã kết thúc hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể xác nhận đặt sân lúc này.');
    }
  });

  // Complete a match, verify attendance, compute 5% profit-based platform fee (after pitch rental), award Football Reward, and settle owner balance
  app.post('/api/matches/:matchId/complete', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }

    const rawPresentPlayerUids = Array.isArray(req.body?.presentPlayerUids)
      ? (req.body.presentPlayerUids as unknown[])
          .map((u) => String(u || '').trim())
          .filter((u) => isValidSafeId(u))
      : null;

    const hasPitchRentalOverride =
      req.body?.pitchRentalFee !== undefined && req.body?.pitchRentalFee !== null && req.body?.pitchRentalFee !== '';
    let pitchRentalOverride: number | null = null;
    if (hasPitchRentalOverride) {
      const parsedPitchFee = Number(req.body.pitchRentalFee);
      if (!Number.isFinite(parsedPitchFee) || parsedPitchFee < 0 || parsedPitchFee > 100000000) {
        res.status(400).json({ error: 'Chi phí thuê sân phải nằm trong khoảng 0 đ đến 100.000.000 đ.' });
        return;
      }
      pitchRentalOverride = Math.round(parsedPitchFee);
    }

    try {
      const [isAdmin, settings] = await Promise.all([
        isAdminDecodedUser(authUser),
        getPlatformSettings(),
      ]);
      const feeRate = Number(settings.platformFeePercent ?? DEFAULT_PROFIT_FEE_PERCENT);

      const result = await adminDb.runTransaction(async (tx) => {
        // Phase 1: STRICTLY ALL READS BEFORE WRITES
        const matchRef = adminDb.collection('matches').doc(matchId);
        const completedMatchRef = adminDb.collection('completed_matches').doc(matchId);
        const appsQuery = adminDb
          .collection('match_applications')
          .where('matchId', '==', matchId);

        const [matchSnap, completedMatchSnap, appsSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(completedMatchRef),
          tx.get(appsQuery),
        ]);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        if (String(mData.ownerId) !== authUser.uid && !isAdmin) throw new Error('FORBIDDEN');
        if (completedMatchSnap.exists || mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }

        const ownerId = String(mData.ownerId || '');
        const matchTitle = String(mData.title || '');
        const activePaidDocs = appsSnap.docs.filter((d) => {
          const ad = d.data() || {};
          return ad.status === 'paid' && ad.paymentStatus === 'paid';
        });
        const withdrawnDocs = appsSnap.docs.filter((d) => {
          const ad = d.data() || {};
          return ad.status === 'withdrawn';
        });
        const withdrawnFeeDocs = withdrawnDocs.filter(
          (d) =>
            Number(d.data()?.cancellationFeeAmount || 0) > 0 ||
            Number(d.data()?.ownerRetainedFeeAmount || 0) > 0
        );

        // Total collected from players (active paid tickets + retained cancellation fees)
        const activeCollected = activePaidDocs.reduce(
          (sum, d) =>
            sum + Math.max(0, Math.round(Number(d.data()?.ticketPrice || d.data()?.totalPayable || 0))),
          0
        );
        const retainedCancellationCollected = withdrawnFeeDocs.reduce(
          (sum, d) =>
            sum +
            Math.max(
              0,
              Math.round(
                Number(d.data()?.cancellationFeeAmount ?? d.data()?.ownerRetainedFeeAmount ?? 0)
              )
            ),
          0
        );
        const totalCollected = activeCollected + retainedCancellationCollected;

        // Track escrow balance currently held in owner.pendingBalance (handles both new 100% escrow and legacy pre-update matches)
        const activeOwnerShare = activePaidDocs.reduce(
          (sum, d) => sum + Math.max(0, Math.round(Number(d.data()?.ownerShareAmount || 0))),
          0
        );
        const retainedFeeShare = withdrawnFeeDocs.reduce(
          (sum, d) => sum + Math.max(0, Math.round(Number(d.data()?.ownerRetainedFeeAmount || 0))),
          0
        );
        const escrowPendingForMatch = activeOwnerShare + retainedFeeShare;

        const pitchRentalFee =
          pitchRentalOverride !== null
            ? pitchRentalOverride
            : Math.max(0, Math.round(Number(mData.organizationCost || 0)));

        // Exact Website Fee Formula:
        // teamProfit = totalCollected - pitchRentalFee
        // platformFee = Math.max(0, teamProfit) * (feeRate / 100) [5% default, 0 if profit <= 0]
        // ownerReceives = teamProfit - platformFee
        const feeBreakdown = calculateMatchFeeBreakdown({
          totalCollected,
          pitchRentalFee,
          platformFeeRate: feeRate,
        });

        const teamId = String(mData.teamId || '');
        const teamRef = isValidSafeId(teamId) ? adminDb.collection('teams').doc(teamId) : null;
        const ownerWalletRef =
          isValidSafeId(ownerId) && (totalCollected > 0 || escrowPendingForMatch > 0)
            ? adminDb.collection('wallets').doc(ownerId)
            : null;
        const ownerUserRef =
          isValidSafeId(ownerId) && (totalCollected > 0 || escrowPendingForMatch > 0)
            ? adminDb.collection('users').doc(ownerId)
            : null;

        // Deduplicate by playerUid so every account can receive at most ONE attendance & reward per match
        const paidAppByUid = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
        for (const d of activePaidDocs) {
          const uid = String(d.data()?.playerUid || '');
          if (isValidSafeId(uid) && !paidAppByUid.has(uid)) {
            paidAppByUid.set(uid, d);
          }
        }
        const uniquePaidUids = Array.from(paidAppByUid.keys());

        const withdrawnAppByUid = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
        for (const d of withdrawnDocs) {
          const uid = String(d.data()?.playerUid || '');
          if (isValidSafeId(uid) && !paidAppByUid.has(uid) && !withdrawnAppByUid.has(uid)) {
            withdrawnAppByUid.set(uid, d);
          }
        }
        const uniqueWithdrawnUids = Array.from(withdrawnAppByUid.keys());

        const playerUserRefs = uniquePaidUids.map((uid) => adminDb.collection('users').doc(uid));
        const playerRewardWalletRefs = uniquePaidUids.map((uid) =>
          adminDb.collection('user_reward_wallets').doc(uid)
        );
        const playerRewardTxRefs = uniquePaidUids.map((uid) =>
          adminDb.collection('reward_transactions').doc(`rtx-match-${matchId}-${uid}`.slice(0, 128))
        );
        const playerAttendanceRefs = uniquePaidUids.map((uid) =>
          adminDb.collection('match_attendance').doc(`${matchId}_${uid}`.slice(0, 128))
        );
        const withdrawnAttendanceRefs = uniqueWithdrawnUids.map((uid) =>
          adminDb.collection('match_attendance').doc(`${matchId}_${uid}`.slice(0, 128))
        );

        const [
          teamSnap,
          owSnap,
          ouSnap,
          playerUserSnaps,
          playerRewardWalletSnaps,
          playerRewardTxSnaps,
          playerAttendanceSnaps,
          withdrawnAttendanceSnaps,
        ] = await Promise.all([
          teamRef ? tx.get(teamRef) : Promise.resolve(null),
          ownerWalletRef ? tx.get(ownerWalletRef) : Promise.resolve(null),
          ownerUserRef ? tx.get(ownerUserRef) : Promise.resolve(null),
          Promise.all(playerUserRefs.map((ref) => tx.get(ref))),
          Promise.all(playerRewardWalletRefs.map((ref) => tx.get(ref))),
          Promise.all(playerRewardTxRefs.map((ref) => tx.get(ref))),
          Promise.all(playerAttendanceRefs.map((ref) => tx.get(ref))),
          Promise.all(withdrawnAttendanceRefs.map((ref) => tx.get(ref))),
        ]);

        // Phase 2: ALL WRITES
        let settledAmount = 0;
        if (ownerWalletRef && (totalCollected > 0 || escrowPendingForMatch > 0)) {
          const currAvail = owSnap?.exists ? Number(owSnap.data()?.availableBalance || 0) : 0;
          const currPending = owSnap?.exists ? Number(owSnap.data()?.pendingBalance || 0) : 0;
          const currEarned = owSnap?.exists ? Number(owSnap.data()?.totalEarned || 0) : 0;

          const pendingToRelease = Math.min(currPending, escrowPendingForMatch);
          const alreadyDeductedUpfrontFee = Math.max(0, totalCollected - escrowPendingForMatch);
          const netAdditionalPlatformFee = feeBreakdown.platformFee - alreadyDeductedUpfrontFee;
          // Exact wallet settlement: totalCollected - platformFee (capped cleanly against escrow released)
          const walletSettleAmount = Math.max(
            0,
            Math.min(feeBreakdown.ownerWalletPayout, pendingToRelease - netAdditionalPlatformFee)
          );
          settledAmount = walletSettleAmount;
          const nextAvail = currAvail + walletSettleAmount;
          const nextPending = Math.max(0, currPending - pendingToRelease);

          tx.set(
            ownerWalletRef,
            {
              uid: ownerId,
              availableBalance: nextAvail,
              pendingBalance: nextPending,
              totalEarned: currEarned + walletSettleAmount,
              totalSpent: owSnap?.exists ? Number(owSnap.data()?.totalSpent || 0) : 0,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );

          if (ownerUserRef && ouSnap?.exists) {
            tx.update(ownerUserRef, {
              walletBalance: nextAvail,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (walletSettleAmount > 0 || feeBreakdown.platformFee > 0) {
            tx.set(
              adminDb.collection('wallet_transactions').doc(`tx-settle-${matchId}`.slice(0, 128)),
              {
                uid: ownerId,
                type: 'owner_earning',
                title:
                  feeBreakdown.platformFee > 0
                    ? `Quyết toán trận (Phí web ${feeBreakdown.platformFeeRate}% lợi nhuận: -${feeBreakdown.platformFee.toLocaleString('vi-VN')} đ) · ${matchTitle}`.slice(
                        0,
                        140
                      )
                    : `Quyết toán trận (Phí web 0 đ do lợi nhuận ≤ 0) · ${matchTitle}`.slice(0, 140),
                amount: walletSettleAmount,
                status: 'completed',
                matchId,
                balanceBefore: currAvail,
                balanceAfter: nextAvail,
                createdAt: FieldValue.serverTimestamp(),
              }
            );
          }
        }

        // Persist transparent match settlement transaction for owner income history & website revenue ledger
        if (totalCollected > 0 || pitchRentalFee > 0) {
          tx.set(
            adminDb.collection('transactions').doc(`tx-match-settle-${matchId}`.slice(0, 128)),
            {
              uid: ownerId || authUser.uid,
              ownerId,
              matchId,
              type: 'match_settlement',
              grossAmount: feeBreakdown.totalCollected,
              pitchRentalFee: feeBreakdown.pitchRentalFee,
              teamProfit: feeBreakdown.teamProfit,
              platformFeeRate: feeBreakdown.platformFeeRate,
              platformFeeAmount: feeBreakdown.platformFee,
              ownerReceives: feeBreakdown.ownerReceives,
              netOwnerAmount: settledAmount,
              status: 'completed',
              isSandbox: false,
              description: `Quyết toán trận "${matchTitle}" · Thu ${feeBreakdown.totalCollected.toLocaleString('vi-VN')} đ · Sân ${feeBreakdown.pitchRentalFee.toLocaleString('vi-VN')} đ · Phí web ${feeBreakdown.platformFeeRate}%: ${feeBreakdown.platformFee.toLocaleString('vi-VN')} đ`.slice(
                0,
                220
              ),
              createdAt: FieldValue.serverTimestamp(),
            }
          );
        }

        tx.update(matchRef, {
          status: 'completed',
          organizationCost: pitchRentalFee,
          settlementSummary: {
            totalCollected: feeBreakdown.totalCollected,
            pitchRentalFee: feeBreakdown.pitchRentalFee,
            teamProfit: feeBreakdown.teamProfit,
            platformFeeRate: feeBreakdown.platformFeeRate,
            platformFeeAmount: feeBreakdown.platformFee,
            ownerReceives: feeBreakdown.ownerReceives,
            settledAmount,
          },
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (teamRef && teamSnap?.exists) {
          tx.update(teamRef, {
            matchesCount: Number(teamSnap.data()?.matchesCount || 0) + 1,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        // Attendance verification + Football Reward distribution (+0.1 điểm = 100 VNĐ per present paid player, strictly once)
        const presentSet = rawPresentPlayerUids
          ? new Set(rawPresentPlayerUids)
          : new Set(uniquePaidUids);

        let presentCount = 0;
        let absentCount = 0;
        let rewardedCount = 0;
        let totalVndIssued = 0;

        uniquePaidUids.forEach((uid, idx) => {
          const appDoc = paidAppByUid.get(uid)!;
          const ad = appDoc.data() || {};
          const pUserSnap = playerUserSnaps[idx];
          const pUserData = pUserSnap.exists ? pUserSnap.data() || {} : {};
          const pRewardSnap = playerRewardWalletSnaps[idx];
          const pRewardTxSnap = playerRewardTxSnaps[idx];
          const pAttendanceSnap = playerAttendanceSnaps[idx];

          const playerName = String(pUserData.displayName || ad.playerName || 'Cầu thủ');
          const isPresent = presentSet.has(uid);

          if (isPresent) {
            presentCount += 1;

            if (pUserSnap.exists) {
              tx.update(playerUserRefs[idx], {
                matchesPlayed: Number(pUserData.matchesPlayed || 0) + 1,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }

            const alreadyGranted =
              pRewardTxSnap.exists ||
              (pAttendanceSnap.exists && Boolean(pAttendanceSnap.data()?.rewardGranted));

            if (!alreadyGranted) {
              const prevAvailableVnd = pRewardSnap.exists
                ? Math.max(0, Math.round(Number(pRewardSnap.data()?.availableVnd || 0)))
                : 0;
              const prevTotalEarnedVnd = pRewardSnap.exists
                ? Math.max(0, Math.round(Number(pRewardSnap.data()?.totalEarnedVnd || 0)))
                : 0;
              const prevTotalSpentVnd = pRewardSnap.exists
                ? Math.max(0, Math.round(Number(pRewardSnap.data()?.totalSpentVnd || 0)))
                : 0;
              const prevCompletedCount = pRewardSnap.exists
                ? Math.max(0, Math.round(Number(pRewardSnap.data()?.completedMatchesCount || 0)))
                : 0;

              const nextAvailableVnd = prevAvailableVnd + REWARD_VND_PER_MATCH;
              const nextTotalEarnedVnd = prevTotalEarnedVnd + REWARD_VND_PER_MATCH;
              const prevAvailablePoints = vndToRewardPoints(prevAvailableVnd);
              const nextAvailablePoints = vndToRewardPoints(nextAvailableVnd);

              tx.set(
                playerRewardWalletRefs[idx],
                {
                  uid,
                  displayName: playerName,
                  avatarUrl: String(pUserData.avatarUrl || ad.playerAvatarUrl || ''),
                  preferredPosition: String(pUserData.preferredPosition || ad.playerPosition || 'Tiền vệ'),
                  district: String(pUserData.district || ''),
                  availableVnd: nextAvailableVnd,
                  availablePoints: nextAvailablePoints,
                  totalEarnedVnd: nextTotalEarnedVnd,
                  totalPointsEarned: vndToRewardPoints(nextTotalEarnedVnd),
                  totalSpentVnd: prevTotalSpentVnd,
                  completedMatchesCount: prevCompletedCount + 1,
                  isPublic: true,
                  updatedAt: FieldValue.serverTimestamp(),
                },
                { merge: true }
              );

              tx.set(playerRewardTxRefs[idx], {
                uid,
                displayName: playerName,
                type: 'match_earn',
                pointsDelta: REWARD_POINTS_PER_MATCH,
                vndDelta: REWARD_VND_PER_MATCH,
                balancePointsBefore: prevAvailablePoints,
                balancePointsAfter: nextAvailablePoints,
                balanceVndBefore: prevAvailableVnd,
                balanceVndAfter: nextAvailableVnd,
                matchId,
                matchTitle: matchTitle.slice(0, 140),
                applicationId: appDoc.id,
                reason: `Hoàn thành trận đấu & được xác nhận có mặt · ${matchTitle}`.slice(0, 220),
                createdAt: FieldValue.serverTimestamp(),
              });

              tx.set(playerAttendanceRefs[idx], {
                matchId,
                matchTitle: matchTitle.slice(0, 140),
                ownerId,
                playerUid: uid,
                playerName,
                applicationId: appDoc.id,
                status: 'present',
                paidConfirmed: true,
                rewardGranted: true,
                rewardPoints: REWARD_POINTS_PER_MATCH,
                rewardVnd: REWARD_VND_PER_MATCH,
                rewardTxId: playerRewardTxRefs[idx].id,
                confirmedByUid: authUser.uid,
                confirmedAt: FieldValue.serverTimestamp(),
              });

              tx.set(adminDb.collection('notifications').doc(), {
                recipientUid: uid,
                title: 'Nhận +0,1 điểm Football Reward',
                message: `Bạn đã hoàn thành trận "${matchTitle}" và nhận +0,1 điểm (+100 đ) vào Ví thưởng Football Reward (số dư thưởng: ${nextAvailablePoints.toFixed(1)} điểm = ${nextAvailableVnd.toLocaleString('vi-VN')} đ).`,
                type: 'payment_confirmed',
                matchId,
                read: false,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });

              rewardedCount += 1;
              totalVndIssued += REWARD_VND_PER_MATCH;
            }
          } else {
            absentCount += 1;
            tx.set(playerAttendanceRefs[idx], {
              matchId,
              matchTitle: matchTitle.slice(0, 140),
              ownerId,
              playerUid: uid,
              playerName,
              applicationId: appDoc.id,
              status: 'absent',
              paidConfirmed: true,
              rewardGranted: false,
              rewardPoints: 0,
              rewardVnd: 0,
              confirmedByUid: authUser.uid,
              confirmedAt: FieldValue.serverTimestamp(),
            });
          }
        });

        uniqueWithdrawnUids.forEach((wUid, idx) => {
          if (withdrawnAttendanceSnaps[idx].exists) return;
          const wDoc = withdrawnAppByUid.get(wUid)!;
          const wd = wDoc.data() || {};
          tx.set(withdrawnAttendanceRefs[idx], {
            matchId,
            matchTitle: matchTitle.slice(0, 140),
            ownerId,
            playerUid: wUid,
            playerName: String(wd.playerName || 'Cầu thủ'),
            applicationId: wDoc.id,
            status: 'withdrawn',
            paidConfirmed: false,
            rewardGranted: false,
            rewardPoints: 0,
            rewardVnd: 0,
            confirmedByUid: authUser.uid,
            confirmedAt: FieldValue.serverTimestamp(),
          });
        });

        const totalPointsIssued = vndToRewardPoints(totalVndIssued);
        tx.set(completedMatchRef, {
          matchId,
          matchTitle: matchTitle.slice(0, 140),
          teamId,
          teamName: String(mData.teamName || ''),
          ownerId,
          completedByUid: authUser.uid,
          paidPlayersCount: uniquePaidUids.length,
          presentPlayersCount: presentCount,
          absentPlayersCount: absentCount,
          rewardedPlayersCount: rewardedCount,
          totalPointsIssued,
          totalVndIssued,
          totalCollected: feeBreakdown.totalCollected,
          pitchRentalFee: feeBreakdown.pitchRentalFee,
          teamProfit: feeBreakdown.teamProfit,
          platformFeeRate: feeBreakdown.platformFeeRate,
          platformFeeAmount: feeBreakdown.platformFee,
          ownerReceives: feeBreakdown.ownerReceives,
          settledAmount,
          completedAt: FieldValue.serverTimestamp(),
        });

        return {
          settledAmount,
          totalCollected: feeBreakdown.totalCollected,
          pitchRentalFee: feeBreakdown.pitchRentalFee,
          teamProfit: feeBreakdown.teamProfit,
          platformFeeRate: feeBreakdown.platformFeeRate,
          platformFeeAmount: feeBreakdown.platformFee,
          ownerReceives: feeBreakdown.ownerReceives,
          retainedFeeShare: retainedCancellationCollected,
          presentCount,
          absentCount,
          rewardedCount,
          totalPointsIssued,
          totalVndIssued,
        };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Bạn không có quyền hoàn tất trận đấu này.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã hoàn tất hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể hoàn tất quyết toán trận đấu.');
    }
  });

  // Cancel match by host/admin and refund 100% to all paid players (plus remaining un-refunded portion for withdrawn players)
  app.post('/api/matches/:matchId/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    const cancelReasonRaw = String(req.body?.reason || '').trim().slice(0, 200);
    const isInsufficientPlayersCancel = cancelReasonRaw === 'insufficient_players';
    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);

      const result = await adminDb.runTransaction(async (tx) => {
        // Phase 1: ALL READS BEFORE WRITES
        const matchRef = adminDb.collection('matches').doc(matchId);
        const appsQuery = adminDb.collection('match_applications').where('matchId', '==', matchId);
        const paysQuery = adminDb.collection('payments').where('matchId', '==', matchId);

        const [matchSnap, appsSnap, paysSnap] = await Promise.all([
          tx.get(matchRef),
          tx.get(appsQuery),
          tx.get(paysQuery),
        ]);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        if (String(mData.ownerId) !== authUser.uid && !isAdmin) throw new Error('FORBIDDEN');
        if (mData.status === 'completed' || mData.status === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }

        const ownerId = String(mData.ownerId || '');
        const ownerWalletRef = isValidSafeId(ownerId)
          ? adminDb.collection('wallets').doc(ownerId)
          : null;

        // Collect all unique player UIDs needing a refund (active paid OR withdrawn with remaining un-refunded balance)
        const refundUids = new Set<string>();
        for (const appDoc of appsSnap.docs) {
          const aData = appDoc.data() || {};
          const pUid = String(aData.playerUid || '');
          if (!isValidSafeId(pUid)) continue;
          const gross = Math.max(0, Math.round(Number(aData.totalPayable || aData.ticketPrice || 0)));
          if (aData.status === 'paid' && aData.paymentStatus === 'paid' && gross > 0) {
            refundUids.add(pUid);
          } else if (aData.status === 'withdrawn' && gross > 0) {
            const alreadyRefunded = Math.max(0, Math.round(Number(aData.refundAmount || 0)));
            if (gross - alreadyRefunded > 0) {
              refundUids.add(pUid);
            }
          }
        }

        const uidList = Array.from(refundUids);
        const [ownerWalletSnap, ...playerPairSnaps] = await Promise.all([
          ownerWalletRef ? tx.get(ownerWalletRef) : Promise.resolve(null),
          ...uidList.flatMap((uid) => [
            tx.get(adminDb.collection('wallets').doc(uid)),
            tx.get(adminDb.collection('users').doc(uid)),
          ]),
        ]);

        const playerWalletMap = new Map<
          string,
          {
            avail: number;
            pending: number;
            earned: number;
            spent: number;
            userExists: boolean;
            dirty: boolean;
          }
        >();

        uidList.forEach((uid, i) => {
          const pwSnap = playerPairSnaps[i * 2];
          const puSnap = playerPairSnaps[i * 2 + 1];
          const avail = pwSnap?.exists
            ? Number(pwSnap.data()?.availableBalance || 0)
            : Number(puSnap?.data()?.walletBalance || 0);
          playerWalletMap.set(uid, {
            avail,
            pending: pwSnap?.exists ? Number(pwSnap.data()?.pendingBalance || 0) : 0,
            earned: pwSnap?.exists ? Number(pwSnap.data()?.totalEarned || 0) : 0,
            spent: pwSnap?.exists ? Number(pwSnap.data()?.totalSpent || 0) : 0,
            userExists: Boolean(puSnap?.exists),
            dirty: false,
          });
        });

        // Phase 2: ALL WRITES
        let ownerPending = ownerWalletSnap?.exists
          ? Number(ownerWalletSnap.data()?.pendingBalance || 0)
          : 0;
        let refundedCount = 0;

        for (const appDoc of appsSnap.docs) {
          const aData = appDoc.data() || {};
          const pUid = String(aData.playerUid || '');
          const gross = Math.max(0, Math.round(Number(aData.totalPayable || aData.ticketPrice || 0)));
          const isActivePaid = aData.status === 'paid' && aData.paymentStatus === 'paid';
          const isWithdrawnWithRemaining =
            aData.status === 'withdrawn' &&
            gross > Math.max(0, Math.round(Number(aData.refundAmount || 0)));

          if (isActivePaid && gross > 0 && isValidSafeId(pUid)) {
            const ownerShare = Math.max(0, Math.round(Number(aData.ownerShareAmount || 0)));
            const walletState = playerWalletMap.get(pUid)!;
            const before = walletState.avail;
            const after = before + gross;
            walletState.avail = after;
            walletState.dirty = true;

            ownerPending = Math.max(0, ownerPending - ownerShare);
            refundedCount += 1;

            const txId = `tx-hostcancel-${appDoc.id}`.slice(0, 128);
            tx.set(adminDb.collection('wallet_transactions').doc(txId), {
              uid: pUid,
              type: 'refund',
              title: `Hoàn tiền 100% do chủ đội hủy trận · ${String(mData.title || '')}`.slice(0, 140),
              amount: gross,
              status: 'refunded',
              matchId,
              balanceBefore: before,
              balanceAfter: after,
              createdAt: FieldValue.serverTimestamp(),
            });

            tx.set(adminDb.collection('transactions').doc(txId), {
              uid: pUid,
              ownerId,
              matchId,
              applicationId: appDoc.id,
              type: 'refund',
              grossAmount: gross,
              platformFeeAmount: 0,
              netOwnerAmount: 0,
              status: 'completed',
              isSandbox: false,
              description: `Hoàn 100% do chủ đội hủy trận · ${String(mData.title || '')}`.slice(0, 200),
              createdAt: FieldValue.serverTimestamp(),
            });

            tx.update(appDoc.ref, {
              status: 'refunded',
              paymentStatus: 'refunded',
              refundStatus: 'completed',
              refundPercent: 100,
              refundAmount: gross,
              cancellationFeeAmount: 0,
              ownerRetainedFeeAmount: 0,
              replacementStatus: 'none',
              updatedAt: FieldValue.serverTimestamp(),
            });

            tx.set(adminDb.collection('notifications').doc(), {
              recipientUid: pUid,
              title: isInsufficientPlayersCancel
                ? 'Trận bị hủy do chưa đủ người · Hoàn 100%'
                : 'Trận đấu đã bị hủy · Hoàn 100%',
              message: isInsufficientPlayersCancel
                ? `Trận "${String(mData.title || '')}" đã bị hủy do không đủ người thi đấu. Hệ thống đã hoàn 100% (${gross.toLocaleString('vi-VN')} đ) về ví của bạn theo chính sách hoàn tiền đã công bố.`
                : `Trận "${String(mData.title || '')}" đã bị chủ đội hủy. Hệ thống đã hoàn 100% (${gross.toLocaleString('vi-VN')} đ) về ví của bạn.`,
              type: 'match_cancelled',
              matchId,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else if (isWithdrawnWithRemaining && isValidSafeId(pUid)) {
            const prevRefunded = Math.max(0, Math.round(Number(aData.refundAmount || 0)));
            const remainingRefund = Math.max(0, gross - prevRefunded);
            const prevOwnerRetained = Math.max(0, Math.round(Number(aData.ownerRetainedFeeAmount || 0)));
            const walletState = playerWalletMap.get(pUid)!;
            const before = walletState.avail;
            const after = before + remainingRefund;
            walletState.avail = after;
            walletState.dirty = true;

            ownerPending = Math.max(0, ownerPending - prevOwnerRetained);
            refundedCount += 1;

            const txId = `tx-hostcancel-rem-${appDoc.id}`.slice(0, 128);
            tx.set(adminDb.collection('wallet_transactions').doc(txId), {
              uid: pUid,
              type: 'refund',
              title: `Hoàn phần phí hủy còn lại do chủ đội hủy trận · ${String(mData.title || '')}`.slice(
                0,
                140
              ),
              amount: remainingRefund,
              status: 'refunded',
              matchId,
              balanceBefore: before,
              balanceAfter: after,
              createdAt: FieldValue.serverTimestamp(),
            });

            tx.update(appDoc.ref, {
              paymentStatus: 'refunded',
              refundStatus: 'completed',
              refundPercent: 100,
              refundAmount: gross,
              cancellationFeeAmount: 0,
              ownerRetainedFeeAmount: 0,
              replacementStatus: 'none',
              updatedAt: FieldValue.serverTimestamp(),
            });

            tx.set(adminDb.collection('notifications').doc(), {
              recipientUid: pUid,
              title: 'Trận đấu đã bị chủ đội hủy · Hoàn bổ sung phần còn lại',
              message: `Trận "${String(mData.title || '')}" đã bị chủ đội hủy. Hệ thống đã hoàn bổ sung ${remainingRefund.toLocaleString('vi-VN')} đ phần phí hủy trước đó về ví của bạn.`,
              type: 'match_cancelled',
              matchId,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else if (aData.status === 'pending' || aData.status === 'approved') {
            tx.update(appDoc.ref, {
              status: 'cancelled',
              updatedAt: FieldValue.serverTimestamp(),
            });
            if (isValidSafeId(pUid)) {
              tx.set(adminDb.collection('notifications').doc(), {
                recipientUid: pUid,
                title: 'Trận đấu đã bị hủy',
                message: `Trận "${String(mData.title || '')}" đã bị hủy bởi ban tổ chức.`,
                type: 'match_cancelled',
                matchId,
                read: false,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }
        }

        // Flush updated balances for every refunded player once
        for (const [uid, st] of playerWalletMap.entries()) {
          if (!st.dirty) continue;
          tx.set(
            adminDb.collection('wallets').doc(uid),
            {
              uid,
              availableBalance: st.avail,
              pendingBalance: st.pending,
              totalEarned: st.earned,
              totalSpent: st.spent,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          if (st.userExists) {
            tx.update(adminDb.collection('users').doc(uid), {
              walletBalance: st.avail,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        for (const pDoc of paysSnap.docs) {
          if (pDoc.data()?.status === 'paid') {
            tx.update(pDoc.ref, {
              status: 'refunded',
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        if (ownerWalletRef && ownerWalletSnap?.exists) {
          tx.update(ownerWalletRef, {
            pendingBalance: ownerPending,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        tx.update(matchRef, {
          status: 'cancelled',
          urgent24h: false,
          updatedAt: FieldValue.serverTimestamp(),
        });

        return { refundedCount };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Bạn không có quyền hủy trận đấu này.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã hoàn tất hoặc đã hủy.' });
        return;
      }
      handleBackendError(res, err, 'Không thể hủy trận đấu và hoàn tiền.');
    }
  });

  // Team Owner Revenue Dashboard (includes dynamic cancellation fees, escrow, and replacement metrics)
  app.get('/api/owner/dashboard', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    try {
      const [walletSnap, matchesSnap, txSnap, withdrawalsSnap, ownerAppsSnap, completedMatchesSnap] =
        await Promise.all([
          adminDb.collection('wallets').doc(authUser.uid).get(),
          adminDb.collection('matches').where('ownerId', '==', authUser.uid).get(),
          adminDb.collection('transactions').where('ownerId', '==', authUser.uid).get(),
          adminDb.collection('withdrawals').where('ownerUid', '==', authUser.uid).get(),
          adminDb.collection('match_applications').where('ownerId', '==', authUser.uid).get(),
          adminDb.collection('completed_matches').where('ownerId', '==', authUser.uid).get(),
        ]);

      const wData = walletSnap.exists ? walletSnap.data() || {} : {};
      const wallet = {
        uid: authUser.uid,
        availableBalance: Number(wData.availableBalance || 0),
        pendingBalance: Number(wData.pendingBalance || 0),
        totalEarned: Number(wData.totalEarned || 0),
        totalSpent: Number(wData.totalSpent || 0),
        updatedAt: timestampToIso(wData.updatedAt),
      };

      const ownerMatches = matchesSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const completedMatches = ownerMatches.filter((m: Record<string, unknown>) => m.status === 'completed').length;
      const openSlotsTotal = ownerMatches
        .filter((m: Record<string, unknown>) => m.status === 'open')
        .reduce(
          (sum, m: Record<string, unknown>) =>
            sum + Math.max(0, Number(m.slotsNeeded || 0) - Number(m.slotsFilled || 0)),
          0
        );
      const totalOrganizationCost = ownerMatches
        .filter((m: Record<string, unknown>) => m.status !== 'cancelled')
        .reduce((sum, m: Record<string, unknown>) => sum + Number(m.organizationCost || 0), 0);

      const ownerApps = ownerAppsSnap.docs.map((d) => d.data() || {});
      const withdrawnApps = ownerApps.filter((a) => a.status === 'withdrawn');
      const withdrawnCount = withdrawnApps.length;
      const replacedCount = withdrawnApps.filter((a) => a.replacementStatus === 'replaced').length;
      const totalCancellationFeeRevenue = withdrawnApps.reduce(
        (sum, a) => sum + Math.max(0, Number(a.ownerRetainedFeeAmount || 0)),
        0
      );
      const totalRefundedToPlayers = ownerApps
        .filter((a) => a.status === 'withdrawn' || a.status === 'refunded')
        .reduce((sum, a) => sum + Math.max(0, Number(a.refundAmount || 0)), 0);

      const sysTxs = txSnap.docs
        .map((d) => {
          const td = d.data() || {};
          return {
            id: d.id,
            uid: String(td.uid || ''),
            ownerId: String(td.ownerId || ''),
            matchId: td.matchId ? String(td.matchId) : undefined,
            applicationId: td.applicationId ? String(td.applicationId) : undefined,
            paymentId: td.paymentId ? String(td.paymentId) : undefined,
            type: String(td.type || 'match_payment'),
            grossAmount: Number(td.grossAmount || 0),
            pitchRentalFee:
              typeof td.pitchRentalFee === 'number' ? td.pitchRentalFee : undefined,
            teamProfit: typeof td.teamProfit === 'number' ? td.teamProfit : undefined,
            platformFeeRate:
              typeof td.platformFeeRate === 'number' ? td.platformFeeRate : undefined,
            platformFeeAmount: Number(td.platformFeeAmount || 0),
            ownerReceives:
              typeof td.ownerReceives === 'number' ? td.ownerReceives : undefined,
            netOwnerAmount: Number(td.netOwnerAmount || 0),
            status: String(td.status || 'completed'),
            isSandbox: Boolean(td.isSandbox),
            description: String(td.description || ''),
            createdAt: timestampToIso(td.createdAt),
            createdAtFormatted: formatViDateTime(td.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const completedMatchSettlements = completedMatchesSnap.docs
        .map((d) => {
          const cm = d.data() || {};
          const totalCollectedVal =
            typeof cm.totalCollected === 'number'
              ? cm.totalCollected
              : Number(cm.settledAmount || 0);
          const pitchRentalVal = typeof cm.pitchRentalFee === 'number' ? cm.pitchRentalFee : 0;
          const teamProfitVal =
            typeof cm.teamProfit === 'number'
              ? cm.teamProfit
              : totalCollectedVal - pitchRentalVal;
          const platformFeeVal =
            typeof cm.platformFeeAmount === 'number' ? cm.platformFeeAmount : 0;
          const ownerReceivesVal =
            typeof cm.ownerReceives === 'number'
              ? cm.ownerReceives
              : teamProfitVal - platformFeeVal;

          return {
            id: d.id,
            matchId: String(cm.matchId || d.id),
            matchTitle: String(cm.matchTitle || 'Trận đấu'),
            teamId: cm.teamId ? String(cm.teamId) : undefined,
            teamName: cm.teamName ? String(cm.teamName) : undefined,
            ownerId: String(cm.ownerId || ''),
            completedByUid: String(cm.completedByUid || ''),
            paidPlayersCount: Number(cm.paidPlayersCount || 0),
            presentPlayersCount: Number(cm.presentPlayersCount || 0),
            absentPlayersCount: Number(cm.absentPlayersCount || 0),
            rewardedPlayersCount: Number(cm.rewardedPlayersCount || 0),
            totalPointsIssued: Number(cm.totalPointsIssued || 0),
            totalVndIssued: Number(cm.totalVndIssued || 0),
            totalCollected: totalCollectedVal,
            pitchRentalFee: pitchRentalVal,
            teamProfit: teamProfitVal,
            platformFeeRate: Number(cm.platformFeeRate ?? DEFAULT_PROFIT_FEE_PERCENT),
            platformFeeAmount: platformFeeVal,
            ownerReceives: ownerReceivesVal,
            settledAmount: Number(cm.settledAmount || 0),
            completedAt: timestampToIso(cm.completedAt),
            completedAtFormatted: formatViDateTime(cm.completedAt),
          };
        })
        .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));

      const completedPayments = sysTxs.filter(
        (t) => (t.type === 'match_payment' || t.type === 'team_join') && t.status === 'completed'
      );
      const grossRevenue = completedPayments.reduce((s, t) => s + t.grossAmount, 0);

      // Sum match fees strictly from post-completion match_settlement (plus legacy upfront match_payment fees only for matches without match_settlement) + team_join fees
      const settledMatchIds = new Set(
        sysTxs
          .filter((t) => t.type === 'match_settlement' && t.matchId)
          .map((t) => String(t.matchId))
      );
      const matchSettlementFees = sysTxs
        .filter((t) => t.type === 'match_settlement' && t.status === 'completed')
        .reduce((s, t) => s + t.platformFeeAmount, 0);
      const legacyMatchAndJoinFees = completedPayments
        .filter((t) => t.type === 'team_join' || !t.matchId || !settledMatchIds.has(String(t.matchId)))
        .reduce((s, t) => s + t.platformFeeAmount, 0);
      const totalPlatformFees = matchSettlementFees + legacyMatchAndJoinFees;

      const totalCollectedFromMatchesAndJoin =
        ownerApps
          .filter((a) => a.status === 'paid')
          .reduce((s, a) => s + Math.max(0, Number(a.ticketPrice || a.totalPayable || 0)), 0) +
        totalCancellationFeeRevenue +
        sysTxs
          .filter((t) => t.type === 'team_join' && t.status === 'completed')
          .reduce((s, t) => s + t.grossAmount, 0);
      const netProfit = totalCollectedFromMatchesAndJoin - totalOrganizationCost - totalPlatformFees;

      const withdrawals = withdrawalsSnap.docs
        .map((d) => {
          const wd = d.data() || {};
          return {
            id: d.id,
            ownerUid: String(wd.ownerUid || ''),
            ownerName: String(wd.ownerName || ''),
            amount: Number(wd.amount || 0),
            bankName: String(wd.bankName || ''),
            bankBin:
              (wd.bankBin ? String(wd.bankBin) : resolveBankBin(String(wd.bankName || ''))) ||
              undefined,
            bankAccountNumber: String(wd.bankAccountNumber || ''),
            accountHolderName: String(wd.accountHolderName || ''),
            status: String(wd.status || 'pending'),
            adminNote: wd.adminNote ? String(wd.adminNote) : undefined,
            createdAt: timestampToIso(wd.createdAt),
            createdAtFormatted: formatViDateTime(wd.createdAt),
            processedAt: timestampToIso(wd.processedAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      res.json({
        wallet,
        metrics: {
          grossRevenue,
          totalPlatformFees,
          totalOrganizationCost,
          netProfit,
          completedMatches,
          totalParticipants: ownerApps.filter((a) => a.status === 'paid').length,
          pendingBalance: wallet.pendingBalance,
          availableBalance: wallet.availableBalance,
          totalCancellationFeeRevenue,
          totalRefundedToPlayers,
          withdrawnCount,
          replacedCount,
          openSlotsTotal,
        },
        withdrawals,
        recentTransactions: sysTxs.slice(0, 60),
        completedMatchSettlements: completedMatchSettlements.slice(0, 50),
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải bảng doanh thu chủ đội bóng.');
    }
  });

  // Team Owner requests an automatic PayOS Payout withdrawal
  app.post('/api/owner/withdrawals', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const amount = Number(req.body?.amount);
    const bankName = String(req.body?.bankName || '').trim().slice(0, 80);
    const bankBin = String(req.body?.bankBin || '').trim().slice(0, 12);
    const bankAccountNumber = String(req.body?.bankAccountNumber || '').trim().slice(0, 32);
    const accountHolderName = String(req.body?.accountHolderName || '').trim().slice(0, 80);

    if (!Number.isInteger(amount) || amount < AUTO_PAYOUT_MIN || amount > AUTO_PAYOUT_MAX) {
      res.status(400).json({
        error: `Số tiền rút tự động hợp lệ từ ${AUTO_PAYOUT_MIN.toLocaleString('vi-VN')} đ đến ${AUTO_PAYOUT_MAX.toLocaleString('vi-VN')} đ mỗi lần.`,
      });
      return;
    }
    if (
      bankName.length < 2 ||
      bankAccountNumber.length < 4 ||
      !/^[a-zA-Z0-9\- ]{4,32}$/.test(bankAccountNumber) ||
      accountHolderName.length < 2
    ) {
      res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Tên ngân hàng, Số tài khoản nhận và Tên chủ tài khoản.',
      });
      return;
    }

    try {
      const result = await executeAutoPayOSPayout({
        uid: authUser.uid,
        fallbackDisplayName: authUser.name || 'Chủ đội',
        amount,
        bankName,
        bankBinInput: bankBin,
        bankAccountNumber,
        accountHolderName,
        requireOwnerRole: true,
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number })?.httpStatus;
      const errCode = (err as { code?: string })?.code;
      if (httpStatus && err instanceof Error) {
        res.status(httpStatus).json({ code: errCode, error: err.message });
        return;
      }
      handleBackendError(res, err, 'Không thể tạo yêu cầu rút tiền tự động.');
    }
  });

  // Admin Hub Overview
  app.get('/api/admin/hub-overview', requireAdmin, async (_req, res) => {
    try {
      const [
        settings,
        usersSnap,
        walletsSnap,
        matchesSnap,
        paymentsSnap,
        ordersSnap,
        withdrawalsSnap,
        reportsSnap,
        adjustmentsSnap,
        walletTxSnap,
        teamCancelSnap,
        teamsSnap,
        shopProductsSnap,
        sysTxSnap,
        completedMatchesSnap,
      ] = await Promise.all([
        getPlatformSettings(),
        adminDb.collection('users').limit(150).get(),
        adminDb.collection('wallets').limit(150).get(),
        adminDb.collection('matches').limit(150).get(),
        adminDb.collection('payments').limit(150).get(),
        adminDb.collection('wallet_orders').limit(150).get(),
        adminDb.collection('withdrawals').limit(150).get(),
        adminDb.collection('reports').limit(100).get(),
        adminDb.collection('wallet_adjustments').limit(100).get(),
        adminDb.collection('wallet_transactions').limit(150).get(),
        adminDb.collection('team_cancellation_requests').limit(100).get(),
        adminDb.collection('teams').limit(150).get(),
        adminDb.collection('shop_products').limit(150).get(),
        adminDb.collection('transactions').limit(250).get(),
        adminDb.collection('completed_matches').limit(150).get(),
      ]);

      const walletMap = new Map<string, Record<string, unknown>>();
      for (const w of walletsSnap.docs) {
        walletMap.set(w.id, w.data() || {});
      }

      const users = await Promise.all(
        usersSnap.docs.map(async (uDoc) => {
          const ud = uDoc.data() || {};
          const privSnap = await uDoc.ref.collection('private').doc('info').get();
          const pData = privSnap.exists ? privSnap.data() || {} : {};
          const w = walletMap.get(uDoc.id) || {};
          return {
            uid: uDoc.id,
            displayName: String(ud.displayName || 'Người dùng'),
            email: String(pData.email || ''),
            phone: String(pData.phone || ''),
            role: String(ud.role || 'PLAYER'),
            ownerStatus: String(ud.ownerStatus || 'none'),
            isBanned: Boolean(ud.isBanned),
            banReason: ud.banReason ? String(ud.banReason) : undefined,
            district: String(ud.district || ''),
            preferredPosition: String(ud.preferredPosition || ''),
            walletBalance: Number(w.availableBalance ?? ud.walletBalance ?? 0),
            pendingBalance: Number(w.pendingBalance || 0),
          };
        })
      );

      const userByUid = new Map(users.map((u) => [u.uid, u]));

      const matches = matchesSnap.docs.map((m) => ({ id: m.id, ...(m.data() || {}) }));
      const payments = paymentsSnap.docs
        .map((p) => {
          const pd = p.data() || {};
          return {
            id: p.id,
            uid: String(pd.uid || ''),
            applicationId: pd.applicationId ? String(pd.applicationId) : undefined,
            matchId: pd.matchId ? String(pd.matchId) : undefined,
            teamId: pd.teamId ? String(pd.teamId) : undefined,
            ownerId: pd.ownerId ? String(pd.ownerId) : undefined,
            gateway: String(pd.gateway || 'wallet'),
            isSandbox: Boolean(pd.isSandbox),
            grossAmount: Number(pd.grossAmount || 0),
            platformFeeRate: Number(pd.platformFeeRate || 0),
            platformFeeAmount: Number(pd.platformFeeAmount || 0),
            netOwnerAmount: Number(pd.netOwnerAmount || 0),
            status: String(pd.status || 'pending'),
            externalOrderCode: pd.externalOrderCode ? String(pd.externalOrderCode) : undefined,
            createdAt: timestampToIso(pd.createdAt),
            createdAtFormatted: formatViDateTime(pd.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const orders = ordersSnap.docs
        .map((o) => {
          const od = o.data() || {};
          return {
            orderCode: Number(od.orderCode || o.id),
            uid: String(od.uid || ''),
            userEmail: String(od.userEmail || ''),
            userDisplayName: String(od.userDisplayName || ''),
            amount: Number(od.amount || 0),
            description: String(od.description || ''),
            status: String(od.status || 'PENDING'),
            expiredAt: Number(od.expiredAt || 0),
            payosReference: od.payosReference ? String(od.payosReference) : undefined,
            createdAt: timestampToIso(od.createdAt),
            createdAtFormatted: formatViDateTime(od.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const withdrawals = withdrawalsSnap.docs
        .map((w) => {
          const wd = w.data() || {};
          return {
            id: w.id,
            ownerUid: String(wd.ownerUid || ''),
            ownerName: String(wd.ownerName || ''),
            amount: Number(wd.amount || 0),
            bankName: String(wd.bankName || ''),
            bankBin:
              (wd.bankBin ? String(wd.bankBin) : resolveBankBin(String(wd.bankName || ''))) ||
              undefined,
            bankAccountNumber: String(wd.bankAccountNumber || ''),
            accountHolderName: String(wd.accountHolderName || ''),
            status: String(wd.status || 'pending'),
            adminNote: wd.adminNote ? String(wd.adminNote) : undefined,
            createdAt: timestampToIso(wd.createdAt),
            createdAtFormatted: formatViDateTime(wd.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const reports = reportsSnap.docs.map((r) => {
        const rd = r.data() || {};
        return {
          id: r.id,
          reporterUid: String(rd.reporterUid || ''),
          reporterName: String(rd.reporterName || ''),
          targetType: String(rd.targetType || 'match'),
          targetId: String(rd.targetId || ''),
          targetLabel: String(rd.targetLabel || ''),
          reason: String(rd.reason || ''),
          status: String(rd.status || 'open'),
          adminResolution: rd.adminResolution ? String(rd.adminResolution) : undefined,
          createdAtFormatted: formatViDateTime(rd.createdAt),
        };
      });

      const adjustments = adjustmentsSnap.docs
        .map((a) => {
          const ad = a.data() || {};
          return {
            id: a.id,
            targetUid: String(ad.targetUid || ''),
            targetName: String(ad.targetName || ''),
            targetEmail: String(ad.targetEmail || ''),
            adminUid: String(ad.adminUid || ''),
            adminEmail: String(ad.adminEmail || ''),
            delta: Number(ad.delta || 0),
            balanceBefore: Number(ad.balanceBefore || 0),
            balanceAfter: Number(ad.balanceAfter || 0),
            reason: String(ad.reason || ''),
            createdAt: timestampToIso(ad.createdAt),
            createdAtFormatted: formatViDateTime(ad.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const walletTransactions = walletTxSnap.docs
        .map((t) => {
          const td = t.data() || {};
          const u = userByUid.get(String(td.uid || ''));
          return {
            id: t.id,
            uid: String(td.uid || ''),
            userName: u?.displayName || String(td.uid || ''),
            userEmail: u?.email || '',
            type: String(td.type || 'topup'),
            title: String(td.title || ''),
            amount: Number(td.amount || 0),
            status: String(td.status || 'completed'),
            orderCode: td.orderCode ? String(td.orderCode) : undefined,
            isSandbox: Boolean(td.isSandbox),
            timestamp: formatViDateTime(td.createdAt),
            createdAt: timestampToIso(td.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const teamCancellationRequests = teamCancelSnap.docs
        .map((c) => {
          const cd = c.data() || {};
          return {
            id: c.id,
            teamId: String(cd.teamId || ''),
            teamName: String(cd.teamName || ''),
            shortCode: String(cd.shortCode || 'FC'),
            ownerId: String(cd.ownerId || ''),
            ownerName: String(cd.ownerName || ''),
            reason: String(cd.reason || ''),
            noRefundAcknowledged: Boolean(cd.noRefundAcknowledged),
            status: String(cd.status || 'pending'),
            adminUid: cd.adminUid ? String(cd.adminUid) : undefined,
            adminEmail: cd.adminEmail ? String(cd.adminEmail) : undefined,
            adminNote: cd.adminNote ? String(cd.adminNote) : undefined,
            createdAt: timestampToIso(cd.createdAt),
            createdAtFormatted: formatViDateTime(cd.createdAt),
            reviewedAt: timestampToIso(cd.reviewedAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const teams = teamsSnap.docs
        .map((t) => {
          const td = t.data() || {};
          return {
            id: t.id,
            name: String(td.name || ''),
            shortCode: String(td.shortCode || 'FC'),
            logoUrl: String(td.logoUrl || ''),
            description: String(td.description || ''),
            area: String(td.area || ''),
            ownerId: String(td.ownerId || ''),
            ownerName: String(td.ownerName || ''),
            stars: Number(td.stars || 5),
            reviewCount: Number(td.reviewCount || 0),
            matchesCount: Number(td.matchesCount || 0),
            joinFee: typeof td.joinFee === 'number' ? td.joinFee : 100000,
            memberCount: typeof td.memberCount === 'number' ? td.memberCount : 1,
            status: String(td.status || 'active'),
            cancelReason: td.cancelReason ? String(td.cancelReason) : undefined,
            isPublic: Boolean(td.isPublic),
            createdAt: timestampToIso(td.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const shopProducts = shopProductsSnap.docs
        .map((p) => {
          const pd = p.data() || {};
          return {
            id: p.id,
            title: String(pd.title || ''),
            category: String(pd.category || 'Giày đá bóng'),
            condition: String(pd.condition || 'Mới 100%'),
            price: Number(pd.price || 0),
            stock: Number(pd.stock || 0),
            imageUrl: String(pd.imageUrl || ''),
            description: String(pd.description || ''),
            area: String(pd.area || ''),
            sellerUid: String(pd.sellerUid || ''),
            sellerName: String(pd.sellerName || 'Người bán'),
            soldCount: Number(pd.soldCount || 0),
            isPublic: Boolean(pd.isPublic),
            createdAt: timestampToIso(pd.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const allSysTxs = sysTxSnap.docs
        .map((d) => {
          const td = d.data() || {};
          return {
            id: d.id,
            uid: String(td.uid || ''),
            ownerId: td.ownerId ? String(td.ownerId) : undefined,
            matchId: td.matchId ? String(td.matchId) : undefined,
            applicationId: td.applicationId ? String(td.applicationId) : undefined,
            paymentId: td.paymentId ? String(td.paymentId) : undefined,
            type: String(td.type || 'match_payment'),
            grossAmount: Number(td.grossAmount || 0),
            pitchRentalFee:
              typeof td.pitchRentalFee === 'number' ? td.pitchRentalFee : undefined,
            teamProfit: typeof td.teamProfit === 'number' ? td.teamProfit : undefined,
            platformFeeRate:
              typeof td.platformFeeRate === 'number' ? td.platformFeeRate : undefined,
            platformFeeAmount: Number(td.platformFeeAmount || 0),
            ownerReceives:
              typeof td.ownerReceives === 'number' ? td.ownerReceives : undefined,
            netOwnerAmount: Number(td.netOwnerAmount || 0),
            status: String(td.status || 'completed'),
            isSandbox: Boolean(td.isSandbox),
            description: String(td.description || ''),
            createdAt: timestampToIso(td.createdAt),
            createdAtFormatted: formatViDateTime(td.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      const recentSettlements = completedMatchesSnap.docs
        .map((d) => {
          const cm = d.data() || {};
          const totalCollectedVal =
            typeof cm.totalCollected === 'number'
              ? cm.totalCollected
              : Number(cm.settledAmount || 0);
          const pitchRentalVal = typeof cm.pitchRentalFee === 'number' ? cm.pitchRentalFee : 0;
          const teamProfitVal =
            typeof cm.teamProfit === 'number'
              ? cm.teamProfit
              : totalCollectedVal - pitchRentalVal;
          const platformFeeVal =
            typeof cm.platformFeeAmount === 'number' ? cm.platformFeeAmount : 0;
          const ownerReceivesVal =
            typeof cm.ownerReceives === 'number'
              ? cm.ownerReceives
              : teamProfitVal - platformFeeVal;
          return {
            id: d.id,
            matchId: String(cm.matchId || d.id),
            matchTitle: String(cm.matchTitle || 'Trận đấu'),
            teamId: cm.teamId ? String(cm.teamId) : undefined,
            teamName: cm.teamName ? String(cm.teamName) : undefined,
            ownerId: String(cm.ownerId || ''),
            completedByUid: String(cm.completedByUid || ''),
            paidPlayersCount: Number(cm.paidPlayersCount || 0),
            presentPlayersCount: Number(cm.presentPlayersCount || 0),
            absentPlayersCount: Number(cm.absentPlayersCount || 0),
            rewardedPlayersCount: Number(cm.rewardedPlayersCount || 0),
            totalPointsIssued: Number(cm.totalPointsIssued || 0),
            totalVndIssued: Number(cm.totalVndIssued || 0),
            totalCollected: totalCollectedVal,
            pitchRentalFee: pitchRentalVal,
            teamProfit: teamProfitVal,
            platformFeeRate: Number(cm.platformFeeRate ?? DEFAULT_PROFIT_FEE_PERCENT),
            platformFeeAmount: platformFeeVal,
            ownerReceives: ownerReceivesVal,
            settledAmount: Number(cm.settledAmount || 0),
            completedAt: timestampToIso(cm.completedAt),
            completedAtFormatted: formatViDateTime(cm.completedAt),
          };
        })
        .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));

      const completedTxs = allSysTxs.filter((t) => t.status === 'completed');
      const teamCreationTxs = completedTxs.filter((t) => t.type === 'team_creation');
      const matchSettlementTxs = completedTxs.filter((t) => t.type === 'match_settlement');
      const settledMatchIdSet = new Set(
        matchSettlementTxs.filter((t) => t.matchId).map((t) => String(t.matchId))
      );

      const teamCreationFeeRevenue = teamCreationTxs.reduce(
        (s, t) => s + Math.max(0, t.platformFeeAmount || t.grossAmount),
        0
      );
      const matchProfitFeeRevenue =
        matchSettlementTxs.reduce((s, t) => s + Math.max(0, t.platformFeeAmount), 0) +
        completedTxs
          .filter(
            (t) =>
              t.type === 'match_payment' &&
              t.platformFeeAmount > 0 &&
              (!t.matchId || !settledMatchIdSet.has(String(t.matchId)))
          )
          .reduce((s, t) => s + Math.max(0, t.platformFeeAmount), 0);
      const otherFeeRevenue = completedTxs
        .filter((t) => t.type !== 'team_creation' && t.type !== 'match_settlement' && t.type !== 'match_payment')
        .reduce((s, t) => s + Math.max(0, t.platformFeeAmount), 0);
      const totalWebsiteRevenue = teamCreationFeeRevenue + matchProfitFeeRevenue + otherFeeRevenue;

      const websiteRevenueSummary = {
        teamCreationFeeRevenue,
        teamCreationCount: teamCreationTxs.length,
        matchProfitFeeRevenue,
        completedMatchesSettledCount: recentSettlements.length,
        otherFeeRevenue,
        totalWebsiteRevenue,
        recentSettlements: recentSettlements.slice(0, 40),
        recentFeeTransactions: completedTxs
          .filter(
            (t) =>
              t.type === 'team_creation' ||
              t.type === 'match_settlement' ||
              t.platformFeeAmount > 0
          )
          .slice(0, 60),
      };

      const payoutCfg = getPayOSPayoutConfig();
      res.json({
        payosConfigured: getPayOSConfig().configured,
        payoutConfigured: payoutCfg.configured,
        payoutDedicatedKeys: payoutCfg.dedicated,
        settings,
        users,
        teams,
        shopProducts,
        matches,
        payments,
        orders,
        withdrawals,
        reports,
        adjustments,
        walletTransactions,
        teamCancellationRequests,
        websiteRevenueSummary,
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải dữ liệu quản trị viên.');
    }
  });

  // Admin deletes a Team and cleans up subcollections
  app.delete('/api/admin/teams/:teamId', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const adminUser = req.authUser!;
    const teamId = String(req.params.teamId || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 300);

    if (!isValidSafeId(teamId)) {
      res.status(400).json({ error: 'Mã đội bóng không hợp lệ.' });
      return;
    }

    try {
      const teamRef = adminDb.collection('teams').doc(teamId);
      const teamSnap = await teamRef.get();
      if (!teamSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đội bóng.' });
        return;
      }

      const teamData = teamSnap.data() || {};
      const teamName = String(teamData.name || 'Đội bóng');
      const ownerId = String(teamData.ownerId || '');

      const [privSnap, membersSnap, cancelReqSnap] = await Promise.all([
        teamRef.collection('private').get(),
        teamRef.collection('members').get(),
        adminDb
          .collection('team_cancellation_requests')
          .where('teamId', '==', teamId)
          .get(),
      ]);

      const batch = adminDb.batch();
      for (const docSnap of privSnap.docs) {
        batch.delete(docSnap.ref);
      }
      for (const docSnap of membersSnap.docs) {
        batch.delete(docSnap.ref);
      }
      for (const reqDoc of cancelReqSnap.docs) {
        if (reqDoc.data()?.status === 'pending') {
          batch.update(reqDoc.ref, {
            status: 'approved',
            adminUid: adminUser.uid,
            adminEmail: String(adminUser.email || '').slice(0, 160),
            adminNote: reason || 'Quản trị viên đã xóa đội bóng trực tiếp.',
            reviewedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
      batch.delete(teamRef);

      if (isValidSafeId(ownerId)) {
        batch.set(adminDb.collection('notifications').doc(), {
          recipientUid: ownerId,
          title: 'Đội bóng đã bị quản trị viên gỡ bỏ',
          message: `Quản trị viên đã xóa đội bóng "${teamName}" khỏi hệ thống.${reason ? ` Lý do: ${reason}` : ''}`.slice(0, 300),
          type: 'system',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      await batch.commit();
      res.json({ ok: true, deletedTeamId: teamId });
    } catch (err) {
      handleBackendError(res, err, 'Không thể xóa đội bóng.');
    }
  });

  // Admin deletes a Shop Product
  app.delete(
    '/api/admin/shop/products/:productId',
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const productId = String(req.params.productId || '');
      const reason = String(req.body?.reason || '').trim().slice(0, 300);

      if (!isValidSafeId(productId)) {
        res.status(400).json({ error: 'Mã sản phẩm không hợp lệ.' });
        return;
      }

      try {
        const productRef = adminDb.collection('shop_products').doc(productId);
        const productSnap = await productRef.get();
        if (!productSnap.exists) {
          res.status(404).json({ error: 'Không tìm thấy mặt hàng cần xóa.' });
          return;
        }

        const productData = productSnap.data() || {};
        const productTitle = String(productData.title || 'Sản phẩm');
        const sellerUid = String(productData.sellerUid || '');

        const batch = adminDb.batch();
        batch.delete(productRef);

        if (isValidSafeId(sellerUid)) {
          batch.set(adminDb.collection('notifications').doc(), {
            recipientUid: sellerUid,
            title: 'Mặt hàng đã bị quản trị viên gỡ bỏ',
            message: `Quản trị viên đã xóa mặt hàng "${productTitle}" khỏi Shop bóng đá.${reason ? ` Lý do: ${reason}` : ''}`.slice(0, 300),
            type: 'system',
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        await batch.commit();
        res.json({ ok: true, deletedProductId: productId });
      } catch (err) {
        handleBackendError(res, err, 'Không thể xóa mặt hàng.');
      }
    }
  );

  // Admin reviews Team Cancellation Request (NO refund upon approval)
  app.post(
    '/api/admin/team-cancellations/:requestId/review',
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const adminUser = req.authUser!;
      const requestId = String(req.params.requestId || '');
      const decision = String(req.body?.decision || '');
      const adminNote = String(req.body?.adminNote || '').trim().slice(0, 300);

      if (!isValidSafeId(requestId) || !['approve', 'reject'].includes(decision)) {
        res.status(400).json({ error: 'Thông tin xét duyệt hủy đội bóng không hợp lệ.' });
        return;
      }

      try {
        const result = await adminDb.runTransaction(async (tx) => {
          const reqRef = adminDb.collection('team_cancellation_requests').doc(requestId);
          const reqSnap = await tx.get(reqRef);
          if (!reqSnap.exists) throw new Error('NOT_FOUND');

          const reqData = reqSnap.data() || {};
          if (reqData.status !== 'pending') throw new Error('ALREADY_REVIEWED');

          const teamId = String(reqData.teamId || '');
          const ownerId = String(reqData.ownerId || '');
          const teamName = String(reqData.teamName || 'Đội bóng');
          const teamRef = isValidSafeId(teamId) ? adminDb.collection('teams').doc(teamId) : null;
          const teamSnap = teamRef ? await tx.get(teamRef) : null;

          const nextStatus = decision === 'approve' ? 'approved' : 'rejected';

          tx.update(reqRef, {
            status: nextStatus,
            adminUid: adminUser.uid,
            adminEmail: String(adminUser.email || '').slice(0, 160),
            adminNote,
            reviewedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          if (teamRef && teamSnap?.exists) {
            if (decision === 'approve') {
              tx.update(teamRef, {
                status: 'cancelled',
                isPublic: false,
                cancelReason: String(reqData.reason || '').slice(0, 400),
                updatedAt: FieldValue.serverTimestamp(),
              });
            } else {
              tx.update(teamRef, {
                status: 'active',
                isPublic: true,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }

          if (isValidSafeId(ownerId)) {
            tx.set(adminDb.collection('notifications').doc(), {
              recipientUid: ownerId,
              title:
                decision === 'approve'
                  ? 'Yêu cầu hủy đội bóng đã được duyệt'
                  : 'Yêu cầu hủy đội bóng bị từ chối',
              message:
                decision === 'approve'
                  ? `Quản trị viên đã duyệt hủy đội "${teamName}" (không hoàn phí tạo đội và phí gia nhập theo quy định).`
                  : `Yêu cầu hủy đội "${teamName}" bị từ chối (${adminNote || 'Đội vẫn tiếp tục hoạt động'}).`,
              type: 'system',
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          return { requestId, teamId, status: nextStatus };
        });

        res.json({ ok: true, ...result });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'NOT_FOUND') {
          res.status(404).json({ error: 'Không tìm thấy yêu cầu hủy đội bóng.' });
          return;
        }
        if (code === 'ALREADY_REVIEWED') {
          res.status(400).json({ error: 'Yêu cầu hủy đội bóng này đã được xử lý trước đó.' });
          return;
        }
        handleBackendError(res, err, 'Không thể xét duyệt yêu cầu hủy đội bóng.');
      }
    }
  );

  app.patch('/api/admin/settings', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const adminUser = req.authUser!;
    const current = await getPlatformSettings();
    const platformFeePercent = Number(req.body?.platformFeePercent);
    const teamCreationFee = Number(req.body?.teamCreationFee ?? current.teamCreationFee);
    const sandboxModeEnabled = Boolean(req.body?.sandboxModeEnabled);
    const refundHoursBeforeMatch = Number(
      req.body?.refundHoursBeforeMatch ?? current.refundHoursBeforeMatch
    );

    const refundTier72hPercent = Number(
      req.body?.refundTier72hPercent ?? current.refundTier72hPercent
    );
    const refundTier48hPercent = Number(
      req.body?.refundTier48hPercent ?? current.refundTier48hPercent
    );
    const refundTier24hPercent = Number(
      req.body?.refundTier24hPercent ?? current.refundTier24hPercent
    );
    const refundTier12hPercent = Number(
      req.body?.refundTier12hPercent ?? current.refundTier12hPercent
    );
    const refundTierUnder12hPercent = Number(
      req.body?.refundTierUnder12hPercent ?? current.refundTierUnder12hPercent
    );
    const replacementRefundPercent = Number(
      req.body?.replacementRefundPercent ?? current.replacementRefundPercent
    );

    if (!Number.isFinite(platformFeePercent) || platformFeePercent < 0 || platformFeePercent > 30) {
      res.status(400).json({ error: 'Tỷ lệ phí nền tảng phải nằm trong khoảng 0% đến 30%.' });
      return;
    }
    if (!Number.isFinite(teamCreationFee) || teamCreationFee < 0 || teamCreationFee > 10000000) {
      res.status(400).json({ error: 'Phí tạo đội bóng phải nằm trong khoảng 0 đ đến 10.000.000 đ.' });
      return;
    }
    if (!Number.isFinite(refundHoursBeforeMatch) || refundHoursBeforeMatch < 0 || refundHoursBeforeMatch > 72) {
      res.status(400).json({ error: 'Thời gian hoàn tiền hợp lệ phải từ 0 đến 72 giờ.' });
      return;
    }

    const tierValues = [
      refundTier72hPercent,
      refundTier48hPercent,
      refundTier24hPercent,
      refundTier12hPercent,
      refundTierUnder12hPercent,
      replacementRefundPercent,
    ];
    if (tierValues.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) {
      res.status(400).json({ error: 'Tất cả tỷ lệ hoàn tiền theo thời gian & thay thế phải từ 0% đến 100%.' });
      return;
    }

    try {
      await adminDb.collection('admin_settings').doc('platform').set({
        platformFeePercent: Math.round(platformFeePercent * 10) / 10,
        teamCreationFee: Math.round(teamCreationFee),
        feeModelV2Migrated: true,
        sandboxModeEnabled,
        refundHoursBeforeMatch: Math.round(refundHoursBeforeMatch),
        refundTier72hPercent: Math.round(refundTier72hPercent),
        refundTier48hPercent: Math.round(refundTier48hPercent),
        refundTier24hPercent: Math.round(refundTier24hPercent),
        refundTier12hPercent: Math.round(refundTier12hPercent),
        refundTierUnder12hPercent: Math.round(refundTierUnder12hPercent),
        replacementRefundPercent: Math.round(replacementRefundPercent),
        updatedBy: String(adminUser.email || adminUser.uid).slice(0, 160),
        updatedAt: FieldValue.serverTimestamp(),
      });
      res.json({ ok: true });
    } catch (err) {
      handleBackendError(res, err, 'Không thể lưu cấu hình phí nền tảng.');
    }
  });

  app.post('/api/admin/payos-test', requireAdmin, async (_req, res) => {
    const payos = getPayOSConfig();
    if (!payos.configured) {
      res.json({
        configured: false,
        status: 'unconfigured',
        message: 'Chưa khai báo đủ PAYOS_CLIENT_ID, PAYOS_API_KEY, PAYOS_CHECKSUM_KEY trong Secrets.',
      });
      return;
    }

    try {
      const response = await fetch(`${payos.baseUrl}/v2/payment-requests/0`, {
        method: 'GET',
        headers: {
          'x-client-id': payos.clientId,
          'x-api-key': payos.apiKey,
        },
        signal: AbortSignal.timeout(7000),
      });
      const json = (await response.json()) as { code?: string; desc?: string };
      const desc = String(json?.desc || '');
      const code = String(json?.code || '');
      const lower = desc.toLowerCase();

      if (
        lower.includes('không tồn tại') &&
        (lower.includes('cổng') || lower.includes('tạm dừng') || lower.includes('kênh'))
      ) {
        res.json({
          configured: true,
          status: 'channel_inactive',
          payosCode: code,
          message:
            'PayOS phản hồi: Kênh thanh toán không tồn tại hoặc đã tạm dừng. Kiểm tra trạng thái Kênh thanh toán & liên kết ngân hàng trên my.payos.vn, hoặc kiểm tra lại bộ khóa Secrets.',
        });
        return;
      }

      if (response.status === 401 || response.status === 403 || code === '401') {
        res.json({
          configured: true,
          status: 'auth_error',
          payosCode: code,
          message: `PayOS từ chối xác thực (${desc || 'Kiểm tra lại Client ID và API Key'}).`,
        });
        return;
      }

      res.json({
        configured: true,
        status: 'ok',
        payosCode: code || String(response.status),
        message: 'Kết nối tới máy chủ PayOS thành công và Kênh thanh toán hợp lệ.',
      });
    } catch {
      res.json({
        configured: true,
        status: 'network_error',
        message: 'Không thể kết nối tới api-merchant.payos.vn lúc này.',
      });
    }
  });

  app.post('/api/admin/payos-payout-test', requireAdmin, async (_req, res) => {
    const payoutCfg = getPayOSPayoutConfig();
    if (!payoutCfg.configured) {
      res.json({
        configured: false,
        status: 'unconfigured',
        message:
          'Chưa khai báo PAYOS_PAYOUT_CLIENT_ID / PAYOS_PAYOUT_API_KEY / PAYOS_PAYOUT_CHECKSUM_KEY (hoặc PAYOS_*) trong Secrets.',
      });
      return;
    }

    const client = createPayOSPayoutClient();
    if (!client) {
      res.json({
        configured: false,
        status: 'unconfigured',
        message: 'Không khởi tạo được PayOS Payout client.',
      });
      return;
    }

    try {
      const bal = await client.payoutsAccount.balance();
      res.json({
        configured: true,
        dedicatedKeys: payoutCfg.dedicated,
        status: 'ok',
        accountNumber: bal.accountNumber,
        accountName: bal.accountName,
        balance: Number(bal.balance || 0),
        message: `Kết nối Kênh chi hộ PayOS Payout thành công (${bal.accountName} · Số dư chi hộ: ${Number(bal.balance || 0).toLocaleString('vi-VN')} đ).`,
      });
    } catch (err) {
      if (err instanceof APIError) {
        res.json({
          configured: true,
          dedicatedKeys: payoutCfg.dedicated,
          status: err.status === 401 || err.status === 403 || err.code === '601' ? 'auth_error' : 'api_error',
          payosCode: String(err.code || err.status || ''),
          message:
            err.status === 401 || err.status === 403 || err.code === '601'
              ? `PayOS Payout báo: "${err.message}". Bạn cần tạo Kênh chi hộ (Payout) trên my.payos.vn và thêm bộ khóa PAYOS_PAYOUT_CLIENT_ID, PAYOS_PAYOUT_API_KEY, PAYOS_PAYOUT_CHECKSUM_KEY vào .env / Secrets.`
              : `PayOS Payout phản hồi lỗi: ${err.message}`,
        });
        return;
      }
      res.json({
        configured: true,
        status: 'network_error',
        message: 'Không thể kết nối tới PayOS Payout API lúc này.',
      });
    }
  });

  app.post('/api/admin/users/:targetUid/manage', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const targetUid = String(req.params.targetUid || '');
    const role = req.body?.role ? String(req.body.role) : undefined;
    const isBanned = typeof req.body?.isBanned === 'boolean' ? req.body.isBanned : undefined;
    const banReason = String(req.body?.banReason || '').trim().slice(0, 300);

    if (!isValidSafeId(targetUid)) {
      res.status(400).json({ error: 'UID không hợp lệ.' });
      return;
    }
    if (role && !['PLAYER', 'TEAM_OWNER', 'ADMIN'].includes(role)) {
      res.status(400).json({ error: 'Vai trò không hợp lệ.' });
      return;
    }

    try {
      const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (role) {
        updates.role = role;
        if (role === 'TEAM_OWNER' || role === 'ADMIN') {
          updates.ownerStatus = 'approved';
        }
      }
      if (typeof isBanned === 'boolean') {
        updates.isBanned = isBanned;
        updates.banReason = isBanned ? banReason || 'Vi phạm quy định nền tảng' : '';
      }
      await adminDb.collection('users').doc(targetUid).update(updates);
      res.json({ ok: true });
    } catch (err) {
      handleBackendError(res, err, 'Không thể cập nhật trạng thái tài khoản.');
    }
  });

  app.post(
    '/api/admin/withdrawals/:withdrawalId/process',
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const withdrawalId = String(req.params.withdrawalId || '');
      const status = String(req.body?.status || '');
      const adminNote = String(req.body?.adminNote || '').trim().slice(0, 300);

      if (!isValidSafeId(withdrawalId) || !['approved', 'paid', 'rejected'].includes(status)) {
        res.status(400).json({ error: 'Trạng thái xử lý rút tiền không hợp lệ.' });
        return;
      }

      try {
        await adminDb.runTransaction(async (tx) => {
          const wRef = adminDb.collection('withdrawals').doc(withdrawalId);
          const wSnap = await tx.get(wRef);
          if (!wSnap.exists) throw new Error('NOT_FOUND');
          const wd = wSnap.data() || {};
          if (wd.status === 'paid' || wd.status === 'rejected') {
            throw new Error('ALREADY_FINALIZED');
          }

          const ownerUid = String(wd.ownerUid || '');
          const amount = Number(wd.amount || 0);

          tx.update(wRef, {
            status,
            adminNote,
            processedAt: FieldValue.serverTimestamp(),
          });

          if (status === 'rejected' && isValidSafeId(ownerUid) && amount > 0) {
            const walletRef = adminDb.collection('wallets').doc(ownerUid);
            const userRef = adminDb.collection('users').doc(ownerUid);
            const [owSnap, ouSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);
            const before = owSnap.exists ? Number(owSnap.data()?.availableBalance || 0) : 0;
            const after = before + amount;
            tx.update(walletRef, {
              availableBalance: after,
              updatedAt: FieldValue.serverTimestamp(),
            });
            if (ouSnap.exists) {
              tx.update(userRef, {
                walletBalance: after,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
            tx.set(adminDb.collection('wallet_transactions').doc(`tx-wd-rej-${Date.now()}`), {
              uid: ownerUid,
              type: 'refund',
              title: `Hoàn lại lệnh rút tiền bị từ chối: ${adminNote || 'Kiểm tra lại STK'}`.slice(0, 140),
              amount,
              status: 'refunded',
              balanceBefore: before,
              balanceAfter: after,
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          if (isValidSafeId(ownerUid)) {
            tx.set(adminDb.collection('notifications').doc(), {
              recipientUid: ownerUid,
              title:
                status === 'paid'
                  ? 'Lệnh rút tiền đã được giải ngân'
                  : status === 'approved'
                  ? 'Lệnh rút tiền đã được duyệt'
                  : 'Lệnh rút tiền bị từ chối',
              message:
                status === 'rejected'
                  ? `Yêu cầu rút ${amount.toLocaleString('vi-VN')} đ bị từ chối (${adminNote || 'Liên hệ Admin'}) và đã hoàn về ví.`
                  : `Yêu cầu rút ${amount.toLocaleString('vi-VN')} đ đang ở trạng thái: ${status}.`,
              type: 'withdrawal_updated',
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        });

        res.json({ ok: true });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'ALREADY_FINALIZED') {
          res.status(400).json({ error: 'Lệnh rút tiền đã được hoàn tất trước đó.' });
          return;
        }
        handleBackendError(res, err, 'Không thể xử lý yêu cầu rút tiền.');
      }
    }
  );

  app.post('/api/admin/reports/:reportId/resolve', requireAdmin, async (req, res) => {
    const reportId = String(req.params.reportId || '');
    const status = String(req.body?.status || '');
    const adminResolution = String(req.body?.adminResolution || '').trim().slice(0, 400);

    if (!isValidSafeId(reportId) || !['resolved', 'dismissed'].includes(status)) {
      res.status(400).json({ error: 'Thông tin xử lý báo cáo không hợp lệ.' });
      return;
    }

    try {
      await adminDb.collection('reports').doc(reportId).update({
        status,
        adminResolution,
        updatedAt: FieldValue.serverTimestamp(),
      });
      res.json({ ok: true });
    } catch (err) {
      handleBackendError(res, err, 'Không thể cập nhật báo cáo tranh chấp.');
    }
  });

  app.post('/api/admin/wallet/adjust', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const adminUser = req.authUser!;
    const targetUid = String(req.body?.targetUid || '');
    const delta = Number(req.body?.delta);
    const reason = String(req.body?.reason || '').trim();

    if (!isValidSafeId(targetUid)) {
      res.status(400).json({ error: 'UID người dùng không hợp lệ.' });
      return;
    }
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000000) {
      res.status(400).json({ error: 'Số tiền điều chỉnh phải là số nguyên khác 0.' });
      return;
    }
    if (reason.length < 3 || reason.length > 300) {
      res.status(400).json({ error: 'Vui lòng nhập lý do điều chỉnh từ 3 đến 300 ký tự.' });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(targetUid);
        const walletRef = adminDb.collection('wallets').doc(targetUid);
        const privRef = userRef.collection('private').doc('info');
        const [userSnap, walletSnap, privSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(walletRef),
          tx.get(privRef),
        ]);
        if (!userSnap.exists) throw new Error('TARGET_NOT_FOUND');

        const uData = userSnap.data() || {};
        const balanceBefore = walletSnap.exists
          ? Number(walletSnap.data()?.availableBalance || 0)
          : Number(uData.walletBalance || 0);
        const balanceAfter = balanceBefore + delta;
        if (balanceAfter < 0) throw new Error('NEGATIVE_BALANCE');

        const targetName = String(uData.displayName || 'Cầu thủ').slice(0, 80);
        const targetEmail = privSnap.exists ? String(privSnap.data()?.email || '') : '';
        const adjId = `adj-${Date.now()}`;
        const txId = `tx-adj-${Date.now()}`;

        tx.set(
          walletRef,
          {
            uid: targetUid,
            availableBalance: balanceAfter,
            pendingBalance: walletSnap.exists ? Number(walletSnap.data()?.pendingBalance || 0) : 0,
            totalEarned: walletSnap.exists ? Number(walletSnap.data()?.totalEarned || 0) : 0,
            totalSpent: walletSnap.exists ? Number(walletSnap.data()?.totalSpent || 0) : 0,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        tx.update(userRef, {
          walletBalance: balanceAfter,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('wallet_transactions').doc(txId), {
          uid: targetUid,
          type: 'admin_adjustment',
          title: `Quản trị viên điều chỉnh: ${reason}`.slice(0, 140),
          amount: delta,
          status: 'completed',
          balanceBefore,
          balanceAfter,
          adminReason: reason,
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('wallet_adjustments').doc(adjId), {
          targetUid,
          targetName,
          targetEmail: targetEmail.slice(0, 160),
          adminUid: adminUser.uid,
          adminEmail: String(adminUser.email || '').slice(0, 160),
          delta,
          balanceBefore,
          balanceAfter,
          reason,
          createdAt: FieldValue.serverTimestamp(),
        });

        return { balanceBefore, balanceAfter, adjId };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'TARGET_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy tài khoản người dùng.' });
        return;
      }
      if (code === 'NEGATIVE_BALANCE') {
        res.status(400).json({ error: 'Số dư sau điều chỉnh không thể âm.' });
        return;
      }
      handleBackendError(res, err, 'Không thể điều chỉnh số dư ví.');
    }
  });

  app.post('/api/admin/wallet/sync-order', requireAdmin, async (req, res) => {
    const orderCode = Number(req.body?.orderCode);
    if (!Number.isInteger(orderCode) || orderCode <= 0) {
      res.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
      return;
    }
    try {
      const order = await fetchAndSyncPayOSOrder(orderCode);
      if (!order) {
        res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
        return;
      }
      res.json({ ok: true, order });
    } catch (err) {
      handleBackendError(res, err, 'Không thể đồng bộ đơn PayOS.');
    }
  });

  // Shop Checkout via Internal Wallet, PayOS VietQR, or Sandbox Gateway
  app.post('/api/shop/checkout', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const buyerPhone = String(req.body?.buyerPhone || '').trim().slice(0, 32);
    const shippingAddress = String(req.body?.shippingAddress || '').trim().slice(0, 240);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const gateway = String(req.body?.gateway || 'wallet');

    if (!['wallet', 'payos_vietqr', 'vnpay_sandbox', 'momo_sandbox'].includes(gateway)) {
      res.status(400).json({ error: 'Phương thức thanh toán không hợp lệ.' });
      return;
    }
    if (buyerPhone.length < 6 || shippingAddress.length < 4) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ số điện thoại và địa chỉ nhận hàng.' });
      return;
    }
    if (items.length === 0 || items.length > 20) {
      res.status(400).json({ error: 'Giỏ hàng trống hoặc vượt quá 20 sản phẩm mỗi đơn.' });
      return;
    }

    try {
      const settings = await getPlatformSettings();
      const feeRate = settings.platformFeePercent;

      // Gateway path: PayOS VietQR or Sandbox VNPay/MoMo
      if (gateway !== 'wallet') {
        const userSnap = await adminDb.collection('users').doc(authUser.uid).get();
        const userData = userSnap.exists ? userSnap.data() || {} : {};
        if (userData.isBanned) {
          res.status(403).json({ error: 'Tài khoản của bạn đang bị khóa.' });
          return;
        }

        const normalizedItems: { productId: string; quantity: number }[] = [];
        let grandTotal = 0;
        let totalPlatformFee = 0;
        let totalNetSeller = 0;
        const payosLineItems: { name: string; quantity: number; price: number }[] = [];

        for (const rawItem of items) {
          const pId = String(rawItem?.productId || '');
          const qty = Number(rawItem?.quantity || 0);
          if (!isValidSafeId(pId) || !Number.isInteger(qty) || qty < 1 || qty > 50) {
            res.status(400).json({ error: 'Sản phẩm trong giỏ không hợp lệ.' });
            return;
          }
          const snap = await adminDb.collection('shop_products').doc(pId).get();
          if (!snap.exists) {
            res.status(400).json({ error: 'Sản phẩm trong giỏ không tồn tại hoặc đã bị gỡ.' });
            return;
          }
          const pd = snap.data() || {};
          if (String(pd.sellerUid || '') === authUser.uid) {
            res.status(400).json({ error: 'Bạn không thể tự mua sản phẩm của chính mình.' });
            return;
          }
          if (Number(pd.stock || 0) < qty) {
            res.status(400).json({ error: `Sản phẩm đã hết hoặc không đủ số lượng: ${String(pd.title || '')}` });
            return;
          }
          const unitPrice = Number(pd.price || 0);
          const lineTotal = unitPrice * qty;
          const fee = Math.round((lineTotal * feeRate) / 100);
          grandTotal += lineTotal;
          totalPlatformFee += fee;
          totalNetSeller += Math.max(0, lineTotal - fee);
          normalizedItems.push({ productId: pId, quantity: qty });
          payosLineItems.push({
            name: String(pd.title || 'San pham Shop').slice(0, 50),
            quantity: qty,
            price: unitPrice,
          });
        }

        if (grandTotal < 10000) {
          res.status(400).json({
            error: 'Thanh toán qua PayOS VietQR / Sandbox yêu cầu tổng đơn từ 10.000 đ trở lên. Vui lòng chọn Ví nội bộ cho đơn nhỏ hơn.',
          });
          return;
        }

        const buyerName = String(userData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
        const shopOrderData = {
          buyerName,
          buyerPhone,
          shippingAddress,
          feeRate,
          items: normalizedItems,
        };

        if (gateway === 'payos_vietqr') {
          const payos = getPayOSConfig();
          if (!payos.configured) {
            res.status(503).json({
              code: 'PAYOS_NOT_CONFIGURED',
              error: 'Cổng PayOS chưa được cấu hình (PAYOS_CLIENT_ID, PAYOS_API_KEY, PAYOS_CHECKSUM_KEY).',
            });
            return;
          }

          const randSuffix = Math.floor(100 + Math.random() * 900);
          const orderCode = Number(`${Math.floor(Date.now() / 1000)}${randSuffix}`);
          const description = `FMHSHOP ${String(orderCode).slice(-8)}`.slice(0, 25);
          const expiredAt = Math.floor(Date.now() / 1000) + 15 * 60;
          const baseUrl = getAppBaseUrl(req);
          const returnUrl = `${baseUrl}/?walletOrder=${orderCode}&status=return`;
          const cancelUrl = `${baseUrl}/?walletOrder=${orderCode}&status=cancel`;

          const signature = createPayOSSignature(
            { amount: grandTotal, cancelUrl, description, orderCode, returnUrl },
            payos.checksumKey
          );

          const payosRes = await fetch(`${payos.baseUrl}/v2/payment-requests`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-client-id': payos.clientId,
              'x-api-key': payos.apiKey,
            },
            body: JSON.stringify({
              orderCode,
              amount: grandTotal,
              description,
              buyerName,
              buyerEmail: (authUser.email || '').slice(0, 160),
              buyerPhone,
              buyerAddress: shippingAddress,
              items: payosLineItems,
              cancelUrl,
              returnUrl,
              expiredAt,
              signature,
            }),
          });

          const payosJson = (await payosRes.json()) as {
            code?: string;
            desc?: string;
            data?: {
              bin?: string;
              accountNumber?: string;
              accountName?: string;
              description?: string;
              paymentLinkId?: string;
              expiredAt?: number;
              checkoutUrl?: string;
              qrCode?: string;
            };
          };

          if (!payosRes.ok || payosJson.code !== '00' || !payosJson.data?.qrCode) {
            res.status(502).json(buildPayOSGatewayErrorResponse(payosJson));
            return;
          }

          const d = payosJson.data;
          const payId = `pay-shop-${orderCode}`;

          await adminDb.collection('payments').doc(payId).set({
            uid: authUser.uid,
            gateway: 'payos_vietqr',
            isSandbox: false,
            grossAmount: grandTotal,
            platformFeeRate: feeRate,
            platformFeeAmount: totalPlatformFee,
            netOwnerAmount: totalNetSeller,
            status: 'pending',
            externalOrderCode: String(orderCode),
            paymentUrl: String(d.checkoutUrl || '').slice(0, 500),
            qrCode: String(d.qrCode || '').slice(0, 1000),
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          const orderDoc = {
            orderCode,
            uid: authUser.uid,
            userEmail: String(authUser.email || '').slice(0, 160),
            userDisplayName: buyerName,
            amount: grandTotal,
            description: String(d.description || description).slice(0, 120),
            status: 'PENDING',
            gateway: 'payos_vietqr',
            isSandbox: false,
            purpose: 'shop_payment',
            paymentId: payId,
            shopOrderData,
            paymentLinkId: String(d.paymentLinkId || '').slice(0, 128),
            checkoutUrl: String(d.checkoutUrl || '').slice(0, 500),
            qrCode: String(d.qrCode || '').slice(0, 1000),
            bin: String(d.bin || '').slice(0, 32),
            accountNumber: String(d.accountNumber || '').slice(0, 64),
            accountName: String(d.accountName || '').slice(0, 120),
            expiredAt: typeof d.expiredAt === 'number' ? d.expiredAt : expiredAt,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          };

          await adminDb.collection('wallet_orders').doc(String(orderCode)).set(orderDoc);
          const qrDataUrl = await QRCode.toDataURL(orderDoc.qrCode, { width: 320, margin: 2 });

          res.status(201).json({
            ok: true,
            gateway: 'payos_vietqr',
            order: { ...orderDoc, qrDataUrl, createdAt: new Date().toISOString() },
          });
          return;
        }

        // Sandbox VNPay / MoMo for Shop
        if (!settings.sandboxModeEnabled) {
          res.status(403).json({ error: 'Quản trị viên đã tắt chế độ Sandbox.' });
          return;
        }

        const payId = `pay-sbx-shop-${Date.now()}`;
        const sandboxOrderCode = `SBXSHOP${Date.now().toString().slice(-6)}`;
        const paymentDoc = {
          uid: authUser.uid,
          gateway,
          isSandbox: true,
          purpose: 'shop_payment',
          shopOrderData,
          grossAmount: grandTotal,
          platformFeeRate: feeRate,
          platformFeeAmount: totalPlatformFee,
          netOwnerAmount: totalNetSeller,
          status: 'pending',
          externalOrderCode: sandboxOrderCode,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        await adminDb.collection('payments').doc(payId).set(paymentDoc);
        res.status(201).json({
          ok: true,
          gateway,
          isSandbox: true,
          payment: { id: payId, ...paymentDoc, createdAt: new Date().toISOString() },
        });
        return;
      }

      const result = await adminDb.runTransaction(async (tx) => {
        const buyerWalletRef = adminDb.collection('wallets').doc(authUser.uid);
        const buyerUserRef = adminDb.collection('users').doc(authUser.uid);
        const [bwSnap, buSnap] = await Promise.all([tx.get(buyerWalletRef), tx.get(buyerUserRef)]);

        const buData = buSnap.exists ? buSnap.data() || {} : {};
        if (buData.isBanned) throw new Error('USER_BANNED');

        const buyerAvail = bwSnap.exists
          ? Number(bwSnap.data()?.availableBalance || 0)
          : Number(buData.walletBalance || 0);

        const productReads: {
          productId: string;
          qty: number;
          snap: FirebaseFirestore.DocumentSnapshot;
        }[] = [];

        for (const rawItem of items) {
          const pId = String(rawItem?.productId || '');
          const qty = Number(rawItem?.quantity || 0);
          if (!isValidSafeId(pId) || !Number.isInteger(qty) || qty < 1 || qty > 50) {
            throw new Error('INVALID_CART_ITEM');
          }
          const snap = await tx.get(adminDb.collection('shop_products').doc(pId));
          if (!snap.exists) throw new Error('PRODUCT_NOT_FOUND');
          productReads.push({ productId: pId, qty, snap });
        }

        let grandTotal = 0;
        const sellerCredits = new Map<string, number>();

        for (const entry of productReads) {
          const pd = entry.snap.data() || {};
          const stock = Number(pd.stock || 0);
          if (stock < entry.qty) {
            throw new Error(`OUT_OF_STOCK:${String(pd.title || '')}`);
          }
          const unitPrice = Number(pd.price || 0);
          const lineTotal = unitPrice * entry.qty;
          const fee = Math.round((lineTotal * feeRate) / 100);
          const netSeller = Math.max(0, lineTotal - fee);
          const sellerUid = String(pd.sellerUid || '');

          grandTotal += lineTotal;
          if (isValidSafeId(sellerUid) && sellerUid !== authUser.uid) {
            sellerCredits.set(sellerUid, (sellerCredits.get(sellerUid) || 0) + netSeller);
          }
        }

        if (buyerAvail < grandTotal) {
          throw new Error('INSUFFICIENT_BALANCE');
        }

        const sellerWalletSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
        const sellerUserSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
        for (const sUid of sellerCredits.keys()) {
          const [sw, su] = await Promise.all([
            tx.get(adminDb.collection('wallets').doc(sUid)),
            tx.get(adminDb.collection('users').doc(sUid)),
          ]);
          sellerWalletSnaps.set(sUid, sw);
          sellerUserSnaps.set(sUid, su);
        }

        const nextBuyerAvail = buyerAvail - grandTotal;
        const prevBuyerSpent = bwSnap.exists ? Number(bwSnap.data()?.totalSpent || 0) : 0;

        tx.set(
          buyerWalletRef,
          {
            uid: authUser.uid,
            availableBalance: nextBuyerAvail,
            pendingBalance: bwSnap.exists ? Number(bwSnap.data()?.pendingBalance || 0) : 0,
            totalEarned: bwSnap.exists ? Number(bwSnap.data()?.totalEarned || 0) : 0,
            totalSpent: prevBuyerSpent + grandTotal,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        if (buSnap.exists) {
          tx.update(buyerUserRef, {
            walletBalance: nextBuyerAvail,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        for (const [sUid, creditAmt] of sellerCredits.entries()) {
          const sw = sellerWalletSnaps.get(sUid);
          const su = sellerUserSnaps.get(sUid);
          const prevAvail = sw?.exists
            ? Number(sw.data()?.availableBalance || 0)
            : su?.exists
            ? Number(su.data()?.walletBalance || 0)
            : 0;
          const prevEarned = sw?.exists ? Number(sw.data()?.totalEarned || 0) : 0;
          const nextSellerAvail = prevAvail + creditAmt;

          tx.set(
            adminDb.collection('wallets').doc(sUid),
            {
              uid: sUid,
              availableBalance: nextSellerAvail,
              pendingBalance: sw?.exists ? Number(sw.data()?.pendingBalance || 0) : 0,
              totalEarned: prevEarned + creditAmt,
              totalSpent: sw?.exists ? Number(sw.data()?.totalSpent || 0) : 0,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          if (su?.exists) {
            tx.update(adminDb.collection('users').doc(sUid), {
              walletBalance: nextSellerAvail,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          tx.set(adminDb.collection('wallet_transactions').doc(`tx-shop-sell-${Date.now()}-${sUid}`.slice(0, 128)), {
            uid: sUid,
            type: 'owner_earning',
            title: 'Doanh thu bán hàng Shop bóng đá',
            amount: creditAmt,
            status: 'completed',
            balanceBefore: prevAvail,
            balanceAfter: nextSellerAvail,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        const orderCode = `SHOP${Date.now().toString().slice(-7)}`;
        const buyerName = String(buData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
        const createdOrderIds: string[] = [];

        for (let i = 0; i < productReads.length; i += 1) {
          const entry = productReads[i];
          const pd = entry.snap.data() || {};
          const unitPrice = Number(pd.price || 0);
          const totalAmount = unitPrice * entry.qty;
          const platformFeeAmount = Math.round((totalAmount * feeRate) / 100);
          const netSellerAmount = Math.max(0, totalAmount - platformFeeAmount);
          const orderId = `ord-${Date.now()}-${i}`.slice(0, 128);
          createdOrderIds.push(orderId);

          tx.update(entry.snap.ref, {
            stock: Number(pd.stock || 0) - entry.qty,
            soldCount: Number(pd.soldCount || 0) + entry.qty,
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(adminDb.collection('shop_orders').doc(orderId), {
            orderCode,
            buyerUid: authUser.uid,
            buyerName,
            buyerPhone,
            shippingAddress,
            productId: entry.productId,
            productTitle: String(pd.title || '').slice(0, 120),
            sellerUid: String(pd.sellerUid || ''),
            sellerName: String(pd.sellerName || 'Người bán').slice(0, 80),
            quantity: entry.qty,
            unitPrice,
            totalAmount,
            platformFeeAmount,
            netSellerAmount,
            status: 'paid',
            createdAt: FieldValue.serverTimestamp(),
          });

          if (isValidSafeId(pd.sellerUid) && String(pd.sellerUid) !== authUser.uid) {
            tx.set(adminDb.collection('notifications').doc(), {
              recipientUid: String(pd.sellerUid),
              title: 'Có đơn đặt hàng mới từ Shop',
              message: `${buyerName} vừa mua ${entry.qty}x "${String(pd.title || '')}" (${totalAmount.toLocaleString('vi-VN')} đ).`,
              type: 'payment_confirmed',
              read: false,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        tx.set(adminDb.collection('wallet_transactions').doc(`tx-shop-buy-${Date.now()}`), {
          uid: authUser.uid,
          type: 'match_fee',
          title: `Mua hàng Shop Football Match Hub · #${orderCode}`.slice(0, 140),
          amount: -grandTotal,
          status: 'completed',
          orderCode,
          balanceBefore: buyerAvail,
          balanceAfter: nextBuyerAvail,
          isSandbox: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        return { orderCode, grandTotal, balanceAfter: nextBuyerAvail, orderIds: createdOrderIds };
      });

      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_BALANCE') {
        res.status(400).json({ error: 'Số dư ví không đủ để thanh toán giỏ hàng. Vui lòng nạp thêm tiền vào ví.' });
        return;
      }
      if (code.startsWith('OUT_OF_STOCK:')) {
        res.status(400).json({ error: `Sản phẩm đã hết hoặc không đủ số lượng: ${code.split(':')[1]}` });
        return;
      }
      if (code === 'PRODUCT_NOT_FOUND' || code === 'INVALID_CART_ITEM') {
        res.status(400).json({ error: 'Sản phẩm trong giỏ không hợp lệ hoặc đã bị gỡ.' });
        return;
      }
      handleBackendError(res, err, 'Không thể thanh toán đơn hàng Shop.');
    }
  });

  app.post('/api/shop/orders/:orderId/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const orderId = String(req.params.orderId || '');
    const status = String(req.body?.status || '');
    if (!isValidSafeId(orderId) || !['shipping', 'completed'].includes(status)) {
      res.status(400).json({ error: 'Trạng thái đơn hàng không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);
      const orderRef = adminDb.collection('shop_orders').doc(orderId);
      const snap = await orderRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
        return;
      }
      const d = snap.data() || {};
      if (String(d.sellerUid) !== authUser.uid && String(d.buyerUid) !== authUser.uid && !isAdmin) {
        res.status(403).json({ error: 'Bạn không có quyền cập nhật đơn hàng này.' });
        return;
      }
      await orderRef.update({ status });
      res.json({ ok: true });
    } catch (err) {
      handleBackendError(res, err, 'Không thể cập nhật trạng thái đơn hàng.');
    }
  });

  // Register for a scheduled Combine Testing Session (atomic slot increment + duplicate prevention)
  app.post('/api/combine-sessions/:sessionId/register', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const sessionId = String(req.params.sessionId || '');
    const preferredPosition = String(req.body?.preferredPosition || '').trim().slice(0, 60);
    const jerseyNumberRaw = Number(req.body?.jerseyNumber || 10);
    const jerseyNumber = Number.isInteger(jerseyNumberRaw)
      ? Math.max(1, Math.min(99, jerseyNumberRaw))
      : 10;
    const note = String(req.body?.note || '').trim().slice(0, 300);

    if (!isValidSafeId(sessionId)) {
      res.status(400).json({ error: 'Mã buổi đo chỉ số không hợp lệ.' });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const sessionRef = adminDb.collection('combine_sessions').doc(sessionId);
        const existingQuery = adminDb
          .collection('combine_registrations')
          .where('sessionId', '==', sessionId)
          .where('playerUid', '==', authUser.uid)
          .where('status', '==', 'registered');

        const [userSnap, sessionSnap, existingSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(sessionRef),
          tx.get(existingQuery),
        ]);

        const uData = userSnap.exists ? userSnap.data() || {} : {};
        if (uData.isBanned) throw new Error('USER_BANNED');
        if (!sessionSnap.exists) throw new Error('SESSION_NOT_FOUND');

        const sData = sessionSnap.data() || {};
        const maxParticipants = Number(sData.maxParticipants || 20);
        const registeredCount = Number(sData.registeredCount || 0);
        if (sData.status !== 'open' || registeredCount >= maxParticipants) {
          throw new Error('SESSION_FULL');
        }
        if (!existingSnap.empty) {
          throw new Error('ALREADY_REGISTERED');
        }

        const nextCount = registeredCount + 1;
        const nextStatus = nextCount >= maxParticipants ? 'full' : 'open';

        tx.update(sessionRef, {
          registeredCount: nextCount,
          status: nextStatus,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const regId = `creg-${Date.now()}`;
        const regRef = adminDb.collection('combine_registrations').doc(regId);
        const playerName = String(uData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
        const finalPos = preferredPosition || String(uData.preferredPosition || 'Tiền vệ trung tâm (CM)').slice(0, 60);

        tx.set(regRef, {
          sessionId,
          sessionTitle: String(sData.title || 'Buổi đo Combine').slice(0, 120),
          sessionDate: String(sData.sessionDate || '').slice(0, 20),
          pitchName: String(sData.pitchName || '').slice(0, 100),
          organizerUid: String(sData.organizerUid || ''),
          playerUid: authUser.uid,
          playerName,
          playerAvatarUrl: String(uData.avatarUrl || '').slice(0, 500),
          preferredPosition: finalPos,
          jerseyNumber,
          note,
          status: 'registered',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (isValidSafeId(sData.organizerUid) && String(sData.organizerUid) !== authUser.uid) {
          tx.set(adminDb.collection('notifications').doc(), {
            recipientUid: String(sData.organizerUid),
            title: 'Có cầu thủ đăng ký đo chỉ số Combine',
            message: `${playerName} (${finalPos} · #${jerseyNumber}) vừa đăng ký buổi đo "${String(sData.title || '')}".`,
            type: 'system',
            read: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        return { regId, registeredCount: nextCount, status: nextStatus };
      });

      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_BANNED') {
        res.status(403).json({ error: 'Tài khoản đang bị khóa, không thể đăng ký buổi đo.' });
        return;
      }
      if (code === 'SESSION_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy buổi đo chỉ số này.' });
        return;
      }
      if (code === 'SESSION_FULL') {
        res.status(400).json({ error: 'Buổi đo đã đủ số lượng người hoặc đã đóng đăng ký.' });
        return;
      }
      if (code === 'ALREADY_REGISTERED') {
        res.status(400).json({ error: 'Bạn đã đăng ký buổi đo chỉ số này rồi.' });
        return;
      }
      handleBackendError(res, err, 'Không thể đăng ký buổi đo chỉ số.');
    }
  });

  // Cancel Combine Testing Registration (atomic slot release)
  app.post('/api/combine-registrations/:regId/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const regId = String(req.params.regId || '');
    if (!isValidSafeId(regId)) {
      res.status(400).json({ error: 'Mã đăng ký đo không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);

      await adminDb.runTransaction(async (tx) => {
        const regRef = adminDb.collection('combine_registrations').doc(regId);
        const regSnap = await tx.get(regRef);
        if (!regSnap.exists) throw new Error('NOT_FOUND');

        const rData = regSnap.data() || {};
        if (
          String(rData.playerUid) !== authUser.uid &&
          String(rData.organizerUid) !== authUser.uid &&
          !isAdmin
        ) {
          throw new Error('FORBIDDEN');
        }
        if (rData.status !== 'registered') {
          throw new Error('CANNOT_CANCEL');
        }

        const sessionId = String(rData.sessionId || '');
        const sessionRef = isValidSafeId(sessionId)
          ? adminDb.collection('combine_sessions').doc(sessionId)
          : null;
        const sessionSnap = sessionRef ? await tx.get(sessionRef) : null;

        tx.update(regRef, {
          status: 'cancelled',
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (sessionRef && sessionSnap?.exists) {
          const sData = sessionSnap.data() || {};
          const nextCount = Math.max(0, Number(sData.registeredCount || 0) - 1);
          const nextStatus =
            sData.status === 'full' && nextCount < Number(sData.maxParticipants || 20)
              ? 'open'
              : String(sData.status || 'open');
          tx.update(sessionRef, {
            registeredCount: nextCount,
            status: nextStatus,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      });

      res.json({ ok: true });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy đơn đăng ký đo.' });
        return;
      }
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Bạn không có quyền hủy đơn đăng ký này.' });
        return;
      }
      if (code === 'CANNOT_CANCEL') {
        res.status(400).json({ error: 'Đơn đăng ký đã được đo hoặc đã hủy trước đó.' });
        return;
      }
      handleBackendError(res, err, 'Không thể hủy đăng ký buổi đo.');
    }
  });

  // Measurer-Only Player Combine Stats (Strictly TEAM_OWNER or ADMIN)
  app.post('/api/players/:targetUid/combine', requireAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const targetUid = String(req.params.targetUid || '');
    if (!isValidSafeId(targetUid)) {
      res.status(400).json({ error: 'UID cầu thủ không hợp lệ.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(caller);
      const callerSnap = await adminDb.collection('users').doc(caller.uid).get();
      const callerData = callerSnap.exists ? callerSnap.data() || {} : {};
      const isMeasurer =
        isAdmin || callerData.role === 'TEAM_OWNER' || callerData.role === 'ADMIN';

      if (!isMeasurer) {
        res.status(403).json({
          error: 'Chỉ Người đo / Chủ đội bóng hoặc Quản trị viên mới được quyền điền thông số Combine.',
        });
        return;
      }

      const clampStat = (v: unknown) => Math.max(40, Math.min(99, Math.round(Number(v || 70))));
      const pace = clampStat(req.body?.pace);
      const shooting = clampStat(req.body?.shooting);
      const passing = clampStat(req.body?.passing);
      const dribbling = clampStat(req.body?.dribbling);
      const defending = clampStat(req.body?.defending);
      const physical = clampStat(req.body?.physical);
      const overall = Math.round((pace + shooting + passing + dribbling + defending + physical) / 6);
      const sprint40mSec = Math.max(4.0, Math.min(12.0, Number(req.body?.sprint40mSec || 5.4)));
      const staminaBeepLevel = Math.max(1, Math.min(20, Number(req.body?.staminaBeepLevel || 9.5)));
      const measuredByName = String(callerData.displayName || caller.name || 'Người đo').slice(0, 80);

      await adminDb.collection('player_combines').doc(targetUid).set({
        uid: targetUid,
        overall,
        pace,
        shooting,
        passing,
        dribbling,
        defending,
        physical,
        sprint40mSec: Math.round(sprint40mSec * 100) / 100,
        staminaBeepLevel: Math.round(staminaBeepLevel * 10) / 10,
        measuredByUid: caller.uid,
        measuredByName,
        isPublic: true,
        updatedAt: FieldValue.serverTimestamp(),
      });

      // Mark open combine registrations for this player as measured and notify them
      const regsSnap = await adminDb
        .collection('combine_registrations')
        .where('playerUid', '==', targetUid)
        .where('status', '==', 'registered')
        .get();

      if (!regsSnap.empty) {
        const batch = adminDb.batch();
        for (const docSnap of regsSnap.docs) {
          batch.update(docSnap.ref, {
            status: 'measured',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        await batch.commit();
      }

      await adminDb.collection('notifications').doc().set({
        recipientUid: targetUid,
        title: 'Thẻ cầu thủ Combine đã được cập nhật',
        message: `${measuredByName} vừa hoàn tất chấm điểm chỉ số thực tế của bạn (OVR ${overall} · PAC ${pace} · SHO ${shooting} · PAS ${passing}).`,
        type: 'system',
        read: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      res.json({ ok: true, overall });
    } catch (err) {
      handleBackendError(res, err, 'Không thể lưu thông số đo Combine.');
    }
  });

  // OpenStreetMap Nominatim Pitch Geocoding Proxy (Vietnam-focused)
  app.get('/api/maps/search', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 160);
    if (q.length < 2) {
      res.status(400).json({ error: 'Vui lòng nhập ít nhất 2 ký tự để tìm địa chỉ sân.' });
      return;
    }

    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('q', q);
      url.searchParams.set('countrycodes', 'vn');
      url.searchParams.set('limit', '6');
      url.searchParams.set('addressdetails', '1');

      const upstream = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'FootballMatchHub/1.0',
          'Accept-Language': 'vi,en;q=0.8',
        },
        signal: AbortSignal.timeout(6500),
      });

      if (!upstream.ok) {
        res.json({ results: [], upstreamStatus: upstream.status });
        return;
      }

      const raw = (await upstream.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;

      const results = (Array.isArray(raw) ? raw : [])
        .map((item) => ({
          displayName: String(item.display_name || '').slice(0, 200),
          lat: Number(item.lat),
          lng: Number(item.lon),
        }))
        .filter(
          (item) =>
            item.displayName &&
            Number.isFinite(item.lat) &&
            Number.isFinite(item.lng) &&
            item.lat >= -90 &&
            item.lat <= 90 &&
            item.lng >= -180 &&
            item.lng <= 180
        );

      res.json({ results });
    } catch {
      res.json({ results: [], fallback: true });
    }
  });

  app.get('/api/maps/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Tọa độ không hợp lệ.' });
      return;
    }

    try {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lng));
      url.searchParams.set('zoom', '18');
      url.searchParams.set('addressdetails', '1');

      const upstream = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'FootballMatchHub/1.0',
          'Accept-Language': 'vi,en;q=0.8',
        },
        signal: AbortSignal.timeout(6500),
      });

      if (!upstream.ok) {
        res.json({ displayName: null, lat, lng });
        return;
      }

      const data = (await upstream.json()) as { display_name?: string };
      res.json({
        displayName: data?.display_name ? String(data.display_name).slice(0, 200) : null,
        lat,
        lng,
      });
    } catch {
      res.json({ displayName: null, lat, lng });
    }
  });

  // ============================================================================
  // FOOTBALL REWARD SYSTEM API (TÍCH ĐIỂM ĐỔI TIỀN)
  // ============================================================================

  // Current user's Football Reward wallet, transaction ledger, and attendance records
  app.get('/api/rewards/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    try {
      const [walletSnap, txSnap, attSnap] = await Promise.all([
        adminDb.collection('user_reward_wallets').doc(authUser.uid).get(),
        adminDb.collection('reward_transactions').where('uid', '==', authUser.uid).get(),
        adminDb.collection('match_attendance').where('playerUid', '==', authUser.uid).get(),
      ]);

      const w = walletSnap.exists ? walletSnap.data() || {} : {};
      const availableVnd = Math.max(0, Math.round(Number(w.availableVnd || 0)));
      const totalEarnedVnd = Math.max(0, Math.round(Number(w.totalEarnedVnd || 0)));
      const totalSpentVnd = Math.max(0, Math.round(Number(w.totalSpentVnd || 0)));

      const rewardWallet = {
        uid: authUser.uid,
        displayName: String(w.displayName || authUser.name || 'Cầu thủ'),
        avatarUrl: String(w.avatarUrl || authUser.picture || ''),
        preferredPosition: String(w.preferredPosition || 'Tiền vệ'),
        district: String(w.district || ''),
        availableVnd,
        availablePoints: vndToRewardPoints(availableVnd),
        totalEarnedVnd,
        totalPointsEarned: vndToRewardPoints(totalEarnedVnd),
        totalSpentVnd,
        completedMatchesCount: Math.max(0, Math.round(Number(w.completedMatchesCount || 0))),
        isPublic: true,
        updatedAt: w.updatedAt ? new Date(docTimestampMs(w.updatedAt)).toISOString() : null,
      };

      const transactions = txSnap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            uid: String(data.uid || ''),
            displayName: String(data.displayName || ''),
            type: String(data.type || 'match_earn'),
            pointsDelta: Number(data.pointsDelta || 0),
            vndDelta: Number(data.vndDelta || 0),
            balancePointsBefore: Number(data.balancePointsBefore || 0),
            balancePointsAfter: Number(data.balancePointsAfter || 0),
            balanceVndBefore: Number(data.balanceVndBefore || 0),
            balanceVndAfter: Number(data.balanceVndAfter || 0),
            matchId: data.matchId ? String(data.matchId) : undefined,
            matchTitle: data.matchTitle ? String(data.matchTitle) : undefined,
            applicationId: data.applicationId ? String(data.applicationId) : undefined,
            reason: data.reason ? String(data.reason) : undefined,
            adminUid: data.adminUid ? String(data.adminUid) : undefined,
            adminEmail: data.adminEmail ? String(data.adminEmail) : undefined,
            createdAt: data.createdAt ? new Date(docTimestampMs(data.createdAt)).toISOString() : null,
            createdAtFormatted: formatViDateTime(data.createdAt),
            _sortMs: docTimestampMs(data.createdAt),
          };
        })
        .sort((a, b) => b._sortMs - a._sortMs)
        .slice(0, 100)
        .map(({ _sortMs: _omit, ...rest }) => rest);

      const attendance = attSnap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            matchId: String(data.matchId || ''),
            matchTitle: String(data.matchTitle || ''),
            ownerId: String(data.ownerId || ''),
            playerUid: String(data.playerUid || ''),
            playerName: String(data.playerName || ''),
            applicationId: String(data.applicationId || ''),
            status: String(data.status || 'present'),
            paidConfirmed: Boolean(data.paidConfirmed),
            rewardGranted: Boolean(data.rewardGranted),
            rewardPoints: Number(data.rewardPoints || 0),
            rewardVnd: Number(data.rewardVnd || 0),
            rewardTxId: data.rewardTxId ? String(data.rewardTxId) : undefined,
            confirmedByUid: String(data.confirmedByUid || ''),
            confirmedAt: data.confirmedAt ? new Date(docTimestampMs(data.confirmedAt)).toISOString() : null,
            confirmedAtFormatted: formatViDateTime(data.confirmedAt),
            _sortMs: docTimestampMs(data.confirmedAt),
          };
        })
        .sort((a, b) => b._sortMs - a._sortMs)
        .slice(0, 100)
        .map(({ _sortMs: _omit, ...rest }) => rest);

      res.json({ ok: true, rewardWallet, transactions, attendance });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải dữ liệu Ví thưởng Football Reward.');
    }
  });

  // Public leaderboard of most active players (non-PII fields only)
  app.get('/api/rewards/leaderboard', async (_req, res) => {
    try {
      const snap = await adminDb
        .collection('user_reward_wallets')
        .where('isPublic', '==', true)
        .get();

      const leaderboard = snap.docs
        .map((d) => {
          const w = d.data() || {};
          const availableVnd = Math.max(0, Math.round(Number(w.availableVnd || 0)));
          const totalEarnedVnd = Math.max(0, Math.round(Number(w.totalEarnedVnd || 0)));
          const totalSpentVnd = Math.max(0, Math.round(Number(w.totalSpentVnd || 0)));
          return {
            uid: d.id,
            displayName: String(w.displayName || 'Cầu thủ'),
            avatarUrl: String(w.avatarUrl || ''),
            preferredPosition: String(w.preferredPosition || 'Tiền vệ'),
            district: String(w.district || ''),
            availableVnd,
            availablePoints: vndToRewardPoints(availableVnd),
            totalEarnedVnd,
            totalPointsEarned: vndToRewardPoints(totalEarnedVnd),
            totalSpentVnd,
            completedMatchesCount: Math.max(0, Math.round(Number(w.completedMatchesCount || 0))),
            isPublic: true,
          };
        })
        .filter((item) => item.completedMatchesCount > 0 || item.totalEarnedVnd > 0)
        .sort((a, b) => {
          if (b.completedMatchesCount !== a.completedMatchesCount) {
            return b.completedMatchesCount - a.completedMatchesCount;
          }
          return b.totalEarnedVnd - a.totalEarnedVnd;
        })
        .slice(0, 50);

      res.json({ ok: true, leaderboard });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải bảng xếp hạng người chơi tích cực.');
    }
  });

  // Admin Football Reward overview (total issued, unused, spent, wallets, audit log, completed matches)
  app.get('/api/admin/rewards/overview', requireAdmin, async (_req, res) => {
    try {
      const [walletsSnap, txSnap, completedSnap, usersSnap] = await Promise.all([
        adminDb.collection('user_reward_wallets').get(),
        adminDb.collection('reward_transactions').get(),
        adminDb.collection('completed_matches').get(),
        adminDb.collection('users').get(),
      ]);

      const userMap = new Map<string, { displayName: string; email: string; avatarUrl: string; preferredPosition: string; district: string }>();
      usersSnap.docs.forEach((d) => {
        const u = d.data() || {};
        userMap.set(d.id, {
          displayName: String(u.displayName || 'Người chơi'),
          email: String(u.email || ''),
          avatarUrl: String(u.avatarUrl || ''),
          preferredPosition: String(u.preferredPosition || 'Tiền vệ'),
          district: String(u.district || ''),
        });
      });

      let totalVndIssued = 0;
      let totalUnusedVnd = 0;
      let totalSpentVnd = 0;

      const walletByUid = new Map<string, ReturnType<typeof Object>>();
      const wallets = walletsSnap.docs.map((d) => {
        const w = d.data() || {};
        const uInfo = userMap.get(d.id);
        const availableVnd = Math.max(0, Math.round(Number(w.availableVnd || 0)));
        const totalEarnedVnd = Math.max(0, Math.round(Number(w.totalEarnedVnd || 0)));
        const spentVnd = Math.max(0, Math.round(Number(w.totalSpentVnd || 0)));
        totalVndIssued += totalEarnedVnd;
        totalUnusedVnd += availableVnd;
        totalSpentVnd += spentVnd;

        const row = {
          uid: d.id,
          displayName: String(w.displayName || uInfo?.displayName || 'Người chơi'),
          email: uInfo?.email || '',
          avatarUrl: String(w.avatarUrl || uInfo?.avatarUrl || ''),
          preferredPosition: String(w.preferredPosition || uInfo?.preferredPosition || 'Tiền vệ'),
          district: String(w.district || uInfo?.district || ''),
          availableVnd,
          availablePoints: vndToRewardPoints(availableVnd),
          totalEarnedVnd,
          totalPointsEarned: vndToRewardPoints(totalEarnedVnd),
          totalSpentVnd: spentVnd,
          completedMatchesCount: Math.max(0, Math.round(Number(w.completedMatchesCount || 0))),
          isPublic: true,
          updatedAt: w.updatedAt ? new Date(docTimestampMs(w.updatedAt)).toISOString() : null,
        };
        walletByUid.set(d.id, row);
        return row;
      });

      // Also include users who do not yet have a reward wallet so Admin can adjust points for dispute resolution
      userMap.forEach((uInfo, uid) => {
        if (!walletByUid.has(uid)) {
          wallets.push({
            uid,
            displayName: uInfo.displayName,
            email: uInfo.email,
            avatarUrl: uInfo.avatarUrl,
            preferredPosition: uInfo.preferredPosition,
            district: uInfo.district,
            availableVnd: 0,
            availablePoints: 0,
            totalEarnedVnd: 0,
            totalPointsEarned: 0,
            totalSpentVnd: 0,
            completedMatchesCount: 0,
            isPublic: true,
            updatedAt: null,
          });
        }
      });

      wallets.sort((a, b) => {
        if (b.totalEarnedVnd !== a.totalEarnedVnd) return b.totalEarnedVnd - a.totalEarnedVnd;
        return b.completedMatchesCount - a.completedMatchesCount;
      });

      const transactions = txSnap.docs
        .map((d) => {
          const data = d.data() || {};
          const uInfo = userMap.get(String(data.uid || ''));
          return {
            id: d.id,
            uid: String(data.uid || ''),
            displayName: String(data.displayName || uInfo?.displayName || 'Người chơi'),
            type: String(data.type || 'match_earn'),
            pointsDelta: Number(data.pointsDelta || 0),
            vndDelta: Number(data.vndDelta || 0),
            balancePointsBefore: Number(data.balancePointsBefore || 0),
            balancePointsAfter: Number(data.balancePointsAfter || 0),
            balanceVndBefore: Number(data.balanceVndBefore || 0),
            balanceVndAfter: Number(data.balanceVndAfter || 0),
            matchId: data.matchId ? String(data.matchId) : undefined,
            matchTitle: data.matchTitle ? String(data.matchTitle) : undefined,
            applicationId: data.applicationId ? String(data.applicationId) : undefined,
            reason: data.reason ? String(data.reason) : undefined,
            adminUid: data.adminUid ? String(data.adminUid) : undefined,
            adminEmail: data.adminEmail ? String(data.adminEmail) : undefined,
            createdAt: data.createdAt ? new Date(docTimestampMs(data.createdAt)).toISOString() : null,
            createdAtFormatted: formatViDateTime(data.createdAt),
            _sortMs: docTimestampMs(data.createdAt),
          };
        })
        .sort((a, b) => b._sortMs - a._sortMs)
        .slice(0, 150)
        .map(({ _sortMs: _omit, ...rest }) => rest);

      const completedMatches = completedSnap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            matchId: String(data.matchId || d.id),
            matchTitle: String(data.matchTitle || ''),
            teamId: data.teamId ? String(data.teamId) : undefined,
            teamName: data.teamName ? String(data.teamName) : undefined,
            ownerId: String(data.ownerId || ''),
            completedByUid: String(data.completedByUid || ''),
            paidPlayersCount: Number(data.paidPlayersCount || 0),
            presentPlayersCount: Number(data.presentPlayersCount || 0),
            absentPlayersCount: Number(data.absentPlayersCount || 0),
            rewardedPlayersCount: Number(data.rewardedPlayersCount || 0),
            totalPointsIssued: Number(data.totalPointsIssued || 0),
            totalVndIssued: Number(data.totalVndIssued || 0),
            settledAmount: Number(data.settledAmount || 0),
            completedAt: data.completedAt ? new Date(docTimestampMs(data.completedAt)).toISOString() : null,
            completedAtFormatted: formatViDateTime(data.completedAt),
            _sortMs: docTimestampMs(data.completedAt),
          };
        })
        .sort((a, b) => b._sortMs - a._sortMs)
        .slice(0, 60)
        .map(({ _sortMs: _omit, ...rest }) => rest);

      const activeRewardUsersCount = wallets.filter(
        (w) => w.totalEarnedVnd > 0 || w.availableVnd > 0 || w.completedMatchesCount > 0
      ).length;

      res.json({
        ok: true,
        summary: {
          totalPointsIssued: vndToRewardPoints(totalVndIssued),
          totalVndIssued,
          totalUnusedPoints: vndToRewardPoints(totalUnusedVnd),
          totalUnusedVnd,
          totalSpentPoints: vndToRewardPoints(totalSpentVnd),
          totalSpentVnd,
          totalCompletedMatchesCount: completedSnap.size,
          activeRewardUsersCount,
        },
        wallets,
        transactions,
        completedMatches,
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải báo cáo hệ thống Football Reward.');
    }
  });

  // Admin manual Football Reward point adjustment for dispute resolution (with mandatory reason & audit trail)
  app.post('/api/admin/rewards/adjust', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const targetUid = String(req.body?.targetUid || '').trim();
    const rawPointsDelta = Number(req.body?.pointsDelta);
    const reason = String(req.body?.reason || '').trim().slice(0, 240);

    if (!isValidSafeId(targetUid)) {
      res.status(400).json({ error: 'Mã tài khoản người chơi không hợp lệ.' });
      return;
    }
    if (!Number.isFinite(rawPointsDelta) || Math.abs(rawPointsDelta) > 10000) {
      res.status(400).json({ error: 'Số điểm điều chỉnh không hợp lệ.' });
      return;
    }
    const vndDelta = Math.round(rawPointsDelta * REWARD_VND_PER_POINT);
    if (vndDelta === 0) {
      res.status(400).json({ error: 'Số điểm điều chỉnh phải khác 0 (tối thiểu 0,1 điểm = 100 đ).' });
      return;
    }
    if (reason.length < 4) {
      res.status(400).json({ error: 'Vui lòng nhập lý do điều chỉnh điểm tối thiểu 4 ký tự.' });
      return;
    }

    const cleanPointsDelta = vndToRewardPoints(vndDelta);

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const targetUserRef = adminDb.collection('users').doc(targetUid);
        const targetRewardWalletRef = adminDb.collection('user_reward_wallets').doc(targetUid);

        const [targetUserSnap, targetRewardSnap] = await Promise.all([
          tx.get(targetUserRef),
          tx.get(targetRewardWalletRef),
        ]);

        if (!targetUserSnap.exists) {
          throw new Error('TARGET_USER_NOT_FOUND');
        }

        const uData = targetUserSnap.data() || {};
        const rwData = targetRewardSnap.exists ? targetRewardSnap.data() || {} : {};
        const displayName = String(rwData.displayName || uData.displayName || 'Người chơi');

        const currAvailableVnd = Math.max(0, Math.round(Number(rwData.availableVnd || 0)));
        const currTotalEarnedVnd = Math.max(0, Math.round(Number(rwData.totalEarnedVnd || 0)));
        const currTotalSpentVnd = Math.max(0, Math.round(Number(rwData.totalSpentVnd || 0)));
        const currCompletedMatches = Math.max(0, Math.round(Number(rwData.completedMatchesCount || 0)));

        const nextAvailableVnd = currAvailableVnd + vndDelta;
        if (nextAvailableVnd < 0) {
          throw new Error(`NEGATIVE_REWARD_BALANCE:${currAvailableVnd}`);
        }

        const nextTotalEarnedVnd =
          vndDelta > 0 ? currTotalEarnedVnd + vndDelta : currTotalEarnedVnd;
        const nextTotalSpentVnd =
          vndDelta < 0 ? currTotalSpentVnd + Math.abs(vndDelta) : currTotalSpentVnd;

        const balancePointsBefore = vndToRewardPoints(currAvailableVnd);
        const balancePointsAfter = vndToRewardPoints(nextAvailableVnd);
        const rewardTxId = `rtx-admin-${Date.now()}-${targetUid.slice(0, 8)}`.slice(0, 128);

        tx.set(
          targetRewardWalletRef,
          {
            uid: targetUid,
            displayName,
            avatarUrl: String(uData.avatarUrl || rwData.avatarUrl || ''),
            preferredPosition: String(uData.preferredPosition || rwData.preferredPosition || 'Tiền vệ'),
            district: String(uData.district || rwData.district || ''),
            availableVnd: nextAvailableVnd,
            availablePoints: balancePointsAfter,
            totalEarnedVnd: nextTotalEarnedVnd,
            totalPointsEarned: vndToRewardPoints(nextTotalEarnedVnd),
            totalSpentVnd: nextTotalSpentVnd,
            completedMatchesCount: currCompletedMatches,
            isPublic: true,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        tx.set(adminDb.collection('reward_transactions').doc(rewardTxId), {
          uid: targetUid,
          displayName,
          type: 'admin_adjust',
          pointsDelta: cleanPointsDelta,
          vndDelta,
          balancePointsBefore,
          balancePointsAfter,
          balanceVndBefore: currAvailableVnd,
          balanceVndAfter: nextAvailableVnd,
          reason,
          adminUid: authUser.uid,
          adminEmail: authUser.email || '',
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(adminDb.collection('notifications').doc(), {
          recipientUid: targetUid,
          title:
            vndDelta > 0
              ? 'Admin đã cộng điểm Football Reward'
              : 'Admin đã điều chỉnh giảm điểm Football Reward',
          message: `Quản trị viên đã điều chỉnh ${cleanPointsDelta > 0 ? '+' : ''}${cleanPointsDelta.toFixed(1)} điểm (${vndDelta > 0 ? '+' : ''}${vndDelta.toLocaleString('vi-VN')} đ) trong Ví thưởng của bạn. Lý do: ${reason}. Số dư mới: ${balancePointsAfter.toFixed(1)} điểm (${nextAvailableVnd.toLocaleString('vi-VN')} đ).`,
          type: 'system',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          txId: rewardTxId,
          targetUid,
          displayName,
          pointsDelta: cleanPointsDelta,
          vndDelta,
          balancePointsAfter,
          balanceVndAfter: nextAvailableVnd,
        };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'TARGET_USER_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy tài khoản người chơi.' });
        return;
      }
      if (code.startsWith('NEGATIVE_REWARD_BALANCE:')) {
        const currVnd = Number(code.split(':')[1] || 0);
        res.status(400).json({
          error: `Không cho phép số dư Ví thưởng âm (hiện tại còn ${vndToRewardPoints(currVnd).toFixed(1)} điểm = ${currVnd.toLocaleString('vi-VN')} đ).`,
        });
        return;
      }
      handleBackendError(res, err, 'Không thể điều chỉnh điểm Football Reward.');
    }
  });

  // ============================================================================
  // GẤP 24H – TÌM NGƯỜI CHO TRẬN BÓNG ĐANG THIẾU
  // ============================================================================
  let lastUrgentSweepMs = 0;

  async function runUrgentShortageAlertSweep(force = false): Promise<void> {
    const nowMs = Date.now();
    if (!force && nowMs - lastUrgentSweepMs < 45_000) return;
    lastUrgentSweepMs = nowMs;

    try {
      const openSnap = await adminDb.collection('matches').where('status', '==', 'open').get();
      for (const docSnap of openSnap.docs) {
        const m = docSnap.data() || {};
        const matchId = docSnap.id;
        const kickoffMs = parseMatchKickoffMs(String(m.matchDate || ''), String(m.startTime || ''));
        if (kickoffMs === null) continue;

        const diffMs = kickoffMs - nowMs;
        const slotsNeeded = Math.max(0, Math.round(Number(m.slotsNeeded || 0)));
        const slotsFilled = Math.max(0, Math.round(Number(m.slotsFilled || 0)));
        const missingSlots = Math.max(0, slotsNeeded - slotsFilled);
        const ownerId = String(m.ownerId || '');

        // Auto-expire urgent24h flag once kickoff time passes or roster is already full
        if (m.urgent24h === true && (diffMs <= 0 || missingSlots <= 0)) {
          await docSnap.ref
            .update({
              urgent24h: false,
              updatedAt: FieldValue.serverTimestamp(),
            })
            .catch(() => {});
          continue;
        }

        if (diffMs <= 0 || missingSlots <= 0 || !isValidSafeId(ownerId)) continue;

        const hoursRemaining = diffMs / 3600000;
        const needs2hAlert = hoursRemaining <= 2 && !m.urgentAlert2hSent;
        const needs6hAlert = hoursRemaining <= 6 && hoursRemaining > 2 && !m.urgentAlert6hSent;

        if (!needs2hAlert && !needs6hAlert) continue;

        await adminDb
          .runTransaction(async (tx) => {
            const freshSnap = await tx.get(docSnap.ref);
            if (!freshSnap.exists) return;
            const f = freshSnap.data() || {};
            if (f.status !== 'open') return;
            const fNeeded = Math.max(0, Math.round(Number(f.slotsNeeded || 0)));
            const fFilled = Math.max(0, Math.round(Number(f.slotsFilled || 0)));
            const fMissing = Math.max(0, fNeeded - fFilled);
            if (fMissing <= 0) return;

            const freshKickoff = parseMatchKickoffMs(
              String(f.matchDate || ''),
              String(f.startTime || '')
            );
            if (freshKickoff === null) return;
            const freshDiffMs = freshKickoff - Date.now();
            if (freshDiffMs <= 0) return;
            const freshHours = freshDiffMs / 3600000;
            const matchTitle = String(f.title || 'Trận bóng');

            if (freshHours <= 2 && !f.urgentAlert2hSent) {
              tx.update(docSnap.ref, {
                urgentAlert2hSent: true,
                urgentAlert6hSent: true,
                updatedAt: FieldValue.serverTimestamp(),
              });
              tx.set(adminDb.collection('notifications').doc(), {
                recipientUid: ownerId,
                title: 'Cảnh báo khẩn: Còn dưới 2 giờ nhưng trận chưa đủ người',
                message: `Trận "${matchTitle}" chỉ còn ${formatRemainingVietnamese(freshDiffMs)} nữa là bóng lăn nhưng vẫn thiếu ${fMissing} người (${fFilled}/${fNeeded}). Hãy kích hoạt GẤP 24H hoặc hủy trận để hoàn tiền 100% cho người đã đóng phí.`,
                type: 'system',
                matchId,
                read: false,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            } else if (freshHours <= 6 && freshHours > 2 && !f.urgentAlert6hSent) {
              tx.update(docSnap.ref, {
                urgentAlert6hSent: true,
                updatedAt: FieldValue.serverTimestamp(),
              });
              tx.set(adminDb.collection('notifications').doc(), {
                recipientUid: ownerId,
                title: 'Cảnh báo: Còn dưới 6 giờ mà trận vẫn thiếu người',
                message: `Trận "${matchTitle}" còn ${formatRemainingVietnamese(freshDiffMs)} trước giờ thi đấu và vẫn còn thiếu ${fMissing} vị trí (${fFilled}/${fNeeded}). Hãy bật chế độ GẤP 24H để đẩy trận lên đầu danh sách.`,
                type: 'system',
                matchId,
                read: false,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          })
          .catch(() => {});
      }
    } catch {
      // Best-effort background sweep; errors are non-fatal
    }
  }

  app.get('/api/matches/urgent-24h', async (_req, res) => {
    try {
      void runUrgentShortageAlertSweep(false);
      const nowMs = Date.now();
      const snap = await adminDb.collection('matches').where('status', '==', 'open').get();
      const urgentMatches = snap.docs
        .map((d) => {
          const data = d.data() || {};
          const slotsNeeded = Math.max(0, Math.round(Number(data.slotsNeeded || 0)));
          const slotsFilled = Math.max(0, Math.round(Number(data.slotsFilled || 0)));
          const missingSlots = Math.max(0, slotsNeeded - slotsFilled);
          const kickoffMs = parseMatchKickoffMs(
            String(data.matchDate || ''),
            String(data.startTime || '')
          );
          const diffMs = kickoffMs !== null ? kickoffMs - nowMs : -1;
          return {
            id: d.id,
            urgent24h: Boolean(data.urgent24h),
            missingSlots,
            diffMs,
            kickoffIso: kickoffMs !== null ? new Date(kickoffMs).toISOString() : null,
          };
        })
        .filter((m) => m.urgent24h && m.missingSlots > 0 && m.diffMs > 0 && m.diffMs <= 24 * 3600000)
        .sort((a, b) => a.diffMs - b.diffMs || b.missingSlots - a.missingSlots);

      res.json({
        serverNowIso: new Date(nowMs).toISOString(),
        serverNowMs: nowMs,
        count: urgentMatches.length,
        matches: urgentMatches,
      });
    } catch (err) {
      handleBackendError(res, err, 'Không thể tải danh sách trận gấp 24H.');
    }
  });

  app.post('/api/matches/:matchId/urgent24h', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const matchId = String(req.params.matchId || '');
    if (!isValidSafeId(matchId)) {
      res.status(400).json({ error: 'Mã trận đấu không hợp lệ.' });
      return;
    }

    const enabledRaw = req.body?.enabled;
    const hasEnabled = typeof enabledRaw === 'boolean';
    const slotsNeededRaw = req.body?.slotsNeeded;
    const hasSlotsNeeded = slotsNeededRaw !== undefined && slotsNeededRaw !== null && slotsNeededRaw !== '';
    const urgentNoteRaw =
      typeof req.body?.urgentNote === 'string'
        ? req.body.urgentNote.trim().slice(0, 200)
        : undefined;

    if (!hasEnabled && !hasSlotsNeeded && urgentNoteRaw === undefined) {
      res.status(400).json({ error: 'Thiếu dữ liệu cập nhật chế độ GẤP 24H.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);
      const nowMs = Date.now();

      const txResult = await adminDb.runTransaction(async (tx) => {
        const matchRef = adminDb.collection('matches').doc(matchId);
        const matchSnap = await tx.get(matchRef);
        if (!matchSnap.exists) throw new Error('MATCH_NOT_FOUND');

        const mData = matchSnap.data() || {};
        if (String(mData.ownerId || '') !== authUser.uid && !isAdmin) {
          throw new Error('FORBIDDEN');
        }

        const currentStatus = String(mData.status || 'open');
        const slotsFilled = Math.max(0, Math.round(Number(mData.slotsFilled || 0)));
        const currentSlotsNeeded = Math.max(1, Math.round(Number(mData.slotsNeeded || 1)));
        const wasUrgent = Boolean(mData.urgent24h);

        let nextSlotsNeeded = currentSlotsNeeded;
        if (hasSlotsNeeded) {
          const parsedSlots = Math.round(Number(slotsNeededRaw));
          if (!Number.isFinite(parsedSlots) || parsedSlots < 1 || parsedSlots > 30) {
            throw new Error('INVALID_SLOTS_RANGE');
          }
          if (parsedSlots < slotsFilled) {
            throw new Error(`SLOTS_BELOW_FILLED:${slotsFilled}`);
          }
          nextSlotsNeeded = parsedSlots;
        }

        if (currentStatus === 'completed' || currentStatus === 'cancelled') {
          throw new Error('MATCH_TERMINAL');
        }

        const desiredEnabled = hasEnabled ? Boolean(enabledRaw) : wasUrgent;
        const missingSlots = Math.max(0, nextSlotsNeeded - slotsFilled);
        let nextStatus = missingSlots === 0 ? 'full' : 'open';
        let finalUrgent = desiredEnabled;

        const kickoffMs = parseMatchKickoffMs(
          String(mData.matchDate || ''),
          String(mData.startTime || '')
        );
        const diffMs = kickoffMs !== null ? kickoffMs - nowMs : -1;

        if (finalUrgent) {
          if (missingSlots <= 0) {
            if (hasEnabled && enabledRaw === true) {
              throw new Error('MATCH_ALREADY_FULL');
            }
            finalUrgent = false;
          } else if (kickoffMs === null || diffMs <= 0) {
            throw new Error('MATCH_ALREADY_STARTED');
          } else if (diffMs > 24 * 3600000) {
            throw new Error(`OUTSIDE_24H_WINDOW:${formatRemainingVietnamese(diffMs)}`);
          }
        }

        const updateData: Record<string, unknown> = {
          slotsNeeded: nextSlotsNeeded,
          status: nextStatus,
          urgent24h: finalUrgent,
          updatedAt: FieldValue.serverTimestamp(),
        };

        if (finalUrgent) {
          updateData.allowGuestPlayers = true;
          if (!wasUrgent) {
            updateData.urgentActivatedAt = FieldValue.serverTimestamp();
          }
        }
        if (urgentNoteRaw !== undefined) {
          updateData.urgentNote = urgentNoteRaw;
        }

        tx.update(matchRef, updateData);

        return {
          wasUrgent,
          urgent24h: finalUrgent,
          slotsNeeded: nextSlotsNeeded,
          slotsFilled,
          missingSlots,
          status: nextStatus,
          area: String(mData.area || ''),
          title: String(mData.title || ''),
          teamName: String(mData.teamName || ''),
          ownerId: String(mData.ownerId || ''),
          matchDate: String(mData.matchDate || ''),
          startTime: String(mData.startTime || ''),
          pricePerPlayer: Math.max(0, Math.round(Number(mData.pricePerPlayer || 0))),
          fieldType: String(mData.fieldType || '7v7'),
          diffMs,
        };
      });

      // Notify players in the same area when Urgent 24H is freshly turned ON
      let nearbyNotifiedCount = 0;
      if (!txResult.wasUrgent && txResult.urgent24h && txResult.area && txResult.missingSlots > 0) {
        try {
          const [areaUsersSnap, existingAppsSnap] = await Promise.all([
            adminDb.collection('users').where('district', '==', txResult.area).limit(80).get(),
            adminDb.collection('match_applications').where('matchId', '==', matchId).get(),
          ]);

          const excludedUids = new Set<string>([txResult.ownerId, authUser.uid]);
          existingAppsSnap.docs.forEach((d) => {
            const a = d.data() || {};
            if (a.status === 'paid' || a.status === 'approved' || a.status === 'pending') {
              excludedUids.add(String(a.playerUid || ''));
            }
          });

          const recipients = areaUsersSnap.docs
            .filter((d) => !excludedUids.has(d.id) && !d.data()?.isBanned)
            .slice(0, 50);

          if (recipients.length > 0) {
            const batch = adminDb.batch();
            const remainingLabel = formatRemainingVietnamese(txResult.diffMs);
            recipients.forEach((userDoc) => {
              const notifRef = adminDb.collection('notifications').doc();
              batch.set(notifRef, {
                recipientUid: userDoc.id,
                title: `[GẤP 24H] Trận thiếu ${txResult.missingSlots} người tại ${txResult.area}`,
                message: `Đội ${txResult.teamName} đang tuyển gấp ${txResult.missingSlots} vị trí cho trận "${txResult.title}" (Sân ${txResult.fieldType.replace(/v\d+/, '')}, ${txResult.startTime} · còn ${remainingLabel}, phí ${txResult.pricePerPlayer.toLocaleString('vi-VN')} đ). Vào mục TÌM TRẬN GẤP 24H để giữ chỗ ngay!`,
                type: 'system',
                matchId,
                read: false,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            });
            await batch.commit();
            nearbyNotifiedCount = recipients.length;
          }
        } catch {
          // Nearby alert broadcast failure should not fail the primary toggle
        }
      }

      res.json({
        ok: true,
        matchId,
        urgent24h: txResult.urgent24h,
        slotsNeeded: txResult.slotsNeeded,
        slotsFilled: txResult.slotsFilled,
        missingSlots: txResult.missingSlots,
        status: txResult.status,
        nearbyNotifiedCount,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy trận đấu.' });
        return;
      }
      if (code === 'FORBIDDEN') {
        res.status(403).json({ error: 'Chỉ chủ đội bóng hoặc quản trị viên mới có quyền bật/tắt GẤP 24H.' });
        return;
      }
      if (code === 'MATCH_TERMINAL') {
        res.status(400).json({ error: 'Trận đấu đã kết thúc hoặc đã bị hủy.' });
        return;
      }
      if (code === 'INVALID_SLOTS_RANGE') {
        res.status(400).json({ error: 'Số lượng cầu thủ cần tìm phải từ 1 đến 30.' });
        return;
      }
      if (code.startsWith('SLOTS_BELOW_FILLED:')) {
        const filled = code.split(':')[1] || '0';
        res.status(400).json({
          error: `Số lượng cần tìm không được nhỏ hơn số cầu thủ đã giữ chỗ hiện tại (${filled} người).`,
        });
        return;
      }
      if (code === 'MATCH_ALREADY_FULL') {
        res.status(400).json({ error: 'Trận đấu đã đủ người, không thể bật chế độ GẤP 24H.' });
        return;
      }
      if (code === 'MATCH_ALREADY_STARTED') {
        res.status(400).json({ error: 'Trận đấu đã đến hoặc qua giờ thi đấu, không thể bật GẤP 24H.' });
        return;
      }
      if (code.startsWith('OUTSIDE_24H_WINDOW:')) {
        const rem = code.split(':').slice(1).join(':');
        res.status(400).json({
          error: `Chỉ bật được chế độ GẤP 24H khi trận còn không quá 24 giờ trước giờ thi đấu (hiện còn ${rem}).`,
        });
        return;
      }
      handleBackendError(res, err, 'Không thể cập nhật chế độ GẤP 24H.');
    }
  });

  // Periodic background sweep for 6h / 2h shortage warnings and expired Urgent 24H cleanup
  const urgentSweepTimer = setInterval(() => {
    void runUrgentShortageAlertSweep(false);
  }, 60_000);
  if (typeof urgentSweepTimer.unref === 'function') {
    urgentSweepTimer.unref();
  }
  void runUrgentShortageAlertSweep(true);

  // ============================================================================
  // CỘNG ĐỒNG CẦU THỦ – FRIENDS, PRO PLAYER FINDER, RECRUITMENT, INVITATIONS, DM
  // ============================================================================
  const VALID_POSITION_CODES = new Set([
    'GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST', 'FIXO', 'ALA', 'PIVOT',
  ]);
  const VALID_FEET = new Set(['Phải', 'Trái', 'Hai chân']);
  const VALID_SKILLS = new Set(['Mới chơi', 'Phong trào', 'Khá', 'Bán chuyên']);
  const VALID_EXP = new Set(['Dưới 1 năm', '1 - 3 năm', '3 - 5 năm', 'Trên 5 năm']);
  const VALID_FIELDS = new Set(['5v5', '7v7', '11v11']);
  const VALID_PLAYER_STATUS = new Set(['looking_for_team', 'in_team', 'taking_break']);
  const VALID_MSG_PRIVACY = new Set(['everyone', 'friends_only']);

  const POSITION_CATALOG_SEED = [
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

  async function seedPlayerPositionsCatalog(): Promise<void> {
    try {
      const existing = await adminDb.collection('player_positions').limit(1).get();
      if (!existing.empty) return;
      const batch = adminDb.batch();
      for (const pos of POSITION_CATALOG_SEED) {
        batch.set(adminDb.collection('player_positions').doc(pos.code), {
          ...pos,
          isPublic: true,
        });
      }
      await batch.commit();
    } catch {
      // Non-fatal if Firestore credentials unavailable in dev
    }
  }
  void seedPlayerPositionsCatalog();

  function makePairId(uidA: string, uidB: string): string {
    return [uidA, uidB].sort().join('__');
  }

  function queueDualNotification(
    tx: FirebaseFirestore.Transaction,
    params: {
      recipientUid: string;
      title: string;
      message: string;
      category: 'friend' | 'recruitment' | 'invitation' | 'message' | 'urgent' | 'system';
      refId?: string;
    }
  ) {
    if (!isValidSafeId(params.recipientUid)) return;
    const title = params.title.trim().slice(0, 140);
    const message = params.message.trim().slice(0, 500);
    tx.set(adminDb.collection('user_notifications').doc(), {
      recipientUid: params.recipientUid,
      title,
      message,
      category: params.category,
      ...(params.refId ? { refId: params.refId.slice(0, 128) } : {}),
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(adminDb.collection('notifications').doc(), {
      recipientUid: params.recipientUid,
      title,
      message,
      type: 'system',
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async function verifyTeamRecruitRole(
    teamId: string,
    uid: string,
    isAdmin: boolean
  ): Promise<{
    allowed: boolean;
    teamData: FirebaseFirestore.DocumentData | null;
    reason?: string;
  }> {
    const teamRef = adminDb.collection('teams').doc(teamId);
    const memberRef = teamRef.collection('members').doc(uid);
    const [teamSnap, memberSnap] = await Promise.all([teamRef.get(), memberRef.get()]);
    if (!teamSnap.exists) {
      return { allowed: false, teamData: null, reason: 'Không tìm thấy đội bóng.' };
    }
    const tData = teamSnap.data() || {};
    if (tData.status === 'cancelled') {
      return { allowed: false, teamData: tData, reason: 'Đội bóng này đã ngừng hoạt động.' };
    }
    const isOwner = String(tData.ownerId || '') === uid;
    const memberRole = memberSnap.exists ? String(memberSnap.data()?.role || '') : '';
    const isTeamAdmin = memberRole === 'owner' || memberRole === 'captain';
    if (!isOwner && !isTeamAdmin && !isAdmin) {
      return {
        allowed: false,
        teamData: tData,
        reason: 'Chỉ chủ đội bóng hoặc admin đội mới có quyền chiêu mộ cầu thủ thay mặt đội này.',
      };
    }
    return { allowed: true, teamData: tData };
  }

  // 1. Update Extended Community Player Profile (syncs users & users_public)
  app.put('/api/community/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    try {
      const body = req.body || {};
      const displayName = String(body.displayName || '').trim().slice(0, 80);
      const district = String(body.district || '').trim().slice(0, 80);
      const primaryPosition = String(body.primaryPosition || 'CM').trim().toUpperCase();
      const preferredFoot = String(body.preferredFoot || 'Phải').trim();
      const skillLevel = String(body.skillLevel || 'Phong trào').trim();
      const experienceLabel = String(body.experienceLabel || '1 - 3 năm').trim();
      const status = String(body.status || 'looking_for_team').trim();
      const messagePrivacy = String(body.messagePrivacy || 'friends_only').trim();

      if (!displayName) {
        res.status(400).json({ error: 'Vui lòng nhập tên hiển thị.' });
        return;
      }
      if (!district) {
        res.status(400).json({ error: 'Vui lòng chọn khu vực.' });
        return;
      }
      if (!VALID_POSITION_CODES.has(primaryPosition)) {
        res.status(400).json({ error: 'Vị trí chính không hợp lệ.' });
        return;
      }
      if (!VALID_FEET.has(preferredFoot)) {
        res.status(400).json({ error: 'Chân thuận không hợp lệ.' });
        return;
      }
      if (!VALID_SKILLS.has(skillLevel)) {
        res.status(400).json({ error: 'Trình độ không hợp lệ.' });
        return;
      }
      if (!VALID_EXP.has(experienceLabel)) {
        res.status(400).json({ error: 'Mức kinh nghiệm không hợp lệ.' });
        return;
      }
      if (!VALID_PLAYER_STATUS.has(status)) {
        res.status(400).json({ error: 'Trạng thái cầu thủ không hợp lệ.' });
        return;
      }
      if (!VALID_MSG_PRIVACY.has(messagePrivacy)) {
        res.status(400).json({ error: 'Chính sách nhắn tin không hợp lệ.' });
        return;
      }

      const secondaryPositions = Array.isArray(body.secondaryPositions)
        ? Array.from(
            new Set(
              body.secondaryPositions
                .map((x: unknown) => String(x || '').trim().toUpperCase())
                .filter((x: string) => VALID_POSITION_CODES.has(x) && x !== primaryPosition)
            )
          ).slice(0, 4)
        : [];

      const preferredFieldTypes = Array.isArray(body.preferredFieldTypes)
        ? Array.from(
            new Set(
              body.preferredFieldTypes
                .map((x: unknown) => String(x || '').trim())
                .filter((x: string) => VALID_FIELDS.has(x))
            )
          ).slice(0, 3)
        : ['7v7'];

      const availableTimes = Array.isArray(body.availableTimes)
        ? Array.from(
            new Set(
              body.availableTimes
                .map((x: unknown) => String(x || '').trim().slice(0, 48))
                .filter(Boolean)
            )
          ).slice(0, 6)
        : [];

      const ageRaw = Number(body.age);
      const age = Number.isFinite(ageRaw) ? Math.max(12, Math.min(75, Math.round(ageRaw))) : 24;
      const heightRaw = Number(body.heightCm);
      const heightCm =
        body.heightCm !== '' && body.heightCm !== null && body.heightCm !== undefined && Number.isFinite(heightRaw)
          ? Math.max(120, Math.min(230, Math.round(heightRaw)))
          : null;
      const expYearsRaw = Number(body.experienceYears);
      const experienceYears = Number.isFinite(expYearsRaw)
        ? Math.max(0, Math.min(50, Math.round(expYearsRaw)))
        : 2;
      const birthDate = String(body.birthDate || '').trim().slice(0, 20);
      const usualPitch = String(body.usualPitch || '').trim().slice(0, 140);
      const bio = String(body.bio || '').trim().slice(0, 300);
      const avatarUrlRaw = String(body.avatarUrl || '').trim().slice(0, 500);
      const safeAvatarUrl =
        avatarUrlRaw &&
        (avatarUrlRaw.startsWith('https://') ||
          avatarUrlRaw.startsWith('http://') ||
          avatarUrlRaw.startsWith('/'))
          ? avatarUrlRaw
          : '';
      const currentTeamId =
        typeof body.currentTeamId === 'string' && isValidSafeId(body.currentTeamId)
          ? body.currentTeamId
          : '';
      const currentTeamName = String(body.currentTeamName || '').trim().slice(0, 80);

      const latRaw = Number(body.latitude);
      const lngRaw = Number(body.longitude);
      const hasCoords =
        Number.isFinite(latRaw) &&
        Number.isFinite(lngRaw) &&
        latRaw >= -90 &&
        latRaw <= 90 &&
        lngRaw >= -180 &&
        lngRaw <= 180;

      const posMeta = POSITION_CATALOG_SEED.find((p) => p.code === primaryPosition);
      const preferredPositionDisplay = posMeta ? `${posMeta.code} - ${posMeta.nameVi}` : primaryPosition;

      await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const pubUserRef = adminDb.collection('users_public').doc(authUser.uid);
        const profileRef = adminDb.collection('player_profiles').doc(authUser.uid);

        const [userSnap, pubSnap, existingProfileSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(pubUserRef),
          tx.get(profileRef),
        ]);

        const finalAvatar =
          safeAvatarUrl ||
          String(userSnap.data()?.avatarUrl || existingProfileSnap.data()?.avatarUrl || authUser.picture || '');

        const profilePayload: Record<string, unknown> = {
          uid: authUser.uid,
          displayName,
          avatarUrl: finalAvatar,
          age,
          birthDate,
          district,
          primaryPosition,
          secondaryPositions,
          preferredFoot,
          skillLevel,
          experienceYears,
          experienceLabel,
          preferredFieldTypes: preferredFieldTypes.length > 0 ? preferredFieldTypes : ['7v7'],
          usualPitch,
          availableTimes,
          currentTeamId,
          currentTeamName,
          status,
          messagePrivacy,
          bio,
          isPublic: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (heightCm !== null) {
          profilePayload.heightCm = heightCm;
        }
        if (hasCoords) {
          profilePayload.latitude = latRaw;
          profilePayload.longitude = lngRaw;
        }
        if (!existingProfileSnap.exists) {
          profilePayload.createdAt = FieldValue.serverTimestamp();
        }

        tx.set(profileRef, profilePayload, { merge: true });

        if (userSnap.exists) {
          tx.update(userRef, {
            displayName,
            age,
            district,
            preferredPosition: preferredPositionDisplay,
            skillLevel,
            ...(finalAvatar ? { avatarUrl: finalAvatar } : {}),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        if (pubSnap.exists) {
          tx.update(pubUserRef, {
            displayName,
            age,
            district,
            preferredPosition: preferredPositionDisplay,
            skillLevel,
            ...(finalAvatar ? { avatarUrl: finalAvatar } : {}),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      });

      res.json({ ok: true });
    } catch (err) {
      handleBackendError(res, err, 'Không thể lưu hồ sơ cầu thủ.');
    }
  });

  // 2. Send Friend Request (atomic sync across friendships + friend_requests + notifications)
  app.post('/api/community/friends/request', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const targetUid = String(req.body?.targetUid || '').trim();
    const message = String(req.body?.message || '').trim().slice(0, 200);
    if (!isValidSafeId(targetUid) || targetUid === authUser.uid) {
      res.status(400).json({ error: 'Người dùng đích không hợp lệ.' });
      return;
    }

    try {
      const pairId = makePairId(authUser.uid, targetUid);
      await adminDb.runTransaction(async (tx) => {
        const senderRef = adminDb.collection('users').doc(authUser.uid);
        const targetRef = adminDb.collection('users').doc(targetUid);
        const friendRef = adminDb.collection('friendships').doc(pairId);
        const reqRef = adminDb.collection('friend_requests').doc(pairId);

        const [senderSnap, targetSnap, friendSnap] = await Promise.all([
          tx.get(senderRef),
          tx.get(targetRef),
          tx.get(friendRef),
        ]);

        if (!senderSnap.exists) throw new Error('SENDER_NOT_FOUND');
        if (!targetSnap.exists) throw new Error('TARGET_NOT_FOUND');
        if (senderSnap.data()?.isBanned) throw new Error('USER_BANNED');
        if (targetSnap.data()?.isBanned) throw new Error('TARGET_BANNED');

        const existingF = friendSnap.exists ? friendSnap.data() || {} : null;
        if (existingF?.status === 'blocked') throw new Error('USER_BLOCKED');
        if (existingF?.status === 'accepted') throw new Error('ALREADY_FRIENDS');
        if (existingF?.status === 'pending' && String(existingF.requesterUid) === authUser.uid) {
          throw new Error('ALREADY_SENT');
        }

        const sData = senderSnap.data() || {};
        const tData = targetSnap.data() || {};
        const senderName = String(sData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
        const targetName = String(tData.displayName || 'Cầu thủ').slice(0, 80);
        const senderAvatarUrl = String(sData.avatarUrl || authUser.picture || '').slice(0, 500);
        const targetAvatarUrl = String(tData.avatarUrl || '').slice(0, 500);
        const senderPosition = String(sData.preferredPosition || 'Tiền vệ').slice(0, 60);
        const targetPosition = String(tData.preferredPosition || 'Tiền vệ').slice(0, 60);

        const autoAccept =
          existingF?.status === 'pending' && String(existingF.requesterUid) === targetUid;
        const nextStatus = autoAccept ? 'accepted' : 'pending';
        const userIds = [authUser.uid, targetUid].sort();

        tx.set(friendRef, {
          userIds,
          requesterUid: autoAccept ? targetUid : authUser.uid,
          requesterName: autoAccept ? targetName : senderName,
          requesterAvatarUrl: autoAccept ? targetAvatarUrl : senderAvatarUrl,
          requesterPosition: autoAccept ? targetPosition : senderPosition,
          recipientUid: autoAccept ? authUser.uid : targetUid,
          recipientName: autoAccept ? senderName : targetName,
          recipientAvatarUrl: autoAccept ? senderAvatarUrl : targetAvatarUrl,
          recipientPosition: autoAccept ? senderPosition : targetPosition,
          status: nextStatus,
          createdAt: existingF?.createdAt || FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(reqRef, {
          pairId,
          senderUid: autoAccept ? targetUid : authUser.uid,
          senderName: autoAccept ? targetName : senderName,
          senderAvatarUrl: autoAccept ? targetAvatarUrl : senderAvatarUrl,
          senderPosition: autoAccept ? targetPosition : senderPosition,
          recipientUid: autoAccept ? authUser.uid : targetUid,
          recipientName: autoAccept ? senderName : targetName,
          recipientAvatarUrl: autoAccept ? senderAvatarUrl : targetAvatarUrl,
          recipientPosition: autoAccept ? senderPosition : targetPosition,
          message,
          status: nextStatus,
          createdAt: existingF?.createdAt || FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        queueDualNotification(tx, {
          recipientUid: targetUid,
          title: autoAccept
            ? `${senderName} đã đồng ý kết bạn`
            : `${senderName} gửi lời mời kết bạn`,
          message: autoAccept
            ? `Bạn và ${senderName} hiện đã là bạn bè trên Cộng đồng cầu thủ.`
            : message
            ? `${senderName} (${senderPosition}) muốn kết bạn: "${message}"`
            : `${senderName} (${senderPosition}) đã gửi lời mời kết bạn với bạn.`,
          category: 'friend',
          refId: pairId,
        });
      });

      res.json({ ok: true, pairId });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'TARGET_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy tài khoản cầu thủ này.' });
        return;
      }
      if (code === 'USER_BLOCKED') {
        res.status(403).json({ error: 'Không thể gửi lời mời kết bạn vì một trong hai bên đã chặn nhau.' });
        return;
      }
      if (code === 'ALREADY_FRIENDS') {
        res.status(400).json({ error: 'Hai bạn đã là bạn bè rồi.' });
        return;
      }
      if (code === 'ALREADY_SENT') {
        res.status(400).json({ error: 'Bạn đã gửi lời mời kết bạn tới người này rồi.' });
        return;
      }
      handleBackendError(res, err, 'Không thể gửi lời mời kết bạn.');
    }
  });

  // 3. Respond / Unfriend / Block / Unblock
  app.post('/api/community/friends/action', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const targetUid = String(req.body?.targetUid || '').trim();
    const action = String(req.body?.action || '').trim();
    if (!isValidSafeId(targetUid) || targetUid === authUser.uid) {
      res.status(400).json({ error: 'Người dùng đích không hợp lệ.' });
      return;
    }
    if (!['accept', 'reject', 'cancel', 'unfriend', 'block', 'unblock'].includes(action)) {
      res.status(400).json({ error: 'Hành động không hợp lệ.' });
      return;
    }

    try {
      const pairId = makePairId(authUser.uid, targetUid);
      await adminDb.runTransaction(async (tx) => {
        const friendRef = adminDb.collection('friendships').doc(pairId);
        const reqRef = adminDb.collection('friend_requests').doc(pairId);
        const actorRef = adminDb.collection('users').doc(authUser.uid);
        const targetRef = adminDb.collection('users').doc(targetUid);

        const [friendSnap, reqSnap, actorSnap, targetSnap] = await Promise.all([
          tx.get(friendRef),
          tx.get(reqRef),
          tx.get(actorRef),
          tx.get(targetRef),
        ]);

        const fData = friendSnap.exists ? friendSnap.data() || {} : null;
        const aData = actorSnap.exists ? actorSnap.data() || {} : {};
        const tData = targetSnap.exists ? targetSnap.data() || {} : {};
        const actorName = String(aData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
        const targetName = String(tData.displayName || 'Cầu thủ').slice(0, 80);

        if (action === 'accept') {
          if (!fData || fData.status !== 'pending' || String(fData.recipientUid) !== authUser.uid) {
            throw new Error('INVALID_ACCEPT');
          }
          tx.update(friendRef, { status: 'accepted', updatedAt: FieldValue.serverTimestamp() });
          if (reqSnap.exists) {
            tx.update(reqRef, { status: 'accepted', updatedAt: FieldValue.serverTimestamp() });
          }
          queueDualNotification(tx, {
            recipientUid: targetUid,
            title: `${actorName} đã chấp nhận lời mời kết bạn`,
            message: `Bạn và ${actorName} đã kết bạn thành công. Bây giờ hai bạn có thể nhắn tin và rủ nhau ra sân!`,
            category: 'friend',
            refId: pairId,
          });
        } else if (action === 'reject') {
          if (!fData || fData.status !== 'pending' || String(fData.recipientUid) !== authUser.uid) {
            throw new Error('INVALID_REJECT');
          }
          tx.update(friendRef, { status: 'rejected', updatedAt: FieldValue.serverTimestamp() });
          if (reqSnap.exists) {
            tx.update(reqRef, { status: 'rejected', updatedAt: FieldValue.serverTimestamp() });
          }
        } else if (action === 'cancel') {
          if (!fData || fData.status !== 'pending' || String(fData.requesterUid) !== authUser.uid) {
            throw new Error('INVALID_CANCEL');
          }
          tx.delete(friendRef);
          if (reqSnap.exists) {
            tx.update(reqRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
          }
        } else if (action === 'unfriend') {
          if (!fData || fData.status !== 'accepted') {
            throw new Error('NOT_FRIENDS');
          }
          tx.delete(friendRef);
          if (reqSnap.exists) {
            tx.update(reqRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
          }
        } else if (action === 'block') {
          if (!targetSnap.exists) throw new Error('TARGET_NOT_FOUND');
          const userIds = [authUser.uid, targetUid].sort();
          tx.set(friendRef, {
            userIds,
            requesterUid: authUser.uid,
            requesterName: actorName,
            requesterAvatarUrl: String(aData.avatarUrl || '').slice(0, 500),
            requesterPosition: String(aData.preferredPosition || 'Tiền vệ').slice(0, 60),
            recipientUid: targetUid,
            recipientName: targetName,
            recipientAvatarUrl: String(tData.avatarUrl || '').slice(0, 500),
            recipientPosition: String(tData.preferredPosition || 'Tiền vệ').slice(0, 60),
            status: 'blocked',
            blockedByUid: authUser.uid,
            createdAt: fData?.createdAt || FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          if (reqSnap.exists) {
            tx.update(reqRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
          }
        } else if (action === 'unblock') {
          if (!fData || fData.status !== 'blocked' || String(fData.blockedByUid || fData.requesterUid) !== authUser.uid) {
            throw new Error('INVALID_UNBLOCK');
          }
          tx.delete(friendRef);
        }
      });

      res.json({ ok: true, action, pairId });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INVALID_ACCEPT' || code === 'INVALID_REJECT' || code === 'INVALID_CANCEL') {
        res.status(400).json({ error: 'Lời mời kết bạn không còn hiệu lực hoặc bạn không có quyền thao tác.' });
        return;
      }
      if (code === 'NOT_FRIENDS') {
        res.status(400).json({ error: 'Hai tài khoản hiện không phải bạn bè.' });
        return;
      }
      if (code === 'INVALID_UNBLOCK') {
        res.status(403).json({ error: 'Bạn chỉ có thể bỏ chặn người mà chính bạn đã chặn.' });
        return;
      }
      handleBackendError(res, err, 'Không thể xử lý thao tác bạn bè.');
    }
  });

  // 4. Send Direct Message (Enforces Block Status & Recipient Message Privacy Policy)
  app.post(
    '/api/community/conversations/:targetUid/messages',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const targetUid = String(req.params.targetUid || '').trim();
      const text = String(req.body?.text || '').trim().slice(0, 600);

      if (!isValidSafeId(targetUid) || targetUid === authUser.uid) {
        res.status(400).json({ error: 'Người nhận tin nhắn không hợp lệ.' });
        return;
      }
      if (!text) {
        res.status(400).json({ error: 'Vui lòng nhập nội dung tin nhắn.' });
        return;
      }

      try {
        const pairId = makePairId(authUser.uid, targetUid);
        const msgResult = await adminDb.runTransaction(async (tx) => {
          const senderRef = adminDb.collection('users').doc(authUser.uid);
          const targetRef = adminDb.collection('users').doc(targetUid);
          const targetProfileRef = adminDb.collection('player_profiles').doc(targetUid);
          const friendRef = adminDb.collection('friendships').doc(pairId);
          const convRef = adminDb.collection('conversations').doc(pairId);

          const [senderSnap, targetSnap, targetProfileSnap, friendSnap, convSnap] = await Promise.all([
            tx.get(senderRef),
            tx.get(targetRef),
            tx.get(targetProfileRef),
            tx.get(friendRef),
            tx.get(convRef),
          ]);

          if (!senderSnap.exists) throw new Error('SENDER_NOT_FOUND');
          if (!targetSnap.exists) throw new Error('TARGET_NOT_FOUND');
          if (senderSnap.data()?.isBanned) throw new Error('USER_BANNED');

          const fData = friendSnap.exists ? friendSnap.data() || {} : null;
          if (fData?.status === 'blocked') throw new Error('USER_BLOCKED');

          const targetPrivacy = targetProfileSnap.exists
            ? String(targetProfileSnap.data()?.messagePrivacy || 'friends_only')
            : 'friends_only';
          const isAcceptedFriend = fData?.status === 'accepted';
          if (targetPrivacy === 'friends_only' && !isAcceptedFriend) {
            throw new Error('FRIENDS_ONLY_PRIVACY');
          }

          const sData = senderSnap.data() || {};
          const tData = targetSnap.data() || {};
          const senderName = String(sData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
          const targetName = String(tData.displayName || 'Cầu thủ').slice(0, 80);
          const senderAvatarUrl = String(sData.avatarUrl || authUser.picture || '').slice(0, 500);
          const targetAvatarUrl = String(tData.avatarUrl || '').slice(0, 500);

          const participants = [authUser.uid, targetUid].sort();
          const msgRef = convRef.collection('messages').doc();

          tx.set(
            convRef,
            {
              participants,
              participantNames: {
                [authUser.uid]: senderName,
                [targetUid]: targetName,
              },
              participantAvatars: {
                [authUser.uid]: senderAvatarUrl,
                [targetUid]: targetAvatarUrl,
              },
              lastMessage: text,
              lastSenderUid: authUser.uid,
              lastMessageAt: FieldValue.serverTimestamp(),
              createdAt: convSnap.exists
                ? convSnap.data()?.createdAt || FieldValue.serverTimestamp()
                : FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );

          tx.set(msgRef, {
            conversationId: pairId,
            participants,
            senderUid: authUser.uid,
            senderName,
            senderAvatarUrl,
            recipientUid: targetUid,
            text,
            createdAt: FieldValue.serverTimestamp(),
          });

          queueDualNotification(tx, {
            recipientUid: targetUid,
            title: `Tin nhắn mới từ ${senderName}`,
            message: text.slice(0, 180),
            category: 'message',
            refId: pairId,
          });

          return { conversationId: pairId, messageId: msgRef.id };
        });

        res.json({ ok: true, ...msgResult });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'USER_BLOCKED') {
          res.status(403).json({ error: 'Không thể nhắn tin vì cuộc trò chuyện đã bị chặn.' });
          return;
        }
        if (code === 'FRIENDS_ONLY_PRIVACY') {
          res.status(403).json({
            error: 'Cầu thủ này chỉ cho phép bạn bè nhắn tin. Hãy gửi lời mời kết bạn trước.',
          });
          return;
        }
        if (code === 'TARGET_NOT_FOUND') {
          res.status(404).json({ error: 'Không tìm thấy tài khoản người nhận.' });
          return;
        }
        handleBackendError(res, err, 'Không thể gửi tin nhắn.');
      }
    }
  );

  // 5. Create Team Recruitment Post (STRICT RBAC: Team Owner / Team Admin / Platform Admin Only)
  app.post('/api/community/recruitment/posts', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    const teamId = String(body.teamId || '').trim();
    const title = String(body.title || '').trim().slice(0, 120);
    const fieldType = String(body.fieldType || '7v7').trim();
    const skillLevel = String(body.skillLevel || 'Phong trào').trim();
    const area = String(body.area || '').trim().slice(0, 80);
    const scheduleText = String(body.scheduleText || '').trim().slice(0, 160);
    const description = String(body.description || '').trim().slice(0, 800);
    const quantityNeeded = Math.round(Number(body.quantityNeeded || 0));
    const memberFee = Math.max(0, Math.round(Number(body.memberFee || 0)));

    const positionsNeeded = Array.isArray(body.positionsNeeded)
      ? Array.from(
          new Set(
            body.positionsNeeded
              .map((p: unknown) => String(p || '').trim().toUpperCase())
              .filter((p: string) => VALID_POSITION_CODES.has(p))
          )
        ).slice(0, 10)
      : [];

    if (!isValidSafeId(teamId)) {
      res.status(400).json({ error: 'Vui lòng chọn đội bóng hợp lệ.' });
      return;
    }
    if (!title) {
      res.status(400).json({ error: 'Vui lòng nhập tiêu đề tin chiêu mộ.' });
      return;
    }
    if (positionsNeeded.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 vị trí cần tuyển.' });
      return;
    }
    if (!Number.isFinite(quantityNeeded) || quantityNeeded < 1 || quantityNeeded > 30) {
      res.status(400).json({ error: 'Số lượng cần tuyển phải từ 1 đến 30.' });
      return;
    }
    if (!VALID_FIELDS.has(fieldType) || !VALID_SKILLS.has(skillLevel) || !area || !scheduleText) {
      res.status(400).json({ error: 'Vui lòng điền đầy đủ loại sân, trình độ, khu vực và lịch thi đấu.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);
      const perm = await verifyTeamRecruitRole(teamId, authUser.uid, isAdmin);
      if (!perm.allowed || !perm.teamData) {
        res.status(403).json({ error: perm.reason || 'Bạn không có quyền đăng tin tuyển cầu thủ cho đội này.' });
        return;
      }

      const authorSnap = await adminDb.collection('users').doc(authUser.uid).get();
      const authorName = String(authorSnap.data()?.displayName || authUser.name || 'Chủ đội').slice(0, 80);

      const postRef = adminDb.collection('recruitment_posts').doc();
      await postRef.set({
        teamId,
        teamName: String(perm.teamData.name || 'Đội bóng').slice(0, 80),
        teamLogoUrl: String(perm.teamData.logoUrl || '').slice(0, 500),
        ownerId: String(perm.teamData.ownerId || authUser.uid),
        authorUid: authUser.uid,
        authorName,
        title,
        positionsNeeded,
        quantityNeeded,
        quantityFilled: 0,
        fieldType,
        skillLevel,
        area,
        scheduleText,
        memberFee: Math.min(50_000_000, memberFee),
        description,
        status: 'open',
        isPublic: true,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      res.json({ ok: true, id: postRef.id });
    } catch (err) {
      handleBackendError(res, err, 'Không thể đăng tin chiêu mộ cầu thủ.');
    }
  });

  // 6. Update / Close / Reopen Recruitment Post (Team Owner / Team Admin Only)
  app.patch(
    '/api/community/recruitment/posts/:postId',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const postId = String(req.params.postId || '').trim();
      if (!isValidSafeId(postId)) {
        res.status(400).json({ error: 'Mã tin tuyển dụng không hợp lệ.' });
        return;
      }

      try {
        const postRef = adminDb.collection('recruitment_posts').doc(postId);
        const postSnap = await postRef.get();
        if (!postSnap.exists) {
          res.status(404).json({ error: 'Không tìm thấy tin tuyển dụng.' });
          return;
        }
        const pData = postSnap.data() || {};
        const isAdmin = await isAdminDecodedUser(authUser);
        const perm = await verifyTeamRecruitRole(String(pData.teamId || ''), authUser.uid, isAdmin);
        if (!perm.allowed) {
          res.status(403).json({ error: perm.reason || 'Bạn không có quyền quản lý tin tuyển dụng này.' });
          return;
        }

        const quantityFilled = Math.max(0, Math.round(Number(pData.quantityFilled || 0)));
        const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };

        if (req.body?.quantityNeeded !== undefined) {
          const nextQty = Math.round(Number(req.body.quantityNeeded));
          if (!Number.isFinite(nextQty) || nextQty < Math.max(1, quantityFilled) || nextQty > 30) {
            res.status(400).json({
              error: `Số lượng cần tuyển phải từ ${Math.max(1, quantityFilled)} đến 30.`,
            });
            return;
          }
          updates.quantityNeeded = nextQty;
          if (quantityFilled >= nextQty) {
            updates.status = 'closed';
          }
        }
        if (req.body?.status === 'open' || req.body?.status === 'closed') {
          const targetQty = Number(updates.quantityNeeded ?? pData.quantityNeeded ?? 1);
          if (req.body.status === 'open' && quantityFilled >= targetQty) {
            res.status(400).json({
              error: 'Tin tuyển dụng đã đủ số lượng. Hãy tăng số lượng cần tuyển trước khi mở lại.',
            });
            return;
          }
          updates.status = req.body.status;
        }
        if (typeof req.body?.description === 'string') {
          updates.description = req.body.description.trim().slice(0, 800);
        }
        if (typeof req.body?.scheduleText === 'string' && req.body.scheduleText.trim()) {
          updates.scheduleText = req.body.scheduleText.trim().slice(0, 160);
        }

        await postRef.update(updates);
        res.json({ ok: true, id: postId });
      } catch (err) {
        handleBackendError(res, err, 'Không thể cập nhật tin tuyển dụng.');
      }
    }
  );

  // 7. Apply to Recruitment Post
  app.post(
    '/api/community/recruitment/posts/:postId/apply',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const postId = String(req.params.postId || '').trim();
      const note = String(req.body?.note || '').trim().slice(0, 400);
      const appliedPositionRaw = String(req.body?.appliedPosition || '').trim().toUpperCase();
      if (!isValidSafeId(postId)) {
        res.status(400).json({ error: 'Mã tin tuyển dụng không hợp lệ.' });
        return;
      }

      try {
        const appId = await adminDb.runTransaction(async (tx) => {
          const postRef = adminDb.collection('recruitment_posts').doc(postId);
          const userRef = adminDb.collection('users').doc(authUser.uid);
          const profileRef = adminDb.collection('player_profiles').doc(authUser.uid);
          const existingAppsQuery = adminDb
            .collection('recruitment_applications')
            .where('postId', '==', postId);

          const [postSnap, userSnap, profileSnap, existingAppsSnap] = await Promise.all([
            tx.get(postRef),
            tx.get(userRef),
            tx.get(profileRef),
            tx.get(existingAppsQuery),
          ]);

          if (!postSnap.exists) throw new Error('POST_NOT_FOUND');
          if (!userSnap.exists) throw new Error('USER_NOT_FOUND');
          if (userSnap.data()?.isBanned) throw new Error('USER_BANNED');

          const pData = postSnap.data() || {};
          if (pData.status !== 'open') throw new Error('POST_CLOSED');
          if (Number(pData.quantityFilled || 0) >= Number(pData.quantityNeeded || 0)) {
            throw new Error('POST_FULL');
          }
          if (String(pData.ownerId || '') === authUser.uid) throw new Error('OWNER_SELF_APPLY');

          const dup = existingAppsSnap.docs.some((d) => {
            const a = d.data() || {};
            return String(a.playerUid) === authUser.uid && (a.status === 'pending' || a.status === 'accepted');
          });
          if (dup) throw new Error('ALREADY_APPLIED');

          const uData = userSnap.data() || {};
          const cpData = profileSnap.exists ? profileSnap.data() || {} : {};
          const playerName = String(cpData.displayName || uData.displayName || authUser.name || 'Cầu thủ').slice(0, 80);
          const playerPosition = String(cpData.primaryPosition || uData.preferredPosition || 'CM').slice(0, 60);
          const appliedPosition = VALID_POSITION_CODES.has(appliedPositionRaw)
            ? appliedPositionRaw
            : VALID_POSITION_CODES.has(playerPosition.toUpperCase())
            ? playerPosition.toUpperCase()
            : String((pData.positionsNeeded || ['CM'])[0] || 'CM');

          const newAppRef = adminDb.collection('recruitment_applications').doc();
          tx.set(newAppRef, {
            postId,
            postTitle: String(pData.title || '').slice(0, 120),
            teamId: String(pData.teamId || ''),
            teamName: String(pData.teamName || '').slice(0, 80),
            ownerId: String(pData.ownerId || ''),
            playerUid: authUser.uid,
            playerName,
            playerAvatarUrl: String(cpData.avatarUrl || uData.avatarUrl || '').slice(0, 500),
            playerPosition,
            playerSkillLevel: String(cpData.skillLevel || uData.skillLevel || 'Phong trào').slice(0, 40),
            playerDistrict: String(cpData.district || uData.district || '').slice(0, 80),
            appliedPosition,
            note,
            status: 'pending',
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          queueDualNotification(tx, {
            recipientUid: String(pData.ownerId || ''),
            title: `Ứng viên mới cho đội ${String(pData.teamName || '')}`,
            message: `${playerName} (${appliedPosition} · ${String(cpData.skillLevel || uData.skillLevel || 'Phong trào')}) vừa ứng tuyển vào tin "${String(pData.title || '')}".`,
            category: 'recruitment',
            refId: postId,
          });

          return newAppRef.id;
        });

        res.json({ ok: true, id: appId });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'POST_NOT_FOUND') {
          res.status(404).json({ error: 'Tin tuyển dụng không tồn tại.' });
          return;
        }
        if (code === 'POST_CLOSED' || code === 'POST_FULL') {
          res.status(400).json({ error: 'Tin tuyển dụng này đã đủ người hoặc đã đóng.' });
          return;
        }
        if (code === 'OWNER_SELF_APPLY') {
          res.status(400).json({ error: 'Bạn là chủ đội bóng này nên không thể tự ứng tuyển.' });
          return;
        }
        if (code === 'ALREADY_APPLIED') {
          res.status(400).json({ error: 'Bạn đã gửi đơn ứng tuyển cho tin này rồi.' });
          return;
        }
        handleBackendError(res, err, 'Không thể gửi đơn ứng tuyển.');
      }
    }
  );

  // 8. Cancel Pending Recruitment Application (Applicant Only)
  app.post(
    '/api/community/recruitment/applications/:appId/cancel',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const appId = String(req.params.appId || '').trim();
      if (!isValidSafeId(appId)) {
        res.status(400).json({ error: 'Mã đơn ứng tuyển không hợp lệ.' });
        return;
      }

      try {
        await adminDb.runTransaction(async (tx) => {
          const appRef = adminDb.collection('recruitment_applications').doc(appId);
          const snap = await tx.get(appRef);
          if (!snap.exists) throw new Error('APP_NOT_FOUND');
          const a = snap.data() || {};
          if (String(a.playerUid) !== authUser.uid) throw new Error('FORBIDDEN');
          if (a.status !== 'pending') throw new Error('NOT_PENDING');
          tx.update(appRef, {
            status: 'cancelled',
            updatedAt: FieldValue.serverTimestamp(),
          });
        });
        res.json({ ok: true });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'APP_NOT_FOUND') {
          res.status(404).json({ error: 'Không tìm thấy đơn ứng tuyển.' });
          return;
        }
        if (code === 'FORBIDDEN') {
          res.status(403).json({ error: 'Bạn không có quyền hủy đơn ứng tuyển này.' });
          return;
        }
        if (code === 'NOT_PENDING') {
          res.status(400).json({ error: 'Chỉ có thể hủy đơn khi chưa được duyệt.' });
          return;
        }
        handleBackendError(res, err, 'Không thể hủy đơn ứng tuyển.');
      }
    }
  );

  // 9. Review Recruitment Application (Team Owner / Team Admin Only — Accept auto-joins team & updates filled count)
  app.post(
    '/api/community/recruitment/applications/:appId/review',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const appId = String(req.params.appId || '').trim();
      const decision = String(req.body?.decision || '').trim();
      if (!isValidSafeId(appId) || !['accept', 'reject'].includes(decision)) {
        res.status(400).json({ error: 'Yêu cầu duyệt đơn không hợp lệ.' });
        return;
      }

      try {
        const isAdmin = await isAdminDecodedUser(authUser);
        const appPreSnap = await adminDb.collection('recruitment_applications').doc(appId).get();
        if (!appPreSnap.exists) {
          res.status(404).json({ error: 'Không tìm thấy đơn ứng tuyển.' });
          return;
        }
        const preTeamId = String(appPreSnap.data()?.teamId || '');
        const perm = await verifyTeamRecruitRole(preTeamId, authUser.uid, isAdmin);
        if (!perm.allowed) {
          res.status(403).json({ error: perm.reason || 'Bạn không có quyền duyệt ứng viên cho đội này.' });
          return;
        }

        const reviewResult = await adminDb.runTransaction(async (tx) => {
          const appRef = adminDb.collection('recruitment_applications').doc(appId);
          const appSnap = await tx.get(appRef);
          if (!appSnap.exists) throw new Error('APP_NOT_FOUND');
          const aData = appSnap.data() || {};
          if (aData.status !== 'pending') throw new Error('ALREADY_REVIEWED');

          const postId = String(aData.postId || '');
          const teamId = String(aData.teamId || '');
          const playerUid = String(aData.playerUid || '');

          const postRef = adminDb.collection('recruitment_posts').doc(postId);
          const teamRef = adminDb.collection('teams').doc(teamId);
          const memberRef = teamRef.collection('members').doc(playerUid);
          const playerProfileRef = adminDb.collection('player_profiles').doc(playerUid);

          const [postSnap, teamSnap, memberSnap, playerProfileSnap] = await Promise.all([
            tx.get(postRef),
            tx.get(teamRef),
            tx.get(memberRef),
            tx.get(playerProfileRef),
          ]);

          if (decision === 'reject') {
            tx.update(appRef, {
              status: 'rejected',
              reviewedByUid: authUser.uid,
              updatedAt: FieldValue.serverTimestamp(),
            });
            queueDualNotification(tx, {
              recipientUid: playerUid,
              title: `Đội ${String(aData.teamName || '')} đã phản hồi đơn ứng tuyển`,
              message: `Rất tiếc, đơn ứng tuyển của bạn vào "${String(aData.postTitle || '')}" chưa phù hợp lần này.`,
              category: 'recruitment',
              refId: postId,
            });
            return { decision: 'reject', postClosed: false };
          }

          const pData = postSnap.exists ? postSnap.data() || {} : {};
          const qtyNeeded = Math.max(1, Math.round(Number(pData.quantityNeeded || 1)));
          const qtyFilled = Math.max(0, Math.round(Number(pData.quantityFilled || 0)));
          if (postSnap.exists && qtyFilled >= qtyNeeded) {
            throw new Error('POST_FULL');
          }

          const nextFilled = qtyFilled + 1;
          const nextPostStatus = nextFilled >= qtyNeeded ? 'closed' : 'open';

          tx.update(appRef, {
            status: 'accepted',
            reviewedByUid: authUser.uid,
            updatedAt: FieldValue.serverTimestamp(),
          });

          if (postSnap.exists) {
            tx.update(postRef, {
              quantityFilled: nextFilled,
              status: nextPostStatus,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          const tData = teamSnap.exists ? teamSnap.data() || {} : {};
          if (teamSnap.exists && !memberSnap.exists && isValidSafeId(playerUid)) {
            tx.set(memberRef, {
              uid: playerUid,
              teamId,
              ownerId: String(tData.ownerId || aData.ownerId || ''),
              name: String(aData.playerName || 'Cầu thủ').slice(0, 80),
              position: String(aData.appliedPosition || aData.playerPosition || 'CM').slice(0, 60),
              skillLevel: String(aData.playerSkillLevel || 'Phong trào').slice(0, 40),
              role: 'member',
              joinedAt: FieldValue.serverTimestamp(),
            });
            tx.update(teamRef, {
              memberCount: Math.max(1, Number(tData.memberCount || 1)) + 1,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (playerProfileSnap.exists) {
            tx.update(playerProfileRef, {
              currentTeamId: teamId,
              currentTeamName: String(tData.name || aData.teamName || '').slice(0, 80),
              status: 'in_team',
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          queueDualNotification(tx, {
            recipientUid: playerUid,
            title: `Chúc mừng! Bạn đã gia nhập ${String(aData.teamName || 'đội bóng')}`,
            message: `Chủ đội đã chấp nhận đơn ứng tuyển của bạn cho vị trí ${String(aData.appliedPosition || aData.playerPosition || '')}. Bạn đã là thành viên chính thức của đội!`,
            category: 'recruitment',
            refId: teamId,
          });

          return { decision: 'accept', postClosed: nextPostStatus === 'closed', quantityFilled: nextFilled };
        });

        res.json({ ok: true, ...reviewResult });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'ALREADY_REVIEWED') {
          res.status(400).json({ error: 'Đơn ứng tuyển này đã được xử lý trước đó.' });
          return;
        }
        if (code === 'POST_FULL') {
          res.status(400).json({ error: 'Tin tuyển dụng đã đủ số lượng tuyển.' });
          return;
        }
        handleBackendError(res, err, 'Không thể xử lý đơn ứng tuyển.');
      }
    }
  );

  // 10. Direct Player Invitation (Team Owner / Team Admin Only)
  app.post('/api/community/invitations', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const teamId = String(req.body?.teamId || '').trim();
    const playerUid = String(req.body?.playerUid || '').trim();
    const positionOfferedRaw = String(req.body?.positionOffered || '').trim().toUpperCase();
    const message = String(req.body?.message || '').trim().slice(0, 300);

    if (!isValidSafeId(teamId) || !isValidSafeId(playerUid)) {
      res.status(400).json({ error: 'Thông tin đội bóng hoặc cầu thủ không hợp lệ.' });
      return;
    }
    if (playerUid === authUser.uid) {
      res.status(400).json({ error: 'Bạn không thể tự mời chính mình.' });
      return;
    }

    try {
      const isAdmin = await isAdminDecodedUser(authUser);
      const perm = await verifyTeamRecruitRole(teamId, authUser.uid, isAdmin);
      if (!perm.allowed || !perm.teamData) {
        res.status(403).json({ error: perm.reason || 'Chỉ chủ đội hoặc admin đội mới có quyền gửi lời mời vào đội.' });
        return;
      }

      const inviteId = await adminDb.runTransaction(async (tx) => {
        const targetUserRef = adminDb.collection('users').doc(playerUid);
        const inviterUserRef = adminDb.collection('users').doc(authUser.uid);
        const memberRef = adminDb.collection('teams').doc(teamId).collection('members').doc(playerUid);
        const existingInvQuery = adminDb
          .collection('player_invitations')
          .where('playerUid', '==', playerUid);

        const [targetSnap, inviterSnap, memberSnap, existingInvSnap] = await Promise.all([
          tx.get(targetUserRef),
          tx.get(inviterUserRef),
          tx.get(memberRef),
          tx.get(existingInvQuery),
        ]);

        if (!targetSnap.exists) throw new Error('TARGET_NOT_FOUND');
        if (targetSnap.data()?.isBanned) throw new Error('TARGET_BANNED');
        if (memberSnap.exists) throw new Error('ALREADY_MEMBER');

        const dupPending = existingInvSnap.docs.some((d) => {
          const inv = d.data() || {};
          return String(inv.teamId) === teamId && inv.status === 'pending';
        });
        if (dupPending) throw new Error('ALREADY_INVITED');

        const teamName = String(perm.teamData!.name || 'Đội bóng').slice(0, 80);
        const teamLogoUrl = String(perm.teamData!.logoUrl || '').slice(0, 500);
        const ownerId = String(perm.teamData!.ownerId || authUser.uid);
        const inviterName = String(inviterSnap.data()?.displayName || authUser.name || 'Chủ đội').slice(0, 80);
        const playerName = String(targetSnap.data()?.displayName || 'Cầu thủ').slice(0, 80);
        const positionOffered = VALID_POSITION_CODES.has(positionOfferedRaw) ? positionOfferedRaw : '';

        const newInvRef = adminDb.collection('player_invitations').doc();
        tx.set(newInvRef, {
          teamId,
          teamName,
          teamLogoUrl,
          ownerId,
          inviterUid: authUser.uid,
          inviterName,
          playerUid,
          playerName,
          positionOffered,
          message,
          status: 'pending',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        queueDualNotification(tx, {
          recipientUid: playerUid,
          title: `Lời mời gia nhập đội ${teamName}`,
          message: `${inviterName} mời bạn gia nhập đội ${teamName}${
            positionOffered ? ` (vị trí ${positionOffered})` : ''
          }${message ? `: "${message}"` : '.'}`,
          category: 'invitation',
          refId: newInvRef.id,
        });

        return newInvRef.id;
      });

      res.json({ ok: true, id: inviteId });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'TARGET_NOT_FOUND') {
        res.status(404).json({ error: 'Không tìm thấy tài khoản cầu thủ.' });
        return;
      }
      if (code === 'ALREADY_MEMBER') {
        res.status(400).json({ error: 'Cầu thủ này đã là thành viên trong đội của bạn.' });
        return;
      }
      if (code === 'ALREADY_INVITED') {
        res.status(400).json({ error: 'Đội của bạn đã gửi lời mời đang chờ phản hồi tới cầu thủ này.' });
        return;
      }
      handleBackendError(res, err, 'Không thể gửi lời mời vào đội.');
    }
  });

  // 11. Respond to Direct Team Invitation (Accept auto-adds member to team)
  app.post(
    '/api/community/invitations/:inviteId/respond',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const inviteId = String(req.params.inviteId || '').trim();
      const decision = String(req.body?.decision || '').trim();
      if (!isValidSafeId(inviteId) || !['accept', 'reject', 'cancel'].includes(decision)) {
        res.status(400).json({ error: 'Yêu cầu phản hồi lời mời không hợp lệ.' });
        return;
      }

      try {
        await adminDb.runTransaction(async (tx) => {
          const invRef = adminDb.collection('player_invitations').doc(inviteId);
          const invSnap = await tx.get(invRef);
          if (!invSnap.exists) throw new Error('INVITE_NOT_FOUND');
          const inv = invSnap.data() || {};
          if (inv.status !== 'pending') throw new Error('INVITE_NOT_PENDING');

          const playerUid = String(inv.playerUid || '');
          const ownerId = String(inv.ownerId || '');
          const inviterUid = String(inv.inviterUid || '');
          const teamId = String(inv.teamId || '');

          if (decision === 'cancel') {
            if (authUser.uid !== inviterUid && authUser.uid !== ownerId) throw new Error('FORBIDDEN');
            tx.update(invRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
            return;
          }

          if (authUser.uid !== playerUid) throw new Error('FORBIDDEN');

          if (decision === 'reject') {
            tx.update(invRef, { status: 'rejected', updatedAt: FieldValue.serverTimestamp() });
            queueDualNotification(tx, {
              recipientUid: ownerId,
              title: `${String(inv.playerName || 'Cầu thủ')} đã từ chối lời mời vào đội`,
              message: `${String(inv.playerName || 'Cầu thủ')} chưa thể gia nhập ${String(inv.teamName || 'đội bóng')} lúc này.`,
              category: 'invitation',
              refId: inviteId,
            });
            return;
          }

          // Accept: read team, member, user, player_profile BEFORE writes
          const teamRef = adminDb.collection('teams').doc(teamId);
          const memberRef = teamRef.collection('members').doc(playerUid);
          const userRef = adminDb.collection('users').doc(playerUid);
          const profileRef = adminDb.collection('player_profiles').doc(playerUid);

          const [teamSnap, memberSnap, userSnap, profileSnap] = await Promise.all([
            tx.get(teamRef),
            tx.get(memberRef),
            tx.get(userRef),
            tx.get(profileRef),
          ]);

          const tData = teamSnap.exists ? teamSnap.data() || {} : {};
          const uData = userSnap.exists ? userSnap.data() || {} : {};
          const cpData = profileSnap.exists ? profileSnap.data() || {} : {};

          tx.update(invRef, { status: 'accepted', updatedAt: FieldValue.serverTimestamp() });

          if (teamSnap.exists && !memberSnap.exists) {
            tx.set(memberRef, {
              uid: playerUid,
              teamId,
              ownerId,
              name: String(cpData.displayName || uData.displayName || inv.playerName || 'Cầu thủ').slice(0, 80),
              position: String(inv.positionOffered || cpData.primaryPosition || uData.preferredPosition || 'CM').slice(0, 60),
              skillLevel: String(cpData.skillLevel || uData.skillLevel || 'Phong trào').slice(0, 40),
              role: 'member',
              joinedAt: FieldValue.serverTimestamp(),
            });
            tx.update(teamRef, {
              memberCount: Math.max(1, Number(tData.memberCount || 1)) + 1,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (profileSnap.exists) {
            tx.update(profileRef, {
              currentTeamId: teamId,
              currentTeamName: String(tData.name || inv.teamName || '').slice(0, 80),
              status: 'in_team',
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          queueDualNotification(tx, {
            recipientUid: ownerId,
            title: `${String(inv.playerName || 'Cầu thủ')} đã gia nhập ${String(inv.teamName || '')}!`,
            message: `${String(inv.playerName || 'Cầu thủ')} vừa đồng ý lời mời và chính thức trở thành thành viên đội của bạn.`,
            category: 'invitation',
            refId: teamId,
          });
        });

        res.json({ ok: true, decision });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'INVITE_NOT_FOUND') {
          res.status(404).json({ error: 'Không tìm thấy lời mời vào đội.' });
          return;
        }
        if (code === 'INVITE_NOT_PENDING') {
          res.status(400).json({ error: 'Lời mời này đã được phản hồi trước đó.' });
          return;
        }
        if (code === 'FORBIDDEN') {
          res.status(403).json({ error: 'Bạn không có quyền thao tác với lời mời này.' });
          return;
        }
        handleBackendError(res, err, 'Không thể phản hồi lời mời vào đội.');
      }
    }
  );

  registerSocialRoutes(app, {
    adminDb,
    adminAuth,
    requireAuth,
    isAdminDecodedUser,
    handleBackendError,
  });

  registerUploadRoutes(app, {
    uploadsRootDir: path.resolve(__dirname, 'uploads'),
    storageBucketName: firebaseConfig.storageBucket,
    requireAuth,
    isAdminDecodedUser,
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Football Match Hub server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
