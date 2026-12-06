import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  MapMouseEvent,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Search,
} from 'lucide-react';
import { formatVND } from '../data/hubAssets';
import {
  GeoPoint,
  buildGoogleMapsDirectionsUrl,
  buildOsmDirectionsUrl,
  calculateDistanceKm,
  getAreaCoordinates,
  resolveMatchCoordinates,
} from '../data/pitchLocations';
import { HubMatch } from '../types/football';

// Google Maps Platform configuration (strictly via env variable — never hardcoded)
// Docs: https://developers.google.com/maps/documentation/javascript/advanced-markers/overview?utm_campaign=gmp_mcp_codeassist_v1_aistudio
const GOOGLE_MAPS_API_KEY = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const GOOGLE_MAPS_MAP_ID = String(import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID').trim();
const GOOGLE_MAPS_LANGUAGE = String(import.meta.env.VITE_GOOGLE_MAPS_LANGUAGE || 'vi').trim();
const GOOGLE_MAPS_REGION = String(import.meta.env.VITE_GOOGLE_MAPS_REGION || 'US').trim();
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function buildMatchPinIcon(match: HubMatch, isSelected: boolean): L.DivIcon {
  const el = document.createElement('div');
  const isClosed = match.status === 'full' || match.status === 'completed';
  el.style.display = 'inline-flex';
  el.style.alignItems = 'center';
  el.style.gap = '4px';
  el.style.padding = '4px 8px';
  el.style.borderRadius = '8px';
  el.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';
  el.style.fontSize = '11px';
  el.style.fontWeight = '700';
  el.style.whiteSpace = 'nowrap';
  el.style.cursor = 'pointer';
  el.style.boxShadow = isSelected
    ? '0 0 0 3px rgba(16, 185, 129, 0.45), 0 8px 18px rgba(0, 0, 0, 0.35)'
    : '0 4px 12px rgba(0, 0, 0, 0.28)';
  el.style.backgroundColor = isSelected ? '#09090b' : isClosed ? '#334155' : '#047857';
  el.style.color = '#ffffff';
  el.style.border = isSelected ? '2px solid #34d399' : '1.5px solid rgba(255,255,255,0.9)';

  const badge = document.createElement('span');
  badge.textContent = match.fieldType;
  badge.style.opacity = '0.9';

  const price = document.createElement('span');
  const priceK = Math.round(match.pricePerPlayer / 1000);
  price.textContent = match.pricePerPlayer > 0 ? `${priceK}k` : 'Free';

  el.appendChild(badge);
  const sep = document.createElement('span');
  sep.textContent = '·';
  el.appendChild(sep);
  el.appendChild(price);

  return L.divIcon({
    html: el,
    className: '',
    iconSize: [78, 28],
    iconAnchor: [39, 14],
  });
}

function buildSinglePinIcon(label: string): L.DivIcon {
  const wrapper = document.createElement('div');
  wrapper.style.display = 'inline-flex';
  wrapper.style.flexDirection = 'column';
  wrapper.style.alignItems = 'center';
  wrapper.style.transform = 'translate(-50%, -100%)';

  const badge = document.createElement('div');
  badge.textContent = label;
  badge.style.backgroundColor = '#047857';
  badge.style.color = '#ffffff';
  badge.style.padding = '4px 10px';
  badge.style.borderRadius = '8px';
  badge.style.border = '2px solid #ffffff';
  badge.style.boxShadow = '0 6px 14px rgba(0,0,0,0.3)';
  badge.style.fontSize = '11px';
  badge.style.fontWeight = '700';
  badge.style.whiteSpace = 'nowrap';
  badge.style.maxWidth = '180px';
  badge.style.overflow = 'hidden';
  badge.style.textOverflow = 'ellipsis';

  const stem = document.createElement('div');
  stem.style.width = '10px';
  stem.style.height = '10px';
  stem.style.backgroundColor = '#047857';
  stem.style.borderRight = '2px solid #ffffff';
  stem.style.borderBottom = '2px solid #ffffff';
  stem.style.transform = 'rotate(45deg)';
  stem.style.marginTop = '-6px';

  wrapper.appendChild(badge);
  wrapper.appendChild(stem);

  return L.divIcon({
    html: wrapper,
    className: '',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

// ============================================================================
// Google Maps Helper Subcomponents (@vis.gl/react-google-maps)
// ============================================================================

const GoogleApiStatusWatcher: React.FC<{ onError: () => void }> = ({ onError }) => {
  const status = useApiLoadingStatus();
  useEffect(() => {
    if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
      onError();
    }
  }, [status, onError]);
  return null;
};

const GoogleBoundsFitter: React.FC<{ points: GeoPoint[]; singleZoom?: number }> = ({
  points,
  singleZoom = 14,
}) => {
  const map = useMap();
  useEffect(() => {
    if (!map || points.length === 0) return;
    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(singleZoom);
      return;
    }
    let north = -Infinity;
    let south = Infinity;
    let east = -Infinity;
    let west = Infinity;
    for (const p of points) {
      if (p.lat > north) north = p.lat;
      if (p.lat < south) south = p.lat;
      if (p.lng > east) east = p.lng;
      if (p.lng < west) west = p.lng;
    }
    if (Number.isFinite(north) && Number.isFinite(south) && Number.isFinite(east) && Number.isFinite(west)) {
      map.fitBounds({ north, south, east, west }, 44);
    }
  }, [map, points, singleZoom]);
  return null;
};

const GoogleMapPanController: React.FC<{ point: GeoPoint }> = ({ point }) => {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    map.panTo(point);
  }, [map, point.lat, point.lng]);
  return null;
};

