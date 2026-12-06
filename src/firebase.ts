import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';
import { uploadImageWithProgress, type MediaUploadFolder } from './services/mediaUpload';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export function isUserAccountVerified(
  user: { emailVerified?: boolean } | null | undefined
): boolean {
  return Boolean(user?.emailVerified);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error: ', serialized);
  throw new Error(serialized);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export const BLUEPRINT_ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

export const BLUEPRINT_LIMITS = {
  idMax: 128,
  displayNameMax: 80,
  positionMax: 60,
  districtMax: 60,
  areaMax: 80,
  txTitleMax: 140,
  matchTitleMax: 120,
  pitchAddressMax: 200,
  specialReqMax: 300,
  matchDescMax: 600,
  teamNameMax: 80,
  teamShortCodeMax: 6,
  teamDescriptionMax: 400,
  reviewCommentMax: 400,
  reportReasonMax: 400,
  shopTitleMax: 120,
  shopDescMax: 500,
} as const;

export function sanitizeText(value: string, maxLength: number, fallback = 'N/A'): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return fallback.slice(0, maxLength);
  return trimmed.slice(0, maxLength);
}

export function sanitizeDocId(raw: string, prefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 128);
  if (cleaned && BLUEPRINT_ID_PATTERN.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}-${Date.now()}`;
}

export async function uploadImageToStorage(
  folder: MediaUploadFolder,
  _ownerUid: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<string> {
  const result = await uploadImageWithProgress({
    folder,
    file,
    onProgress,
  });
  return result.url;
}
