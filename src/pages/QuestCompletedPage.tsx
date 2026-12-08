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
import { LEVEL_EQUIPMENT_PROGRESSION } from '../services/aiCharacterService';
import { calculateLevelFromXp, getCurrentLevelBaseXp, getNextLevelXp } from '../utils/xp';
import { playLevelUpFanfare, playLootBoxOpenSfx } from '../utils/gameAudio';

function formatElapsedTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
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
    setProgressUpdate(completeActivityProgress(course, summary));
    degradeEquipmentOnRun(summary.distanceKm);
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

  const totalXpAfter = progressUpdate.progress.totalXp;
  const effectiveLevel = calculateLevelFromXp(totalXpAfter);
  const levelBaseXp = getCurrentLevelBaseXp(totalXpAfter);
  const nextLevelXp = getNextLevelXp(totalXpAfter);
  const levelProgressPercent =
    nextLevelXp <= totalXpAfter
      ? 100
      : Math.round(((totalXpAfter - levelBaseXp) / (nextLevelXp - levelBaseXp)) * 100);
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
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayedXp(Math.round(target * eased));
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
      { id: Date.now() + 1, icon: '🪙', left: 22 },
      { id: Date.now() + 2, icon: '✨', left: 42 },
      { id: Date.now() + 3, icon: '⚔️', left: 62 },
      { id: Date.now() + 4, icon: '🏅', left: 80 },
    ]);
    setTimeout(() => setLootParticles([]), 1000);
  }

  return (
    <section className="min-h-full space-y-5 bg-[#111816] px-4 py-8 text-center text-stone-50 pb-24">
      <div className="mx-auto grid h-20 w-20 place-items-center rounded-full border-4 border-amber-200 bg-quest-teal text-3xl font-black shadow-[0_0_34px_rgba(20,184,166,0.45)] animate-rq-squash-pop">
        +{displayedXp}
      </div>
      <div>
        <p className="text-sm font-black uppercase text-amber-200">Quest completed</p>
        <h1 className="mt-2 text-3xl font-black text-stone-50">You cleared {courseName}.</h1>
        <p className="mt-2 text-sm text-stone-300">
          <strong className="text-amber-300">+{displayedXp} XP</strong> 획득 · {areaName} 탐험도 상승!
        </p>
      </div>

      {/* 실시간 롤링 XP 게이지 */}
      <div className="rounded-2xl border border-stone-800 bg-stone-900/90 p-4 text-left space-y-2">
        <div className="flex items-center justify-between text-xs font-black">
          <span className="text-amber-300">🏅 Level {effectiveLevel}</span>
          <span className="text-stone-300 font-mono">{levelProgressPercent}%</span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-stone-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-400 to-amber-300 transition-all duration-1000 ease-out"
            style={{ width: `${levelProgressPercent}%` }}
          />
        </div>
      </div>

      {/* 인터랙티브 보물상자 개봉 카드 */}
      <div className="relative rounded-3xl border border-amber-400/40 bg-gradient-to-br from-stone-900 via-amber-950/30 to-stone-900 p-5 shadow-xl overflow-hidden">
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
            className="w-full flex flex-col items-center justify-center gap-2 py-2 cursor-pointer group active:scale-95 transition-all"
          >
            <span className="text-5xl animate-bounce drop-shadow-[0_0_18px_rgba(251,191,36,0.5)]">
              🎁
            </span>
            <span className="text-sm font-black text-amber-300">
              퀘스트 보상 상자 도착!
            </span>
            <span className="px-4 py-1.5 rounded-full bg-amber-400 text-stone-950 text-xs font-black shadow-md group-hover:bg-amber-300">
              터치해서 상자 열기 ✨
            </span>
          </button>
        ) : (
          <div className="space-y-3 animate-rq-squash-pop">
            <div className="flex items-center justify-center gap-2 text-amber-300">
              <span className="text-2xl">🎉</span>
              <span className="text-sm font-black uppercase tracking-wider">보상 획득 완료!</span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-stone-950/80 border border-stone-800 p-2.5">
                <p className="text-[10px] font-bold text-stone-400">획득 XP</p>
                <p className="text-sm font-black text-emerald-400 mt-0.5">+{xpEarned}</p>
              </div>
              <div className="rounded-xl bg-stone-950/80 border border-stone-800 p-2.5">
                <p className="text-[10px] font-bold text-stone-400">러닝 골드</p>
                <p className="text-sm font-black text-amber-300 mt-0.5">+{goldReward}G</p>
              </div>
              <div className="rounded-xl bg-stone-950/80 border border-stone-800 p-2.5">
                <p className="text-[10px] font-bold text-stone-400">장비 티어</p>
                <p className="text-xs font-black text-cyan-300 mt-0.5 truncate">
                  {unlockedGear.slotIcon} {unlockedGear.itemName}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {progressUpdate.didLevelUp && (
        <div className="animate-rq-squash-pop rounded-2xl border border-amber-200 bg-amber-300 px-4 py-3 text-stone-950 shadow-[0_0_34px_rgba(250,204,21,0.28)]">
          <p className="text-xs font-black uppercase">Level Up! 🎉</p>
          <p className="mt-1 text-xl font-black">
            Level {progressUpdate.previousLevel} → {progressUpdate.currentLevel}
          </p>
        </div>
      )}
      {characterRewardStatus && (
        <div className="rounded-2xl border border-teal-200/30 bg-teal-950/30 px-4 py-3 text-sm font-bold text-teal-100">
          {characterRewardStatus}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 text-left">
        <div className="rounded-2xl bg-stone-900 p-4">
          <p className="text-sm text-stone-500">Distance</p>
          <p className="text-xl font-black">{distanceKm.toFixed(2)} km</p>
        </div>
        <div className="rounded-2xl bg-stone-900 p-4">
          <p className="text-sm text-stone-500">Time</p>
          <p className="text-xl font-black">{formatElapsedTime(durationSeconds)}</p>
        </div>
        <div className="rounded-2xl bg-stone-900 p-4">
          <p className="text-sm text-stone-500">XP earned</p>
          <p className="text-xl font-black text-amber-200">{xpEarned}</p>
        </div>
        <div className="rounded-2xl bg-stone-900 p-4">
          <p className="text-sm text-stone-500">Area progress</p>
          <p className="text-xl font-black">+{course.explorationReward}%</p>
        </div>
      </div>
      <div className="rounded-2xl border border-stone-700 bg-stone-900 p-4 text-left">
        <p className="text-xs font-black uppercase text-amber-200">XP breakdown</p>
        <div className="mt-3 grid gap-2 text-sm text-stone-300">
          <div className="flex justify-between">
            <span>Distance XP</span>
            <span>{progressUpdate.reward.baseXp}</span>
          </div>
          <div className="flex justify-between">
            <span>{course.difficulty} route bonus</span>
            <span>{progressUpdate.reward.difficultyBonusXp}</span>
          </div>
          <div className="flex justify-between">
            <span>Consistency bonus</span>
            <span>{progressUpdate.reward.consistencyBonusXp}</span>
          </div>
        </div>
      </div>

      {/* Phase 7: 스쳐간 라이벌 로그 리스트 */}
      <div className="text-left">
        <RivalLogList />
      </div>

      <Link
        to="/profile"
        className="block rounded-2xl border border-amber-200 bg-amber-300 px-4 py-4 font-black text-stone-950"
      >
        View Progress
      </Link>
    </section>
  );
}