// ============================================================================
// 1. MatchesMapView — Multi-Match Interactive Map (Google Maps + Leaflet Fallback)
// ============================================================================

interface MatchesMapViewProps {
  matches: HubMatch[];
  userLocation: GeoPoint | null;
  onRequestLocation: () => void;
  locatingUser?: boolean;
  onSelectMatch: (match: HubMatch) => void;
}

const LeafletMatchesCanvas: React.FC<{
  matches: HubMatch[];
  focusedMatchId: string | null;
  userLocation: GeoPoint | null;
  onFocusMatch: (id: string) => void;
}> = ({ matches, focusedMatchId, userLocation, onFocusMatch }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [10.788, 106.682],
      zoom: 12,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const resizeTimer = setTimeout(() => map.invalidateSize(), 150);

    return () => {
      clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    if (userLocation) {
      L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .bindTooltip('Vị trí của bạn', { direction: 'top' })
        .addTo(group);
      boundsPoints.push([userLocation.lat, userLocation.lng]);
    }

    for (const match of matches) {
      const coords = resolveMatchCoordinates(match);
      const isSelected = focusedMatchId === match.id;
      const marker = L.marker([coords.lat, coords.lng], {
        icon: buildMatchPinIcon(match, isSelected),
        zIndexOffset: isSelected ? 500 : 0,
      });

      marker.on('click', () => {
        onFocusMatch(match.id);
      });

      marker.addTo(group);
      boundsPoints.push([coords.lat, coords.lng]);
    }

    if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0], 14, { animate: true });
    } else if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), {
        padding: [42, 42],
        maxZoom: 14,
      });
    }
  }, [matches, focusedMatchId, userLocation, onFocusMatch]);

  return <div ref={containerRef} className="w-full h-full" />;
};

