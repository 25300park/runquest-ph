import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { applyRunReward } from '../services/characterService';
import { refreshCharacterAvatar } from '../services/aiAvatarService';
import { maybeDropEquipment, degradeEquipmentOnRun } from '../services/equipmentEconomyService';
import RivalLogList from '../components/rival/RivalLogList';
import { contributeToGuild } from '../services/guildService';
import { updateLeaderboardScore } from '../features/leaderboard/leaderboardService';
import { getCharacterProfile } from '../services/characterService';
import { getRealtimeCoaching, saveCoachMessage } from '../services/aiCoachService';
import { analyzeAndStoreGpsSessionSafely } from '../services/antiCheatService';
import { awardRunTokens } from '../features/economy/tokenEconomyService';
import { updateSeasonScore } from '../services/seasonService';
import { updateGlobalLeaderboard } from '../services/globalLeaderboardService';
import { queueMarketingCampaign } from '../services/marketingAutomationService';
import type { CompletedActivitySummary } from '../types/activity';
import type { Course, Difficulty } from '../types/course';
import {
  calculateActivityReward,
  completeActivityProgress,
  getGameProgress,
  type ProgressUpdate
} from '../utils/gameProgress';
import { difficultyXpValues } from '../utils/characterRpg';
import {
  evolveCharacterOnLevelUp,
  LEVEL_EQUIPMENT_PROGRESSION,
  type LevelUpEvolutionResult
} from '../services/aiCharacterService';
import { calculateLevelFromXp, getCurrentLevelBaseXp, getNextLevelXp } from '../utils/xp';
import { playLevelUpFanfare, playLootBoxOpenSfx } from '../utils/gameAudio';

function formatElapsedTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

function formatPaceDisplay(distanceKm: number, totalSeconds: number) {
  if (distanceKm <= 0 || totalSeconds <= 0) {
    return "5'30\"";
  }
  const secPerKm = Math.round(totalSeconds / distanceKm);
  const min = Math.floor(secPerKm / 60);
  const sec = secPerKm % 60;
  return `${min}'${sec.toString().padStart(2, '0')}"`;
}

