import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  GripVertical,
  LayoutGrid,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { db } from '../firebase';
import {
  getDefaultFormation,
  getFormationsByFieldType,
} from '../data/formations';
import {
  FieldType,
  HubTeam,
  PlayerCombineStats,
  PlayerCommunityProfile,
  TeamLineupSlot,
  TeamMember,
  UserProfile,
} from '../types/football';
import { getCardTier } from './PlayerCardCombine';
import {
  PlayerCardInspectTarget,
  PlayerStatsCardModal,
} from './PlayerStatsCardModal';
import { UserAvatar } from './UserAvatar';

interface TeamTacticalPitchProps {
  team: HubTeam;
  teamMembers: TeamMember[];
  userAvatarMap?: Record<string, string>;
  playerCombines?: Record<string, PlayerCombineStats>;
  publicUsers?: UserProfile[];
  communityProfiles?: PlayerCommunityProfile[];
  readOnly?: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
}

type RosterFilterTab = 'all' | 'bench' | 'on_pitch';

interface ActiveDragState {
  source: 'roster' | 'pitch';
  member?: TeamMember;
  slot?: TeamLineupSlot;
  displayName: string;
  avatarUrl: string;
  positionLabel: string;
  ovr?: number;
  startClientX: number;
  startClientY: number;
  clientX: number;
  clientY: number;
  moved: boolean;
}

const UNASSIGNED_NAME = 'Chưa xếp';

function normalizePositionGroup(text?: string): 'GK' | 'DEF' | 'MID' | 'FWD' | 'ANY' {
  const s = (text || '').toLowerCase();
  if (s.includes('gk') || s.includes('thủ môn') || s.includes('thu mon')) return 'GK';
  if (
    s.includes('cb') ||
    s.includes('lb') ||
    s.includes('rb') ||
    s.includes('lwb') ||
    s.includes('rwb') ||
    s.includes('fixo') ||
    s.includes('hậu vệ') ||
    s.includes('hau ve') ||
    s.includes('thòng')
  ) {
    return 'DEF';
  }
  if (
    s.includes('cm') ||
    s.includes('cdm') ||
    s.includes('cam') ||
    s.includes('lm') ||
    s.includes('rm') ||
    s.includes('ala') ||
    s.includes('tiền vệ') ||
    s.includes('tien ve') ||
    s.includes('cánh')
  ) {
    return 'MID';
  }
  if (
    s.includes('st') ||
    s.includes('cf') ||
    s.includes('lw') ||
    s.includes('rw') ||
    s.includes('pivot') ||
    s.includes('tiền đạo') ||
    s.includes('tien dao')
  ) {
    return 'FWD';
  }
  return 'ANY';
}

function inferShortPositionCode(text?: string): string {
  const s = (text || '').trim().toUpperCase();
  if (!s) return 'CM';
  if (s.includes('GK') || s.includes('THỦ MÔN')) return 'GK';
  if (s.includes('LB')) return 'LB';
  if (s.includes('RB')) return 'RB';
  if (s.includes('CB') || s.includes('HẬU VỆ') || s.includes('FIXO')) return 'CB';
  if (s.includes('CDM')) return 'CDM';
  if (s.includes('CAM')) return 'CAM';
  if (s.includes('LM')) return 'LM';
  if (s.includes('RM')) return 'RM';
  if (s.includes('CM') || s.includes('TIỀN VỆ') || s.includes('ALA')) return 'CM';
  if (s.includes('LW')) return 'LW';
  if (s.includes('RW')) return 'RW';
  if (s.includes('ST') || s.includes('TIỀN ĐẠO') || s.includes('PIVOT')) return 'ST';
  return s.slice(0, 6);
}

function inferRoleFromCoords(x: number, y: number): string {
  if (y >= 82) return 'GK';
  if (y >= 62) {
    if (x < 32) return 'LB';
    if (x > 68) return 'RB';
    return 'CB';
  }
  if (y >= 34) {
    if (x < 28) return 'LM';
    if (x > 72) return 'RM';
    if (y >= 50) return 'CDM';
    if (y <= 41) return 'CAM';
    return 'CM';
  }
  if (x < 32) return 'LW';
  if (x > 68) return 'RW';
  return 'ST';
}

function clampCoord(val: number): number {
  return Math.max(6, Math.min(94, Math.round(val * 10) / 10));
}

