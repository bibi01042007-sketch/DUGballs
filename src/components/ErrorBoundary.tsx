import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID, FirestoreErrorInfo } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  parsedInfo: FirestoreErrorInfo | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', parsedInfo: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let parsedInfo: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(error.message) as FirestoreErrorInfo;
      if (candidate && typeof candidate.operationType === 'string') {
        parsedInfo = candidate;
      }
    } catch {
      parsedInfo = null;
    }

    return {
      hasError: true,
      message: error.message || 'Đã xảy ra lỗi không mong muốn.',
      parsedInfo,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('DUGballs ErrorBoundary caught:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const rawError = this.state.parsedInfo?.error || this.state.message;
    const isQuotaExceeded = rawError.includes('Quota exceeded');
    const isFreeTierReadQuota = rawError.includes(
      "Free daily read units per project (free tier database)"
    );

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                {isQuotaExceeded
                  ? 'Đã đạt giới hạn truy cập Firestore hôm nay'
                  : 'Không thể hoàn tất thao tác dữ liệu'}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                {isQuotaExceeded
                  ? 'Hạn mức đọc/ghi miễn phí hàng ngày đã đạt ngưỡng và sẽ tự động đặt lại vào ngày mai.'
                  : 'Hệ thống ghi nhận lỗi quyền truy cập hoặc kết nối Firestore. Vui lòng kiểm tra phiên đăng nhập Google và tải lại trang.'}
              </p>
            </div>
          </div>

          {isFreeTierReadQuota && (
            <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3">
              <a
                href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline"
              >
                Mở cấu hình nâng cấp Firestore trên Firebase Console
              </a>
            </div>
          )}

          {this.state.parsedInfo && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600 space-y-1 font-mono">
              <div>Thao tác: {this.state.parsedInfo.operationType}</div>
              <div>Đường dẫn: {this.state.parsedInfo.path || 'N/A'}</div>
              <div className="break-all text-slate-500">{this.state.parsedInfo.error}</div>
            </div>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Tải lại ứng dụng
          </button>
        </div>
      </div>
    );
  }
}