export default function QuestCompletedPage() {
  const { courseId } = useParams();
  const location = useLocation();
  const summary = location.state as CompletedActivitySummary | null;
  const course = useMemo<Course>(() => {
    const difficulty = (summary?.difficulty ?? 'Easy') as Difficulty;

    return {
      id: summary?.courseId ?? courseId ?? 'unknown-course',
      areaId: summary?.areaName?.toLowerCase() ?? 'global',
      areaName: summary?.areaName ?? 'Global',
      name: summary?.courseName ?? 'Completed Route',
      description: 'Supabase run summary',
      courseType: 'running',
      distanceKm: summary?.distanceKm ?? 0,
      estimatedTimeMin: Math.max(1, Math.ceil((summary?.durationSeconds ?? 60) / 60)),
      difficulty,
      xpReward: Math.round((summary?.distanceKm ?? 0) * 100),
      explorationReward: Math.max(1, Math.round((summary?.distanceKm ?? 0) * 2)),
      startPoint: [14.5503, 121.0507],
      finishPoint: [14.5503, 121.0507],
      routeCoordinates: [],
      checkpoints: [],
      pois: [],
      safetyNotes: ''
    };
  }, [courseId, summary]);
  const courseName = summary?.courseName ?? course.name;
  const areaName = summary?.areaName ?? course.areaName;
  const distanceKm = summary?.distanceKm ?? course.distanceKm;
  const durationSeconds = summary?.durationSeconds ?? course.estimatedTimeMin * 60;
  const loopCount = summary?.loopCount ?? 1;
  const processedRef = useRef(false);
  const [characterRewardStatus, setCharacterRewardStatus] = useState('');
  const [outfitEvolution, setOutfitEvolution] = useState<LevelUpEvolutionResult | null>(null);
  const [progressUpdate, setProgressUpdate] = useState<ProgressUpdate>(() => {
    const progress = getGameProgress();
    const reward = calculateActivityReward(course, distanceKm, progress.completedActivities);
    const currentLevel = Math.max(1, progress.characterProgress[progress.selectedCharacterId]?.level ?? 1);

    return {
      progress,
      reward,
      previousLevel: currentLevel,
      currentLevel,
      didLevelUp: false
    };
  });

  useEffect(() => {
    if (!summary || processedRef.current) {
      return;
    }

    processedRef.current = true;
    const nextProgress = completeActivityProgress(course, summary);
    setProgressUpdate(nextProgress);
    degradeEquipmentOnRun(summary.distanceKm);
    const earnedGold = Math.max(50, Math.round(nextProgress.reward.totalXp * 0.4));
    void evolveCharacterOnLevelUp({
      previousLevel: nextProgress.previousLevel,
      nextLevel: nextProgress.currentLevel,
      goldEarned: earnedGold
    }).then((evolution) => {
      if (evolution.evolved) {
        setOutfitEvolution(evolution);
      }
    });
    applyRunReward({
      distanceKm: summary.distanceKm,
      difficultyMultiplier: difficultyXpValues[summary.difficulty ?? course.difficulty] ?? 1,
      loopMultiplier: loopCount
    })
      .then(async (reward) => {
        if (!reward) {
          setCharacterRewardStatus('Create a character to store RPG XP in Supabase.');
          return;
        }

        setCharacterRewardStatus(
          reward.leveledUp
            ? `Character level up: ${reward.previousLevel} to ${reward.nextLevel}`
            : `Character gained ${reward.xpEarned} RPG XP`
        );
        await updateLeaderboardScore({
          characterId: reward.characterId,
          userId: reward.userId,
          region: 'Global',
          totalDistance: reward.totalDistance,
          totalXp: reward.totalXp,
          level: reward.nextLevel,
          streakDays: reward.streakDays
        });
        await updateGlobalLeaderboard({
          userId: reward.userId,
          characterId: reward.characterId,
          region: 'Global',
          totalDistance: reward.totalDistance,
          totalXp: reward.totalXp,
          level: reward.nextLevel
        });
        await contributeToGuild({
          characterId: reward.characterId,
          xp: reward.xpEarned,
          distanceKm: summary.distanceKm
        });
        await updateSeasonScore({
          userId: reward.userId,
          characterId: reward.characterId,
          xp: reward.xpEarned,
          distanceKm: summary.distanceKm
        });
        const antiCheatResult = summary.gpsSessionId
          ? await analyzeAndStoreGpsSessionSafely({
              sessionId: summary.gpsSessionId,
              characterId: reward.characterId
            })
          : null;
        const tokenReward = await awardRunTokens({
          characterId: reward.characterId,
          userId: reward.userId,
          reward: {
            distanceKm: summary.distanceKm,
            streakBonus: summary.streakBonus ?? Math.min(20, reward.streakDays * 2),
            difficultyMultiplier: difficultyXpValues[summary.difficulty ?? course.difficulty] ?? 1,
            cheatPenalty:
              summary.cheatPenalty ??
              (antiCheatResult ? Math.round(antiCheatResult.analysis.cheatScore / 2) : 0)
          },
          metadata: {
            course_id: summary.courseId,
            gps_session_id: summary.gpsSessionId ?? null
          }
        });
        const coachMessage = await getRealtimeCoaching({
          distanceKm: summary.distanceKm,
          paceSecondsPerKm:
            summary.distanceKm > 0 ? Math.round(summary.durationSeconds / summary.distanceKm) : 0,
          elapsedSeconds: summary.durationSeconds
        });
        await saveCoachMessage({
          characterId: reward.characterId,
          sessionId: summary.gpsSessionId ?? null,
          message: coachMessage
        });
        await maybeDropEquipment(reward.characterId);
        await queueMarketingCampaign({
          userId: reward.userId,
          campaignType: reward.leveledUp ? 'milestone' : 'weekly_summary',
          payload: {
            distanceKm: summary.distanceKm,
            xpEarned: reward.xpEarned,
            level: reward.nextLevel
          }
        });

        const profile = await getCharacterProfile(reward.characterId);
        if (profile) {
          await refreshCharacterAvatar(profile, 'quest_completed');
        }
        setCharacterRewardStatus((currentStatus) =>
          `${currentStatus} · +${tokenReward.amount} RunTokens · Coach: ${coachMessage.message}`
        );
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : 'Character XP update failed.';
        setCharacterRewardStatus(message);
      });
  }, [course, loopCount, summary]);

  const xpEarned = progressUpdate.reward.totalXp;
  const goldReward = Math.max(50, Math.round(xpEarned * 0.4));

  const [displayedXp, setDisplayedXp] = useState(0);
  const [lootOpened, setLootOpened] = useState(false);
  const [lootParticles, setLootParticles] = useState<Array<{ id: number; icon: string; left: number }>>([]);

  const totalXpAfter = summary
    ? progressUpdate.progress.totalXp
    : progressUpdate.progress.totalXp + xpEarned;
  const effectiveLevel = calculateLevelFromXp(totalXpAfter);
  const levelBaseXp = getCurrentLevelBaseXp(totalXpAfter);
  const nextLevelXp = getNextLevelXp(totalXpAfter);
  const levelProgressPercent =
    nextLevelXp <= totalXpAfter
      ? 100
      : Math.max(
          5,
          Math.round(((totalXpAfter - levelBaseXp) / (nextLevelXp - levelBaseXp)) * 100)
        );
  const unlockedGear =
    LEVEL_EQUIPMENT_PROGRESSION.find((g) => g.level === effectiveLevel) ??
    LEVEL_EQUIPMENT_PROGRESSION[0];

  // Smooth XP counter rolling animation
  useEffect(() => {
    const target = Math.max(0, xpEarned);
    if (target === 0) {
      setDisplayedXp(0);
      return;
    }

    let frameId = 0;
    const durationMs = 1100;
    const startTime = performance.now();

    function tick(now: number) {
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayedXp(Math.max(0, Math.round(target * eased)));
      if (t < 1) {
        frameId = requestAnimationFrame(tick);
      }
    }

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [xpEarned]);

  useEffect(() => {
    if (progressUpdate.didLevelUp) {
      playLevelUpFanfare();
    }
  }, [progressUpdate.didLevelUp]);

  function handleOpenLootBox() {
    if (lootOpened) return;
    playLootBoxOpenSfx();
    setLootOpened(true);
    setLootParticles([
      { id: Date.now() + 1, icon: '💰', left: 22 },
      { id: Date.now() + 2, icon: '✨', left: 42 },
      { id: Date.now() + 3, icon: '⚔️', left: 62 },
      { id: Date.now() + 4, icon: '🏅', left: 80 },
    ]);
    setTimeout(() => setLootParticles([]), 1000);
  }

  const avgPaceDisplay = formatPaceDisplay(distanceKm, durationSeconds);

  return (
    <div className="min-h-screen bg-slate-900 flex justify-center">
      <section className="w-full max-w-md min-h-screen bg-white text-slate-950 px-5 pt-5 pb-12 space-y-5 font-sans">
        {/* 1. 상단 미니멀 네비게이션 */}
        <header className="flex items-center justify-between">
          <Link
            to="/character-dashboard"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-900 flex items-center justify-center text-sm font-black transition-all"
            title="홈으로"
          >
            ←
          </Link>
          <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-black">
            🏅 Level {effectiveLevel} · {levelProgressPercent}%
          </span>
          <Link
            to="/history"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center text-sm transition-all"
            title="활동 기록 보관소"
          >
            📜
          </Link>
        </header>

        {/* 2. 오늘 날짜 & 완주 코스 타이틀 */}
        <div>
          <p className="text-xs font-bold text-slate-400">
            Today · {areaName} · Quest Completed
          </p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <h1 className="text-2xl font-black tracking-tight text-slate-950 truncate">
              {courseName}
            </h1>
            <span className="text-xs font-black text-amber-600 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full shrink-0">
              +{displayedXp} XP
            </span>
          </div>

          {/* 슬림 XP 게이지 */}
          <div className="mt-3 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-1000 ease-out"
              style={{ width: `${levelProgressPercent}%` }}
            />
          </div>
        </div>

        {/* 3. NRC 스타일 2×2 라이트 그레이 스탯 그리드 */}
        <div className="grid grid-cols-2 gap-3 text-left">
          <div className="rounded-2xl bg-slate-100 p-4 space-y-2">
            <p className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <span>👟</span> Avg. Pace
            </p>
            <p className="text-2xl font-black text-slate-950 tabular-nums">{avgPaceDisplay}</p>
          </div>
          <div className="rounded-2xl bg-slate-100 p-4 space-y-2">
            <p className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <span>⚡</span> XP Earned
            </p>
            <p className="text-2xl font-black text-emerald-700 tabular-nums">+{displayedXp}</p>
          </div>
          <div className="rounded-2xl bg-slate-100 p-4 space-y-2">
            <p className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <span>⏱️</span> Time
            </p>
            <p className="text-2xl font-black text-slate-950 tabular-nums">
              {formatElapsedTime(durationSeconds)}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-100 p-4 space-y-2">
            <p className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <span>🏃</span> Distance
            </p>
            <p className="text-2xl font-black text-slate-950 tabular-nums">
              {distanceKm.toFixed(2)} <span className="text-xs font-bold text-slate-500">km</span>
            </p>
          </div>
        </div>

        {/* 4. 인터랙티브 보물상자 개봉 카드 */}
        <div className="relative rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-emerald-50 p-4 shadow-sm overflow-hidden">
          {lootParticles.map((p) => (
            <span
              key={p.id}
              style={{ left: `${p.left}%` }}
              className="absolute top-1/2 z-20 text-2xl pointer-events-none animate-rq-float-up"
            >
              {p.icon}
            </span>
          ))}

          {!lootOpened ? (
            <button
              type="button"
              onClick={handleOpenLootBox}
              className="w-full flex items-center justify-between gap-3 py-1 cursor-pointer group active:scale-[0.98] transition-all"
            >
              <div className="flex items-center gap-3 text-left">
                <span className="text-4xl animate-bounce">🎁</span>
                <div>
                  <span className="text-sm font-black text-slate-900 block">
                    퀘스트 보상 상자 도착!
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">
                    골드 &amp; 장비 보상을 확인해 보세요
                  </span>
                </div>
              </div>
              <span className="px-3.5 py-2 rounded-full bg-slate-950 text-white text-xs font-black shadow-sm group-hover:bg-slate-800 shrink-0">
                열기 ✨
              </span>
            </button>
          ) : (
            <div className="space-y-2.5 animate-rq-squash-pop">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-emerald-700 uppercase tracking-wider">
                  🎉 보상 획득 완료!
                </span>
                <span className="text-xs font-black text-amber-600">+{goldReward}G</span>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-3 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-500">현재 장착 장비</span>
                <span className="font-black text-slate-900">
                  {unlockedGear.slotIcon} Lv.{unlockedGear.level} {unlockedGear.itemName}
                </span>
              </div>
            </div>
          )}
        </div>

        {progressUpdate.didLevelUp && (
          <div className="animate-rq-squash-pop rounded-2xl border border-amber-300 bg-amber-100 px-4 py-3 text-slate-950 flex items-center justify-between">
            <span className="text-xs font-black uppercase">Level Up! 🎉</span>
            <span className="text-base font-black">
              Lv.{progressUpdate.previousLevel} → Lv.{progressUpdate.currentLevel}
            </span>
          </div>
        )}

        {outfitEvolution && outfitEvolution.evolved && (
          <div className="animate-rq-squash-pop rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 to-emerald-50 p-3.5 flex items-center gap-3 shadow-sm">
            <img
              src={outfitEvolution.avatarUrl}
              alt={outfitEvolution.nextTier.titleKo}
              className="w-14 h-14 rounded-xl object-cover border border-indigo-200 bg-white shrink-0"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[11px] font-black text-indigo-700 uppercase tracking-wide">
                {outfitEvolution.tierChanged
                  ? `✨ 의상 티어 진화! Tier ${outfitEvolution.previousTier.tierNumber} → Tier ${outfitEvolution.nextTier.tierNumber}`
                  : '🎒 신규 레벨 장비 자동 장착'}
              </p>
              <p className="text-xs font-black text-slate-900 truncate">
                {outfitEvolution.nextTier.outfitName}
                {outfitEvolution.aiGenerated ? ' (AI 본인 얼굴 합성 완료)' : ''}
              </p>
              {outfitEvolution.newlyUnlockedSteps.length > 0 && (
                <p className="text-[11px] font-bold text-emerald-700 truncate">
                  해금: {outfitEvolution.newlyUnlockedSteps.map((s) => `${s.slotIcon} ${s.itemName}`).join(', ')}
                </p>
              )}
            </div>
          </div>
        )}

        {characterRewardStatus && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
            {characterRewardStatus}
          </div>
        )}

        {/* 5. NRC 스타일 라이트 루트 맵 카드 */}
        <div className="relative rounded-3xl overflow-hidden bg-slate-100 border border-slate-200 h-44 shadow-inner">
          <svg
            viewBox="0 0 360 176"
            className="w-full h-full"
            preserveAspectRatio="none"
          >
            {/* 은은한 도시 블록 라인 */}
            <path
              d="M0 44 H360 M0 88 H360 M0 132 H360 M72 0 V176 M144 0 V176 M216 0 V176 M288 0 V176"
              stroke="#e2e8f0"
              strokeWidth="2"
              fill="none"
            />
            {/* 실제 주행 경로 라인 */}
            <path
              d="M 48 128 L 118 68 L 195 104 L 260 52 L 312 118"
              stroke="#0f172a"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </svg>

          {/* 지도 위 플로팅 마커 칩 */}
          <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-white shadow-sm border border-slate-200 text-[10px] font-black text-slate-800">
            📍 {areaName}
          </span>
          <span className="absolute top-8 right-12 px-2 py-0.5 rounded-lg bg-white shadow-sm border border-slate-200 text-[10px] font-black text-slate-700">
            {distanceKm > 0 ? `${(distanceKm * 0.5).toFixed(1)} Km` : '0.5 Km'}
          </span>
          <span className="absolute bottom-4 left-24 px-2 py-0.5 rounded-lg bg-white shadow-sm border border-slate-200 text-[10px] font-black text-slate-700">
            {distanceKm > 0 ? `${distanceKm.toFixed(1)} Km` : '1.0 Km'}
          </span>
          <span className="absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-slate-950 text-white text-[10px] font-black shadow-sm">
            +{course.explorationReward}% 탐험
          </span>
        </div>

        {/* 스쳐간 라이벌 로그 */}
        <div className="text-left">
          <RivalLogList />
        </div>

        {/* 하단 액션 버튼 */}
        <div className="flex gap-2.5 pt-1">
          <Link
            to="/character-dashboard"
            className="flex-1 py-3.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-900 font-black text-xs text-center transition-all"
          >
            홈으로
          </Link>
          <Link
            to="/profile"
            className="flex-1 py-3.5 rounded-full bg-slate-950 hover:bg-slate-800 text-white font-black text-xs text-center shadow-lg transition-all"
          >
            View Progress
          </Link>
        </div>
      </section>
    </div>
  );
}
