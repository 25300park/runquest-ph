import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { mockTrophies, type TrophyItem } from '../data/mockTrophies';
import {
  getGameProgress,
  getRankTitleForLevel,
  getRunnerName,
  getSelectedCharacterClass,
} from '../utils/gameProgress';
import { calculateLevelFromXp, getCurrentLevelBaseXp, getNextLevelXp } from '../utils/xp';
import { getCurrentAdminProfile } from '../admin/adminService';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { normalizeAvatarUrl } from '../utils/avatarUtils';
import TrophyRoomModal from '../components/profile/TrophyRoomModal';
import { getLocalActivityHistory } from '../services/activityHistoryService';
import {
  getEquippedLevelGears,
  getExplorerOutfitTier,
  getExplorerOutfitTierByNumber,
  getModularGearState,
} from '../services/aiCharacterService';
import {
  getPreferredCharacterDisplayMode,
  loadCustomCharacterVideoUrl,
} from '../utils/customMediaStorage';

export default function ProfilePage() {
  const navigate = useNavigate();
  const [isAdmin, setIsAdmin] = useState(false);
  const [selectedTrophy, setSelectedTrophy] = useState<TrophyItem | null>(null);
  const [showTrophyRoom, setShowTrophyRoom] = useState(false);
  const { isStandalone, showIosGuide, setShowIosGuide, promptInstall } = usePwaInstall();

  const progress = getGameProgress();
  const currentLevel = calculateLevelFromXp(progress.totalXp);
  const rankTitle = getRankTitleForLevel(currentLevel);
  const nextLevelXp = getNextLevelXp(progress.totalXp);
  const currentLevelBaseXp = getCurrentLevelBaseXp(progress.totalXp);
  const currentLevelXp = progress.totalXp - currentLevelBaseXp;
  const currentLevelRequiredXp = Math.max(1, nextLevelXp - currentLevelBaseXp);
  const xpProgress =
    nextLevelXp <= progress.totalXp
      ? 100
      : Math.round((currentLevelXp / currentLevelRequiredXp) * 100);

  const [runnerName, setRunnerName] = useState(() => getRunnerName());
  const [selectedClass, setSelectedClass] = useState(() => getSelectedCharacterClass());
  const equippedGrowthGears = getEquippedLevelGears(currentLevel);
  const modularGearState = useMemo(() => getModularGearState(currentLevel), [currentLevel]);
  const lastRun = useMemo(() => getLocalActivityHistory()[0] ?? null, []);
  const weeklyGoalPercent = Math.min(100, Math.round((progress.totalDistanceKm / 20) * 100));

  const [savedTierNum, setSavedTierNum] = useState(() => {
    return typeof window !== 'undefined'
      ? Number(window.localStorage.getItem('runquest-selected-outfit-tier'))
      : 0;
  });
  const outfitTier =
    savedTierNum >= 1 && savedTierNum <= 4
      ? getExplorerOutfitTierByNumber(savedTierNum as 1 | 2 | 3 | 4)
      : getExplorerOutfitTier(currentLevel);

  const [avatarUrl, setAvatarUrl] = useState(() => {
    const saved =
      typeof window !== 'undefined' ? window.localStorage.getItem('runquest-selected-avatar') : null;
    if (saved && (saved.startsWith('data:image/') || saved.startsWith('/images/explorer-tiers/'))) {
      return saved;
    }
    return outfitTier.fallbackImage;
  });
  const [customVideoUrl, setCustomVideoUrl] = useState<string | null>(null);
  const [displayMode, setDisplayMode] = useState<'video' | 'image'>(() =>
    getPreferredCharacterDisplayMode()
  );

  useEffect(() => {
    getCurrentAdminProfile()
      .then((profile) => setIsAdmin(Boolean(profile && profile.role === 'admin')))
      .catch(() => setIsAdmin(false));

    function syncAvatarState() {
      if (typeof window !== 'undefined') {
        setRunnerName(getRunnerName());
        setSelectedClass(getSelectedCharacterClass());
        setDisplayMode(getPreferredCharacterDisplayMode());
        void loadCustomCharacterVideoUrl().then((url) => setCustomVideoUrl(url));
        const nextTierNum = Number(window.localStorage.getItem('runquest-selected-outfit-tier'));
        setSavedTierNum(nextTierNum);
        const latestAvatar = window.localStorage.getItem('runquest-selected-avatar');
        if (
          latestAvatar &&
          (latestAvatar.startsWith('data:image/') ||
            latestAvatar.startsWith('/images/explorer-tiers/'))
        ) {
          setAvatarUrl(normalizeAvatarUrl(latestAvatar, currentLevel));
        } else {
          const fallbackTier =
            nextTierNum >= 1 && nextTierNum <= 4
              ? getExplorerOutfitTierByNumber(nextTierNum as 1 | 2 | 3 | 4)
              : getExplorerOutfitTier(currentLevel);
          setAvatarUrl(fallbackTier.fallbackImage);
        }
      }
    }

    syncAvatarState();
    window.addEventListener('storage', syncAvatarState);
    window.addEventListener('runquest-avatar-updated', syncAvatarState);
    window.addEventListener('runquest-class-updated', syncAvatarState);
    window.addEventListener('runquest-gear-updated', syncAvatarState);

    return () => {
      window.removeEventListener('storage', syncAvatarState);
      window.removeEventListener('runquest-avatar-updated', syncAvatarState);
      window.removeEventListener('runquest-class-updated', syncAvatarState);
      window.removeEventListener('runquest-gear-updated', syncAvatarState);
    };
  }, [currentLevel]);

  const stepperStart = Math.max(1, currentLevel - 2);
  const levelNodes = Array.from({ length: 5 }, (_, idx) => stepperStart + idx);

  return (
    <section className="min-h-full bg-slate-50 px-4 pt-4 pb-24 text-slate-900 font-sans space-y-3.5 select-none">
      {/* 1. 상단 바 (← PROFILE •••) */}
      <header className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm font-black shadow-2xs active:scale-95 transition-all cursor-pointer"
        >
          ←
        </button>
        <span className="text-xs font-black uppercase tracking-widest text-slate-900">
          PROFILE
        </span>
        <Link
          to="/character/create"
          className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm font-black shadow-2xs active:scale-95 transition-all"
          title="캐릭터 스튜디오"
        >
          •••
        </Link>
      </header>

      {/* 2. 프로필 히어로 배너 카드 (좌측 포트레이트 + 우측 이름·레벨·XP 바) */}
      <div className="rounded-3xl bg-white border border-slate-200/80 p-3.5 shadow-sm flex items-center gap-3.5">
        <Link
          to="/character/create"
          className="w-24 h-24 rounded-2xl overflow-hidden bg-gradient-to-b from-sky-100 to-emerald-100 border border-emerald-200 shrink-0 shadow-xs"
        >
          {customVideoUrl && displayMode === 'video' ? (
            <video
              key={customVideoUrl}
              src={customVideoUrl}
              autoPlay
              loop
              muted
              playsInline
              className="w-full h-full object-cover object-top"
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
        </Link>

        <div className="flex-1 min-w-0 space-y-2">
          <div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-lg font-black text-slate-900 truncate">{runnerName}</h1>
              <span className="text-xs text-emerald-600">✦</span>
            </div>
            <p className="text-[11px] font-bold text-slate-500 truncate">
              {selectedClass.name.replace('The ', '')} · {rankTitle}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black shrink-0">
              LV.{currentLevel}
            </span>
            <div className="flex-1">
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
                  style={{ width: `${Math.max(8, xpProgress)}%` }}
                />
              </div>
              <p className="text-[10px] font-mono font-bold text-slate-400 text-right mt-0.5">
                {currentLevelXp} / {currentLevelRequiredXp} XP
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 3. 2열 재화 & 누적 거리 카드 */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-sm flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-amber-400 border border-amber-500 text-slate-950 flex items-center justify-center text-sm font-black shrink-0 shadow-2xs">
            G
          </div>
          <div className="min-w-0">
            <p className="text-sm font-black text-slate-900 tabular-nums truncate">
              {modularGearState.goldBalance.toLocaleString()}
            </p>
            <p className="text-[10px] font-bold text-slate-400">Gold</p>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-sm flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-emerald-100 border border-emerald-300 flex items-center justify-center text-base shrink-0">
            🏃
          </div>
          <div className="min-w-0">
            <p className="text-sm font-black text-slate-900 tabular-nums truncate">
              {progress.totalDistanceKm.toFixed(1)} km
            </p>
            <p className="text-[10px] font-bold text-slate-400">Total Distance</p>
          </div>
        </div>
      </div>

      {/* 4. 3열 핵심 러닝 스탯 카드 (Matches / Wins / Win Rate 구조) */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-2xs">
          <p className="text-[10px] font-bold text-slate-400">Quests</p>
          <p className="text-base font-black text-slate-900 mt-0.5 tabular-nums">
            {progress.completedActivities}
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-2xs">
          <p className="text-[10px] font-bold text-slate-400">Avg Pace</p>
          <p className="text-base font-black text-slate-900 mt-0.5 tabular-nums">
            {lastRun ? lastRun.paceFormatted.replace('/km', '') : "5'30\""}
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 shadow-2xs">
          <p className="text-[10px] font-bold text-slate-400">Goal Rate</p>
          <p className="text-base font-black text-emerald-700 mt-0.5 tabular-nums">
            {weeklyGoalPercent}%
          </p>
        </div>
      </div>

      {/* 5. XP Progress 5단계 레벨 스테퍼 카드 (참고 이미지 우측 화면 핵심) */}
      <div className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black text-slate-900">XP Progress</h2>
          <div className="flex items-center gap-2.5">
            <Link
              to="/guide"
              className="text-[11px] font-black text-emerald-700 hover:underline"
            >
              📖 계산 방식
            </Link>
            <Link to="/history" className="text-[11px] font-bold text-slate-500 hover:text-slate-900">
              This Week ›
            </Link>
          </div>
        </div>

        {/* 5노드 레벨 스테퍼 */}
        <div className="relative flex items-center justify-between px-1 py-1">
          <div className="absolute left-5 right-5 top-1/2 -translate-y-1/2 h-0.5 bg-slate-200 z-0" />
          {levelNodes.map((lvl) => {
            const isCurrent = lvl === currentLevel;
            const isPassed = lvl < currentLevel;
            return (
              <div
                key={lvl}
                className={`relative z-10 flex items-center justify-center rounded-xl font-black transition-all ${
                  isCurrent
                    ? 'w-11 h-11 bg-emerald-600 text-white text-sm shadow-md shadow-emerald-600/30 ring-4 ring-emerald-100'
                    : isPassed
                      ? 'w-8 h-8 bg-emerald-100 border border-emerald-300 text-emerald-800 text-[11px]'
                      : 'w-8 h-8 bg-slate-100 border border-slate-200 text-slate-400 text-[11px]'
                }`}
              >
                {lvl}
              </div>
            );
          })}
        </div>

        <div>
          <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
              style={{ width: `${Math.max(8, xpProgress)}%` }}
            />
          </div>
          <p className="text-[11px] font-mono font-bold text-slate-500 text-center mt-1.5">
            {currentLevelXp} / {currentLevelRequiredXp} XP
          </p>
        </div>
      </div>

      {/* 6. 착용 장비 요약 칩 */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-2xs space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-slate-900">
            👕 착용 장비 ({equippedGrowthGears.length}종)
          </span>
          <Link to="/character/create" className="text-[11px] font-bold text-emerald-700 hover:underline">
            장비 변경 ›
          </Link>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {equippedGrowthGears.map((gear) => (
            <span
              key={gear.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-bold text-slate-800"
            >
              <span>{gear.slotIcon}</span>
              <span>Lv.{gear.level} {gear.itemName}</span>
            </span>
          ))}
        </div>
      </div>

      {/* 7. Recent Achievements 리스트 (참고 이미지 우측 하단 구조) */}
      <div className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black text-slate-900">Recent Achievements</h2>
          <button
            type="button"
            onClick={() => setShowTrophyRoom(true)}
            className="text-[11px] font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            View All ›
          </button>
        </div>

        <div className="space-y-2">
          {mockTrophies.slice(0, 3).map((trophy) => (
            <button
              key={trophy.id}
              type="button"
              onClick={() => setSelectedTrophy(trophy)}
              className="w-full rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 p-3 flex items-center justify-between gap-3 text-left transition-all cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 ${
                    trophy.unlocked
                      ? 'bg-emerald-100 border border-emerald-300'
                      : 'bg-slate-200 opacity-60 grayscale'
                  }`}
                >
                  {trophy.icon}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-900 truncate">{trophy.name}</p>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">
                    {trophy.buffDescription}
                  </p>
                </div>
              </div>

              <span
                className={`text-[11px] font-black shrink-0 ${
                  trophy.unlocked ? 'text-emerald-700' : 'text-slate-400'
                }`}
              >
                {trophy.unlocked ? '+달성 ✓' : '🔒'}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 8. 하단 유틸리티 (활동 기록 · 보상 지갑 · PWA 설치 · Admin) */}
      <div className="grid grid-cols-2 gap-2">
        <Link
          to="/history"
          className="rounded-2xl bg-white border border-slate-200 py-3 px-3 text-center text-xs font-black text-slate-800 shadow-2xs"
        >
          📜 활동 기록 보관소
        </Link>
        <Link
          to="/rewards"
          className="rounded-2xl bg-slate-900 py-3 px-3 text-center text-xs font-black text-white shadow-sm"
        >
          🎁 보상 지갑
        </Link>
      </div>

      {!isStandalone && (
        <button
          type="button"
          onClick={() => void promptInstall()}
          className="w-full rounded-2xl border border-emerald-200 bg-emerald-50 py-3 text-xs font-black text-emerald-800 cursor-pointer"
        >
          📲 스마트폰 홈 화면에 RunQuest 앱 설치하기
        </button>
      )}

      {isAdmin && (
        <Link
          to="/admin/dashboard"
          className="block rounded-2xl border border-slate-200 bg-white py-3 text-center font-bold text-xs text-slate-700 shadow-2xs"
        >
          ⚙️ Admin Panel
        </Link>
      )}

      {/* 트로피 상세 모달 */}
      {selectedTrophy && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center p-3">
          <div className="bg-white rounded-3xl p-5 max-w-sm w-full shadow-2xl border border-slate-100 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="text-3xl">{selectedTrophy.icon}</span>
                <div>
                  <h3 className="text-base font-black text-slate-900">{selectedTrophy.name}</h3>
                  <span className="text-[10px] font-black uppercase text-emerald-700">
                    {selectedTrophy.rarity} Tier
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTrophy(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="rounded-2xl bg-slate-50 p-3.5 border border-slate-100 space-y-2 text-xs">
              <p className="font-black text-emerald-700">{selectedTrophy.buffDescription}</p>
              <p className="font-bold text-slate-600">{selectedTrophy.unlockCondition}</p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTrophy(null)}
              className="w-full py-3 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
            >
              확인
            </button>
          </div>
        </div>
      )}

      {showTrophyRoom && <TrophyRoomModal onClose={() => setShowTrophyRoom(false)} />}

      {showIosGuide && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4">
            <h3 className="text-lg font-black text-slate-900 text-center">
              iPhone / iPad 홈 화면에 추가
            </h3>
            <p className="text-xs text-slate-500 text-center">
              Safari 하단 [공유 버튼] → [홈 화면에 추가]를 눌러주세요.
            </p>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-3 rounded-xl bg-slate-900 font-bold text-white text-xs cursor-pointer"
            >
              확인
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
