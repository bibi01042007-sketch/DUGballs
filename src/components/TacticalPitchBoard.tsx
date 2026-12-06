import React, { useEffect, useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Crosshair,
  Eye,
  LayoutGrid,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  FORMATION_LIBRARY,
  FormationPreset,
  PITCH_ROLE_OPTIONS,
  getDefaultFormation,
  getFormationsByFieldType,
} from '../data/formations';
import { HUB_IMAGES } from '../data/hubAssets';
import { BLUEPRINT_LIMITS, db, sanitizeDocId, sanitizeText } from '../firebase';
import {
  FieldType,
  HubMatch,
  MatchApplication,
  MatchLineupSlot,
  TeamMember,
} from '../types/football';
import { ResilientImage } from './ResilientImage';

interface TacticalPitchBoardProps {
  match: HubMatch;
  slots: MatchLineupSlot[];
  approvedPlayers?: MatchApplication[];
  teamRoster?: TeamMember[];
  readOnly?: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
}

const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  '5v5': 'Sân 5 (5v5)',
  '7v7': 'Sân 7 (7v7)',
  '11v11': 'Sân 11 (11v11)',
};

export const TacticalPitchBoard: React.FC<TacticalPitchBoardProps> = ({
  match,
  slots,
  approvedPlayers = [],
  teamRoster = [],
  readOnly = false,
  onNotify,
}) => {
  const { user, isAccountVerified } = useFirebase();
  const [teamSide, setTeamSide] = useState<'blue' | 'red'>('blue');
  const [formation, setFormation] = useState<FieldType>(match.fieldType || '7v7');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    () => getDefaultFormation(match.fieldType || '7v7').id
  );
  const [previewMode, setPreviewMode] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Quick Add/Edit Slot Form
  const [roleLabel, setRoleLabel] = useState('ST');
  const [playerName, setPlayerName] = useState('');
  const [playerUid, setPlayerUid] = useState('');
  const [playerAvatarUrl, setPlayerAvatarUrl] = useState(HUB_IMAGES.playerStriker);
  const [jerseyNumber, setJerseyNumber] = useState(10);
  const [posX, setPosX] = useState(50);
  const [posY, setPosY] = useState(40);
  const [hasPickedPin, setHasPickedPin] = useState(false);

  const presetsForField = useMemo(() => getFormationsByFieldType(formation), [formation]);

  const activePreset: FormationPreset = useMemo(() => {
    return (
      presetsForField.find((p) => p.id === selectedPresetId) ||
      presetsForField[0] ||
      FORMATION_LIBRARY['7v7'][0]
    );
  }, [presetsForField, selectedPresetId]);

  const matchSlots = useMemo(
    () => slots.filter((s) => s.matchId === match.id && s.teamSide === teamSide),
    [slots, match.id, teamSide]
  );

  const savedFormationName = useMemo(() => {
    const firstWithName = matchSlots.find((s) => s.formationName);
    if (firstWithName?.formationName) {
      return `${firstWithName.formationName} (${firstWithName.formation})`;
    }
    if (matchSlots.length > 0) {
      return matchSlots[0].formation;
    }
    return null;
  }, [matchSlots]);

  useEffect(() => {
    const nextField = match.fieldType || '7v7';
    setFormation(nextField);
    setSelectedPresetId(getDefaultFormation(nextField).id);
    setSelectedSlotId(null);
    setPreviewMode(false);
    setHasPickedPin(false);
  }, [match.id, match.fieldType]);

  const isOwner = Boolean(user && match.ownerId === user.uid && !readOnly);

  const selectablePlayers = useMemo(() => {
    const map = new Map<
      string,
      { uid: string; name: string; position: string; avatarUrl: string; source: string }
    >();
    for (const ap of approvedPlayers) {
      map.set(ap.playerUid, {
        uid: ap.playerUid,
        name: ap.playerName,
        position: ap.playerPosition,
        avatarUrl: ap.playerAvatarUrl || HUB_IMAGES.playerStriker,
        source: 'Đã duyệt vào trận',
      });
    }
    for (const m of teamRoster) {
      if (!map.has(m.uid)) {
        map.set(m.uid, {
          uid: m.uid,
          name: m.name,
          position: m.position,
          avatarUrl: HUB_IMAGES.playerMain,
          source: m.role === 'owner' ? 'Chủ đội' : 'Thành viên đội',
        });
      }
    }
    return Array.from(map.values());
  }, [approvedPlayers, teamRoster]);

  const handleFieldTypeChange = (nextField: FieldType) => {
    setFormation(nextField);
    const defaultP = getDefaultFormation(nextField);
    setSelectedPresetId(defaultP.id);
    setPreviewMode(true);
  };

  const handleSelectPresetCard = (preset: FormationPreset) => {
    setSelectedPresetId(preset.id);
    setPreviewMode(true);
  };

  const handleApplyPreset = async (presetToApply: FormationPreset = activePreset) => {
    if (!user || !isOwner) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi xếp đội hình.', true);
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const targetSlotIds = new Set<string>();

      // Keep existing assigned real players if available, matching role first then slot order
      const assignedPool = matchSlots.filter(
        (s) => Boolean(s.playerUid) || !s.playerName.startsWith('Vị trí ')
      );
      const usedAssignedIds = new Set<string>();
      const usedApplicantUids = new Set<string>();

      for (let i = 0; i < presetToApply.slots.length; i += 1) {
        const tmpl = presetToApply.slots[i];
        const slotId = sanitizeDocId(`${match.id}_${teamSide}_${i + 1}`, 'slot');
        targetSlotIds.add(slotId);

        let preserved = assignedPool.find(
          (s) => !usedAssignedIds.has(s.id) && s.roleLabel.toUpperCase() === tmpl.roleLabel.toUpperCase()
        );
        if (!preserved && i < assignedPool.length) {
          const byOrder = assignedPool[i];
          if (byOrder && !usedAssignedIds.has(byOrder.id)) {
            preserved = byOrder;
          }
        }
        if (preserved) {
          usedAssignedIds.add(preserved.id);
          if (preserved.playerUid) usedApplicantUids.add(preserved.playerUid);
        }

        const nextApplicant = !preserved
          ? approvedPlayers.find((ap) => !usedApplicantUids.has(ap.playerUid))
          : undefined;
        if (nextApplicant) {
          usedApplicantUids.add(nextApplicant.playerUid);
        }

        batch.set(doc(db, 'match_lineup_slots', slotId), {
          matchId: match.id,
          ownerId: user.uid,
          formation: presetToApply.fieldType,
          formationName: presetToApply.code,
          teamSide,
          roleLabel: tmpl.roleLabel,
          x: tmpl.x,
          y: tmpl.y,
          playerUid: preserved?.playerUid || nextApplicant?.playerUid || '',
          playerName: sanitizeText(
            preserved?.playerName || nextApplicant?.playerName || `Vị trí ${tmpl.roleLabel}`,
            BLUEPRINT_LIMITS.displayNameMax
          ),
          playerAvatarUrl:
            preserved?.playerAvatarUrl || nextApplicant?.playerAvatarUrl || HUB_IMAGES.playerMain,
          jerseyNumber: preserved?.jerseyNumber || tmpl.defaultJersey || i + 1,
          confirmed: preserved?.confirmed ?? false,
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      }

      // Remove stale slots from larger previous formations (e.g. switching 11v11 -> 7v7 or 5v5)
      for (const oldSlot of matchSlots) {
        if (!targetSlotIds.has(oldSlot.id)) {
          batch.delete(doc(db, 'match_lineup_slots', oldSlot.id));
        }
      }

      await batch.commit();
      setPreviewMode(false);
      setSelectedSlotId(null);
      setHasPickedPin(false);
      onNotify(
        `Đã áp dụng đội hình ${presetToApply.code} (${FIELD_TYPE_LABELS[presetToApply.fieldType]}) cho Đội ${
          teamSide === 'blue' ? 'Xanh' : 'Đỏ'
        }.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo sơ đồ đội hình.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleClearSideSlots = async () => {
    if (!user || !isOwner || matchSlots.length === 0) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      for (const s of matchSlots) {
        batch.delete(doc(db, 'match_lineup_slots', s.id));
      }
      await batch.commit();
      setSelectedSlotId(null);
      setPreviewMode(false);
      onNotify(`Đã xóa toàn bộ vị trí của Đội ${teamSide === 'blue' ? 'Xanh' : 'Đỏ'}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa đội hình.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwner) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trước khi lưu vị trí.', true);
      return;
    }
    if (playerName.trim().length < 1) {
      onNotify('Vui lòng nhập tên cầu thủ hoặc chọn từ danh sách.', true);
      return;
    }
    setSaving(true);
    try {
      const slotId = selectedSlotId || sanitizeDocId(`${match.id}_${teamSide}_${Date.now()}`, 'slot');
      await setDoc(doc(db, 'match_lineup_slots', slotId), {
        matchId: match.id,
        ownerId: user.uid,
        formation,
        formationName: activePreset.code,
        teamSide,
        roleLabel: sanitizeText(roleLabel.toUpperCase(), 16, 'CM'),
        x: Math.max(5, Math.min(95, Number(posX))),
        y: Math.max(8, Math.min(92, Number(posY))),
        playerUid: playerUid.trim(),
        playerName: sanitizeText(playerName, BLUEPRINT_LIMITS.displayNameMax),
        playerAvatarUrl: playerAvatarUrl || HUB_IMAGES.playerStriker,
        jerseyNumber: Math.max(1, Math.min(99, Math.round(Number(jerseyNumber)))),
        confirmed: false,
        isPublic: true,
        updatedAt: serverTimestamp(),
      });
      setSelectedSlotId(null);
      setPlayerName('');
      setPlayerUid('');
      setHasPickedPin(false);
      onNotify('Đã lưu vị trí cầu thủ trên sơ đồ 2D.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu vị trí.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async (slotId: string) => {
    if (!user || !isOwner) return;
    try {
      await deleteDoc(doc(db, 'match_lineup_slots', slotId));
      if (selectedSlotId === slotId) {
        setSelectedSlotId(null);
        setHasPickedPin(false);
      }
      onNotify('Đã xóa vị trí khỏi sân.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa vị trí.', true);
    }
  };

  const handleConfirmPosition = async (slot: MatchLineupSlot) => {
    if (!user) return;
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email để xác nhận vị trí thi đấu.', true);
      return;
    }
    try {
      await updateDoc(doc(db, 'match_lineup_slots', slot.id), {
        confirmed: !slot.confirmed,
        updatedAt: serverTimestamp(),
      });
      onNotify(
        !slot.confirmed
          ? `Bạn đã xác nhận vị trí ${slot.roleLabel} (#${slot.jerseyNumber}).`
          : 'Đã bỏ xác nhận vị trí.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xác nhận vị trí.', true);
    }
  };

  const selectSlotForEdit = (slot: MatchLineupSlot) => {
    setPreviewMode(false);
    setSelectedSlotId(slot.id);
    setRoleLabel(slot.roleLabel);
    setPlayerName(slot.playerName);
    setPlayerUid(slot.playerUid || '');
    setPlayerAvatarUrl(slot.playerAvatarUrl || HUB_IMAGES.playerStriker);
    setJerseyNumber(slot.jerseyNumber);
    setPosX(slot.x);
    setPosY(slot.y);
    setHasPickedPin(false);
  };

  const showPresetPreview = isOwner && (previewMode || matchSlots.length === 0);

  return (
    <div className="space-y-5">
      {/* Controls & Preset Formation Selector Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTeamSide('blue');
                setSelectedSlotId(null);
                setHasPickedPin(false);
              }}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                teamSide === 'blue'
                  ? 'bg-sky-700 text-white border-sky-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-sky-600'
              }`}
            >
              Đội Xanh
            </button>
            <button
              type="button"
              onClick={() => {
                setTeamSide('red');
                setSelectedSlotId(null);
                setHasPickedPin(false);
              }}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                teamSide === 'red'
                  ? 'bg-red-700 text-white border-red-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-red-600'
              }`}
            >
              Đội Đỏ
            </button>

            <div className="text-xs text-slate-600 flex items-center gap-1.5 pl-1 tabular-nums">
              <span>{matchSlots.length} vị trí đã lưu</span>
              {savedFormationName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-emerald-700">Sơ đồ {savedFormationName}</span>
                </>
              )}
            </div>
          </div>

          {isOwner && (
            <div className="flex flex-wrap items-center gap-2">
              {matchSlots.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleClearSideSlots()}
                  className="px-3 py-1.5 border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Xóa đội hình
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleApplyPreset(activePreset)}
                className="px-4 py-1.5 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                {saving ? 'Đang áp dụng...' : `Áp dụng sơ đồ ${activePreset.code}`}
              </button>
            </div>
          )}
        </div>

        {/* Ready-Made Formation Picker for Team Admin */}
        {isOwner && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-zinc-950">
                  Kho đội hình có sẵn trên sân để Chủ đội chọn
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Chọn loại sân và bấm vào từng đội hình để xem trước vị trí trên sân cỏ rồi áp dụng ngay (giữ lại cầu thủ đã gán nếu có).
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['5v5', '7v7', '11v11'] as FieldType[]).map((ft) => (
                  <button
                    key={ft}
                    type="button"
                    onClick={() => handleFieldTypeChange(ft)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      formation === ft
                        ? 'bg-white text-zinc-950 shadow-sm'
                        : 'text-slate-600 hover:text-zinc-950'
                    }`}
                  >
                    {FIELD_TYPE_LABELS[ft]}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {presetsForField.map((preset) => {
                const isSelectedPreset = activePreset.id === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`rounded-xl border p-3 transition-colors flex flex-col justify-between gap-2.5 ${
                      isSelectedPreset
                        ? 'border-emerald-700 bg-emerald-50/70'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectPresetCard(preset)}
                      className="text-left space-y-1 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-zinc-950 tabular-nums">
                          {preset.code}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                          {preset.slots.length} vị trí
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-emerald-800">{preset.name}</p>
                      <p className="text-[11px] text-slate-600 leading-snug line-clamp-2">
                        {preset.style}
                      </p>
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => handleSelectPresetCard(preset)}
                        className="text-[11px] font-semibold text-slate-700 hover:text-zinc-950 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3 h-3" />
                        Xem trước
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setSelectedPresetId(preset.id);
                          void handleApplyPreset(preset);
                        }}
                        className="px-2.5 py-1 bg-zinc-950 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Chọn sơ đồ
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className={isOwner ? 'grid lg:grid-cols-12 gap-6 items-start' : ''}>
        {/* 2D Football Pitch Canvas */}
        <div className={isOwner ? 'lg:col-span-7 space-y-2.5' : ''}>
          {showPresetPreview && (
            <div className="px-4 py-2.5 bg-zinc-950 text-white rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-emerald-400">
                  Xem trước vị trí sẵn: {activePreset.name}
                </span>
                <span className="text-slate-300 ml-2">
                  ({activePreset.slots.length} vị trí · Đội {teamSide === 'blue' ? 'Xanh' : 'Đỏ'})
                </span>
              </div>
              <div className="flex items-center gap-2">
                {matchSlots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPreviewMode(false)}
                    className="px-2.5 py-1 border border-white/25 hover:bg-white/10 text-white text-[11px] font-semibold rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Quay lại sân đang lưu
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleApplyPreset(activePreset)}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold rounded-md cursor-pointer whitespace-nowrap"
                >
                  Đặt sơ đồ {activePreset.code} lên sân
                </button>
              </div>
            </div>
          )}

          <div
            onClick={(e) => {
              if (!isOwner) return;
              if (previewMode) setPreviewMode(false);
              const rect = e.currentTarget.getBoundingClientRect();
              const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
              const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
              setPosX(Math.max(8, Math.min(92, x)));
              setPosY(Math.max(10, Math.min(90, y)));
              setHasPickedPin(true);
            }}
            className="relative w-full aspect-[4/5] sm:aspect-[4/4.2] rounded-2xl overflow-hidden border-2 border-emerald-900 bg-gradient-to-b from-emerald-800 via-emerald-700 to-emerald-800 shadow-inner select-none"
          >
            {/* Pitch Markings */}
            <div className="absolute inset-4 border-2 border-white/45 rounded-sm pointer-events-none" />
            <div className="absolute left-4 right-4 top-1/2 border-t-2 border-white/45 pointer-events-none" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 rounded-full border-2 border-white/45 pointer-events-none" />
            <div className="absolute left-1/2 top-4 -translate-x-1/2 w-40 h-16 border-2 border-t-0 border-white/45 pointer-events-none" />
            <div className="absolute left-1/2 bottom-4 -translate-x-1/2 w-40 h-16 border-2 border-b-0 border-white/45 pointer-events-none" />

            {showPresetPreview ? (
              activePreset.slots.map((tmpl, idx) => (
                <div
                  key={`${activePreset.id}_${idx}`}
                  style={{ left: `${tmpl.x}%`, top: `${tmpl.y}%` }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setRoleLabel(tmpl.roleLabel);
                    setJerseyNumber(tmpl.defaultJersey);
                    setPosX(tmpl.x);
                    setPosY(tmpl.y);
                    setHasPickedPin(true);
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center cursor-pointer group"
                >
                  <div
                    className={`w-11 h-11 rounded-full border-2 border-dashed flex items-center justify-center font-black text-xs text-white shadow-md transition-transform group-hover:scale-110 tabular-nums ${
                      teamSide === 'blue'
                        ? 'border-sky-200 bg-sky-900/75'
                        : 'border-red-200 bg-red-900/75'
                    }`}
                  >
                    {tmpl.roleLabel}
                  </div>
                  <div className="mt-1 px-2 py-0.5 rounded bg-zinc-950/85 text-white text-[10px] font-semibold whitespace-nowrap tabular-nums">
                    #{tmpl.defaultJersey} · Mẫu {activePreset.code}
                  </div>
                </div>
              ))
            ) : matchSlots.length === 0 ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 text-white/90">
                <Users className="w-9 h-9 mb-2 opacity-80" />
                <p className="text-sm font-bold">Chưa có cầu thủ nào được xếp vào đội hình này</p>
                <p className="text-xs text-white/75 mt-1 max-w-xs">
                  Chủ đội chưa công bố sơ đồ cho Đội {teamSide === 'blue' ? 'Xanh' : 'Đỏ'}.
                </p>
              </div>
            ) : (
              matchSlots.map((slot) => {
                const isSelected = selectedSlotId === slot.id;
                const isAssignedToMe = Boolean(user && slot.playerUid === user.uid);
                return (
                  <div
                    key={slot.id}
                    style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      if (isOwner) selectSlotForEdit(slot);
                    }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group ${
                      isOwner ? 'cursor-pointer' : ''
                    }`}
                  >
                    <div
                      className={`relative w-11 h-11 rounded-full overflow-hidden border-2 shadow-lg transition-transform ${
                        isSelected
                          ? 'scale-110 border-amber-400'
                          : slot.teamSide === 'blue'
                          ? 'border-sky-300 bg-sky-900'
                          : 'border-red-300 bg-red-900'
                      }`}
                    >
                      <ResilientImage
                        src={slot.playerAvatarUrl || HUB_IMAGES.playerMain}
                        alt={slot.playerName}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute -bottom-0.5 -right-0.5 px-1 bg-zinc-950 text-white text-[9px] font-black rounded tabular-nums">
                        #{slot.jerseyNumber}
                      </span>
                    </div>

                    <div className="mt-1 px-2 py-0.5 rounded bg-zinc-950/90 text-white text-[10px] font-bold whitespace-nowrap flex items-center gap-1 shadow">
                      <span className="text-emerald-400">{slot.roleLabel}</span>
                      <span>·</span>
                      <span className="max-w-[78px] truncate">{slot.playerName}</span>
                      {slot.confirmed && <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />}
                    </div>

                    {isAssignedToMe && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void handleConfirmPosition(slot);
                        }}
                        className={`mt-1 px-2 py-0.5 rounded text-[10px] font-bold shadow cursor-pointer ${
                          slot.confirmed
                            ? 'bg-emerald-500 text-zinc-950'
                            : 'bg-amber-400 text-zinc-950 hover:bg-amber-300'
                        }`}
                      >
                        {slot.confirmed ? 'Đã xác nhận' : 'Xác nhận vị trí'}
                      </button>
                    )}
                  </div>
                );
              })
            )}

            {/* Target Coordinate Pin */}
            {isOwner && hasPickedPin && !previewMode && (
              <div
                style={{ left: `${posX}%`, top: `${posY}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
              >
                <div className="w-8 h-8 rounded-full border-2 border-amber-300 bg-amber-400/30 flex items-center justify-center shadow">
                  <Crosshair className="w-4 h-4 text-amber-200" />
                </div>
                <span className="mt-0.5 px-1.5 py-0.5 rounded bg-amber-400 text-zinc-950 text-[9px] font-extrabold tabular-nums">
                  {posX}%, {posY}%
                </span>
              </div>
            )}
          </div>

          {isOwner && (
            <p className="text-[11px] text-slate-500">
              Mẹo: Bấm chọn đội hình sẵn ở trên để áp dụng nhanh, bấm vào cầu thủ trên sân để gán tên/vị trí, hoặc chạm điểm bất kỳ trên sân để đặt tọa độ ({posX}%, {posY}%).
            </p>
          )}
        </div>

        {/* Owner Editor Panel */}
        {isOwner && (
          <form
            onSubmit={handleSaveSlot}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-extrabold text-zinc-950">
                {selectedSlotId ? 'Cập nhật vị trí cầu thủ' : 'Thêm hoặc gán vị trí trên sân'}
              </h3>
              {selectedSlotId && (
                <button
                  type="button"
                  onClick={() => void handleDeleteSlot(selectedSlotId)}
                  className="text-xs font-semibold text-red-600 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa
                </button>
              )}
            </div>

            {selectablePlayers.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Chọn nhanh cầu thủ đã duyệt / thành viên đội ({selectablePlayers.length})
                </label>
                <select
                  value={playerUid}
                  onChange={(e) => {
                    const chosen = selectablePlayers.find((a) => a.uid === e.target.value);
                    if (chosen) {
                      setPlayerUid(chosen.uid);
                      setPlayerName(chosen.name);
                      setPlayerAvatarUrl(chosen.avatarUrl || HUB_IMAGES.playerStriker);
                    } else {
                      setPlayerUid('');
                    }
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Nhập thủ công hoặc chọn cầu thủ --</option>
                  {selectablePlayers.map((ap) => (
                    <option key={ap.uid} value={ap.uid}>
                      {ap.name} ({ap.position}) · {ap.source}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên cầu thủ *
                </label>
                <input
                  type="text"
                  required
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Nguyễn Văn A"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Số áo</label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  required
                  value={jerseyNumber}
                  onChange={(e) => setJerseyNumber(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Vị trí</label>
                <input
                  type="text"
                  required
                  maxLength={12}
                  value={roleLabel}
                  onChange={(e) => setRoleLabel(e.target.value.toUpperCase())}
                  placeholder="GK / CB / ST"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Ngang X (%)</label>
                <input
                  type="number"
                  min={5}
                  max={95}
                  value={posX}
                  onChange={(e) => setPosX(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Dọc Y (%)</label>
                <input
                  type="number"
                  min={8}
                  max={92}
                  value={posY}
                  onChange={(e) => setPosY(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            </div>

            {/* Quick Position Role Selector Chips */}
            <div>
              <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
                Chọn nhanh ký hiệu vị trí trên sân:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {PITCH_ROLE_OPTIONS.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setRoleLabel(code)}
                    className={`px-2 py-1 text-[11px] font-mono font-bold rounded border transition-colors cursor-pointer ${
                      roleLabel.toUpperCase() === code
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-600'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              {selectedSlotId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSlotId(null);
                    setPlayerName('');
                    setPlayerUid('');
                    setHasPickedPin(false);
                  }}
                  className="px-3 py-2.5 border border-slate-300 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Hủy chọn
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {selectedSlotId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {saving ? 'Đang lưu...' : selectedSlotId ? 'Lưu vị trí' : 'Đặt lên sân 2D'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
