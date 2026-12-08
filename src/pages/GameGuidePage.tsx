import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Difficulty } from '../types/course';
import {
  EXPLORER_OUTFIT_TIERS,
  LEVEL_EQUIPMENT_PROGRESSION,
} from '../services/aiCharacterService';
import { getGameProgress, getRankTitleForLevel } from '../utils/gameProgress';
import {
  calculateBaseXp,
  calculateLevelFromXp,
  difficultyMultipliers,
  levelThresholds,
} from '../utils/xp';
import { playTapSfx } from '../utils/gameAudio';

const DIFFICULTIES: Difficulty[] = ['Easy', 'Normal', 'Hard', 'Challenge'];

export default function GameGuidePage() {
  const navigate = useNavigate();
  const progress = useMemo(() => getGameProgress(), []);
  const myLevel = calculateLevelFromXp(progress.totalXp);

  const [simDistanceKm, setSimDistanceKm] = useState(5);
  const [simDifficulty, setSimDifficulty] = useState<Difficulty>('Normal');

  const simBaseAndDiffXp = calculateBaseXp(simDistanceKm, simDifficulty);
  const simConsistencyXp =
    progress.completedActivities > 0
      ? Math.min(60, 20 + progress.completedActivities * 5)
      : 20;
  const simTotalXp = simBaseAndDiffXp + simConsistencyXp;
  const simGold = Math.max(50, Math.round(simTotalXp * 0.4));

  return (
    <section className="min-h-full bg-slate-50 px-4 pt-4 pb-24 text-slate-900 font-sans select-none">
      <div className="max-w-md mx-auto space-y-4">
        {/* 1. 상단 바 */}
        <header className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              playTapSfx();
              navigate(-1);
            }}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm font-black shadow-2xs active:scale-95 transition-all cursor-pointer"
          >
            ←
          </button>
          <span className="text-xs font-black uppercase tracking-widest text-slate-900">
            GAME &amp; XP GUIDE
          </span>
          <Link
            to="/character/create"
            onClick={() => playTapSfx()}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black shadow-2xs transition-all"
          >
            스튜디오
          </Link>
        </header>

        {/* 2. 히어로 안내 카드 */}
        <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 text-white p-5 shadow-lg space-y-2">
          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-black uppercase tracking-wider">
            RunQuest PH 성장 공식
          </span>
          <h1 className="text-xl font-black tracking-tight">
            달린 거리가 곧 레벨과 장비가 됩니다
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            복잡한 HP 소모나 내구도 수리 없이, <strong>거리(km) → XP &amp; 골드 → 레벨업 → 의상·장비 해금</strong>의 직관적인 규칙으로 성장합니다.
          </p>
        </div>

        {/* 3. 러닝 XP 계산 공식 & 인터랙티브 시뮬레이터 */}
        <div className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-3">
          <div>
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <span>⚡</span>
              <span>1. 러닝 XP &amp; 골드 계산 방식</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              기본 <strong>1 km = 100 XP</strong>에 코스 난이도와 꾸준함 보너스가 더해집니다.
            </p>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="font-bold text-slate-600">기본 거리 XP</span>
              <span className="font-black text-slate-900">거리(km) × 100 XP</span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold text-slate-600">난이도 배율</span>
              <span className="font-black text-emerald-700">
                Easy ×1.0 · Normal ×1.2 · Hard ×1.5 · Challenge ×2.0
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold text-slate-600">꾸준함 보너스</span>
              <span className="font-black text-amber-600">완료 횟수별 최대 +60 XP</span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold text-slate-600">획득 골드 (상자)</span>
              <span className="font-black text-slate-900">max(50G, 총 XP × 40%)</span>
            </div>
          </div>

          {/* 인터랙티브 XP 미리보기 계산기 */}
          <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-black text-emerald-900">🧮 예상 보상 계산기</span>
              <span className="font-black text-emerald-700">{simDistanceKm} km 러닝 시</span>
            </div>

            <input
              type="range"
              min={1}
              max={21}
              step={1}
              value={simDistanceKm}
              onChange={(e) => setSimDistanceKm(Number(e.target.value))}
              className="w-full accent-emerald-600 cursor-pointer"
            />

            <div className="grid grid-cols-4 gap-1">
              {DIFFICULTIES.map((diff) => (
                <button
                  key={diff}
                  type="button"
                  onClick={() => {
                    playTapSfx();
                    setSimDifficulty(diff);
                  }}
                  className={`py-1.5 rounded-xl text-[10px] font-black transition-all cursor-pointer ${
                    simDifficulty === diff
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {diff} (×{difficultyMultipliers[diff]})
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 text-center">
              <div className="rounded-xl bg-white border border-emerald-200 p-2">
                <span className="text-[10px] font-bold text-slate-400 block">예상 획득 XP</span>
                <span className="text-base font-black text-emerald-700">+{simTotalXp} XP</span>
              </div>
              <div className="rounded-xl bg-white border border-amber-200 p-2">
                <span className="text-[10px] font-bold text-slate-400 block">예상 러닝 골드</span>
                <span className="text-base font-black text-amber-600">+{simGold} G</span>
              </div>
            </div>
          </div>
        </div>

        {/* 4. 레벨업 기준표 (Lv.1 ~ Lv.10) */}
        <div className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <span>🏅</span>
              <span>2. 레벨업 기준표 (Lv.1 ~ Lv.10)</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
              현재 Lv.{myLevel}
            </span>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="py-2 px-3 font-black">레벨</th>
                  <th className="py-2 px-3 font-black">누적 XP</th>
                  <th className="py-2 px-3 font-black">환산 거리</th>
                  <th className="py-2 px-3 font-black">등급 칭호</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {levelThresholds.map((xp, idx) => {
                  const lvl = idx + 1;
                  const isCurrent = lvl === myLevel;
                  return (
                    <tr
                      key={lvl}
                      className={isCurrent ? 'bg-emerald-50 font-black text-emerald-900' : 'bg-white'}
                    >
                      <td className="py-1.5 px-3 font-black">
                        Lv.{lvl} {isCurrent && '◀'}
                      </td>
                      <td className="py-1.5 px-3 font-mono">{xp.toLocaleString()} XP</td>
                      <td className="py-1.5 px-3">~{Math.round(xp / 100)} km</td>
                      <td className="py-1.5 px-3">{getRankTitleForLevel(lvl)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 5. 의상 티어 (Tier 1 ~ Tier 4) */}
        <div className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-3">
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <span>👕</span>
            <span>3. 레벨 구간별 의상 진화 (Tier 1 ~ 4)</span>
          </h2>
          <div className="grid grid-cols-2 gap-2.5">
            {EXPLORER_OUTFIT_TIERS.map((tier) => (
              <div
                key={tier.id}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  <img
                    src={tier.fallbackImage}
                    alt={tier.outfitName}
                    className="w-10 h-10 rounded-xl object-cover object-top border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0">
                    <span className="text-[10px] font-black text-emerald-700 block">
                      Tier {tier.tierNumber} · Lv.{tier.minLevel}
                      {tier.maxLevel < 99 ? `~${tier.maxLevel}` : '+'}
                    </span>
                    <p className="text-xs font-black text-slate-900 truncate">{tier.rankName}</p>
                  </div>
                </div>
                <p className="text-[11px] font-bold text-slate-800 leading-snug">
                  {tier.outfitName}
                </p>
                <p className="text-[10px] text-slate-500 leading-snug">{tier.outfitSummary}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 6. 1레벨 단위 장비 해금 규칙 & 단순화 안내 */}
        <div className="rounded-3xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-2.5">
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <span>🛡️</span>
            <span>4. 장비 해금 및 RPG 수치 안내</span>
          </h2>
          <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4 leading-relaxed">
            <li>
              <strong>자동 해금 + 상점 구매</strong>: Lv.1~Lv.10 총{' '}
              <strong>{LEVEL_EQUIPMENT_PROGRESSION.length}종 장비</strong>는 해당 레벨 퀘스트 달성 시 해금(<strong>+100G 보너스</strong>)되거나, 보유 골드로 미리 구매해 장착할 수 있습니다.
            </li>
            <li>
              <strong>외형 티어 연동</strong>: 장착한 장비 중 가장 높은 티어에 맞춰 캐릭터 의상 등급이 자동 반영됩니다.
            </li>
            <li>
              <strong>HP·내구도 UI 단순화</strong>: 달리기에 방해되는 복잡한 체력 소모·수리 골드 차감은 화면에서 제거하고 <strong>거리·XP·레벨·장비 수집</strong>에 집중했습니다.
            </li>
          </ul>
        </div>

        {/* 하단 바로가기 */}
        <div className="grid grid-cols-2 gap-2.5">
          <Link
            to="/character/create"
            className="py-3.5 rounded-2xl bg-slate-900 text-white text-xs font-black text-center shadow-sm"
          >
            🎨 아바타 스튜디오
          </Link>
          <Link
            to="/character-dashboard"
            className="py-3.5 rounded-2xl bg-emerald-600 text-white text-xs font-black text-center shadow-sm"
          >
            🏠 홈으로 돌아가기
          </Link>
        </div>
      </div>
    </section>
  );
}
