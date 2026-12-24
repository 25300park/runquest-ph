import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import type { ActivityState, CompletedActivitySummary } from '../types/activity';
import type { LatLngTuple } from '../types/area';
import type { Course, CourseCheckpoint } from '../types/course';
import { calculateActivityReward, getGameProgress } from '../utils/gameProgress';
import { calculateRouteProgress } from '../utils/route';
import {
  completeGpsSession,
  isBrowserGpsAvailable,
  startGpsSession,
  watchBrowserGpsSession
} from '../features/gps/gpsSyncService';
import {
  generateNearbyRunners,
  checkHighFiveProximity,
  type LiveNearbyRunner
} from '../services/liveEncounterService';
import { recordExplorationDistance, saveExploredBreadcrumbs } from '../utils/fogOfWar';
import { voiceCompanion, type VoiceMessage } from '../services/voiceCompanionService';
import { GpsKalmanFilter, snapPointToRoute, isGpsOutlier } from '../utils/gpsSmoothing';
import { routeAlongStreets, snapToRoad } from '../services/mapMatchingService';
import { saveActivityRecord } from '../services/activityHistoryService';
import {
  startSilentAudioKeepAlive,
  stopSilentAudioKeepAlive,
  requestScreenWakeLock,
  releaseScreenWakeLock,
  updateMediaSession,
  clearMediaSession
} from '../utils/backgroundKeepAlive';
import { loadCustomCharacterVideoUrl } from '../utils/customMediaStorage';
import { INITIAL_CREW_MATES } from '../services/crewPlazaService';
import {
  getExplorerOutfitTier,
  getModularGearState,
  saveModularGearState,
} from '../services/aiCharacterService';
import {
  playCheerSfx,
  playHighFiveSfx,
  playLootBoxOpenSfx,
  playTapSfx,
} from '../utils/gameAudio';
import { calculateLevelFromXp } from '../utils/xp';

type RunNavigationState = {
  course: Course;
  baseCourse?: Course;
  loopCount?: number;
  totalDistance?: number;
};

function isRunNavigationState(state: unknown): state is RunNavigationState {
  return Boolean(state && typeof state === 'object' && 'course' in state);
}

function createLoopedRoute(routeCoordinates: LatLngTuple[], loopCount: number) {
  return Array.from({ length: loopCount }).flatMap((_, loopIndex) =>
    loopIndex === 0 ? routeCoordinates : routeCoordinates.slice(1)
  );
}

function createLoopedCourse(baseCourse: Course, loopCount: number): Course {
  const routeCoordinates = createLoopedRoute(baseCourse.routeCoordinates, loopCount);
  const distanceKm = Number((baseCourse.distanceKm * loopCount).toFixed(2));

  return {
    ...baseCourse,
    distanceKm,
    estimatedTimeMin: Math.max(5, Math.round(distanceKm * 9)),
    xpReward: Math.round(distanceKm * 100),
    explorationReward: Math.max(3, Math.round(distanceKm * 5)),
    startPoint: routeCoordinates[0] ?? baseCourse.startPoint,
    finishPoint: routeCoordinates[routeCoordinates.length - 1] ?? baseCourse.finishPoint,
    routeCoordinates,
    checkpoints: Array.from({ length: loopCount }).flatMap((_, loopIndex) =>
      baseCourse.checkpoints.map((checkpoint, checkpointIndex) => ({
        ...checkpoint,
        id: `${checkpoint.id}-run-loop-${loopIndex + 1}`,
        name: `${checkpoint.name} / Loop ${loopIndex + 1}`,
        type:
          loopIndex === 0 && checkpoint.type === 'START'
            ? 'START'
            : loopIndex === loopCount - 1 && checkpoint.type === 'FINISH'
              ? 'FINISH'
              : 'CHECKPOINT',
        distanceFromStartKm:
          baseCourse.checkpoints.length > 1
            ? Number(
                (
                  (distanceKm / (baseCourse.checkpoints.length * loopCount - 1)) *
                  (loopIndex * baseCourse.checkpoints.length + checkpointIndex)
                ).toFixed(2)
              )
            : 0
      }))
    )
  };
}

function formatElapsedTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

