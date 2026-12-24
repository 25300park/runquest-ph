import type { LatLngTuple } from '../types/area';

export interface MapMatchingOptions {
  provider?: 'osrm' | 'google_roads' | 'mapbox' | 'mock';
  interpolate?: boolean;
}

export interface MapMatchingResult {
  matchedPoints: LatLngTuple[];
  originalCount: number;
  matchedCount: number;
  confidence?: number;
  usedRoadNetwork?: boolean;
}

function deduplicateCoords(coords: LatLngTuple[]): LatLngTuple[] {
  if (coords.length < 2) return coords;
  const deduplicated: LatLngTuple[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = deduplicated[deduplicated.length - 1];
    const curr = coords[i];
    if (Math.abs(prev[0] - curr[0]) > 0.00001 || Math.abs(prev[1] - curr[1]) > 0.00001) {
      deduplicated.push(curr);
    }
  }
  return deduplicated;
}

function sampleWaypoints(points: LatLngTuple[], maxPoints = 50): LatLngTuple[] {
  if (points.length <= maxPoints) return points;
  const sampled: LatLngTuple[] = [points[0]];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    sampled.push(points[Math.round(i * step)]);
  }
  sampled.push(points[points.length - 1]);
  return sampled;
}

/**
 * 경유지(Waypoint) 배열을 OpenStreetMap OSRM Foot Route API를 통해
 * 건물을 가로지르지 않고 실제 보도/도로망을 따라가는 경로로 변환합니다.
 */
export async function routeAlongStreets(waypoints: LatLngTuple[]): Promise<MapMatchingResult> {
  if (waypoints.length < 2) {
    return {
      matchedPoints: waypoints,
      originalCount: waypoints.length,
      matchedCount: waypoints.length,
      confidence: 1.0,
      usedRoadNetwork: false
    };
  }

  const queryPoints = sampleWaypoints(waypoints, 25);
  try {
    const coordinatesQuery = queryPoints
      .map(([lat, lng]) => `${lng.toFixed(6)},${lat.toFixed(6)}`)
      .join(';');

    const response = await fetch(
      `https://router.project-osrm.org/route/v1/foot/${coordinatesQuery}?geometries=geojson&overview=full&steps=false`,
      { signal: AbortSignal.timeout(7000) }
    );

    if (response.ok) {
      const data = await response.json();
      const coords = data?.routes?.[0]?.geometry?.coordinates;
      if (data.code === 'Ok' && Array.isArray(coords) && coords.length >= 2) {
        const mapped = deduplicateCoords(coords.map(([lng, lat]: [number, number]) => [lat, lng]));
        if (mapped.length >= 2) {
          return {
            matchedPoints: mapped,
            originalCount: waypoints.length,
            matchedCount: mapped.length,
            confidence: 0.96,
            usedRoadNetwork: true
          };
        }
      }
    }
  } catch (error) {
    console.warn('⚠️ [MapMatching] OSRM Route API 호출 실패:', error);
  }

  return {
    matchedPoints: waypoints,
    originalCount: waypoints.length,
    matchedCount: waypoints.length,
    confidence: 0.5,
    usedRoadNetwork: false
  };
}

/**
 * GPS 좌표 배열을 OpenStreetMap OSRM Match/Route API를 통해
 * 실제 도로망(Road Network)에 정밀 스냅(Snap to Road)하여 보정된 좌표 배열을 반환합니다.
 */
export async function snapToRoad(
  points: LatLngTuple[],
  _options: MapMatchingOptions = { provider: 'osrm', interpolate: true }
): Promise<MapMatchingResult> {
  if (points.length < 2) {
    return {
      matchedPoints: points,
      originalCount: points.length,
      matchedCount: points.length,
      confidence: 1.0
    };
  }

  // OSRM GET 요청 URL 길이 및 좌표 수 제한 (공용 OSRM은 100개 제한)
  const queryPoints = sampleWaypoints(points, 55);

  try {
    // 1. OSRM API 형식에 맞게 lng,lat;lng,lat 문자열 생성 (OSRM은 경도,위도 순서)
    const coordinatesQuery = queryPoints
      .map(([lat, lng]) => `${lng.toFixed(6)},${lat.toFixed(6)}`)
      .join(';');
    const radiusesQuery = queryPoints.map(() => '25').join(';');

    // 2. OpenStreetMap OSRM 매칭 API 호출 (25m 허용 반경 + tidy로 어반 캐니언 난반사 도로 스냅)
    const response = await fetch(
      `https://router.project-osrm.org/match/v1/foot/${coordinatesQuery}?geometries=geojson&overview=full&steps=false&gaps=ignore&tidy=true&radiuses=${radiusesQuery}`,
      { signal: AbortSignal.timeout(7000) }
    );

    if (!response.ok) {
      throw new Error(`OSRM Match API Error: ${response.status}`);
    }

    const data = await response.json();

    if (data.code === 'Ok' && data.matchings && data.matchings.length > 0) {
      // 매칭된 모든 geometry ([lng, lat] 배열) 추출 후 [lat, lng]로 변환
      const matchedPoints: LatLngTuple[] = [];
      for (const matching of data.matchings) {
        if (matching.geometry && matching.geometry.coordinates) {
          for (const [lng, lat] of matching.geometry.coordinates) {
            matchedPoints.push([lat, lng]);
          }
        }
      }

      const deduplicated = deduplicateCoords(matchedPoints);
      if (deduplicated.length >= 2) {
        return {
          matchedPoints: deduplicated,
          originalCount: points.length,
          matchedCount: deduplicated.length,
          confidence: data.matchings[0].confidence ?? 0.95,
          usedRoadNetwork: true
        };
      }
    }
  } catch (error) {
    console.warn('⚠️ [MapMatching] OSRM Match 실패, Route API로 전환 시도:', error);
  }

  // 3. 성긴 경유지(계획 코스 등)에서 Match 실패 시, 실제 보도/도로망 Route API로 건물 우회 경로 생성
  const routeFallback = await routeAlongStreets(queryPoints);
  if (routeFallback.usedRoadNetwork) {
    return routeFallback;
  }

  // 4. 오프라인 Fallback: 이동평균 기반 지터링 스무딩(Smoothing) 적용
  const smoothedPoints: LatLngTuple[] = [];
  for (let i = 0; i < points.length; i++) {
    if (i === 0 || i === points.length - 1) {
      smoothedPoints.push(points[i]);
    } else {
      const prev = points[i - 1];
      const curr = points[i];
      const next = points[i + 1];
      smoothedPoints.push([
        (prev[0] + curr[0] * 2 + next[0]) / 4,
        (prev[1] + curr[1] * 2 + next[1]) / 4
      ]);
    }
  }

  return {
    matchedPoints: smoothedPoints,
    originalCount: points.length,
    matchedCount: smoothedPoints.length,
    confidence: 0.75,
    usedRoadNetwork: false
  };
}
