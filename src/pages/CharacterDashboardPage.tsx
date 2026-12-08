import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getCharacterProfile, subscribeToCharacterUpdates } from '../services/characterService';
import { subscribeToAvatarRealtime } from '../services/aiAvatarService';
import type { CharacterProfile } from '../types/rpgCharacter';
import {
  getGameProgress,
  getRankTitleForLevel,
  getRunnerName,
  getSelectedCharacterClass,
} from '../utils/gameProgress';
import { calculateLevelFromXp, getCurrentLevelBaseXp, getNextLevelXp } from '../utils/xp';
import { getAvatarThumbnail, normalizeAvatarUrl } from '../utils/avatarUtils';
import {
  getExplorerOutfitTier,
  getExplorerOutfitTierByNumber,
  getModularGearState,
} from '../services/aiCharacterService';
import {
  getPreferredCharacterDisplayMode,
  loadCustomCharacterVideoUrl,
} from '../utils/customMediaStorage';
import {
  isSoundMuted,
  playCharacterPokeSfx,
  playCountdownBeep,
  playTapSfx,
  setSoundMuted,
} from '../utils/gameAudio';
import WearableSyncModal from '../components/wearable/WearableSyncModal';

export default function CharacterDashboardPage() {
  const navigate = useNavigate();
  const countdownTimersRef = useRef<number[]>([]);
  const [countdownStep, setCountdownStep] = useState<3 | 2 | 1 | 'GO' | null>(null);
  const [profile, setProfile] = useState<CharacterProfile | null>(null);
  const [showGpxModal, setShowGpxModal] = useState(false);
  const [totalXpOverride, setTotalXpOverride] = useState<number | null>(null);
  const [customRunnerName, setCustomRunnerName] = useState(() => getRunnerName());
  const [customAvatarUrl, setCustomAvatarUrl] = useState(() => {
    const saved =
      typeof window !== 'undefined' ? window.localStorage.getItem('runquest-selected-avatar') : null;
    return saved ? normalizeAvatarUrl(saved) : '';
  });
  const [selectedClass, setSelectedClass] = useState(() => getSelectedCharacterClass());
  const [customVideoUrl, setCustomVideoUrl] = useState<string | null>(null);
  const [displayMode, setDisplayMode] = useState<'video' | 'image'>(() =>
    getPreferredCharacterDisplayMode()
  );
  const [isMuted, setIsMuted] = useState(() => isSoundMuted());
  const [pokeAnimKey, setPokeAnimKey] = useState(0);
  const [pokeQuote, setPokeQuote] = useState<string | null>(null);
  const [floatingSparks, setFloatingSparks] = useState<
    Array<{ id: number; icon: string; left: number }>
  >([]);

  useEffect(() => {
    const unsubscribers: Array<() => void> = [];

    async function loadProfile() {
      try {
        const nextProfile = await getCharacterProfile();
        setProfile(nextProfile);

        if (nextProfile && nextProfile.character && nextProfile.character.id) {
          const charId = nextProfile.character.id;
          const refresh = async () => {
            try {
              const refreshedProfile = await getCharacterProfile(charId);
              if (refreshedProfile) setProfile(refreshedProfile);
            } catch {
              // Ignore background refresh errors
            }
          };

          try {
            unsubscribers.push(subscribeToCharacterUpdates(charId, refresh));
          } catch {
            /* ignore */
          }
          try {
            unsubscribers.push(subscribeToAvatarRealtime(charId, refresh));
          } catch {
            /* ignore */
          }
        }
      } catch {
        // Fallback cleanly to local progress
      }
    }

    void loadProfile();

    function syncAvatarState() {
      if (typeof window !== 'undefined') {
        setCustomRunnerName(getRunnerName());
        const latestAvatar = window.localStorage.getItem('runquest-selected-avatar');
        if (latestAvatar) setCustomAvatarUrl(normalizeAvatarUrl(latestAvatar));
        setSelectedClass(getSelectedCharacterClass());
        setDisplayMode(getPreferredCharacterDisplayMode());
        void loadCustomCharacterVideoUrl().then((url) => setCustomVideoUrl(url));
      }
    }

    function handleWearableSynced() {
      const nextProgress = getGameProgress();
      setTotalXpOverride(nextProgress.totalXp);
    }

    syncAvatarState();
    window.addEventListener('storage', syncAvatarState);
    window.addEventListener('runquest-avatar-updated', syncAvatarState);
    window.addEventListener('runquest-class-updated', syncAvatarState);
    window.addEventListener('runquest-gear-updated', syncAvatarState);
    window.addEventListener('runquest:wearable-activity-synced', handleWearableSynced);

    return () => {
      unsubscribers.forEach((unsubscribe) => {
        try {
          unsubscribe();
        } catch {
          /* ignore */
        }
      });
      window.removeEventListener('storage', syncAvatarState);
      window.removeEventListener('runquest-avatar-updated', syncAvatarState);
      window.removeEventListener('runquest-class-updated', syncAvatarState);
      window.removeEventListener('runquest-gear-updated', syncAvatarState);
      window.removeEventListener('runquest:wearable-activity-synced', handleWearableSynced);
    };
  }, []);

  const progress = getGameProgress();
  const effectiveTotalXp = totalXpOverride ?? progress.totalXp;
  const currentLevel = calculateLevelFromXp(effectiveTotalXp);
  const rankTitle = getRankTitleForLevel(currentLevel);
  const nextLevelXp = getNextLevelXp(effectiveTotalXp);
  const currentLevelBaseXp = getCurrentLevelBaseXp(effectiveTotalXp);
  const xpProgressPercent =
    nextLevelXp <= effectiveTotalXp
      ? 100
      : Math.round(
          ((effectiveTotalXp - currentLevelBaseXp) / (nextLevelXp - currentLevelBaseXp)) * 100
        );
  const currentLevelCurrentXp = effectiveTotalXp - currentLevelBaseXp;
  const currentLevelRequiredXp = nextLevelXp - currentLevelBaseXp;

  const runnerName = customRunnerName || profile?.character.name || 'Runner';
  const savedTierRaw =
    typeof window !== 'undefined'
      ? Number(window.localStorage.getItem('runquest-selected-outfit-tier'))
      : 0;
  const outfitTier =
    savedTierRaw >= 1 && savedTierRaw <= 4
      ? getExplorerOutfitTierByNumber(savedTierRaw as 1 | 2 | 3 | 4)
      : getExplorerOutfitTier(currentLevel);
  const avatarUrl =
    customAvatarUrl &&
    (customAvatarUrl.startsWith('data:image/') ||
      customAvatarUrl.startsWith('/images/explorer-tiers/'))
      ? customAvatarUrl
      : outfitTier.fallbackImage;

  const modularGearState = useMemo(
    () => getModularGearState(currentLevel),
    [currentLevel]
  );

  function clearCountdownTimers() {
    countdownTimersRef.current.forEach((id) => window.clearTimeout(id));
    countdownTimersRef.current = [];
  }

  useEffect(() => {
    return () => {
      clearCountdownTimers();
    };
  }, []);

  function handleStartQuestWithCountdown() {
    clearCountdownTimers();
    setCountdownStep(3);
    playCountdownBeep(3);

    countdownTimersRef.current.push(
      window.setTimeout(() => {
        setCountdownStep(2);
        playCountdownBeep(2);
      }, 650),
      window.setTimeout(() => {
        setCountdownStep(1);
        playCountdownBeep(1);
      }, 1300),
      window.setTimeout(() => {
        setCountdownStep('GO');
        playCountdownBeep('GO');
      }, 1950),
      window.setTimeout(() => {
        setCountdownStep(null);
        navigate('/map');
      }, 2550)
    );
  }

  function handlePokeCharacter() {
    playCharacterPokeSfx();
    setPokeAnimKey((k) => k + 1);
    const quotes = [
      '오늘도 가볍게 3km 달려볼까요? 🔥',
      `${outfitTier.outfitName} 착용 완료! 출동 준비 끝! ✨`,
      '한 걸음씩 달릴수록 더 강해져요! ⚡',
      `목표 Lv.${Math.min(10, currentLevel + 1)}까지 힘내봐요! 🏅`,
    ];
    setPokeQuote(quotes[pokeAnimKey % quotes.length]);
    setFloatingSparks([
      { id: Date.now() + 1, icon: '✨', left: 26 },
      { id: Date.now() + 2, icon: '⚡', left: 50 },
      { id: Date.now() + 3, icon: '🔥', left: 74 },
    ]);
    setTimeout(() => setFloatingSparks([]), 950);
  }

  return (
    <div className="min-h-full bg-slate-50 text-slate-900 font-sans px-4 pt-4 pb-24 space-y-3.5 select-none relative">
      {/* 0. 아케이드 3·2·1·QUEST START! 카운트다운 오버레이 */}
      {countdownStep !== null && (
        <div className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center select-none animate-in fade-in duration-150">
          <p className="text-xs font-black uppercase tracking-[0.25em] text-emerald-400 mb-3">
            Daily Quest Launching
          </p>
          <div
            key={String(countdownStep)}
            className="animate-rq-squash-pop flex flex-col items-center justify-center"
          >
            <span
              className={`font-black tracking-tight drop-shadow-[0_0_32px_rgba(16,185,129,0.55)] ${
                countdownStep === 'GO'
                  ? 'text-4xl sm:text-5xl text-amber-300'
                  : 'text-7xl sm:text-8xl text-white'
              }`}
            >
              {countdownStep === 'GO' ? 'QUEST START! 🔥' : countdownStep}
            </span>
            <p className="mt-4 text-xs font-bold text-slate-300">
              {countdownStep === 'GO'
                ? `${runnerName} · ${outfitTier.outfitName} 출격!`
                : 'GPS 탐험 지도를 준비하고 있습니다...'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              clearCountdownTimers();
              setCountdownStep(null);
              navigate('/map');
            }}
            className="mt-10 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 text-[11px] font-black border border-white/15 cursor-pointer"
          >
            바로 지도 이동 →
          </button>
        </div>
      )}

      {/* ⌚ 스마트워치 클라우드 자동 동기화 & GPX 모달 */}
      <WearableSyncModal
        isOpen={showGpxModal}
        onClose={() => setShowGpxModal(false)}
        onSyncSuccess={() => {
          const nextProgress = getGameProgress();
          setTotalXpOverride(nextProgress.totalXp);
        }}
      />

      {/* 1. 미니멀 상단 아이콘 바 */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              playTapSfx();
              setShowGpxModal(true);
            }}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm shadow-2xs active:scale-95 transition-all cursor-pointer"
            title="스마트워치 GPX 연동"
          >
            ⌚
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !isMuted;
              setSoundMuted(next);
              setIsMuted(next);
              if (!next) playTapSfx();
            }}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm shadow-2xs active:scale-95 transition-all cursor-pointer"
            title={isMuted ? '효과음 켜기' : '효과음 끄기'}
          >
            {isMuted ? '🔇' : '🔊'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/guide"
            onClick={() => playTapSfx()}
            className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-black text-emerald-800 shadow-2xs transition-all"
            title="레벨·XP·장비 계산 방식 안내"
          >
            📖 가이드
          </Link>
          <Link
            to="/"
            onClick={() => playTapSfx()}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-[11px] font-black text-slate-700 shadow-2xs hover:bg-slate-100 transition-all"
          >
            🎬 영상
          </Link>
          <Link
            to="/history"
            onClick={() => playTapSfx()}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm shadow-2xs active:scale-95 transition-all"
            title="활동 기록"
          >
            🔔
          </Link>
        </div>
      </header>

      {/* 2. 플레이어 아이덴티티 행 (원형 프로필 + 이름/레벨 + XP 게이지) */}
      <section className="bg-white rounded-3xl border border-slate-200/80 p-3.5 shadow-sm flex items-center gap-3.5">
        <Link
          to="/profile"
          className="w-16 h-16 rounded-full border-2 border-emerald-500 p-0.5 bg-emerald-50 shrink-0 shadow-sm overflow-hidden"
        >
          <img
            src={getAvatarThumbnail(avatarUrl, currentLevel)}
            alt={runnerName}
            onError={(e) => {
              (e.target as HTMLImageElement).src = outfitTier.fallbackImage;
            }}
            className="w-full h-full rounded-full object-cover object-top"
          />
        </Link>

        <div className="flex-1 min-w-0 space-y-1.5">
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              {selectedClass.name.replace('The ', '')}
            </span>
            <div className="flex items-center gap-1.5">
              <h1 className="text-lg font-black text-slate-900 truncate">{runnerName}</h1>
              <span className="text-xs text-emerald-600">✦</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black shrink-0">
              LV.{currentLevel}
            </span>
            <div className="flex-1">
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
                  style={{ width: `${Math.max(8, xpProgressPercent)}%` }}
                />
              </div>
              <p className="text-[10px] font-bold text-slate-400 text-right mt-0.5 font-mono">
                {currentLevelCurrentXp} / {currentLevelRequiredXp} XP
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. 2열 재화 & 누적 거리 카드 (참고 이미지의 Coins / Crystals 구조) */}
      <section className="grid grid-cols-2 gap-2.5">
        <Link
          to="/character/create"
          onClick={() => playTapSfx()}
          className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-sm flex items-center gap-2.5 active:scale-[0.98] transition-all"
        >
          <div className="w-9 h-9 rounded-full bg-amber-400 border border-amber-500 text-slate-950 flex items-center justify-center text-sm font-black shrink-0 shadow-2xs">
            G
          </div>
          <div className="min-w-0">
            <p className="text-sm font-black text-slate-900 tabular-nums truncate">
              {modularGearState.goldBalance.toLocaleString()}
            </p>
            <p className="text-[10px] font-bold text-slate-400">Gold</p>
          </div>
        </Link>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-emerald-100 border border-emerald-300 flex items-center justify-center text-base shrink-0">
              🏃
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900 tabular-nums truncate">
                {progress.totalDistanceKm.toFixed(1)} km
              </p>
              <p className="text-[10px] font-bold text-slate-400">Distance</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleStartQuestWithCountdown}
            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-700 font-black text-sm flex items-center justify-center shrink-0 cursor-pointer"
            title="바로 러닝 시작"
          >
            +
          </button>
        </div>
      </section>

      {/* 4. 메인 히어로 캐릭터 쇼케이스 카드 (RANK + LEVEL 배지 + 캐릭터/영상 + 메인 CTA) */}
      <section className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-lg relative overflow-hidden space-y-3">
        {/* 상단 RANK 정보 & 우측 토글 */}
        <div className="flex items-start justify-between relative z-20">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
              RANK
            </span>
            <p className="text-sm font-black text-slate-900">{rankTitle}</p>
            <p className="text-[10px] font-bold text-emerald-700">{outfitTier.outfitName}</p>
          </div>

          <Link
            to="/character/create"
            onClick={() => playTapSfx()}
            className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black transition-all"
          >
            📸 의상·영상
          </Link>
        </div>

        {/* 중앙 대형 LEVEL 배지(좌) + AI 캐릭터/영상(중) */}
        <div
          key={pokeAnimKey}
          role="button"
          tabIndex={0}
          onClick={handlePokeCharacter}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handlePokeCharacter();
            }
          }}
          className={`relative h-64 rounded-2xl bg-gradient-to-b from-sky-100 via-emerald-50 to-slate-100 border border-emerald-200/70 overflow-hidden flex items-center justify-center cursor-pointer ${
            pokeAnimKey > 0 ? 'animate-rq-squash-pop' : ''
          }`}
        >
          {/* 좌측 대형 LEVEL 박스 (참고 이미지와 동일 배치) */}
          <div className="absolute left-3 top-1/2 -translate-y-1/2 z-20 rounded-2xl bg-white/90 backdrop-blur-md border border-slate-200 px-3 py-2.5 text-center shadow-md pointer-events-none">
            <span className="text-2xl font-black text-slate-900 leading-none block">
              {currentLevel}
            </span>
            <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider mt-1 block">
              LEVEL
            </span>
          </div>

          {/* 캐릭터 이미지 또는 커스텀 달리는 영상 */}
          {customVideoUrl && displayMode === 'video' ? (
            <video
              key={customVideoUrl}
              src={customVideoUrl}
              autoPlay
              loop
              muted
              playsInline
              className="w-full h-full object-contain"
            />
          ) : (
            <img
              src={avatarUrl}
              alt={runnerName}
              onError={(e) => {
                (e.target as HTMLImageElement).src = outfitTier.fallbackImage;
              }}
              className="w-full h-full object-cover object-top"
            />
          )}

          {/* 터치 스파크 & 말풍선 */}
          {floatingSparks.map((spark) => (
            <span
              key={spark.id}
              style={{ left: `${spark.left}%` }}
              className="absolute top-1/2 z-30 text-2xl pointer-events-none animate-rq-float-up"
            >
              {spark.icon}
            </span>
          ))}
          {pokeQuote && (
            <div className="absolute top-3 inset-x-3 z-30 flex justify-center pointer-events-none">
              <span className="px-3 py-1 rounded-full bg-slate-900/90 text-white text-[10px] font-black shadow-lg">
                💬 {pokeQuote}
              </span>
            </div>
          )}
        </div>

        {/* 카드 하단 메인 액션 버튼 (Start Daily Quest -> / Upgrade Avatar) */}
        <div className="grid grid-cols-5 gap-2">
          <button
            type="button"
            onClick={handleStartQuestWithCountdown}
            className="col-span-3 py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs shadow-lg shadow-emerald-600/25 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>▶</span>
            <span>Start Daily Quest</span>
          </button>
          <Link
            to="/character/create"
            onClick={() => playTapSfx()}
            className="col-span-2 py-3.5 px-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs active:scale-[0.98] transition-all flex items-center justify-center gap-1"
          >
            <span>Upgrade</span>
            <span>→</span>
          </Link>
        </div>
      </section>

      {/* 5. 4열 퀵 메뉴 카드 (참고 이미지의 Daily Reward / Missions / Leaderboard / Clan 구조) */}
      <section className="grid grid-cols-4 gap-2">
        <Link
          to="/rewards"
          onClick={() => playTapSfx()}
          className="rounded-2xl bg-white border border-slate-200/80 p-2.5 flex flex-col items-center justify-center gap-1.5 shadow-2xs hover:border-emerald-300 active:scale-95 transition-all"
        >
          <span className="text-xl">🎁</span>
          <span className="text-[10px] font-black text-slate-700 truncate">Rewards</span>
        </Link>
        <Link
          to="/map"
          onClick={() => playTapSfx()}
          className="rounded-2xl bg-white border border-slate-200/80 p-2.5 flex flex-col items-center justify-center gap-1.5 shadow-2xs hover:border-emerald-300 active:scale-95 transition-all"
        >
          <span className="text-xl">🗺️</span>
          <span className="text-[10px] font-black text-slate-700 truncate">Quests</span>
        </Link>
        <Link
          to="/leaderboard"
          onClick={() => playTapSfx()}
          className="rounded-2xl bg-white border border-slate-200/80 p-2.5 flex flex-col items-center justify-center gap-1.5 shadow-2xs hover:border-emerald-300 active:scale-95 transition-all"
        >
          <span className="text-xl">🏆</span>
          <span className="text-[10px] font-black text-slate-700 truncate">Ranking</span>
        </Link>
        <Link
          to="/crew"
          onClick={() => playTapSfx()}
          className="rounded-2xl bg-white border border-slate-200/80 p-2.5 flex flex-col items-center justify-center gap-1.5 shadow-2xs hover:border-emerald-300 active:scale-95 transition-all"
        >
          <span className="text-xl">👥</span>
          <span className="text-[10px] font-black text-slate-700 truncate">Crew</span>
        </Link>
      </section>
    </div>
  );
}
