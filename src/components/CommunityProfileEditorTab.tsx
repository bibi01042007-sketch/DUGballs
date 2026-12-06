import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Footprints,
  MapPin,
  Save,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AREA_COORDINATES, getAreaCoordinates } from '../data/pitchLocations';
import {
  AVAILABLE_TIME_SLOTS,
  EXPERIENCE_OPTIONS,
  FIELD_TYPE_OPTIONS,
  PLAYER_POSITIONS,
  PLAYER_STATUS_META,
  POSITION_GROUPS,
  PREFERRED_FOOT_OPTIONS,
  SKILL_LEVEL_OPTIONS,
  formatPositionBadge,
} from '../data/playerPositions';
import {
  AppSection,
  FieldType,
  MessagePrivacyPolicy,
  PlayerAvailabilityStatus,
  PlayerCommunityProfile,
  PlayerExperienceLabel,
  PlayerPositionCode,
  PreferredFoot,
  SkillLevel,
} from '../types/football';
import { UserAvatar } from './UserAvatar';
import {
  ALLOWED_IMAGE_ACCEPT,
  formatFileSize,
  uploadImageWithProgress,
  validateImageFile,
} from '../services/mediaUpload';
import { persistAndSyncUserAvatar } from '../services/avatarSync';

interface CommunityProfileEditorTabProps {
  myProfile: PlayerCommunityProfile | null;
  urgent24hCount: number;
  onNavigate: (section: AppSection) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const AREAS = Object.keys(AREA_COORDINATES);

export const CommunityProfileEditorTab: React.FC<CommunityProfileEditorTabProps> = ({
  myProfile,
  urgent24hCount,
  onNavigate,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, getIdToken, refreshProfileFromServer } = useFirebase();

  const [displayName, setDisplayName] = useState(myProfile?.displayName || profile?.displayName || '');
  const [avatarUrl, setAvatarUrl] = useState(myProfile?.avatarUrl ?? profile?.avatarUrl ?? '');
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [pendingAvatarPreview, setPendingAvatarPreview] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [age, setAge] = useState<number>(myProfile?.age || 24);
  const [birthDate, setBirthDate] = useState(myProfile?.birthDate || '');
  const [district, setDistrict] = useState(myProfile?.district || AREAS[0]);
  const [heightCm, setHeightCm] = useState<string>(
    myProfile?.heightCm ? String(myProfile.heightCm) : ''
  );
  const [primaryPosition, setPrimaryPosition] = useState<PlayerPositionCode>(
    myProfile?.primaryPosition || 'CM'
  );
  const [secondaryPositions, setSecondaryPositions] = useState<PlayerPositionCode[]>(
    myProfile?.secondaryPositions || []
  );
  const [preferredFoot, setPreferredFoot] = useState<PreferredFoot>(
    myProfile?.preferredFoot || 'Phải'
  );
  const [skillLevel, setSkillLevel] = useState<SkillLevel>(myProfile?.skillLevel || 'Phong trào');
  const [experienceLabel, setExperienceLabel] = useState<PlayerExperienceLabel>(
    myProfile?.experienceLabel || '1 - 3 năm'
  );
  const [preferredFieldTypes, setPreferredFieldTypes] = useState<FieldType[]>(
    myProfile?.preferredFieldTypes?.length ? myProfile.preferredFieldTypes : ['7v7']
  );
  const [usualPitch, setUsualPitch] = useState(myProfile?.usualPitch || '');
  const [availableTimes, setAvailableTimes] = useState<string[]>(
    myProfile?.availableTimes?.length
      ? myProfile.availableTimes
      : ['Tối T2 - T6 (17h30 - 22h)', 'Cuối tuần (T7 - CN)']
  );
  const [status, setStatus] = useState<PlayerAvailabilityStatus>(
    myProfile?.status || 'looking_for_team'
  );
  const [messagePrivacy, setMessagePrivacy] = useState<MessagePrivacyPolicy>(
    myProfile?.messagePrivacy || 'friends_only'
  );
  const [bio, setBio] = useState(myProfile?.bio || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (pendingAvatarPreview) URL.revokeObjectURL(pendingAvatarPreview);
    };
  }, [pendingAvatarPreview]);

  useEffect(() => {
    if (!myProfile) {
      if (profile) {
        setAvatarUrl(profile.avatarUrl ?? '');
      }
      return;
    }
    setDisplayName(myProfile.displayName || '');
    setAvatarUrl(myProfile.avatarUrl ?? profile?.avatarUrl ?? '');
    setAge(myProfile.age || 24);
    setBirthDate(myProfile.birthDate || '');
    setDistrict(myProfile.district || AREAS[0]);
    setHeightCm(myProfile.heightCm ? String(myProfile.heightCm) : '');
    setPrimaryPosition(myProfile.primaryPosition || 'CM');
    setSecondaryPositions(myProfile.secondaryPositions || []);
    setPreferredFoot(myProfile.preferredFoot || 'Phải');
    setSkillLevel(myProfile.skillLevel || 'Phong trào');
    setExperienceLabel(myProfile.experienceLabel || '1 - 3 năm');
    setPreferredFieldTypes(
      myProfile.preferredFieldTypes?.length ? myProfile.preferredFieldTypes : ['7v7']
    );
    setUsualPitch(myProfile.usualPitch || '');
    setAvailableTimes(
      myProfile.availableTimes?.length
        ? myProfile.availableTimes
        : ['Tối T2 - T6 (17h30 - 22h)', 'Cuối tuần (T7 - CN)']
    );
    setStatus(myProfile.status || 'looking_for_team');
    setMessagePrivacy(myProfile.messagePrivacy || 'friends_only');
    setBio(myProfile.bio || '');
  }, [myProfile, profile?.avatarUrl]);

  if (!user) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
        <UserCheck className="w-10 h-10 text-emerald-700 mx-auto" />
        <h3 className="font-display font-bold text-lg text-zinc-950">
          Đăng nhập để xây dựng Hồ sơ cầu thủ của bạn
        </h3>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Hoàn thiện hồ sơ vị trí, chân thuận, khung giờ rảnh giúp các chủ đội bóng dễ dàng tìm thấy và mời bạn gia nhập đội.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-sm font-bold cursor-pointer"
        >
          Đăng nhập / Tạo tài khoản
        </button>
      </div>
    );
  }

  const toggleSecondary = (code: PlayerPositionCode) => {
    if (code === primaryPosition) return;
    setSecondaryPositions((prev) =>
      prev.includes(code)
        ? prev.filter((c) => c !== code)
        : prev.length < 4
        ? [...prev, code]
        : prev
    );
  };

  const toggleFieldType = (ft: FieldType) => {
    setPreferredFieldTypes((prev) =>
      prev.includes(ft) ? (prev.length > 1 ? prev.filter((x) => x !== ft) : prev) : [...prev, ft]
    );
  };

  const toggleTimeSlot = (slot: string) => {
    setAvailableTimes((prev) =>
      prev.includes(slot) ? prev.filter((x) => x !== slot) : [...prev, slot]
    );
  };

  const clearPendingAvatar = () => {
    if (pendingAvatarPreview) URL.revokeObjectURL(pendingAvatarPreview);
    setPendingAvatarFile(null);
    setPendingAvatarPreview(null);
    setUploadProgress(0);
    if (avatarInputRef.current) avatarInputRef.current.value = '';
  };

  const handleSelectAvatar = (file: File) => {
    try {
      validateImageFile(file);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tệp hình ảnh không hợp lệ.', true);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
      return;
    }
    if (pendingAvatarPreview) URL.revokeObjectURL(pendingAvatarPreview);
    setPendingAvatarFile(file);
    setPendingAvatarPreview(URL.createObjectURL(file));
    setUploadProgress(0);
  };

  const handleUploadAvatarNow = async () => {
    if (!pendingAvatarFile) return;
    setUploadingAvatar(true);
    setUploadProgress(5);
    try {
      const prev = profile?.avatarUrl || avatarUrl;
      const uploaded = await uploadImageWithProgress({
        folder: 'avatars',
        file: pendingAvatarFile,
        onProgress: (pct) => setUploadProgress(pct),
      });
      await persistAndSyncUserAvatar({
        nextAvatarUrl: uploaded.url,
        previousAvatarUrl: prev,
      });
      setAvatarUrl(uploaded.url);
      clearPendingAvatar();
      await refreshProfileFromServer();
      onNotify('Đã cập nhật và đồng bộ ảnh đại diện trên toàn hệ thống.');
    } catch (err) {
      setUploadProgress(0);
      onNotify(err instanceof Error ? err.message : 'Không thể tải ảnh đại diện.', true);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatarNow = async () => {
    setUploadingAvatar(true);
    try {
      const prev = profile?.avatarUrl || avatarUrl;
      await persistAndSyncUserAvatar({
        nextAvatarUrl: '',
        previousAvatarUrl: prev,
      });
      clearPendingAvatar();
      setAvatarUrl('');
      await refreshProfileFromServer();
      onNotify('Đã xóa ảnh đại diện và chuyển về ảnh mặc định.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa ảnh đại diện.', true);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      let finalAvatar = avatarUrl.trim();
      if (pendingAvatarFile) {
        setUploadingAvatar(true);
        const uploaded = await uploadImageWithProgress({
          folder: 'avatars',
          file: pendingAvatarFile,
          onProgress: (pct) => setUploadProgress(pct),
        });
        finalAvatar = uploaded.url;
        await persistAndSyncUserAvatar({
          nextAvatarUrl: finalAvatar,
          previousAvatarUrl: profile?.avatarUrl || avatarUrl,
        });
        setAvatarUrl(finalAvatar);
        clearPendingAvatar();
        setUploadingAvatar(false);
      }

      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const coords = getAreaCoordinates(district);
      const parsedHeight = heightCm.trim() ? Math.round(Number(heightCm)) : undefined;

      const res = await fetch('/api/community/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          displayName: displayName.trim(),
          avatarUrl: finalAvatar,
          age: Number(age) || 24,
          birthDate: birthDate.trim(),
          district,
          heightCm: parsedHeight,
          primaryPosition,
          secondaryPositions: secondaryPositions.filter((c) => c !== primaryPosition),
          preferredFoot,
          skillLevel,
          experienceLabel,
          preferredFieldTypes,
          usualPitch: usualPitch.trim(),
          availableTimes,
          status,
          messagePrivacy,
          bio: bio.trim(),
          latitude: coords.lat,
          longitude: coords.lng,
          isPublic: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể lưu hồ sơ cầu thủ.');
      await refreshProfileFromServer();
      onNotify('Đã cập nhật Hồ sơ cầu thủ cộng đồng thành công.');
    } catch (err) {
      setUploadingAvatar(false);
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật hồ sơ.', true);
    } finally {
      setSaving(false);
    }
  };

  const statusMeta = PLAYER_STATUS_META[status];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Form */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="font-display font-bold text-lg text-zinc-950">
              Cập nhật hồ sơ cầu thủ
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Thông tin này hiển thị trong bộ lọc Tìm cầu thủ, Kết bạn và khi bạn ứng tuyển đội bóng.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Đang lưu...' : 'Lưu hồ sơ'}
          </button>
        </div>

        {/* Basic info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Tên hiển thị</label>
            <input
              type="text"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
            />
          </div>
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              Ảnh đại diện (JPG, PNG, WEBP · tối đa 10 MB)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-zinc-950 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold cursor-pointer transition-colors">
                <Camera className="w-3.5 h-3.5" />
                <span>{avatarUrl || pendingAvatarPreview ? 'Chọn ảnh mới' : 'Tải ảnh đại diện'}</span>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept={ALLOWED_IMAGE_ACCEPT}
                  className="hidden"
                  disabled={uploadingAvatar || saving}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleSelectAvatar(f);
                  }}
                />
              </label>
              {pendingAvatarFile && (
                <>
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => void handleUploadAvatarNow()}
                    className="inline-flex items-center gap-1 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAvatar ? `${uploadProgress}%` : 'Lưu ảnh'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={clearPendingAvatar}
                    className="p-2 border border-slate-300 text-slate-600 rounded-xl cursor-pointer"
                    aria-label="Hủy chọn ảnh"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {avatarUrl && !pendingAvatarFile && (
                <button
                  type="button"
                  disabled={uploadingAvatar}
                  onClick={() => void handleRemoveAvatarNow()}
                  className="inline-flex items-center gap-1 px-2.5 py-2 border border-slate-300 hover:border-red-300 hover:text-red-700 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa ảnh</span>
                </button>
              )}
            </div>
            {pendingAvatarFile && (
              <p className="text-[11px] text-emerald-800 font-medium truncate">
                Xem trước: {pendingAvatarFile.name} ({formatFileSize(pendingAvatarFile.size)})
              </p>
            )}
            {uploadingAvatar && (
              <div className="w-full h-1.5 bg-emerald-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-700 transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Khu vực thi đấu chính</label>
            <select
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
            >
              {AREAS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Tuổi</label>
              <input
                type="number"
                min={12}
                max={75}
                value={age}
                onChange={(e) => setAge(Math.max(12, Number(e.target.value) || 24))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-xl text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Cao (cm)</label>
              <input
                type="number"
                min={120}
                max={230}
                placeholder="172"
                value={heightCm}
                onChange={(e) => setHeightCm(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-xl text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Ngày sinh</label>
              <input
                type="date"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="w-full px-2 py-2 border border-slate-300 rounded-xl text-xs"
              />
            </div>
          </div>
        </div>

        {/* Positions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Vị trí sở trường (chính)</label>
            <select
              value={primaryPosition}
              onChange={(e) => {
                const next = e.target.value as PlayerPositionCode;
                setPrimaryPosition(next);
                setSecondaryPositions((prev) => prev.filter((c) => c !== next));
              }}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
            >
              {POSITION_GROUPS.map((group) => (
                <optgroup key={group} label={group}>
                  {PLAYER_POSITIONS.filter((p) => p.group === group).map((pos) => (
                    <option key={pos.code} value={pos.code}>
                      {pos.code} — {pos.nameVi}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Trạng thái hiện tại</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PlayerAvailabilityStatus)}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
            >
              <option value="looking_for_team">Đang tìm đội</option>
              <option value="in_team">Đã có đội</option>
              <option value="taking_break">Tạm nghỉ</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">
            Vị trí phụ có thể đá (tối đa 4 vị trí — gồm cả Futsal sân 5)
          </label>
          <div className="flex flex-wrap gap-1.5">
            {PLAYER_POSITIONS.map((pos) => {
              const isPrimary = pos.code === primaryPosition;
              const isSelected = secondaryPositions.includes(pos.code);
              return (
                <button
                  key={pos.code}
                  type="button"
                  disabled={isPrimary}
                  onClick={() => toggleSecondary(pos.code)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                    isPrimary
                      ? 'bg-zinc-900 text-white border-zinc-900 opacity-75 cursor-not-allowed'
                      : isSelected
                      ? 'bg-emerald-700 text-white border-emerald-700 cursor-pointer'
                      : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-500 cursor-pointer'
                  }`}
                >
                  {pos.code}
                </button>
              );
            })}
          </div>
        </div>

        {/* Attributes */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Chân thuận</label>
            <select
              value={preferredFoot}
              onChange={(e) => setPreferredFoot(e.target.value as PreferredFoot)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
            >
              {PREFERRED_FOOT_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Trình độ</label>
            <select
              value={skillLevel}
              onChange={(e) => setSkillLevel(e.target.value as SkillLevel)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
            >
              {SKILL_LEVEL_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Kinh nghiệm</label>
            <select
              value={experienceLabel}
              onChange={(e) => setExperienceLabel(e.target.value as PlayerExperienceLabel)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
            >
              {EXPERIENCE_OPTIONS.map((ex) => (
                <option key={ex} value={ex}>
                  {ex}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Field types & usual pitch */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Loại sân yêu thích</label>
            <div className="flex flex-wrap gap-2">
              {FIELD_TYPE_OPTIONS.map((f) => {
                const active = preferredFieldTypes.includes(f.value);
                return (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => toggleFieldType(f.value)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-500'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Sân bóng thường chơi</label>
            <input
              type="text"
              maxLength={120}
              value={usualPitch}
              onChange={(e) => setUsualPitch(e.target.value)}
              placeholder="VD: Sân Chảo Lửa, Sân Phú Thọ, Sân Celadon..."
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
            />
          </div>
        </div>

        {/* Available time slots */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">Thời gian rảnh có thể ra sân</label>
          <div className="flex flex-wrap gap-2">
            {AVAILABLE_TIME_SLOTS.map((slot) => {
              const active = availableTimes.includes(slot);
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => toggleTimeSlot(slot)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                    active
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-400'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {slot}
                </button>
              );
            })}
          </div>
        </div>

        {/* Privacy & Bio */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Quyền riêng tư nhắn tin trực tiếp
          </label>
          <select
            value={messagePrivacy}
            onChange={(e) => setMessagePrivacy(e.target.value as MessagePrivacyPolicy)}
            className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
          >
            <option value="friends_only">Chỉ bạn bè mới được nhắn tin trực tiếp</option>
            <option value="everyone">Mọi cầu thủ trong cộng đồng đều có thể nhắn tin</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Mô tả bản thân & phong cách thi đấu
          </label>
          <textarea
            rows={3}
            maxLength={500}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Thích phối hợp ban bật nhanh, đi đá đúng giờ, tinh thần hòa đồng..."
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
        </div>
      </form>

      {/* Live Preview & Quick Links */}
      <aside className="lg:col-span-4 space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="bg-zinc-950 text-white p-5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 mb-3">
              Xem trước thẻ hồ sơ công khai
            </p>
            <div className="flex items-center gap-3.5">
              <UserAvatar
                src={pendingAvatarPreview || avatarUrl}
                name={displayName || 'Cầu thủ'}
                sizeClass="w-14 h-14"
                roundedClass="rounded-2xl"
                className="border-2 border-emerald-500/70 shrink-0"
              />
              <div className="min-w-0">
                <h4 className="font-display font-bold text-base truncate">
                  {displayName || 'Cầu thủ'}
                </h4>
                <p className="text-xs text-emerald-300 font-semibold mt-0.5">
                  {formatPositionBadge(primaryPosition)}
                </p>
                <span
                  className={`inline-block mt-1.5 px-2 py-0.5 rounded border text-[11px] font-bold ${statusMeta.toneClass}`}
                >
                  {statusMeta.label}
                </span>
              </div>
            </div>
          </div>

          <div className="p-4 space-y-2.5 text-xs text-slate-700">
            <p className="flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>
                {district} · {skillLevel} · {experienceLabel}
              </span>
            </p>
            <p className="flex items-center gap-1.5">
              <Footprints className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>
                Chân thuận: <strong>{preferredFoot}</strong>
                {heightCm ? ` · ${heightCm}cm` : ''} · {age} tuổi
              </span>
            </p>
            <p className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>
                Đội hiện tại: <strong>{myProfile?.currentTeamName || 'Tự do'}</strong>
              </span>
            </p>
            {secondaryPositions.length > 0 && (
              <p className="text-slate-600 pt-1 border-t border-slate-100">
                Vị trí phụ: <strong>{secondaryPositions.join(', ')}</strong>
              </p>
            )}
          </div>
        </div>

        {/* Integrated cross-links */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Liên kết nhanh hệ thống
          </p>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-zinc-900 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-700" /> Lịch thi đấu & Tìm trận
            </span>
            <span>Mở →</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('friends')}
            className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-zinc-900 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
          >
            <span>Cộng đồng · Tìm bạn bè &amp; Cầu thủ</span>
            <span>Mở →</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