export const MatchesMapView: React.FC<MatchesMapViewProps> = ({
  matches,
  userLocation,
  onRequestLocation,
  locatingUser = false,
  onSelectMatch,
}) => {
  const [focusedMatchId, setFocusedMatchId] = useState<string | null>(
    matches[0]?.id || null
  );
  const [googleFailed, setGoogleFailed] = useState(false);

  const useGoogleMaps = Boolean(GOOGLE_MAPS_API_KEY) && !googleFailed;

  const focusedMatch = useMemo(
    () => matches.find((m) => m.id === focusedMatchId) || matches[0] || null,
    [matches, focusedMatchId]
  );

  const matchPoints = useMemo(() => {
    const pts: GeoPoint[] = [];
    if (userLocation) pts.push(userLocation);
    for (const m of matches) {
      const c = resolveMatchCoordinates(m);
      pts.push({ lat: c.lat, lng: c.lng });
    }
    return pts;
  }, [matches, userLocation]);

  const focusedCoords = focusedMatch ? resolveMatchCoordinates(focusedMatch) : null;
  const focusedDistanceKm =
    userLocation && focusedCoords
      ? calculateDistanceKm(userLocation, focusedCoords)
      : null;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
      <div className="px-4 py-3 bg-zinc-950 text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs">
          <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-semibold">
            {useGoogleMaps
              ? `Google Maps sân bóng · ${matches.length} trận đang hiển thị`
              : `Bản đồ sân bóng · ${matches.length} trận đang hiển thị`}
          </span>
        </div>
        <button
          type="button"
          onClick={onRequestLocation}
          disabled={locatingUser}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
        >
          {locatingUser ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Compass className="w-3.5 h-3.5" />
          )}
          {userLocation ? 'Cập nhật vị trí của tôi' : 'Định vị gần tôi'}
        </button>
      </div>

      <div className="relative z-0 isolate h-[420px] w-full bg-slate-100">
        {useGoogleMaps ? (
          <APIProvider
            apiKey={GOOGLE_MAPS_API_KEY}
            libraries={['marker']}
            language={GOOGLE_MAPS_LANGUAGE}
            region={GOOGLE_MAPS_REGION}
          >
            <GoogleApiStatusWatcher onError={() => setGoogleFailed(true)} />
            <GoogleMap
              mapId={GOOGLE_MAPS_MAP_ID}
              defaultCenter={matchPoints[0] || { lat: 10.788, lng: 106.682 }}
              defaultZoom={12}
              gestureHandling="greedy"
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              <GoogleBoundsFitter points={matchPoints} singleZoom={14} />

              {userLocation && (
                <AdvancedMarker position={userLocation} title="Vị trí của bạn" zIndex={600}>
                  <div className="w-4 h-4 rounded-full bg-blue-600 border-[3px] border-white shadow-md" />
                </AdvancedMarker>
              )}

              {matches.map((match) => {
                const coords = resolveMatchCoordinates(match);
                const isSelected = focusedMatch?.id === match.id;
                const isClosed = match.status === 'full' || match.status === 'completed';
                const priceK = Math.round(match.pricePerPlayer / 1000);
                return (
                  <AdvancedMarker
                    key={match.id}
                    position={{ lat: coords.lat, lng: coords.lng }}
                    title={`${match.teamName} · ${match.title}`}
                    zIndex={isSelected ? 500 : 10}
                    onClick={() => setFocusedMatchId(match.id)}
                  >
                    <div
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap cursor-pointer border transition-transform ${
                        isSelected
                          ? 'bg-zinc-950 text-white border-emerald-400 scale-105 shadow-lg'
                          : isClosed
                          ? 'bg-slate-700 text-white border-white/80 shadow'
                          : 'bg-emerald-700 text-white border-white/90 shadow'
                      }`}
                    >
                      <span className="opacity-90">{match.fieldType}</span>
                      <span>·</span>
                      <span>{match.pricePerPlayer > 0 ? `${priceK}k` : 'Free'}</span>
                    </div>
                  </AdvancedMarker>
                );
              })}
            </GoogleMap>
          </APIProvider>
        ) : (
          <LeafletMatchesCanvas
            matches={matches}
            focusedMatchId={focusedMatch?.id || null}
            userLocation={userLocation}
            onFocusMatch={setFocusedMatchId}
          />
        )}
      </div>

      {focusedMatch && focusedCoords && (
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-emerald-800">{focusedMatch.fieldType}</span>
              <span className="text-slate-400">·</span>
              <span className="font-semibold text-zinc-900">{focusedMatch.teamName}</span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-600 tabular-nums">
                {focusedMatch.matchDate} ({focusedMatch.startTime} - {focusedMatch.endTime})
              </span>
              {focusedDistanceKm !== null && (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="font-semibold text-blue-700 tabular-nums">
                    Cách bạn {focusedDistanceKm.toFixed(1)} km
                  </span>
                </>
              )}
            </div>
            <p className="text-sm font-bold text-zinc-950 truncate">{focusedMatch.title}</p>
            <p className="text-xs text-slate-600 truncate">
              {focusedMatch.pitchAddress}
              {!focusedCoords.isExact && ' (Vị trí ước lượng theo khu vực)'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={
                useGoogleMaps
                  ? buildGoogleMapsDirectionsUrl(focusedCoords.lat, focusedCoords.lng, userLocation)
                  : buildOsmDirectionsUrl(focusedCoords.lat, focusedCoords.lng, userLocation)
              }
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-zinc-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
            >
              <Navigation className="w-3.5 h-3.5 text-emerald-700" />
              Chỉ đường
            </a>
            <button
              type="button"
              onClick={() => onSelectMatch(focusedMatch)}
              className="px-4 py-2 bg-zinc-950 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {formatVND(focusedMatch.pricePerPlayer)} · Chi tiết
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 2. MatchLocationMap — Single Match Detail Location Map
// ============================================================================

interface MatchLocationMapProps {
  match: HubMatch;
  userLocation?: GeoPoint | null;
  onRequestLocation?: () => void;
}

const LeafletSingleCanvas: React.FC<{
  coords: { lat: number; lng: number; isExact: boolean };
  label: string;
  userLocation?: GeoPoint | null;
}> = ({ coords, label, userLocation }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const map = L.map(containerRef.current, {
      center: [coords.lat, coords.lng],
      zoom: coords.isExact ? 16 : 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    L.marker([coords.lat, coords.lng], {
      icon: buildSinglePinIcon(label || 'Sân bóng'),
    }).addTo(map);

    if (userLocation) {
      L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 7,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(map);
      const bounds = L.latLngBounds([
        [coords.lat, coords.lng],
        [userLocation.lat, userLocation.lng],
      ]);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }

    mapRef.current = map;
    const t = setTimeout(() => map.invalidateSize(), 180);

    return () => {
      clearTimeout(t);
      map.remove();
      mapRef.current = null;
    };
  }, [coords.lat, coords.lng, coords.isExact, label, userLocation]);

  return <div ref={containerRef} className="w-full h-full" />;
};

export const MatchLocationMap: React.FC<MatchLocationMapProps> = ({
  match,
  userLocation,
  onRequestLocation,
}) => {
  const [googleFailed, setGoogleFailed] = useState(false);
  const useGoogleMaps = Boolean(GOOGLE_MAPS_API_KEY) && !googleFailed;

  const coords = useMemo(() => resolveMatchCoordinates(match), [match]);
  const distanceKm = userLocation ? calculateDistanceKm(userLocation, coords) : null;

  const fitPoints = useMemo(() => {
    const list: GeoPoint[] = [{ lat: coords.lat, lng: coords.lng }];
    if (userLocation) list.push(userLocation);
    return list;
  }, [coords.lat, coords.lng, userLocation]);

  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span className="font-bold text-zinc-950">
            {useGoogleMaps ? 'Vị trí sân trên Google Maps' : 'Vị trí sân trên bản đồ'}
          </span>
          <span className="text-slate-500">
            {coords.isExact ? '(Tọa độ chủ sân đã ghim)' : '(Ước lượng theo khu vực)'}
          </span>
          {distanceKm !== null && (
            <span className="font-semibold text-blue-700 tabular-nums">
              · {distanceKm.toFixed(1)} km
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onRequestLocation && (
            <button
              type="button"
              onClick={onRequestLocation}
              className="text-slate-600 hover:text-zinc-950 font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" />
              Đo khoảng cách
            </button>
          )}
          <a
            href={
              useGoogleMaps
                ? buildGoogleMapsDirectionsUrl(coords.lat, coords.lng, userLocation)
                : buildOsmDirectionsUrl(coords.lat, coords.lng, userLocation)
            }
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-700 hover:text-emerald-800 font-bold inline-flex items-center gap-1"
          >
            Chỉ đường
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      <div className="relative z-0 isolate h-56 w-full bg-slate-100">
        {useGoogleMaps ? (
          <APIProvider
            apiKey={GOOGLE_MAPS_API_KEY}
            libraries={['marker']}
            language={GOOGLE_MAPS_LANGUAGE}
            region={GOOGLE_MAPS_REGION}
          >
            <GoogleApiStatusWatcher onError={() => setGoogleFailed(true)} />
            <GoogleMap
              mapId={GOOGLE_MAPS_MAP_ID}
              defaultCenter={{ lat: coords.lat, lng: coords.lng }}
              defaultZoom={coords.isExact ? 16 : 14}
              gestureHandling="cooperative"
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              <GoogleBoundsFitter points={fitPoints} singleZoom={coords.isExact ? 16 : 14} />

              <AdvancedMarker
                position={{ lat: coords.lat, lng: coords.lng }}
                title={match.teamName || 'Sân bóng'}
              >
                <div className="flex flex-col items-center">
                  <div className="bg-emerald-700 text-white px-2.5 py-1 rounded-lg border-2 border-white shadow-md text-[11px] font-bold whitespace-nowrap max-w-[180px] truncate">
                    {match.teamName || 'Sân bóng'}
                  </div>
                  <div className="w-2.5 h-2.5 bg-emerald-700 border-r-2 border-b-2 border-white rotate-45 -mt-1.5" />
                </div>
              </AdvancedMarker>

              {userLocation && (
                <AdvancedMarker position={userLocation} title="Vị trí của bạn">
                  <div className="w-3.5 h-3.5 rounded-full bg-blue-600 border-2 border-white shadow" />
                </AdvancedMarker>
              )}
            </GoogleMap>
          </APIProvider>
        ) : (
          <LeafletSingleCanvas
            coords={coords}
            label={match.teamName || 'Sân bóng'}
            userLocation={userLocation}
          />
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 3. PitchLocationPicker — Interactive Draggable Pin Picker for Team Owners
// ============================================================================

interface PitchLocationPickerProps {
  area: string;
  address: string;
  latitude?: number;
  longitude?: number;
  onChangeCoords: (coords: GeoPoint) => void;
  onChangeAddress: (address: string) => void;
  onNotify?: (msg: string, isError?: boolean) => void;
}

interface GeocodeSearchItem {
  displayName: string;
  lat: number;
  lng: number;
}

const LeafletPickerCanvas: React.FC<{
  activePoint: GeoPoint;
  onChangeCoords: (coords: GeoPoint) => void;
}> = ({ activePoint, onChangeCoords }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [activePoint.lat, activePoint.lng],
      zoom: 15,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const marker = L.marker([activePoint.lat, activePoint.lng], {
      draggable: true,
      icon: buildSinglePinIcon('Vị trí sân bóng'),
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      onChangeCoords({
        lat: Number(pos.lat.toFixed(6)),
        lng: Number(pos.lng.toFixed(6)),
      });
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const next = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      marker.setLatLng([next.lat, next.lng]);
      onChangeCoords(next);
    });

    mapRef.current = map;
    markerRef.current = marker;
    const t = setTimeout(() => map.invalidateSize(), 160);

    return () => {
      clearTimeout(t);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !markerRef.current) return;
    markerRef.current.setLatLng([activePoint.lat, activePoint.lng]);
    mapRef.current.panTo([activePoint.lat, activePoint.lng]);
  }, [activePoint.lat, activePoint.lng]);

  return <div ref={containerRef} className="w-full h-full" />;
};

export const PitchLocationPicker: React.FC<PitchLocationPickerProps> = ({
  area,
  address,
  latitude,
  longitude,
  onChangeCoords,
  onChangeAddress,
  onNotify,
}) => {
  const [searching, setSearching] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [results, setResults] = useState<GeocodeSearchItem[]>([]);
  const [googleFailed, setGoogleFailed] = useState(false);

  const useGoogleMaps = Boolean(GOOGLE_MAPS_API_KEY) && !googleFailed;

  const areaCenter = useMemo(() => getAreaCoordinates(area), [area]);
  const activePoint: GeoPoint = useMemo(() => {
    if (
      typeof latitude === 'number' &&
      typeof longitude === 'number' &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude)
    ) {
      return { lat: latitude, lng: longitude };
    }
    return areaCenter;
  }, [latitude, longitude, areaCenter]);

  const handleSearchAddress = async () => {
    const q = (address.trim() || area).trim();
    if (q.length < 2) {
      onNotify?.('Vui lòng nhập tên sân hoặc địa chỉ trước khi tìm.', true);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/maps/search?q=${encodeURIComponent(`${q}`)}`);
      const data = (await res.json()) as { results?: GeocodeSearchItem[] };
      const list = data.results || [];
      setResults(list);
      if (list.length === 0) {
        onNotify?.(
          'Không tìm thấy địa chỉ khớp chính xác. Bạn có thể bấm trực tiếp lên bản đồ để ghim sân.',
          true
        );
      } else {
        const top = list[0];
        onChangeCoords({
          lat: Number(top.lat.toFixed(6)),
          lng: Number(top.lng.toFixed(6)),
        });
      }
    } catch {
      onNotify?.('Không thể tra cứu bản đồ lúc này. Hãy ghim trực tiếp trên bản đồ.', true);
    } finally {
      setSearching(false);
    }
  };

  const handleReverseGeocode = async () => {
    setReversing(true);
    try {
      const res = await fetch(
        `/api/maps/reverse?lat=${activePoint.lat}&lng=${activePoint.lng}`
      );
      const data = (await res.json()) as { displayName?: string | null };
      if (data.displayName) {
        onChangeAddress(data.displayName);
        onNotify?.('Đã cập nhật địa chỉ sân từ ghim bản đồ.');
      } else {
        onNotify?.('Chưa lấy được tên đường tại vị trí này, bạn có thể nhập tay.', true);
      }
    } catch {
      onNotify?.('Không thể lấy địa chỉ tự động lúc này.', true);
    } finally {
      setReversing(false);
    }
  };

  const handleGoogleMapClick = (ev: MapMouseEvent) => {
    const latLng = ev.detail?.latLng;
    if (!latLng) return;
    onChangeCoords({
      lat: Number(latLng.lat.toFixed(6)),
      lng: Number(latLng.lng.toFixed(6)),
    });
  };

  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
      <div className="px-3.5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs">
          <span className="font-bold text-zinc-950">
            {useGoogleMaps ? 'Ghim tọa độ sân trên Google Maps' : 'Ghim tọa độ sân trên bản đồ'}
          </span>
          <span className="text-slate-500 ml-2 tabular-nums">
            ({activePoint.lat.toFixed(5)}, {activePoint.lng.toFixed(5)})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSearchAddress}
            disabled={searching}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {searching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            Tìm địa chỉ trên bản đồ
          </button>
          <button
            type="button"
            onClick={handleReverseGeocode}
            disabled={reversing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-zinc-800 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {reversing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-emerald-700" />
            )}
            Lấy địa chỉ từ ghim
          </button>
        </div>
      </div>

      {results.length > 0 && (
        <div className="bg-white border-b border-slate-200 divide-y divide-slate-100 max-h-36 overflow-y-auto">
          {results.map((item, idx) => (
            <button
              key={`${item.lat}-${item.lng}-${idx}`}
              type="button"
              onClick={() => {
                onChangeCoords({
                  lat: Number(item.lat.toFixed(6)),
                  lng: Number(item.lng.toFixed(6)),
                });
                onChangeAddress(item.displayName);
                setResults([]);
              }}
              className="w-full text-left px-3.5 py-2 text-xs hover:bg-emerald-50 text-slate-700 flex items-start gap-2 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span className="line-clamp-2">{item.displayName}</span>
            </button>
          ))}
        </div>
      )}

      <div className="relative z-0 isolate h-56 w-full bg-slate-200">
        {useGoogleMaps ? (
          <APIProvider
            apiKey={GOOGLE_MAPS_API_KEY}
            libraries={['marker']}
            language={GOOGLE_MAPS_LANGUAGE}
            region={GOOGLE_MAPS_REGION}
          >
            <GoogleApiStatusWatcher onError={() => setGoogleFailed(true)} />
            <GoogleMap
              mapId={GOOGLE_MAPS_MAP_ID}
              defaultCenter={activePoint}
              defaultZoom={15}
              gestureHandling="greedy"
              onClick={handleGoogleMapClick}
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              <GoogleMapPanController point={activePoint} />
              <AdvancedMarker
                position={activePoint}
                draggable
                title="Kéo thả để đặt vị trí sân bóng"
                onDragEnd={(ev) => {
                  const pos = ev.latLng;
                  if (!pos) return;
                  const lat = typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
                  const lng = typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
                  if (Number.isFinite(lat) && Number.isFinite(lng)) {
                    onChangeCoords({
                      lat: Number(lat.toFixed(6)),
                      lng: Number(lng.toFixed(6)),
                    });
                  }
                }}
              >
                <div className="flex flex-col items-center cursor-grab">
                  <div className="bg-emerald-700 text-white px-2.5 py-1 rounded-lg border-2 border-white shadow-md text-[11px] font-bold whitespace-nowrap">
                    Vị trí sân bóng
                  </div>
                  <div className="w-2.5 h-2.5 bg-emerald-700 border-r-2 border-b-2 border-white rotate-45 -mt-1.5" />
                </div>
              </AdvancedMarker>
            </GoogleMap>
          </APIProvider>
        ) : (
          <LeafletPickerCanvas activePoint={activePoint} onChangeCoords={onChangeCoords} />
        )}
      </div>

      <div className="px-3.5 py-2 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>Chạm lên bản đồ hoặc kéo ghim màu xanh để đặt đúng cổng sân bóng.</span>
        <button
          type="button"
          onClick={() => onChangeCoords(areaCenter)}
          className="font-semibold text-emerald-700 hover:underline cursor-pointer"
        >
          Đưa ghim về tâm {area}
        </button>
      </div>
    </div>
  );
};