function formatPace(distanceKm: number, elapsedSeconds: number) {
  if (distanceKm <= 0 || elapsedSeconds <= 0) {
    return '--:--';
  }
  const paceSeconds = Math.round(elapsedSeconds / distanceKm);
  const minutes = Math.floor(paceSeconds / 60);
  const seconds = paceSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const checkpointColors: Record<CourseCheckpoint['type'], string> = {
  START: '#22c55e',
  CHECKPOINT: '#facc15',
  REST: '#38bdf8',
  VIEW: '#a78bfa',
  VIEW_SPOT: '#a78bfa',
  WATER: '#0ea5e9',
  TOILET: '#94a3b8',
  CAFE: '#fb923c',
  CAUTION: '#fb7185',
  FINISH: '#f97316'
};

const userGpsIcon = L.divIcon({
  className: '',
  html: `
    <div class="relative flex items-center justify-center">
      <div class="absolute w-8 h-8 rounded-full bg-emerald-400/40 animate-ping"></div>
      <div class="relative w-6 h-6 rounded-full border-2 border-white bg-gradient-to-tr from-emerald-500 to-teal-300 shadow-[0_0_16px_rgba(16,185,129,0.9)] flex items-center justify-center">
        <div class="w-2 h-2 rounded-full bg-white"></div>
      </div>
    </div>
  `,
  iconSize: [32, 32],
  iconAnchor: [16, 16]
});

// 지도 중심을 사용자 위치에 맞추는 헬퍼 컴포넌트
function MapRecenter({
  position,
  isTracking,
  viewMode
}: {
  position: LatLngTuple;
  isTracking: boolean;
  viewMode: 'rpg-video' | 'full-map';
}) {
  const map = useMap();
  useEffect(() => {
    if (isTracking) {
      map.panTo(position, { animate: true, duration: 1 });
    }
  }, [position, isTracking, map]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [viewMode, map]);

  return null;
}

export default function ActivityTrackingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationState = location.state;
  const initialCourse = isRunNavigationState(navigationState)
    ? navigationState.course
    : (navigationState as Course | null);
  const baseCourse = isRunNavigationState(navigationState)
    ? (navigationState.baseCourse ?? navigationState.course)
    : initialCourse;
  
  const [loopCount, setLoopCount] = useState(
    isRunNavigationState(navigationState) ? (navigationState.loopCount ?? 1) : 1
  );
  
  const course = useMemo(
    () => (baseCourse ? createLoopedCourse(baseCourse, loopCount) : null),
    [baseCourse, loopCount]
  );

  const [activityState, setActivityState] = useState<ActivityState>('idle');
  const [gpsSessionId, setGpsSessionId] = useState<string | null>(null);
  const [distanceKm, setDistanceKm] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [currentPosition, setCurrentPosition] = useState<LatLngTuple>(
    course?.startPoint ?? [14.5503, 121.0507]
  );
  // 1분 단위로 수집된 GPS 궤적 좌표 리스트 (Step 2 & 3 연동)
  const [trackedPath, setTrackedPath] = useState<LatLngTuple[]>([]);
  const [gpsStatus, setGpsStatus] = useState('GPS ready');
  const isStartingRef = useRef(false);

  // 🛰️ 칼만 필터 및 실시간 도로 스냅 보정 Ref
  const kalmanFilterRef = useRef(new GpsKalmanFilter(3.2));
  const lastRecordedPointRef = useRef<{ coord: LatLngTuple; timeMs: number } | null>(null);
  const rawTrailRef = useRef<LatLngTuple[]>([]);
  const lastLiveSnapRef = useRef<{ count: number; timeMs: number; inFlight: boolean }>({
    count: 0,
    timeMs: 0,
    inFlight: false
  });

  // Phase 4: 주변 라이브 러너 및 High-Five 이벤트
  const [nearbyRunners, setNearbyRunners] = useState<LiveNearbyRunner[]>([]);
  const [highFiveEvent, setHighFiveEvent] = useState<{ runner: LiveNearbyRunner; timestamp: number } | null>(null);

  // Phase 10: 보이스 컴패니언 자막 및 마일스톤 관리
  const [voiceCaption, setVoiceCaption] = useState<VoiceMessage | null>(null);
  const lastSpokenKmRef = useRef(0);

  // RPG 시네마틱 비디오 + 원형 미니맵 모드 + 집중 지도 HUD
  const [viewMode, setViewMode] = useState<'rpg-video' | 'full-map'>('rpg-video');
  const [cleanMapHud, setCleanMapHud] = useState(true);
  const [customVideoUrl, setCustomVideoUrl] = useState<string | null>(null);
  const [crewPingMessage, setCrewPingMessage] = useState<string | null>(null);
  const [runEncounter, setRunEncounter] = useState<{
    icon: string;
    title: string;
    rewardText: string;
  } | null>(null);
  const lastEncounterBucketRef = useRef(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const runProgressSnapshot = useMemo(() => getGameProgress(), []);
  const myLevel = calculateLevelFromXp(runProgressSnapshot.totalXp);
  const mySavedAvatar =
    typeof window !== 'undefined' ? window.localStorage.getItem('runquest-selected-avatar') : null;
  const myPortraitUrl =
    mySavedAvatar &&
    (mySavedAvatar.startsWith('data:image/') || mySavedAvatar.startsWith('/images/explorer-tiers/'))
      ? mySavedAvatar
      : getExplorerOutfitTier(myLevel).fallbackImage;

  useEffect(() => {
    void loadCustomCharacterVideoUrl().then((url) => {
      if (url) setCustomVideoUrl(url);
    });
  }, []);

  // 실시간 페이스 연동 영상 재생 속도(playbackRate) 및 일시정지 절전 제어
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (viewMode === 'full-map' || activityState === 'paused') {
      video.pause();
      return;
    }

    if (activityState === 'idle') {
      video.playbackRate = 0.85;
      void video.play().catch(() => undefined);
      return;
    }

    const paceSecPerKm = distanceKm > 0.02 && elapsedSeconds > 0 ? elapsedSeconds / distanceKm : 360;
    const targetRate = paceSecPerKm < 300 ? 1.35 : paceSecPerKm > 480 ? 0.8 : 1.0;
    video.playbackRate = targetRate;
    void video.play().catch(() => undefined);
  }, [activityState, distanceKm, elapsedSeconds, viewMode]);

  useEffect(() => {
    voiceCompanion.onMessage((msg) => {
      setVoiceCaption(msg);
    });
  }, []);

  // 500m / 1km 실시간 RPG 인카운터 (보물상자 골드 & 페이스 부스트)
  useEffect(() => {
    if (activityState !== 'running' || distanceKm < 0.5) return;
    const bucket = Math.floor(distanceKm * 2); // 0.5km 단위
    if (bucket <= lastEncounterBucketRef.current) return;

    lastEncounterBucketRef.current = bucket;
    const isKmMilestone = bucket % 2 === 0;

    if (isKmMilestone) {
      playCheerSfx();
      setRunEncounter({
        icon: '⚡',
        title: `${(bucket * 0.5).toFixed(1)} km 페이스 부스트!`,
        rewardText: '+50 보너스 XP 적립',
      });
    } else {
      playLootBoxOpenSfx();
      const gearState = getModularGearState(myLevel);
      saveModularGearState({
        ...gearState,
        goldBalance: gearState.goldBalance + 30,
      });
      setRunEncounter({
        icon: '🎁',
        title: `${(bucket * 0.5).toFixed(1)} km 보물상자 발견!`,
        rewardText: '+30 Gold 즉시 획득',
      });
    }

    const timer = window.setTimeout(() => setRunEncounter(null), 4000);
    return () => window.clearTimeout(timer);
  }, [activityState, distanceKm, myLevel]);

  // 1km 돌파 시 캐릭터 보이스 출력
  useEffect(() => {
    if (activityState !== 'running' || distanceKm < 1) return;
    const currentKmFloor = Math.floor(distanceKm);
    if (currentKmFloor > lastSpokenKmRef.current) {
      lastSpokenKmRef.current = currentKmFloor;
      const paceFormatted = elapsedSeconds > 0 && distanceKm > 0
        ? `${Math.floor((elapsedSeconds / distanceKm) / 60)}:${Math.floor((elapsedSeconds / distanceKm) % 60).toString().padStart(2, '0')}/km`
        : '5:12/km';
      voiceCompanion.speakDistanceMilestone(currentKmFloor, paceFormatted);
    }
  }, [activityState, distanceKm, elapsedSeconds]);

  useEffect(() => {
    if (activityState === 'running') {
      const runners = generateNearbyRunners(currentPosition);
      setNearbyRunners(runners);

      // 근접 시 하이파이브 체크
      const closeRunner = checkHighFiveProximity(currentPosition, runners);
      if (closeRunner && (!highFiveEvent || Date.now() - highFiveEvent.timestamp > 15000)) {
        setHighFiveEvent({ runner: closeRunner, timestamp: Date.now() });
        voiceCompanion.speakHighFiveEncounter(closeRunner.name);
        // 햅틱 진동 피드백
        try {
          if ('vibrate' in navigator) {
            navigator.vibrate([100, 50, 100]);
          }
        } catch {
          // ignore
        }
        setTimeout(() => setHighFiveEvent(null), 4000);
      }
    }
  }, [currentPosition, activityState]);

  // 캐릭터 기본 스탯
  const progressSnapshot = getGameProgress();
  const rewardPreview = course
    ? calculateActivityReward(course, distanceKm, progressSnapshot.completedActivities)
    : { baseXp: 0, difficultyBonusXp: 0, consistencyBonusXp: 0, totalXp: 0 };
  const xpEarned = rewardPreview.totalXp;

  // 코스 계획선이 건물을 가로지르지 않도록 OSRM 보행자/러닝 도로망에 자동 맞춤
  const [enrichedRouteCoordinates, setEnrichedRouteCoordinates] = useState<LatLngTuple[]>([]);
  const activeRouteCoordinatesRef = useRef<LatLngTuple[]>([]);
  const isCourseRoadMatchedRef = useRef(false);

  useEffect(() => {
    if (!course || course.routeCoordinates.length < 2) {
      setEnrichedRouteCoordinates([]);
      isCourseRoadMatchedRef.current = false;
      return;
    }

    setEnrichedRouteCoordinates(course.routeCoordinates);
    isCourseRoadMatchedRef.current = false;

    let isMounted = true;
    void routeAlongStreets(course.routeCoordinates).then((res) => {
      if (isMounted && res.matchedPoints && res.matchedPoints.length >= 2) {
        setEnrichedRouteCoordinates(res.matchedPoints);
        isCourseRoadMatchedRef.current = Boolean(res.usedRoadNetwork);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [course]);

  const activeRouteCoordinates = useMemo(() => {
    const resolved =
      enrichedRouteCoordinates.length >= 2
        ? enrichedRouteCoordinates
        : course?.routeCoordinates ?? [];
    activeRouteCoordinatesRef.current = resolved;
    return resolved;
  }, [course, enrichedRouteCoordinates]);

  const routeMatch = calculateRouteProgress(currentPosition, activeRouteCoordinates);
  const distanceProgress = course ? Math.min(distanceKm / course.distanceKm, 1) : 0;
  const routeProgress = Math.max(routeMatch.progressPercent / 100, distanceProgress);
  const nextCheckpoint = useMemo(
    () =>
      course?.checkpoints.find((checkpoint) => checkpoint.distanceFromStartKm > distanceKm) ??
      course?.checkpoints[course.checkpoints.length - 1],
    [course, distanceKm]
  );

  useEffect(() => {
    if (!course) {
      navigate('/map', { replace: true });
    }
  }, [course, navigate]);

  const startTimeMsRef = useRef<number>(0);
  const pausedDurationMsRef = useRef<number>(0);
  const pauseStartMsRef = useRef<number>(0);

  useEffect(() => {
    if (course && activityState === 'idle') {
      setCurrentPosition(course.startPoint);
      setDistanceKm(0);
      setGpsSessionId(null);
      setTrackedPath([course.startPoint]);
      startTimeMsRef.current = 0;
      pausedDurationMsRef.current = 0;
      pauseStartMsRef.current = 0;
    }
  }, [activityState, course]);

  // Screen Wake Lock & 백그라운드 오디오 킵얼라이브
  useEffect(() => {
    if (activityState === 'running') {
      void requestScreenWakeLock();
      startSilentAudioKeepAlive();
    } else {
      void releaseScreenWakeLock();
      stopSilentAudioKeepAlive();
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && activityState === 'running') {
        void requestScreenWakeLock();
        startSilentAudioKeepAlive();
        if (startTimeMsRef.current > 0) {
          const actualElapsed = Math.max(
            0,
            Math.floor((Date.now() - startTimeMsRef.current - pausedDurationMsRef.current) / 1000)
          );
          setElapsedSeconds(actualElapsed);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activityState]);

  // 절대 시간 기반 타이머 (화면 꺼짐 시에도 백그라운드 시간 100% 복구)
  useEffect(() => {
    if (activityState !== 'running') {
      return undefined;
    }

    if (startTimeMsRef.current === 0) {
      startTimeMsRef.current = Date.now();
    }

    const timer = window.setInterval(() => {
      const now = Date.now();
      const actualElapsed = Math.max(
        0,
        Math.floor((now - startTimeMsRef.current - pausedDurationMsRef.current) / 1000)
      );
      setElapsedSeconds(actualElapsed);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [activityState]);

  // 잠금화면 & 알림바 MediaSession 실시간 연동
  useEffect(() => {
    if (activityState === 'running') {
      const paceFormatted =
        elapsedSeconds > 0 && distanceKm > 0
          ? `${Math.floor((elapsedSeconds / distanceKm) / 60)}'${Math.floor((elapsedSeconds / distanceKm) % 60).toString().padStart(2, '0')}"`
          : "--'--\"";
      const m = Math.floor(elapsedSeconds / 60);
      const s = elapsedSeconds % 60;
      updateMediaSession(distanceKm, `${m}:${s.toString().padStart(2, '0')}`, paceFormatted);
    }
  }, [activityState, distanceKm, elapsedSeconds]);

  // 하이브리드 GPS 추적 (4m 거리 / 3초 보완 / 실시간 OSRM 도로망 스냅)
  useEffect(() => {
    if (!course || activityState !== 'running' || !gpsSessionId) {
      return undefined;
    }

    setGpsStatus('Searching GPS signals...');
    return watchBrowserGpsSession({
      sessionId: gpsSessionId,
      minDistanceMeters: 4, // 4m 이상 이동 시 (코너링 건물 가로지름 방지)
      fallbackTimeIntervalMs: 3_000, // 3초 경과 보완
      onRawPoint: (rawPoint) => {
        const accuracy = rawPoint.accuracy ?? 5;
        const nowMs = Date.now();
        const rawCoord: LatLngTuple = [rawPoint.lat, rawPoint.lng];

        // 1. 이상치 및 순간 텔레포트/정지 시 떨림 필터
        if (lastRecordedPointRef.current) {
          const timeDiffSec = (nowMs - lastRecordedPointRef.current.timeMs) / 1000;
          if (isGpsOutlier(rawCoord, lastRecordedPointRef.current.coord, timeDiffSec, accuracy)) {
            return;
          }
        }

        // 2. 칼만 필터 스무딩 적용
        const filteredCoord = kalmanFilterRef.current.filter(rawPoint.lat, rawPoint.lng, accuracy, nowMs);

        // 3. 도로망 기반 계획 코스가 있을 때만 보도 폭(16m) 이내로 미세 보정 (45m 건물 강제 끌어당김 방지)
        let finalCoord = filteredCoord;
        if (isCourseRoadMatchedRef.current && activeRouteCoordinatesRef.current.length >= 2) {
          const snapResult = snapPointToRoute(filteredCoord, activeRouteCoordinatesRef.current, 16);
          finalCoord = snapResult.snappedPosition;
        }

        lastRecordedPointRef.current = { coord: finalCoord, timeMs: nowMs };
        setCurrentPosition(finalCoord);

        const prevRaw = rawTrailRef.current;
        const lastRaw = prevRaw[prevRaw.length - 1];
        const movedMeters = lastRaw
          ? Math.sqrt(
              Math.pow((finalCoord[0] - lastRaw[0]) * 111000, 2) +
                Math.pow((finalCoord[1] - lastRaw[1]) * 111000, 2)
            )
          : Infinity;

        if (movedMeters >= 3.0) {
          const nextRaw = [...prevRaw, finalCoord];
          rawTrailRef.current = nextRaw;

          setTrackedPath((prev) => {
            if (prev.length === 0) return [finalCoord];
            const last = prev[prev.length - 1];
            const distMeters = Math.sqrt(
              Math.pow((finalCoord[0] - last[0]) * 111000, 2) +
                Math.pow((finalCoord[1] - last[1]) * 111000, 2)
            );
            return distMeters >= 2.5 ? [...prev, finalCoord] : prev;
          });

          // 4. 실시간 OSRM 도로망 매칭: 4개 이상 누적 & 10초마다 실제 보도/도로 위로 궤적 정렬
          const shouldLiveSnap =
            !lastLiveSnapRef.current.inFlight &&
            nextRaw.length >= 4 &&
            (nextRaw.length - lastLiveSnapRef.current.count >= 4 ||
              nowMs - lastLiveSnapRef.current.timeMs >= 10_000);

          if (shouldLiveSnap) {
            lastLiveSnapRef.current = {
              count: nextRaw.length,
              timeMs: nowMs,
              inFlight: true
            };
            const snapshot = [...nextRaw];
            void snapToRoad(snapshot)
              .then((res) => {
                if (res.usedRoadNetwork && res.matchedPoints.length >= 2) {
                  setTrackedPath(res.matchedPoints);
                  setCurrentPosition(res.matchedPoints[res.matchedPoints.length - 1]);
                }
              })
              .finally(() => {
                lastLiveSnapRef.current.inFlight = false;
              });
          }
        }
      },
      onPoint: (point, session) => {
        // 누적 거리 및 페이스 갱신
        setDistanceKm(session.total_distance);
        setGpsStatus(`GPS Active +/-${Math.round(point.accuracy ?? 0)}m (High Accuracy)`);
      },
      onError: (error) => {
        const message = error instanceof Error ? error.message : 'GPS tracking failed.';
        setGpsStatus(message);
        setActivityState('paused');
      }
    });
  }, [activityState, course, gpsSessionId]);

  useEffect(() => {
    if (course && distanceKm >= course.distanceKm && activityState === 'running') {
      void completeActivity();
    }
  });

  async function startActivity() {
    if (isStartingRef.current) {
      return;
    }

    isStartingRef.current = true;
    rawTrailRef.current = [];
    lastRecordedPointRef.current = null;
    lastLiveSnapRef.current = { count: 0, timeMs: 0, inFlight: false };
    kalmanFilterRef.current.reset();
    setGpsStatus('🛰️ GPS 위성 연결 및 위치 탐색 중...');
    startTimeMsRef.current = Date.now();
    pausedDurationMsRef.current = 0;
    pauseStartMsRef.current = 0;
    void requestScreenWakeLock();
    startSilentAudioKeepAlive();
    // 즉각 러닝 상태로 전환하여 화면 오버레이를 걷고 러닝 HUD를 표시
    setActivityState('running');

    // 1. 브라우저 GPS 즉각 첫 위치 획득
    if (isBrowserGpsAvailable()) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const userCoord: LatLngTuple = [pos.coords.latitude, pos.coords.longitude];
          setCurrentPosition(userCoord);
          setTrackedPath((prev) => (prev.length <= 1 ? [userCoord] : prev));
          setGpsStatus(`GPS Active +/-${Math.round(pos.coords.accuracy)}m`);
        },
        (err) => {
          console.warn('GPS initial lock notice:', err.message);
          setGpsStatus('GPS 연결 대기 중 (실외에서 신호가 더 잘 잡힙니다)');
        },
        { enableHighAccuracy: true, timeout: 5000 }
      );
    }

    // 2. 세션 초기화 (Supabase + Local Fallback)
    try {
      const session = await startGpsSession({ provider: 'browser_geolocation' });
      setGpsSessionId(session.id);
    } catch (error) {
      console.warn('Using local GPS session:', error);
      setGpsSessionId(`local-session-${Date.now()}`);
    } finally {
      isStartingRef.current = false;
    }
  }

  function pauseActivity() {
    pauseStartMsRef.current = Date.now();
    stopSilentAudioKeepAlive();
    clearMediaSession();
    setActivityState('paused');
  }

  function resumeActivity() {
    if (pauseStartMsRef.current > 0) {
      pausedDurationMsRef.current += Date.now() - pauseStartMsRef.current;
      pauseStartMsRef.current = 0;
    }
    void requestScreenWakeLock();
    startSilentAudioKeepAlive();
    setActivityState('running');
  }

  async function completeActivity() {
    if (!course) {
      navigate('/map', { replace: true });
      return;
    }

    if (gpsSessionId) {
      await completeGpsSession(gpsSessionId);
    }

    void releaseScreenWakeLock();
    stopSilentAudioKeepAlive();
    clearMediaSession();
    startTimeMsRef.current = 0;
    pausedDurationMsRef.current = 0;
    pauseStartMsRef.current = 0;

    // 🏁 퀘스트 완료 시 전체 수집 궤적을 도로망에 자동 정밀 오버랩 (Snap to Road)
    let finalTrackedPath = trackedPath;
    if (trackedPath.length >= 2) {
      setGpsStatus('🛣️ 도로망에 러닝 궤적을 정밀 매칭하는 중...');
      try {
        const matchResult = await snapToRoad(trackedPath);
        if (matchResult.matchedPoints && matchResult.matchedPoints.length >= 2) {
          finalTrackedPath = matchResult.matchedPoints;
          setTrackedPath(finalTrackedPath);
        }
      } catch (err) {
        console.warn('Map matching on quest completion fallback:', err);
      }
    }

    // Phase 3: 탐험도 및 전장의 안개 궤적 영구 저장
    if (distanceKm > 0) {
      recordExplorationDistance(course.areaId, distanceKm);
    }
    if (finalTrackedPath.length > 0) {
      saveExploredBreadcrumbs(finalTrackedPath);
    }

    const paceFormatted =
      elapsedSeconds > 0 && distanceKm > 0
        ? `${Math.floor((elapsedSeconds / distanceKm) / 60)}'${Math.floor((elapsedSeconds / distanceKm) % 60).toString().padStart(2, '0')}"`
        : "--'--\"";

    const summary: CompletedActivitySummary = {
      activityId: `activity-${course.id}-${Date.now()}`,
      courseId: course.id,
      courseName: course.name,
      areaName: course.areaName,
      difficulty: course.difficulty,
      loopCount,
      gpsSessionId: gpsSessionId ?? undefined,
      distanceKm,
      durationSeconds: elapsedSeconds
    };

    // 🏁 활동 보관소(Activity History)에 영구 저장
    saveActivityRecord({
      id: summary.activityId,
      createdAt: new Date().toISOString(),
      activityType: 'quest_run',
      title: course.name,
      areaName: course.areaName,
      distanceKm: summary.distanceKm,
      durationSeconds: elapsedSeconds,
      paceFormatted,
      calories: Math.max(10, Math.round(distanceKm * 65)),
      xpEarned: course.xpReward ?? Math.round(distanceKm * 100),
      routePoints: finalTrackedPath
    });

    setActivityState('completed');
    navigate(`/completed/${course.id}`, { state: summary });
  }

  if (!course) {
    return null;
  }

  const isTracking = activityState === 'running';

  return (
    <div className="fixed inset-0 w-screen h-screen overflow-hidden bg-slate-950 font-sans select-none">
      {/* 0. RPG 시네마틱 달리는 영상 배경 (rpg-video 모드일 때 화면 전체 재생) */}
      {viewMode === 'rpg-video' && (
        <div className="absolute inset-0 z-0 overflow-hidden bg-slate-950">
          <video
            ref={videoRef}
            key={customVideoUrl || 'default-rpg-runner-video'}
            src={customVideoUrl || '/images/avatars/8.mp4'}
            autoPlay
            loop
            muted
            playsInline
            className="w-full h-full object-cover object-center"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-slate-950/60 via-transparent to-slate-950/85" />
        </div>
      )}

      {/* 1. 탐험 지도: rpg-video 모드에서는 우측 상단 원형 미니맵, full-map 모드에서는 전체 화면 */}
      <div
        onClick={() => {
          if (viewMode === 'rpg-video') {
            playTapSfx();
            setViewMode('full-map');
          }
        }}
        className={
          viewMode === 'rpg-video'
            ? 'absolute top-4 right-4 z-30 w-28 h-28 sm:w-32 sm:h-32 rounded-full border-2 border-amber-300/80 shadow-[0_0_24px_rgba(0,0,0,0.7)] overflow-hidden cursor-pointer ring-4 ring-slate-950/40'
            : 'absolute inset-0 z-0'
        }
        title={viewMode === 'rpg-video' ? '터치하여 전체 지도 보기' : undefined}
      >
        <MapContainer
          center={currentPosition}
          zoom={viewMode === 'rpg-video' ? 15 : 16}
          scrollWheelZoom={false}
          zoomControl={false}
          className="w-full h-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapRecenter position={currentPosition} isTracking={isTracking} viewMode={viewMode} />
          
          {/* 전체 계획 코스 가이드선 (반투명 슬레이트, 도로망 정밀 정렬) */}
          <Polyline 
            positions={activeRouteCoordinates.length > 0 ? activeRouteCoordinates : course.routeCoordinates} 
            pathOptions={{ color: '#64748b', weight: 6, opacity: 0.45, dashArray: '8, 8' }} 
          />

          {/* Step 3: 실시간 1분 단위 GPS 수집 궤적 Polyline (네온 황금빛 라인) */}
          <Polyline 
            positions={trackedPath} 
            pathOptions={{ color: '#facc15', weight: 7, opacity: 0.95 }} 
          />

          {/* 체크포인트 마커들 */}
          {course.checkpoints.map((cp) => (
            <CircleMarker
              key={cp.id}
              center={cp.position}
              radius={cp.type === 'START' || cp.type === 'FINISH' ? 9 : 6}
              pathOptions={{
                color: '#0f172a',
                fillColor: checkpointColors[cp.type] ?? '#facc15',
                fillOpacity: 1,
                weight: 2
              }}
            />
          ))}

          {/* 유저 실시간 GPS 위치 마커 */}
          <Marker position={currentPosition} icon={userGpsIcon} />

          {/* Phase 4: 주변 라이브 러너 미니 핀 렌더링 (집중 지도 모드에서는 숨김) */}
          {isTracking &&
            !(viewMode === 'full-map' && cleanMapHud) &&
            nearbyRunners.map((runner) => (
              <Marker
                key={runner.id}
                position={runner.currentPosition}
                icon={L.divIcon({
                  className: '',
                  html: `
                    <div class="flex flex-col items-center animate-pulse">
                      <div class="w-9 h-9 rounded-full bg-slate-900 border-2 border-white shadow-lg flex items-center justify-center overflow-hidden p-0.5">
                        <img src="${runner.avatar}" alt="${runner.name}" class="w-full h-full object-contain filter drop-shadow-xs" />
                      </div>
                      <span class="mt-0.5 px-1.5 py-0.5 rounded-md bg-slate-950/90 text-white text-[8px] font-bold whitespace-nowrap">
                        ${runner.name.slice(0, 8)}
                      </span>
                    </div>
                  `,
                  iconSize: [36, 42],
                  iconAnchor: [18, 21]
                })}
              />
            ))}
        </MapContainer>

        {/* Phase 10: 🎙️ 보이스 컴패니언 실시간 음성 자막 배너 */}
        {voiceCaption && (
          <div className="absolute top-20 left-4 right-4 z-50 animate-in slide-in-from-top duration-300 pointer-events-none">
            <div className="bg-slate-900/95 backdrop-blur-md text-white rounded-2xl p-3.5 shadow-2xl border border-amber-400/80 flex items-center gap-3 pointer-events-auto">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-amber-400 to-yellow-300 text-slate-950 font-black flex items-center justify-center text-lg shrink-0 shadow-md">
                🎙️
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase text-amber-300 block">Voice Companion</span>
                <p className="text-xs font-bold text-slate-100 mt-0.5 leading-snug">{voiceCaption.text}</p>
              </div>
            </div>
          </div>
        )}

        {/* Phase 4: ✋ High-Five 실시간 인카운터 팝업 모달 */}
        {highFiveEvent && (
          <div className="absolute top-36 left-4 right-4 z-40 animate-in slide-in-from-top duration-300 pointer-events-none">
            <div className="bg-gradient-to-r from-amber-400 via-orange-500 to-violet-600 text-white rounded-2xl p-3.5 shadow-2xl border-2 border-white flex items-center justify-between pointer-events-auto">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-slate-900/90 border-2 border-white shadow-md p-1 flex items-center justify-center shrink-0">
                  <img src={highFiveEvent.runner.avatar} alt="Runner" className="w-full h-full object-contain" />
                </div>
                <div>
                  <p className="font-black text-sm text-slate-950">✋ High-Five Encounter!</p>
                  <p className="text-xs text-white/90 font-bold">
                    Passed by <strong>{highFiveEvent.runner.name}</strong> · <span className="text-amber-200">+50 Bonus XP</span>
                  </p>
                </div>
              </div>
              <span className="text-xs font-black bg-white/20 px-2 py-1 rounded-full">Nice Pace!</span>
            </div>
          </div>
        )}

        {/* Phase 4: 주변 실시간 러너 감지 배지 (우측 상단, 집중 모드에서는 숨김) */}
        {isTracking && nearbyRunners.length > 0 && !(viewMode === 'full-map' && cleanMapHud) && (
          <div className="absolute top-28 right-4 z-20 pointer-events-none">
            <div className="px-3 py-1 rounded-full bg-slate-900/80 backdrop-blur-md border border-slate-700 text-[10px] font-black text-violet-300 shadow-md flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span>{nearbyRunners.length} nearby runners</span>
            </div>
          </div>
        )}

        {/* 맵 가장자리 비네팅 (full-map 모드에서만) */}
        {viewMode === 'full-map' && (
          <div
            className={`pointer-events-none absolute inset-0 ${
              cleanMapHud
                ? 'bg-gradient-to-b from-slate-950/45 via-transparent to-slate-950/75'
                : 'bg-gradient-to-b from-slate-950/80 via-transparent to-slate-950/90'
            }`}
          />
        )}
      </div>

      {/* 우측 상단 미니맵 하단 라벨 / 전체 지도 컨트롤 버튼 */}
      {viewMode === 'rpg-video' ? (
        <button
          type="button"
          onClick={() => {
            playTapSfx();
            setViewMode('full-map');
          }}
          className="absolute top-34 sm:top-38 right-6 z-30 px-2.5 py-0.5 rounded-full bg-slate-950/85 border border-amber-300/50 text-[10px] font-black text-amber-200 shadow-lg cursor-pointer"
        >
          🗺️ 지도 확대
        </button>
      ) : (
        <div className="absolute top-16 right-4 z-30 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              playTapSfx();
              setCleanMapHud((prev) => !prev);
            }}
            className={`px-2.5 py-1.5 rounded-full border text-[11px] font-black shadow-lg cursor-pointer transition-all ${
              cleanMapHud
                ? 'bg-slate-950/80 border-amber-300/60 text-amber-200'
                : 'bg-slate-950/70 border-white/25 text-white/80'
            }`}
            title="달리는 중 가상 러너 핀 및 배너 숨기기/표시"
          >
            {cleanMapHud ? '🎯 집중 HUD' : '👥 주변 핀'}
          </button>
          <button
            type="button"
            onClick={() => {
              playTapSfx();
              setViewMode('rpg-video');
            }}
            className="px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 border border-emerald-300/60 text-[11px] font-black text-white shadow-xl cursor-pointer"
          >
            🎬 영상
          </button>
        </div>
      )}

      {/* 우측 크루원 초상화 스택 (rpg-video 모드에서 우측 배치, 터치 시 하이파이브) */}
      {viewMode === 'rpg-video' && (
        <div className="absolute top-44 right-4 z-20 flex flex-col items-end gap-2.5">
          {INITIAL_CREW_MATES.map((mate) => (
            <button
              key={mate.id}
              type="button"
              onClick={() => {
                playHighFiveSfx();
                setCrewPingMessage(`🙌 ${mate.name} 님에게 러닝 중 하이파이브를 보냈습니다! +10 XP`);
                window.setTimeout(() => setCrewPingMessage(null), 2600);
              }}
              className="relative group flex items-center cursor-pointer active:scale-95 transition-all"
              title={`${mate.name} 에게 하이파이브 보내기`}
            >
              <div className="w-11 h-11 rounded-full border-2 border-emerald-300/90 bg-slate-900 overflow-hidden shadow-lg">
                <img
                  src={mate.avatarUrl}
                  alt={mate.name}
                  className="w-full h-full object-cover object-top"
                />
              </div>
              <span className="absolute -bottom-1 -right-1 px-1.5 py-0.2 rounded-full bg-slate-950/90 border border-white/25 text-[9px] font-black text-amber-300">
                Lv.{mate.level}
              </span>
            </button>
          ))}
        </div>
      )}

      {crewPingMessage && (
        <div className="absolute top-28 left-4 right-36 z-40 rounded-2xl bg-slate-950/90 border border-emerald-400/60 px-3 py-2 text-[11px] font-black text-emerald-200 shadow-xl animate-rq-squash-pop">
          {crewPingMessage}
        </div>
      )}

      {/* 500m / 1km 실시간 RPG 인카운터 배너 */}
      {runEncounter && (
        <div className="absolute top-32 left-4 right-36 z-40 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 p-3 text-white shadow-2xl border border-amber-200/70 animate-rq-squash-pop">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl shrink-0">{runEncounter.icon}</span>
            <div className="min-w-0">
              <p className="text-xs font-black truncate">{runEncounter.title}</p>
              <p className="text-[10px] font-bold text-amber-100">{runEncounter.rewardText}</p>
            </div>
          </div>
        </div>
      )}

      {/* 2. 좌측 상단 RPG 플레이어 HUD (첨부 이미지 좌상단 스타일) */}
      <header
        className={`absolute top-0 left-0 z-20 px-4 pt-4 pb-2 ${
          viewMode === 'rpg-video' ? 'right-36' : 'right-0'
        }`}
      >
        <div className="max-w-lg space-y-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="w-8 h-8 rounded-full bg-slate-950/70 hover:bg-slate-950/90 backdrop-blur-md border border-white/20 text-white flex items-center justify-center text-xs font-black shrink-0 cursor-pointer"
              title="뒤로"
            >
              ←
            </button>

            <div className="w-10 h-10 rounded-full border-2 border-amber-300/80 overflow-hidden bg-slate-900 shrink-0 shadow-md">
              <img
                src={myPortraitUrl}
                alt="Runner"
                className="w-full h-full object-cover object-top"
              />
            </div>

            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-black">
                <span className="text-amber-300 drop-shadow">+{xpEarned} XP</span>
                <span className="text-white/90 font-mono">
                  {Math.round(routeProgress * 100)}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-950/75 border border-white/20 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-400 to-amber-300 transition-all duration-300"
                  style={{ width: `${Math.max(8, Math.round(routeProgress * 100))}%` }}
                />
              </div>
            </div>
          </div>

          {!(viewMode === 'full-map' && cleanMapHud && activityState === 'running') && (
            <div className="flex items-center gap-2">
              <div className="min-w-0 rounded-2xl bg-slate-950/70 backdrop-blur-md border border-white/15 px-3 py-1.5">
                <p className="text-[10px] font-bold text-emerald-300 uppercase tracking-wider truncate">
                  {course.areaName} • {nextCheckpoint?.name ?? 'Finish'}
                </p>
                <h1 className="text-sm font-black text-white truncate">
                  {course.name} ({course.distanceKm.toFixed(1)} km · {loopCount}x)
                </h1>
              </div>

              {activityState === 'idle' && (
                <div className="flex items-center gap-1 bg-slate-950/70 backdrop-blur-md p-1 rounded-full border border-white/15 shrink-0">
                  {[1, 2, 3].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setLoopCount(count)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black transition-all cursor-pointer ${
                        loopCount === count
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-white/70 hover:text-white'
                      }`}
                    >
                      {count}x
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* 4. 하단 글래스 지표 2종 + 화이트 풀버튼 */}
      <footer className="absolute bottom-0 left-0 right-0 z-20 px-4 pb-6 pt-2">
        <div className="max-w-lg mx-auto flex flex-col gap-3">
          {/* GPS 상태 미니 칩 */}
          <div className="flex items-center justify-between text-[11px] px-1 text-white/80">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/60 backdrop-blur-md border border-white/15">
              <span className={`w-2 h-2 rounded-full ${isTracking ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
              <span>{gpsStatus}</span>
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-950/60 backdrop-blur-md border border-white/15 font-mono font-bold">
              {Math.round(routeProgress * 100)}% 완료
            </span>
          </div>

          {/* NRC 스타일 반투명 글래스 지표 2카드 */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl bg-slate-950/70 backdrop-blur-md border border-white/15 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-white/75">
                <span>⏱️ Time &amp; Pace</span>
              </div>
              <div className="relative h-2 w-full rounded-full bg-white/20 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-white transition-all duration-300"
                  style={{ width: `${Math.max(10, Math.round(routeProgress * 100))}%` }}
                />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-black text-white tabular-nums">
                  {formatElapsedTime(elapsedSeconds)}
                </span>
                <span className="text-xs font-bold text-emerald-300 tabular-nums">
                  {formatPace(distanceKm, elapsedSeconds)}/km
                </span>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-950/70 backdrop-blur-md border border-white/15 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-white/75">
                <span>🏃 Total distance</span>
              </div>
              <div className="flex items-end justify-between h-3 gap-[2px] px-0.5">
                {Array.from({ length: 16 }).map((_, idx) => {
                  const activeBars = Math.max(1, Math.round(routeProgress * 16));
                  const isActive = idx < activeBars;
                  return (
                    <span
                      key={idx}
                      className={`w-[2px] rounded-full transition-all ${
                        idx === activeBars - 1
                          ? 'h-3 bg-white'
                          : isActive
                            ? 'h-2 bg-emerald-300'
                            : 'h-2 bg-white/25'
                      }`}
                    />
                  );
                })}
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-black text-white tabular-nums">
                  {distanceKm.toFixed(2)}
                  <span className="text-xs font-bold text-white/70 ml-0.5">km</span>
                </span>
                <span className="text-[10px] font-bold text-white/60">
                  / {course.distanceKm.toFixed(1)}km
                </span>
              </div>
            </div>
          </div>

          {/* 대형 화이트 풀와이드 액션 버튼 */}
          {activityState === 'idle' ? (
            <button
              onClick={() => void startActivity()}
              type="button"
              className="w-full py-4 px-6 rounded-full bg-white hover:bg-stone-100 text-slate-950 font-black text-sm tracking-wide shadow-2xl active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>▶</span>
              <span>Start Workout (퀘스트 시작)</span>
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {activityState === 'running' ? (
                <button
                  type="button"
                  onClick={pauseActivity}
                  className="py-3.5 px-4 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/25 text-white font-black text-xs tracking-wide shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>⏸️</span>
                  <span>Pause</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resumeActivity}
                  className="py-3.5 px-4 rounded-full bg-amber-400 text-slate-950 font-black text-xs tracking-wide shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>▶️</span>
                  <span>Resume</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void completeActivity()}
                className="py-3.5 px-4 rounded-full bg-white hover:bg-stone-100 text-slate-950 font-black text-xs tracking-wide shadow-xl active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>🏁</span>
                <span>Stop Workout</span>
              </button>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