export const TeamTacticalPitch: React.FC<TeamTacticalPitchProps> = ({
  team,
  teamMembers,
  userAvatarMap = {},
  playerCombines = {},
  publicUsers = [],
  communityProfiles = [],
  readOnly = false,
  onNotify,
}) => {
  const { user, isAdminUser } = useFirebase();
  const isShowcaseTeam = team.id.startsWith('showcase-');

  // Lookup maps for profiles & live avatars
  const userByUid = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    publicUsers.forEach((u) => {
      map[u.uid] = u;
    });
    return map;
  }, [publicUsers]);

  const communityByUid = useMemo(() => {
    const map: Record<string, PlayerCommunityProfile> = {};
    communityProfiles.forEach((p) => {
      map[p.uid] = p;
    });
    return map;
  }, [communityProfiles]);

  // Guaranteed roster of real team members (ensuring owner is always included)
  const rosterMembers = useMemo(() => {
    const list = [...teamMembers];
    if (team.ownerId && !list.some((m) => m.uid === team.ownerId)) {
      const ownerUser = userByUid[team.ownerId];
      list.unshift({
        uid: team.ownerId,
        teamId: team.id,
        ownerId: team.ownerId,
        name: team.ownerName || ownerUser?.displayName || 'Chủ đội',
        position: ownerUser?.preferredPosition || 'CM',
        skillLevel: ownerUser?.skillLevel,
        role: 'owner',
      });
    }
    return list;
  }, [teamMembers, team.ownerId, team.ownerName, team.id, userByUid]);

  const memberByUid = useMemo(() => {
    const map: Record<string, TeamMember> = {};
    rosterMembers.forEach((m) => {
      map[m.uid] = m;
    });
    return map;
  }, [rosterMembers]);

  const canManageLineup = useMemo(() => {
    if (readOnly || isShowcaseTeam || !user) return false;
    if (isAdminUser || team.ownerId === user.uid) return true;
    const myMember = rosterMembers.find((m) => m.uid === user.uid);
    return myMember?.role === 'owner' || myMember?.role === 'captain';
  }, [readOnly, isShowcaseTeam, user, isAdminUser, team.ownerId, rosterMembers]);

  const [slots, setSlots] = useState<TeamLineupSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(!isShowcaseTeam);
  const [fieldType, setFieldType] = useState<FieldType>('7v7');
  const [selectedFormationId, setSelectedFormationId] = useState<string>(
    getDefaultFormation('7v7').id,
  );
  const [rosterFilter, setRosterFilter] = useState<RosterFilterTab>('all');
  const [showPresets, setShowPresets] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // Player Card modal state
  const [inspectTarget, setInspectTarget] = useState<PlayerCardInspectTarget | null>(null);

  // Unified pointer drag-and-drop state (works smoothly on both desktop & touch)
  const pitchRef = useRef<HTMLDivElement | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const activeDragRef = useRef<ActiveDragState | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  // Subscribe to teams/{teamId}/lineup_slots
  useEffect(() => {
    if (isShowcaseTeam || !team.id) {
      setSlots([]);
      setLoadingSlots(false);
      return;
    }

    setLoadingSlots(true);
    const unsub = onSnapshot(
      collection(db, 'teams', team.id, 'lineup_slots'),
      (snap) => {
        const list: TeamLineupSlot[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              teamId: String(data.teamId || team.id),
              ownerId: String(data.ownerId || team.ownerId),
              formation: (data.formation as FieldType) || '7v7',
              formationName: data.formationName ? String(data.formationName) : undefined,
              roleLabel: String(data.roleLabel || 'CM'),
              x: typeof data.x === 'number' ? data.x : 50,
              y: typeof data.y === 'number' ? data.y : 50,
              playerUid: data.playerUid ? String(data.playerUid) : undefined,
              playerName: String(data.playerName || UNASSIGNED_NAME),
              playerAvatarUrl: data.playerAvatarUrl ? String(data.playerAvatarUrl) : undefined,
              jerseyNumber: typeof data.jerseyNumber === 'number' ? data.jerseyNumber : 10,
              isPublic: data.isPublic !== false,
            };
          })
          .sort((a, b) => b.y - a.y || a.x - b.x);
        setSlots(list);
        if (list.length > 0) {
          setFieldType(list[0].formation);
        }
        setLoadingSlots(false);
      },
      (err) => {
        console.error('Lineup slots snapshot error:', err);
        setLoadingSlots(false);
      },
    );

    return () => unsub();
  }, [team.id, team.ownerId, isShowcaseTeam]);

  const availableFormations = useMemo(
    () => getFormationsByFieldType(fieldType),
    [fieldType],
  );

  useEffect(() => {
    if (!availableFormations.some((f) => f.id === selectedFormationId)) {
      setSelectedFormationId(getDefaultFormation(fieldType).id);
    }
  }, [fieldType, availableFormations, selectedFormationId]);

  const resolveLiveAvatar = useCallback(
    (uid?: string, fallbackUrl?: string) => {
      if (uid) {
        return (
          userAvatarMap[uid] ||
          userByUid[uid]?.avatarUrl ||
          communityByUid[uid]?.avatarUrl ||
          fallbackUrl ||
          ''
        );
      }
      return fallbackUrl || '';
    },
    [userAvatarMap, userByUid, communityByUid],
  );

  // Map member UID -> currently assigned pitch slot (only real team members!)
  const slotByMemberUid = useMemo(() => {
    const map: Record<string, TeamLineupSlot> = {};
    slots.forEach((s) => {
      if (s.playerUid && memberByUid[s.playerUid]) {
        map[s.playerUid] = s;
      }
    });
    return map;
  }, [slots, memberByUid]);

  // Visible slots on the pitch:
  // - Placed slots that belong to real team members
  // - Plus empty formation guide slots (only for Captain/Owner so they can drag cards into them)
  const visiblePitchSlots = useMemo(() => {
    return slots.filter((s) => {
      const isRealTeamPlayer = Boolean(s.playerUid && memberByUid[s.playerUid]);
      if (isRealTeamPlayer) return true;
      const isEmptyGuide = !s.playerUid && s.playerName === UNASSIGNED_NAME;
      return canManageLineup && isEmptyGuide;
    });
  }, [slots, memberByUid, canManageLineup]);

  const onPitchCount = useMemo(
    () => Object.keys(slotByMemberUid).length,
    [slotByMemberUid],
  );

  const filteredRosterMembers = useMemo(() => {
    return rosterMembers.filter((m) => {
      const isOnPitch = Boolean(slotByMemberUid[m.uid]);
      if (rosterFilter === 'bench') return !isOnPitch;
      if (rosterFilter === 'on_pitch') return isOnPitch;
      return true;
    });
  }, [rosterMembers, slotByMemberUid, rosterFilter]);

  const activeFormationLabel = useMemo(() => {
    if (slots.length > 0 && slots[0].formationName) {
      return `${slots[0].formation} · ${slots[0].formationName}`;
    }
    const preset = availableFormations.find((f) => f.id === selectedFormationId);
    return preset ? `${preset.fieldType} · ${preset.code}` : fieldType;
  }, [slots, availableFormations, selectedFormationId, fieldType]);

  const openPlayerCardFromMember = useCallback(
    (member: TeamMember, slot?: TeamLineupSlot) => {
      if (Date.now() < suppressClickUntilRef.current) return;
      setInspectTarget({
        uid: member.uid,
        name: member.name,
        avatarUrl: resolveLiveAvatar(member.uid, slot?.playerAvatarUrl),
        positionLabel: slot?.roleLabel || inferShortPositionCode(member.position),
        jerseyNumber: slot?.jerseyNumber,
        teamRole: member.role,
        teamName: team.name,
        skillLevel: member.skillLevel,
      });
    },
    [resolveLiveAvatar, team.name],
  );

  const nextAvailableJersey = useCallback(
    (currentSlots: TeamLineupSlot[]): number => {
      const used = new Set(currentSlots.map((s) => s.jerseyNumber));
      for (let n = 1; n <= 99; n += 1) {
        if (!used.has(n)) return n;
      }
      return 10;
    },
    [],
  );

  // Remove a placed member from the pitch
  const handleRemoveFromPitch = useCallback(
    async (slot: TeamLineupSlot) => {
      if (!canManageLineup || saving) return;
      setSaving(true);
      try {
        const isTemplateSlot = /^slot_\d+$/.test(slot.id);
        if (isTemplateSlot) {
          // Reset template circle back to open drop target
          await updateDoc(doc(db, 'teams', team.id, 'lineup_slots', slot.id), {
            playerUid: '',
            playerName: UNASSIGNED_NAME,
            playerAvatarUrl: '',
            updatedAt: serverTimestamp(),
          });
        } else {
          await deleteDoc(doc(db, 'teams', team.id, 'lineup_slots', slot.id));
        }
        onNotify(`Đã đưa ${slot.playerName} về danh sách dự bị.`);
      } catch (err) {
        console.error('Remove from pitch failed:', err);
        onNotify('Không thể gỡ cầu thủ khỏi sân.', true);
      } finally {
        setSaving(false);
      }
    },
    [canManageLineup, saving, team.id, onNotify],
  );

  // Drop handler when releasing a dragged team member card or pitch pin
  const handleCommitDrop = useCallback(
    async (drag: ActiveDragState) => {
      if (!canManageLineup || !pitchRef.current) return;

      const rect = pitchRef.current.getBoundingClientRect();
      const insidePitch =
        drag.clientX >= rect.left &&
        drag.clientX <= rect.right &&
        drag.clientY >= rect.top &&
        drag.clientY <= rect.bottom;

      // Dropped outside pitch -> if dragged from pitch, remove player back to bench
      if (!insidePitch) {
        if (drag.source === 'pitch' && drag.slot) {
          await handleRemoveFromPitch(drag.slot);
        }
        return;
      }

      const dropX = clampCoord(((drag.clientX - rect.left) / rect.width) * 100);
      const dropY = clampCoord(((drag.clientY - rect.top) / rect.height) * 100);

      // Find nearest existing slot within snap radius (9% of pitch)
      let snapTarget: TeamLineupSlot | null = null;
      let bestDist = 9.5;
      visiblePitchSlots.forEach((candidate) => {
        if (drag.source === 'pitch' && drag.slot && candidate.id === drag.slot.id) {
          return;
        }
        const dist = Math.hypot(candidate.x - dropX, candidate.y - dropY);
        if (dist < bestDist) {
          bestDist = dist;
          snapTarget = candidate;
        }
      });

      setSaving(true);
      try {
        // CASE 1: Dragged a Team Member Card from the right-hand roster onto the pitch
        if (drag.source === 'roster' && drag.member) {
          const member = drag.member;
          const memberAvatar = resolveLiveAvatar(member.uid);
          const safeAvatar = memberAvatar.length <= 500 ? memberAvatar : '';
          const existingSlot = slotByMemberUid[member.uid] || null;
          const preset =
            availableFormations.find((f) => f.id === selectedFormationId) ||
            getDefaultFormation(fieldType);

          if (snapTarget) {
            const target = snapTarget as TeamLineupSlot;
            if (existingSlot && existingSlot.id === target.id) {
              setSaving(false);
              return;
            }
            const batch = writeBatch(db);
            const targetRef = doc(db, 'teams', team.id, 'lineup_slots', target.id);

            // If this member was already in another slot, swap cleanly or clear old slot
            if (existingSlot) {
              const oldRef = doc(db, 'teams', team.id, 'lineup_slots', existingSlot.id);
              const targetHasPlayer = Boolean(
                target.playerUid && memberByUid[target.playerUid],
              );
              if (targetHasPlayer) {
                // Swap the two teammates!
                const targetAvatar = resolveLiveAvatar(
                  target.playerUid,
                  target.playerAvatarUrl,
                );
                batch.update(oldRef, {
                  playerUid: target.playerUid || '',
                  playerName: target.playerName.slice(0, 80),
                  playerAvatarUrl: targetAvatar.length <= 500 ? targetAvatar : '',
                  updatedAt: serverTimestamp(),
                });
              } else if (/^slot_\d+$/.test(existingSlot.id)) {
                batch.update(oldRef, {
                  playerUid: '',
                  playerName: UNASSIGNED_NAME,
                  playerAvatarUrl: '',
                  updatedAt: serverTimestamp(),
                });
              } else {
                batch.delete(oldRef);
              }
            }

            batch.update(targetRef, {
              playerUid: member.uid,
              playerName: member.name.slice(0, 80),
              playerAvatarUrl: safeAvatar,
              updatedAt: serverTimestamp(),
            });
            await batch.commit();
            onNotify(`Đã xếp ${member.name} vào vị trí ${target.roleLabel}.`);
            return;
          }

          // Dropped on open turf (no snap target)
          const inferredRole = inferRoleFromCoords(dropX, dropY);
          if (existingSlot) {
            await updateDoc(doc(db, 'teams', team.id, 'lineup_slots', existingSlot.id), {
              x: dropX,
              y: dropY,
              roleLabel: inferredRole,
              updatedAt: serverTimestamp(),
            });
            onNotify(`Đã di chuyển ${member.name} sang vị trí ${inferredRole}.`);
          } else {
            const newSlotId = `free_${member.uid.slice(0, 20)}_${Date.now()}`;
            const jersey = nextAvailableJersey(slots);
            await setDoc(doc(db, 'teams', team.id, 'lineup_slots', newSlotId), {
              teamId: team.id,
              ownerId: team.ownerId,
              formation: fieldType,
              formationName: slots[0]?.formationName || preset.code,
              roleLabel: inferredRole,
              x: dropX,
              y: dropY,
              playerUid: member.uid,
              playerName: member.name.slice(0, 80),
              playerAvatarUrl: safeAvatar,
              jerseyNumber: jersey,
              isPublic: true,
              updatedAt: serverTimestamp(),
            });
            onNotify(`Đã xếp ${member.name} vào vị trí ${inferredRole} trên sân.`);
          }
          return;
        }

        // CASE 2: Dragged an existing player pin on the pitch
        if (drag.source === 'pitch' && drag.slot) {
          const sourceSlot = drag.slot;
          if (snapTarget) {
            const target = snapTarget as TeamLineupSlot;
            const batch = writeBatch(db);
            const sourceRef = doc(db, 'teams', team.id, 'lineup_slots', sourceSlot.id);
            const targetRef = doc(db, 'teams', team.id, 'lineup_slots', target.id);

            const targetHasPlayer = Boolean(
              target.playerUid && memberByUid[target.playerUid],
            );
            const sourceAvatar = resolveLiveAvatar(
              sourceSlot.playerUid,
              sourceSlot.playerAvatarUrl,
            );
            const targetAvatar = resolveLiveAvatar(
              target.playerUid,
              target.playerAvatarUrl,
            );

            batch.update(targetRef, {
              playerUid: sourceSlot.playerUid || '',
              playerName: sourceSlot.playerName.slice(0, 80),
              playerAvatarUrl: sourceAvatar.length <= 500 ? sourceAvatar : '',
              updatedAt: serverTimestamp(),
            });

            if (targetHasPlayer) {
              batch.update(sourceRef, {
                playerUid: target.playerUid || '',
                playerName: target.playerName.slice(0, 80),
                playerAvatarUrl: targetAvatar.length <= 500 ? targetAvatar : '',
                updatedAt: serverTimestamp(),
              });
              await batch.commit();
              onNotify(`Đã đổi chỗ ${sourceSlot.playerName} và ${target.playerName}.`);
            } else if (/^slot_\d+$/.test(sourceSlot.id)) {
              batch.update(sourceRef, {
                playerUid: '',
                playerName: UNASSIGNED_NAME,
                playerAvatarUrl: '',
                updatedAt: serverTimestamp(),
              });
              await batch.commit();
              onNotify(`Đã chuyển ${sourceSlot.playerName} sang ${target.roleLabel}.`);
            } else {
              batch.delete(sourceRef);
              await batch.commit();
              onNotify(`Đã chuyển ${sourceSlot.playerName} sang ${target.roleLabel}.`);
            }
            return;
          }

          // Free reposition on pitch
          const inferredRole = inferRoleFromCoords(dropX, dropY);
          await updateDoc(doc(db, 'teams', team.id, 'lineup_slots', sourceSlot.id), {
            x: dropX,
            y: dropY,
            roleLabel: inferredRole,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.error('Commit tactical drop failed:', err);
        onNotify('Không thể lưu vị trí cầu thủ trên sân.', true);
      } finally {
        setSaving(false);
      }
    },
    [
      canManageLineup,
      handleRemoveFromPitch,
      visiblePitchSlots,
      resolveLiveAvatar,
      slotByMemberUid,
      availableFormations,
      selectedFormationId,
      fieldType,
      team.id,
      team.ownerId,
      memberByUid,
      nextAvailableJersey,
      slots,
      onNotify,
    ],
  );

  // Global pointermove / pointerup listeners while dragging
  const isDraggingSession = activeDrag !== null;
  useEffect(() => {
    if (!isDraggingSession) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = activeDragRef.current;
      if (!current) return;
      const dist = Math.hypot(
        e.clientX - current.startClientX,
        e.clientY - current.startClientY,
      );
      const moved = current.moved || dist >= 6;
      const updated: ActiveDragState = {
        ...current,
        clientX: e.clientX,
        clientY: e.clientY,
        moved,
      };
      activeDragRef.current = updated;
      setActiveDrag(updated);
    };

    const handlePointerUp = () => {
      const finalDrag = activeDragRef.current;
      activeDragRef.current = null;
      setActiveDrag(null);
      if (finalDrag && finalDrag.moved) {
        suppressClickUntilRef.current = Date.now() + 200;
        void handleCommitDrop(finalDrag);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isDraggingSession, handleCommitDrop]);

  const startDragFromRoster = (
    e: React.PointerEvent,
    member: TeamMember,
  ) => {
    if (!canManageLineup || saving) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const drag: ActiveDragState = {
      source: 'roster',
      member,
      displayName: member.name,
      avatarUrl: resolveLiveAvatar(member.uid),
      positionLabel: inferShortPositionCode(member.position),
      ovr: playerCombines[member.uid]?.overall,
      startClientX: e.clientX,
      startClientY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
    activeDragRef.current = drag;
    setActiveDrag(drag);
  };

  const startDragFromPitch = (
    e: React.PointerEvent,
    slot: TeamLineupSlot,
  ) => {
    if (!canManageLineup || saving) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    const drag: ActiveDragState = {
      source: 'pitch',
      slot,
      displayName: slot.playerName,
      avatarUrl: resolveLiveAvatar(slot.playerUid, slot.playerAvatarUrl),
      positionLabel: slot.roleLabel,
      ovr: slot.playerUid ? playerCombines[slot.playerUid]?.overall : undefined,
      startClientX: e.clientX,
      startClientY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
    activeDragRef.current = drag;
    setActiveDrag(drag);
  };

  // Compute live pitch drop indicator & snap target while dragging
  const dragPitchMeta = useMemo(() => {
    if (!activeDrag || !activeDrag.moved || !pitchRef.current) {
      return { insidePitch: false, x: 50, y: 50, snapSlotId: null as string | null };
    }
    const rect = pitchRef.current.getBoundingClientRect();
    const insidePitch =
      activeDrag.clientX >= rect.left &&
      activeDrag.clientX <= rect.right &&
      activeDrag.clientY >= rect.top &&
      activeDrag.clientY <= rect.bottom;
    if (!insidePitch) {
      return { insidePitch: false, x: 50, y: 50, snapSlotId: null as string | null };
    }
    const x = clampCoord(((activeDrag.clientX - rect.left) / rect.width) * 100);
    const y = clampCoord(((activeDrag.clientY - rect.top) / rect.height) * 100);

    let snapSlotId: string | null = null;
    let bestDist = 9.5;
    visiblePitchSlots.forEach((candidate) => {
      if (
        activeDrag.source === 'pitch' &&
        activeDrag.slot &&
        candidate.id === activeDrag.slot.id
      ) {
        return;
      }
      const dist = Math.hypot(candidate.x - x, candidate.y - y);
      if (dist < bestDist) {
        bestDist = dist;
        snapSlotId = candidate.id;
      }
    });
    return { insidePitch: true, x, y, snapSlotId };
  }, [activeDrag, visiblePitchSlots]);

  // Apply formation preset & smart-assign team members (or blank pitch guides)
  const handleApplyFormation = async (autoFillMembers: boolean) => {
    if (!canManageLineup || saving) return;
    const preset =
      availableFormations.find((f) => f.id === selectedFormationId) ||
      getDefaultFormation(fieldType);

    setSaving(true);
    try {
      const batch = writeBatch(db);
      slots.forEach((existingSlot) => {
        batch.delete(doc(db, 'teams', team.id, 'lineup_slots', existingSlot.id));
      });

      const remainingMembers = [...rosterMembers];

      const pickBestMember = (roleLabel: string): TeamMember | null => {
        if (!autoFillMembers || remainingMembers.length === 0) return null;
        const targetGroup = normalizePositionGroup(roleLabel);
        let idx = remainingMembers.findIndex(
          (m) => normalizePositionGroup(m.position) === targetGroup,
        );
        if (idx === -1) idx = 0;
        const [picked] = remainingMembers.splice(idx, 1);
        return picked || null;
      };

      preset.slots.forEach((presetSlot, idx) => {
        const picked = pickBestMember(presetSlot.roleLabel);
        const slotId = `slot_${idx + 1}`;
        const slotRef = doc(db, 'teams', team.id, 'lineup_slots', slotId);
        const avatar = picked ? resolveLiveAvatar(picked.uid) : '';
        const payload: Record<string, unknown> = {
          teamId: team.id,
          ownerId: team.ownerId,
          formation: preset.fieldType,
          formationName: preset.code,
          roleLabel: presetSlot.roleLabel,
          x: clampCoord(presetSlot.x),
          y: clampCoord(presetSlot.y),
          playerName: picked ? picked.name : UNASSIGNED_NAME,
          jerseyNumber: presetSlot.defaultJersey,
          isPublic: true,
          updatedAt: serverTimestamp(),
        };
        if (picked?.uid) {
          payload.playerUid = picked.uid;
        }
        if (avatar && avatar.length <= 500) {
          payload.playerAvatarUrl = avatar;
        }
        batch.set(slotRef, payload);
      });

      await batch.commit();
      setConfirmClear(false);
      onNotify(
        autoFillMembers
          ? `Đã áp dụng sơ đồ ${preset.code} (${preset.fieldType}) và tự xếp các cầu thủ trong đội!`
          : `Đã tạo khung sơ đồ ${preset.code} (${preset.fieldType}). Kéo thẻ cầu thủ vào từng vị trí trên sân.`,
      );
    } catch (err) {
      console.error('Apply team formation failed:', err);
      onNotify('Không thể lưu sơ đồ đội hình. Vui lòng thử lại.', true);
    } finally {
      setSaving(false);
    }
  };

  // Clear entire pitch
  const handleClearAllSlots = async () => {
    if (!canManageLineup || saving || slots.length === 0) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      slots.forEach((s) => {
        batch.delete(doc(db, 'teams', team.id, 'lineup_slots', s.id));
      });
      await batch.commit();
      setConfirmClear(false);
      onNotify('Đã dọn trống toàn bộ sa đồ.');
    } catch (err) {
      console.error('Clear lineup failed:', err);
      onNotify('Không thể xóa sa đồ đội hình.', true);
    } finally {
      setSaving(false);
    }
  };

  const inspectUserProfile = inspectTarget?.uid ? userByUid[inspectTarget.uid] : null;
  const inspectCommunityProfile = inspectTarget?.uid
    ? communityByUid[inspectTarget.uid]
    : null;
  const inspectCombineStats = inspectTarget?.uid
    ? playerCombines[inspectTarget.uid] || null
    : null;

  return (
    <div className="bg-white rounded-3xl border border-zinc-200 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-zinc-200 bg-zinc-50/80 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Shield className="w-4 h-4 text-emerald-600" />
            <h3 className="text-base font-black text-zinc-900">
              Sa đồ chiến thuật đội bóng
            </h3>
            {slots.length > 0 && (
              <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                {activeFormationLabel}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            {canManageLineup
              ? 'Kéo thẻ cầu thủ của đội thả trực tiếp vào vị trí trên sân · Bấm vào ảnh cầu thủ để xem thẻ chỉ số.'
              : 'Bấm trực tiếp vào ảnh cầu thủ trên sa đồ để mở thẻ cầu thủ và xem chỉ số.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-xs font-bold text-zinc-700 tabular-nums">
            Trên sân: {onPitchCount}/{rosterMembers.length}
          </span>
          {canManageLineup && (
            <button
              type="button"
              onClick={() => setShowPresets((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                showPresets
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'bg-white border-zinc-300 text-zinc-800 hover:border-emerald-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Sơ đồ mẫu ({fieldType})
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Compact Formation Presets Bar (Captain/Owner only) */}
      {canManageLineup && showPresets && (
        <div className="px-5 py-3.5 bg-emerald-50/50 border-b border-emerald-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 bg-white border border-zinc-200 p-1 rounded-xl">
              {(['5v5', '7v7', '11v11'] as FieldType[]).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => setFieldType(ft)}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    fieldType === ft
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Sân {ft}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleApplyFormation(true)}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Tự xếp cầu thủ vào sơ đồ
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleApplyFormation(false)}
                className="px-3 py-1.5 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-50 text-zinc-800 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Đặt khung vị trí trống
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {availableFormations.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setSelectedFormationId(preset.id)}
                className={`px-3 py-1.5 rounded-xl border text-left transition cursor-pointer ${
                  selectedFormationId === preset.id
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:border-emerald-400'
                }`}
              >
                <span className="text-xs font-black">{preset.code}</span>
                <span
                  className={`ml-1.5 text-[10px] ${
                    selectedFormationId === preset.id ? 'text-emerald-100' : 'text-zinc-500'
                  }`}
                >
                  {preset.style}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Body: 2D Tactical Pitch + Team Member Player Cards */}
      <div
        className={`p-5 grid grid-cols-1 ${
          canManageLineup ? 'lg:grid-cols-12' : ''
        } gap-6 items-start`}
      >
        {/* Left: 2D Football Pitch Drop Canvas */}
        <div className={canManageLineup ? 'lg:col-span-7' : 'max-w-xl mx-auto w-full'}>
          <div
            ref={pitchRef}
            className={`relative w-full aspect-[3/4] sm:aspect-[4/5] rounded-2xl overflow-hidden border-2 shadow-inner select-none transition ${
              activeDrag?.moved
                ? dragPitchMeta.insidePitch
                  ? 'border-amber-400 ring-4 ring-emerald-400/40'
                  : 'border-emerald-700'
                : 'border-emerald-800'
            }`}
            style={{
              background:
                'repeating-linear-gradient(180deg, #0f6b3e 0%, #0f6b3e 10%, #137a47 10%, #137a47 20%)',
            }}
          >
            {/* Pitch Markings SVG */}
            <svg
              viewBox="0 0 100 130"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none opacity-80"
            >
              <rect
                x="4"
                y="4"
                width="92"
                height="122"
                fill="none"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
              <line
                x1="4"
                y1="65"
                x2="96"
                y2="65"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
              <circle
                cx="50"
                cy="65"
                r="13"
                fill="none"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
              <circle cx="50" cy="65" r="0.9" fill="rgba(255,255,255,0.85)" />
              <rect
                x="22"
                y="4"
                width="56"
                height="19"
                fill="none"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
              <rect
                x="35"
                y="4"
                width="30"
                height="7.5"
                fill="none"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
              <rect
                x="22"
                y="107"
                width="56"
                height="19"
                fill="none"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
              <rect
                x="35"
                y="118.5"
                width="30"
                height="7.5"
                fill="none"
                stroke="rgba(255,255,255,0.65)"
                strokeWidth="0.6"
              />
            </svg>

            <div className="absolute top-2.5 left-1/2 -translate-x-1/2 text-[10px] font-black uppercase tracking-widest text-white/55 pointer-events-none">
              Hướng tấn công ▲
            </div>
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-black uppercase tracking-widest text-white/55 pointer-events-none">
              Khung thành đội nhà
            </div>

            {/* Live drop crosshair on open turf */}
            {activeDrag?.moved && dragPitchMeta.insidePitch && !dragPitchMeta.snapSlotId && (
              <div
                style={{ left: `${dragPitchMeta.x}%`, top: `${dragPitchMeta.y}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-20 flex flex-col items-center"
              >
                <div className="w-12 h-12 rounded-full border-2 border-dashed border-amber-300 bg-amber-400/20 flex items-center justify-center text-[10px] font-black text-amber-200 shadow-lg">
                  {inferRoleFromCoords(dragPitchMeta.x, dragPitchMeta.y)}
                </div>
              </div>
            )}

            {/* Loading state */}
            {loadingSlots && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                <span className="px-3.5 py-2 rounded-xl bg-zinc-950/85 text-white text-xs font-bold">
                  Đang tải sa đồ đội bóng...
                </span>
              </div>
            )}

            {/* Empty Pitch Prompt */}
            {!loadingSlots && visiblePitchSlots.length === 0 && !activeDrag?.moved && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                <div className="max-w-xs rounded-2xl bg-zinc-950/80 border border-white/15 p-5 text-white shadow-xl">
                  <Shield className="w-7 h-7 text-emerald-400 mx-auto mb-2" />
                  <div className="text-sm font-black">
                    {canManageLineup
                      ? 'Kéo thẻ cầu thủ thả vào sân'
                      : 'Chưa có sa đồ chiến thuật'}
                  </div>
                  <p className="text-xs text-zinc-300 mt-1.5 leading-relaxed">
                    {canManageLineup
                      ? 'Giữ và kéo bất kỳ thẻ cầu thủ nào bên cạnh thả trực tiếp vào vị trí mong muốn trên sân.'
                      : 'Trưởng đội chưa xếp đội hình trên sa đồ.'}
                  </p>
                </div>
              </div>
            )}

            {/* Pitch Pins (Real Team Players + Captain Formation Target Circles) */}
            {visiblePitchSlots.map((slot) => {
              const member = slot.playerUid ? memberByUid[slot.playerUid] : undefined;
              const isAssigned = Boolean(member);
              const isBeingDragged =
                activeDrag?.moved &&
                activeDrag.source === 'pitch' &&
                activeDrag.slot?.id === slot.id;
              const isSnapHovered = dragPitchMeta.snapSlotId === slot.id;

              const liveAvatar = member
                ? resolveLiveAvatar(member.uid, slot.playerAvatarUrl)
                : '';
              const combine = member ? playerCombines[member.uid] : undefined;

              return (
                <div
                  key={slot.id}
                  onPointerDown={
                    isAssigned && canManageLineup
                      ? (e) => startDragFromPitch(e, slot)
                      : undefined
                  }
                  style={{
                    left: `${slot.x}%`,
                    top: `${slot.y}%`,
                    touchAction: isAssigned && canManageLineup ? 'none' : 'auto',
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group transition-transform ${
                    isBeingDragged
                      ? 'opacity-35 scale-90 z-10'
                      : isSnapHovered
                        ? 'scale-110 z-30'
                        : 'z-10'
                  } ${
                    isAssigned && canManageLineup
                      ? 'cursor-grab active:cursor-grabbing'
                      : 'cursor-pointer'
                  }`}
                >
                  {isAssigned && member ? (
                    <>
                      <div className="relative">
                        {/* Clickable Avatar -> Player Stats Card Modal */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPlayerCardFromMember(member, slot);
                          }}
                          title={`Bấm xem thẻ chỉ số của ${member.name}${
                            canManageLineup ? ' · Kéo để đổi vị trí' : ''
                          }`}
                          className={`relative rounded-full transition-transform hover:scale-105 focus:outline-none ${
                            isSnapHovered
                              ? 'ring-4 ring-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.8)]'
                              : 'ring-2 ring-white/95 shadow-lg'
                          }`}
                        >
                          <UserAvatar
                            src={liveAvatar}
                            name={member.name}
                            sizeClass="w-11 h-11 sm:w-12 sm:h-12"
                            roundedClass="rounded-full"
                            className="border border-emerald-950/30"
                          />

                          {/* Jersey Number */}
                          <span className="absolute -bottom-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-zinc-950 text-white text-[10px] font-black border border-white/80 flex items-center justify-center tabular-nums">
                            {slot.jerseyNumber}
                          </span>

                          {/* OVR Badge */}
                          {combine && (
                            <span className="absolute -top-1.5 -left-1.5 px-1.5 py-0.5 rounded-md bg-amber-400 text-zinc-950 text-[9px] font-black border border-zinc-950/30 shadow-xs tabular-nums leading-none">
                              {combine.overall}
                            </span>
                          )}
                        </button>

                        {/* Quick Remove Button for Captain */}
                        {canManageLineup && (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRemoveFromPitch(slot);
                            }}
                            title={`Gỡ ${member.name} khỏi sân`}
                            className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition shadow-md cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {/* Role + Player Name Tag */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openPlayerCardFromMember(member, slot);
                        }}
                        className="mt-1 max-w-[104px] sm:max-w-[116px] px-2 py-0.5 rounded-md bg-zinc-950/90 hover:bg-zinc-900 text-white text-[10px] font-extrabold leading-tight truncate shadow-md transition"
                      >
                        <span className="text-emerald-300 mr-1">{slot.roleLabel}</span>
                        {member.name}
                      </button>
                    </>
                  ) : (
                    /* Empty Formation Drop Target Circle (Captain/Owner only) */
                    <div
                      className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full border-2 border-dashed flex flex-col items-center justify-center transition ${
                        isSnapHovered
                          ? 'bg-amber-400/35 border-amber-300 text-amber-100 shadow-[0_0_18px_rgba(251,191,36,0.75)]'
                          : 'bg-zinc-950/55 border-emerald-300/75 text-emerald-100'
                      }`}
                    >
                      <span className="text-[10px] font-black leading-none">
                        {slot.roleLabel}
                      </span>
                      <span className="text-[8px] font-bold opacity-80 mt-0.5">Thả vào</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Team Members Player Cards Panel (Captain/Owner drag source!) */}
        {canManageLineup && (
          <div className="lg:col-span-5 flex flex-col gap-3">
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3">
              {/* Panel Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-zinc-800">
                  <Users className="w-4 h-4 text-emerald-600" />
                  Thẻ cầu thủ trong đội ({rosterMembers.length})
                </div>
                {slots.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    {confirmClear ? (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={handleClearAllSlots}
                          className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-extrabold cursor-pointer"
                        >
                          Xóa hết
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClear(false)}
                          className="px-2 py-0.5 rounded bg-zinc-200 hover:bg-zinc-300 text-zinc-800 text-[10px] font-bold cursor-pointer"
                        >
                          Hủy
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClear(true)}
                        className="text-[11px] font-bold text-zinc-500 hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
                        title="Dọn trống sa đồ"
                      >
                        <Trash2 className="w-3 h-3" />
                        Dọn sân
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Filter Tabs */}
              <div className="grid grid-cols-3 gap-1 bg-zinc-200/70 p-1 rounded-xl text-[11px] font-extrabold">
                {(
                  [
                    { id: 'all', label: `Tất cả (${rosterMembers.length})` },
                    {
                      id: 'bench',
                      label: `Chưa xếp (${Math.max(0, rosterMembers.length - onPitchCount)})`,
                    },
                    { id: 'on_pitch', label: `Trên sân (${onPitchCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRosterFilter(tab.id)}
                    className={`py-1.5 rounded-lg transition cursor-pointer ${
                      rosterFilter === tab.id
                        ? 'bg-white text-emerald-800 shadow-2xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <p className="text-[11px] text-zinc-500 leading-relaxed">
                Giữ và kéo thẻ cầu thủ thả trực tiếp vào vị trí mong muốn trên sân (hoặc kéo thả lên người khác để hoán đổi). Bấm vào ảnh cầu thủ để xem chỉ số.
              </p>

              {/* Draggable Mini Player Cards Grid (ONLY Real Team Members) */}
              {filteredRosterMembers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300 bg-white py-6 px-4 text-center text-xs text-zinc-500">
                  {rosterFilter === 'bench'
                    ? 'Tất cả cầu thủ trong đội đã được xếp lên sân.'
                    : rosterFilter === 'on_pitch'
                      ? 'Chưa có cầu thủ nào trên sân. Hãy kéo thẻ cầu thủ sang mặt sân.'
                      : 'Đội bóng chưa có thành viên nào.'}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {filteredRosterMembers.map((member) => {
                    const assignedSlot = slotByMemberUid[member.uid];
                    const combine = playerCombines[member.uid];
                    const hasCombine = Boolean(combine);
                    const tier = hasCombine ? getCardTier(combine!.overall) : null;
                    const isDarkTier = !hasCombine || (combine?.overall ?? 0) >= 83;
                    const liveAvatar = resolveLiveAvatar(member.uid);
                    const isDraggingThis =
                      activeDrag?.moved &&
                      activeDrag.source === 'roster' &&
                      activeDrag.member?.uid === member.uid;

                    return (
                      <div
                        key={member.uid}
                        onPointerDown={(e) => startDragFromRoster(e, member)}
                        style={{ touchAction: 'none' }}
                        className={`relative rounded-2xl border-2 p-2.5 select-none transition cursor-grab active:cursor-grabbing ${
                          tier
                            ? tier.style
                            : 'bg-gradient-to-br from-zinc-900 via-zinc-800 to-emerald-950 border-zinc-700 text-white'
                        } ${
                          isDraggingThis
                            ? 'opacity-40 scale-95'
                            : 'hover:-translate-y-0.5 hover:shadow-md'
                        }`}
                      >
                        {/* Top Card Row: OVR + Position + Drag Grip */}
                        <div className="flex items-start justify-between gap-1">
                          <div className="leading-none">
                            <div className="text-lg font-black tabular-nums">
                              {hasCombine ? combine!.overall : '--'}
                            </div>
                            <div className="text-[10px] font-black uppercase tracking-wider opacity-85 mt-0.5">
                              {assignedSlot?.roleLabel ||
                                inferShortPositionCode(member.position)}
                            </div>
                          </div>

                          {/* Clickable Player Portrait -> Opens Full Stats Card */}
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              openPlayerCardFromMember(member, assignedSlot);
                            }}
                            title={`Bấm xem thẻ chỉ số của ${member.name}`}
                            className="relative rounded-xl hover:scale-105 transition cursor-pointer focus:outline-none"
                          >
                            <UserAvatar
                              src={liveAvatar}
                              name={member.name}
                              sizeClass="w-11 h-11"
                              roundedClass="rounded-xl"
                              className="border border-white/60 shadow-xs"
                            />
                          </button>

                          <GripVertical className="w-3.5 h-3.5 opacity-55 shrink-0 mt-0.5" />
                        </div>

                        {/* Player Name & Role */}
                        <div
                          className={`mt-2 pt-1.5 border-t ${
                            isDarkTier ? 'border-white/15' : 'border-black/15'
                          }`}
                        >
                          <div className="text-xs font-black truncate leading-tight">
                            {member.name}
                          </div>
                          <div className="text-[10px] opacity-75 truncate">
                            {member.role === 'owner'
                              ? 'Chủ đội'
                              : member.role === 'captain'
                                ? 'Đội trưởng'
                                : member.position}
                          </div>
                        </div>

                        {/* Status Footer */}
                        <div className="mt-2 flex items-center justify-between gap-1">
                          {assignedSlot ? (
                            <>
                              <span
                                className={`text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-md ${
                                  isDarkTier
                                    ? 'bg-emerald-400/25 text-emerald-200 border border-emerald-400/35'
                                    : 'bg-emerald-700 text-white'
                                }`}
                              >
                                Trên sân · {assignedSlot.roleLabel}
                              </span>
                              <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRemoveFromPitch(assignedSlot);
                                }}
                                className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md cursor-pointer transition ${
                                  isDarkTier
                                    ? 'bg-white/15 hover:bg-red-500/80 text-white'
                                    : 'bg-black/10 hover:bg-red-600 hover:text-white text-zinc-900'
                                }`}
                                title="Gỡ khỏi sân"
                              >
                                Gỡ
                              </button>
                            </>
                          ) : (
                            <span
                              className={`text-[9px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded-md ${
                                isDarkTier
                                  ? 'bg-white/10 text-zinc-200'
                                  : 'bg-black/10 text-zinc-800'
                              }`}
                            >
                              Kéo vào sân →
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Floating Drag Ghost following cursor/touch */}
      {activeDrag?.moved && (
        <div
          style={{
            left: activeDrag.clientX,
            top: activeDrag.clientY,
          }}
          className="fixed -translate-x-1/2 -translate-y-1/2 pointer-events-none z-[80] flex flex-col items-center"
        >
          <div
            className={`px-2.5 py-2 rounded-2xl shadow-2xl border-2 flex items-center gap-2 ${
              activeDrag.source === 'pitch' && !dragPitchMeta.insidePitch
                ? 'bg-red-950/95 border-red-400 text-white'
                : 'bg-zinc-950/95 border-amber-400 text-white'
            }`}
          >
            <UserAvatar
              src={activeDrag.avatarUrl}
              name={activeDrag.displayName}
              sizeClass="w-9 h-9"
              roundedClass="rounded-full"
              className="border border-white/80"
            />
            <div className="leading-tight pr-1">
              <div className="text-xs font-black max-w-[110px] truncate">
                {activeDrag.displayName}
              </div>
              <div className="text-[10px] font-bold text-amber-300">
                {activeDrag.source === 'pitch' && !dragPitchMeta.insidePitch
                  ? 'Thả để gỡ khỏi sân'
                  : dragPitchMeta.insidePitch
                    ? `Thả vào ${
                        dragPitchMeta.snapSlotId
                          ? visiblePitchSlots.find(
                              (s) => s.id === dragPitchMeta.snapSlotId,
                            )?.roleLabel || activeDrag.positionLabel
                          : inferRoleFromCoords(dragPitchMeta.x, dragPitchMeta.y)
                      }`
                    : activeDrag.positionLabel}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FIFA-Style Clickable Player Stats Card Modal */}
      <PlayerStatsCardModal
        target={inspectTarget}
        onClose={() => setInspectTarget(null)}
        userProfile={inspectUserProfile}
        communityProfile={inspectCommunityProfile}
        combineStats={inspectCombineStats}
      />
    </div>
  );
};
