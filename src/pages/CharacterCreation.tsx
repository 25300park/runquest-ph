import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { mockCharacters } from '../data/mockCharacters';
import { createCharacter } from '../services/characterService';
import {
  acquireAndEquipLevelGear,
  CHARACTER_GENERATION_RULES,
  EXPLORER_OUTFIT_TIERS,
  generateAnimeExplorerCharacter,
  getConfiguredGeminiApiKey,
  getExplorerOutfitTier,
  getExplorerOutfitTierByNumber,
  getModularGearState,
  getSavedFaceProfile,
  LEVEL_EQUIPMENT_PROGRESSION,
  normalizeUploadedFacePhoto,
  setConfiguredGeminiApiKey,
  toggleEquipLevelGear,
} from '../services/aiCharacterService';
import {
  clearCustomCharacterVideo,
  getPreferredCharacterDisplayMode,
  loadCustomCharacterVideoUrl,
  saveCustomCharacterVideo,
  setPreferredCharacterDisplayMode,
} from '../utils/customMediaStorage';
import {
  getGameProgress,
  getRunnerName,
  getSelectedCharacterId,
  setCharacterLevelForGrowth,
  setRunnerName,
  setSelectedCharacterId,
} from '../utils/gameProgress';
import { calculateLevelFromXp } from '../utils/xp';
import { playTapSfx } from '../utils/gameAudio';

type StudioSection = 'gear' | 'photo' | 'video' | 'profile';
type GearFilter = 'all' | 'early' | 'mid' | 'late';

export default function CharacterCreation() {
  const navigate = useNavigate();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const [activeSection, setActiveSection] = useState<StudioSection>('gear');
  const [gearFilter, setGearFilter] = useState<GearFilter>('all');

  const [currentLevel, setCurrentLevel] = useState(() => {
    const p = getGameProgress();
    return calculateLevelFromXp(p.totalXp);
  });
  const currentLevelTier = getExplorerOutfitTier(currentLevel);

  const [modularGearState, setModularGearState] = useState(() =>
    getModularGearState(currentLevel)
  );

  const [name, setName] = useState(() => getRunnerName());
  const [selectedClassId, setSelectedClassIdState] = useState(() => getSelectedCharacterId());

  const [selectedTierNumber, setSelectedTierNumber] = useState<1 | 2 | 3 | 4>(() => {
    const savedAvatar =
      typeof window !== 'undefined' ? window.localStorage.getItem('runquest-selected-avatar') : null;
    if (savedAvatar?.includes('tier-2')) return 2;
    if (savedAvatar?.includes('tier-3')) return 3;
    if (savedAvatar?.includes('tier-4')) return 4;
    if (savedAvatar?.includes('tier-1')) return 1;
    return 1;
  });

  const activeTier = getExplorerOutfitTierByNumber(selectedTierNumber);

  const [selectedAvatar, setSelectedAvatar] = useState<string>(() => {
    const saved =
      typeof window !== 'undefined' ? window.localStorage.getItem('runquest-selected-avatar') : null;
    if (
      saved &&
      (saved.startsWith('data:image/') || saved.startsWith('/images/explorer-tiers/'))
    ) {
      return saved;
    }
    return EXPLORER_OUTFIT_TIERS[0].fallbackImage;
  });

  const [customVideoUrl, setCustomVideoUrl] = useState<string | null>(null);
  const [displayMode, setDisplayMode] = useState<'video' | 'image'>(() =>
    getPreferredCharacterDisplayMode()
  );

  const [facePreviewUrl, setFacePreviewUrl] = useState<string | null>(null);
  const [uploadedPhotoData, setUploadedPhotoData] = useState<{
    base64Data: string;
    mimeType: string;
    fileName: string;
  } | null>(null);
  const [traitNotes, setTraitNotes] = useState(() => {
    const savedProfile = getSavedFaceProfile();
    return savedProfile?.detectedTraitsSummary ?? '';
  });

  const [showApiConfig, setShowApiConfig] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(() => getConfiguredGeminiApiKey());

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    void loadCustomCharacterVideoUrl().then((url) => {
      if (url) {
        setCustomVideoUrl(url);
        setDisplayMode(getPreferredCharacterDisplayMode());
      }
    });
  }, []);

  function handleStepLevelUp(nextLevel: number) {
    playTapSfx();
    const clamped = Math.max(1, Math.min(10, nextLevel));
    setCharacterLevelForGrowth(clamped);
    setCurrentLevel(clamped);
    const res = acquireAndEquipLevelGear(clamped, 'quest', clamped);
    setModularGearState(res.state);
    setSelectedTierNumber(res.appliedTier.tierNumber);
    setSelectedAvatar(res.appliedTier.fallbackImage);
    setStatus(`🎉 Lv.${clamped} 달성! ${res.message}`);
  }

  function handleAcquireGear(targetLevel: number, method: 'quest' | 'gold') {
    playTapSfx();
    const res = acquireAndEquipLevelGear(targetLevel, method, currentLevel);
    setModularGearState(res.state);
    if (res.success) {
      setSelectedTierNumber(res.appliedTier.tierNumber);
      setSelectedAvatar(res.appliedTier.fallbackImage);
    }
    setStatus(res.message);
  }

  function handleToggleEquipGear(targetLevel: number) {
    playTapSfx();
    const res = toggleEquipLevelGear(targetLevel, currentLevel);
    setModularGearState(res.state);
    setSelectedTierNumber(res.appliedTier.tierNumber);
    setSelectedAvatar(res.appliedTier.fallbackImage);
    const gearObj = LEVEL_EQUIPMENT_PROGRESSION.find((g) => g.level === targetLevel);
    setStatus(
      res.isEquipped
        ? `✨ [Lv.${targetLevel} ${gearObj?.itemName}] 장착 완료!`
        : `👕 [Lv.${targetLevel} ${gearObj?.itemName}] 장착 해제`
    );
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setStatus('📸 얼굴 사진 특징을 분석하고 있습니다...');
    try {
      const normalized = await normalizeUploadedFacePhoto(file);
      setFacePreviewUrl(normalized.previewDataUrl);
      setUploadedPhotoData({
        base64Data: normalized.base64Data,
        mimeType: normalized.mimeType,
        fileName: file.name,
      });

      await triggerAiGeneration({
        base64Data: normalized.base64Data,
        mimeType: normalized.mimeType,
        fileName: file.name,
        tierNumber: selectedTierNumber,
      });
    } catch (err) {
      setStatus(
        err instanceof Error ? `⚠️ ${err.message}` : '⚠️ 사진 처리 중 오류가 발생했습니다.'
      );
    } finally {
      e.target.value = '';
    }
  }

  async function handleVideoSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('video/')) {
      setStatus('⚠️ 동영상 파일(MP4, WebM, MOV 등)을 선택해 주세요.');
      return;
    }

    setStatus('🎬 나만의 캐릭터 모션 영상을 적용하고 있습니다...');
    try {
      const videoUrl = await saveCustomCharacterVideo(file);
      setCustomVideoUrl(videoUrl);
      setDisplayMode('video');
      setStatus(`🎬 캐릭터 모션 영상(${file.name})이 적용되었습니다!`);
    } catch (err) {
      setStatus(
        err instanceof Error ? `⚠️ ${err.message}` : '⚠️ 영상 저장 중 오류가 발생했습니다.'
      );
    } finally {
      e.target.value = '';
    }
  }

  async function handleRemoveCustomVideo() {
    await clearCustomCharacterVideo();
    setCustomVideoUrl(null);
    setDisplayMode('image');
    setStatus('🖼️ 캐릭터 일러스트 모드로 전환되었습니다.');
  }

  function handleDownloadCharacterImage() {
    playTapSfx();
    const a = document.createElement('a');
    a.href = selectedAvatar;
    a.download = `${(name.trim() || 'runquest-explorer').replace(/\s+/g, '-')}-tier-${selectedTierNumber}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setStatus('📥 캐릭터 일러스트 이미지를 저장했습니다!');
  }

  async function triggerAiGeneration(params: {
    base64Data: string;
    mimeType: string;
    fileName: string;
    tierNumber: 1 | 2 | 3 | 4;
  }) {
    setIsGenerating(true);
    const targetTier = getExplorerOutfitTierByNumber(params.tierNumber);
    setStatus(
      `🎨 애니메이션 RPG 탐험가 화풍 + [${targetTier.outfitName}] 복장으로 캐릭터화 중...`
    );

    try {
      if (apiKeyInput.trim() !== getConfiguredGeminiApiKey()) {
        setConfiguredGeminiApiKey(apiKeyInput);
      }

      const result = await generateAnimeExplorerCharacter({
        base64Data: params.base64Data,
        mimeType: params.mimeType,
        fileName: params.fileName,
        level: targetTier.minLevel,
        traitNotes,
      });

      setSelectedAvatar(result.avatarUrl);
      setDisplayMode('image');
      setPreferredCharacterDisplayMode('image');
      setStatus(
        result.mode === 'gemini-ai'
          ? `✨ Gemini AI 변환 완료! (${result.tier.titleKo})`
          : `✨ 애니메이션 RPG 탐험가 캐릭터 변환 완료! (${result.tier.titleKo})`
      );
    } catch {
      setSelectedAvatar(targetTier.fallbackImage);
      setStatus(`✨ 애니메이션 RPG 탐험가 캐릭터가 준비되었습니다!`);
    } finally {
      setIsGenerating(false);
    }
  }

  function handleSelectTier(tierNumber: 1 | 2 | 3 | 4) {
    playTapSfx();
    setSelectedTierNumber(tierNumber);
    const tier = getExplorerOutfitTierByNumber(tierNumber);
    const savedProfile = getSavedFaceProfile();
    const cachedTierAvatar = savedProfile?.generatedTierImages?.[tierNumber];
    setSelectedAvatar(cachedTierAvatar || tier.fallbackImage);
    setStatus(`👕 [Tier ${tierNumber} • ${tier.outfitName}] 적용됨`);
  }

  async function handleSaveCharacter() {
    if (!selectedAvatar || !name.trim()) return;

    setIsSaving(true);
    setStatus('저장 중입니다...');

    try {
      const cleanName = name.trim();
      const cleanAvatar = selectedAvatar;

      setRunnerName(cleanName);
      setSelectedCharacterId(selectedClassId);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('runquest-selected-avatar', cleanAvatar);
        window.localStorage.setItem(
          'runquest-selected-outfit-tier',
          String(selectedTierNumber)
        );
        window.dispatchEvent(new Event('storage'));
        window.dispatchEvent(
          new CustomEvent('runquest-avatar-updated', {
            detail: {
              avatarUrl: cleanAvatar,
              name: cleanName,
              classId: selectedClassId,
              outfitTier: selectedTierNumber,
            },
          })
        );
      }

      try {
        await createCharacter({
          name: cleanName,
          avatarBaseUrl: cleanAvatar,
        });
      } catch {
        // Offline/guest safe
      }

      setStatus('✅ 저장되었습니다! 대시보드로 이동합니다...');
      setTimeout(() => {
        navigate('/character-dashboard');
      }, 300);
    } catch {
      navigate('/character-dashboard');
    } finally {
      setIsSaving(false);
    }
  }

  const filteredGears = LEVEL_EQUIPMENT_PROGRESSION.filter((step) => {
    if (gearFilter === 'early') return step.level <= 3;
    if (gearFilter === 'mid') return step.level >= 4 && step.level <= 6;
    if (gearFilter === 'late') return step.level >= 7;
    return true;
  });

  return (
    <section className="min-h-screen bg-slate-50 px-4 py-4 text-slate-900 font-sans pb-28 select-none">
      <div className="max-w-md mx-auto space-y-4">
        {/* 1. 상단 바 (← AVATAR 💾) */}
        <header className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center text-sm font-black shadow-2xs active:scale-95 transition-all cursor-pointer"
          >
            ←
          </button>
          <span className="text-xs font-black uppercase tracking-widest text-slate-900">
            AVATAR STUDIO
          </span>
          <button
            type="button"
            onClick={handleSaveCharacter}
            disabled={!selectedAvatar || !name.trim() || isSaving || isGenerating}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-sm active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            {isSaving ? '저장 중' : '💾 저장'}
          </button>
        </header>

        {/* 2. 3열 페데스탈 쇼케이스 스테이지 (참고 이미지 중앙 화면 구조) */}
        <div className="rounded-3xl bg-white border border-slate-200/80 p-3.5 shadow-md">
          <div className="grid grid-cols-[54px_1fr_54px] items-center gap-2">
            {/* 좌측 세로 카테고리 버튼 4종 */}
            <div className="flex flex-col gap-2">
              {[
                { id: 'gear' as const, icon: '👕', label: '의상' },
                { id: 'photo' as const, icon: '📸', label: '사진' },
                { id: 'video' as const, icon: '🎬', label: '영상' },
                { id: 'profile' as const, icon: '⚙️', label: '설정' },
              ].map((tab) => {
                const isActive = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      playTapSfx();
                      setActiveSection(tab.id);
                    }}
                    className={`py-2 px-1 rounded-2xl border flex flex-col items-center gap-0.5 text-[10px] font-black transition-all cursor-pointer ${
                      isActive
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-sm">{tab.icon}</span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 중앙 원형 페데스탈 위 캐릭터 */}
            <div className="flex flex-col items-center">
              <div className="relative w-44 h-52 rounded-3xl overflow-hidden bg-gradient-to-b from-sky-100 via-emerald-50 to-slate-100 border border-emerald-200 shadow-inner">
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
                    src={selectedAvatar}
                    alt="Explorer Avatar"
                    onError={(e) => {
                      (e.target as HTMLImageElement).src = activeTier.fallbackImage;
                    }}
                    className={`w-full h-full object-cover object-top transition-all ${
                      isGenerating ? 'blur-sm scale-105 opacity-75' : ''
                    }`}
                  />
                )}
                {isGenerating && (
                  <div className="absolute inset-0 bg-slate-950/60 flex flex-col items-center justify-center text-white text-xs font-black">
                    <div className="w-7 h-7 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin mb-1.5" />
                    생성 중...
                  </div>
                )}
              </div>
              {/* 페데스탈 링 */}
              <div className="w-36 h-3 -mt-1.5 rounded-full bg-gradient-to-r from-emerald-300 via-teal-400 to-emerald-300 opacity-75 blur-[1px]" />
              <p className="text-[11px] font-black text-slate-900 mt-1.5">
                {name.trim() || 'Runner'} · Lv.{currentLevel}
              </p>
              <p className="text-[10px] font-bold text-emerald-700">{activeTier.outfitName}</p>
            </div>

            {/* 우측 세로 스탯/액션 뱃지 */}
            <div className="flex flex-col gap-2">
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-2 text-center">
                <span className="text-sm block">⭐</span>
                <span className="text-[10px] font-black text-amber-800 block">
                  Tier {activeTier.tierNumber}
                </span>
              </div>
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-2 text-center">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px] mx-auto">
                  G
                </span>
                <span className="text-[10px] font-black text-slate-800 block mt-0.5">
                  {modularGearState.goldBalance}G
                </span>
              </div>
              <button
                type="button"
                onClick={handleDownloadCharacterImage}
                className="rounded-2xl bg-slate-900 hover:bg-slate-800 text-white p-2 text-center cursor-pointer active:scale-95 transition-all"
                title="이미지 저장"
              >
                <span className="text-sm block">📥</span>
                <span className="text-[9px] font-black block">저장</span>
              </button>
              <Link
                to="/guide"
                onClick={() => playTapSfx()}
                className="rounded-2xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 p-2 text-center active:scale-95 transition-all"
                title="레벨·장비·XP 계산 방식 설명 보기"
              >
                <span className="text-sm block">📖</span>
                <span className="text-[9px] font-black block">가이드</span>
              </Link>
            </div>
          </div>
        </div>

        {/* 상태 메시지 */}
        {status && (
          <p className="text-center text-[11px] font-black text-emerald-800 bg-emerald-50 border border-emerald-200 py-2 px-3 rounded-2xl">
            {status}
          </p>
        )}

        {/* 3. 선택된 섹션 콘텐츠 */}
        {activeSection === 'gear' && (
          <div className="space-y-3">
            {/* 레벨 필터 칩 (All / Lv.1~3 / Lv.4~6 / Lv.7~10) */}
            <div className="flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'all' as const, label: 'All' },
                  { id: 'early' as const, label: 'Lv.1~3' },
                  { id: 'mid' as const, label: 'Lv.4~6' },
                  { id: 'late' as const, label: 'Lv.7~10' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setGearFilter(f.id)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-black transition-all cursor-pointer ${
                      gearFilter === f.id
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => handleStepLevelUp(currentLevel + 1)}
                disabled={currentLevel >= 10}
                className="px-2.5 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 text-[10px] font-black shrink-0 disabled:opacity-40 cursor-pointer"
              >
                ⚡ +1 Lv
              </button>
            </div>

            {/* 의상 티어 1~4 퀵 미리보기 스트립 */}
            <div className="grid grid-cols-4 gap-1.5">
              {EXPLORER_OUTFIT_TIERS.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => handleSelectTier(tier.tierNumber)}
                  className={`rounded-2xl p-1.5 border text-center transition-all cursor-pointer ${
                    selectedTierNumber === tier.tierNumber
                      ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <img
                    src={tier.fallbackImage}
                    alt={tier.outfitName}
                    className="w-full aspect-square rounded-xl object-cover object-top"
                  />
                  <span className="text-[9px] font-black text-slate-700 block mt-1">
                    Tier {tier.tierNumber}
                  </span>
                </button>
              ))}
            </div>

            {/* 2열 장비 카드 그리드 (참고 이미지 하단 2열 카드 스타일) */}
            <div className="grid grid-cols-2 gap-2.5">
              {filteredGears.map((step) => {
                const isOwned = modularGearState.ownedLevels.includes(step.level);
                const isEquipped = modularGearState.equippedLevels.includes(step.level);

                return (
                  <div
                    key={step.level}
                    className={`rounded-2xl p-3 border bg-white shadow-xs flex flex-col justify-between gap-2 transition-all ${
                      isEquipped
                        ? 'border-emerald-400 ring-1 ring-emerald-400/50'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black text-slate-400">
                        LV.{step.level}
                      </span>
                      {isEquipped && (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                          착용 중
                        </span>
                      )}
                    </div>

                    <div className="py-1.5 flex flex-col items-center text-center">
                      <span className="text-3xl mb-1">{step.slotIcon}</span>
                      <p className="text-xs font-black text-slate-900 line-clamp-2 leading-snug min-h-[2rem] flex items-center">
                        {step.itemName}
                      </p>
                      <p className="text-[10px] text-slate-500 line-clamp-1 mt-0.5">
                        {step.statBonusText}
                      </p>
                    </div>

                    {!isOwned ? (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => handleAcquireGear(step.level, 'quest')}
                          className="flex-1 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black cursor-pointer"
                        >
                          해금
                        </button>
                        {step.priceGold > 0 && (
                          <button
                            type="button"
                            onClick={() => handleAcquireGear(step.level, 'gold')}
                            className="px-2 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-[10px] font-black cursor-pointer"
                          >
                            {step.priceGold}G
                          </button>
                        )}
                      </div>
                    ) : step.level === 1 ? (
                      <span className="py-1.5 text-center rounded-xl bg-slate-100 text-[10px] font-bold text-slate-500">
                        기본 복장
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleToggleEquipGear(step.level)}
                        className={`w-full py-1.5 rounded-xl text-[10px] font-black cursor-pointer ${
                          isEquipped
                            ? 'bg-slate-100 text-slate-700'
                            : 'bg-emerald-600 text-white'
                        }`}
                      >
                        {isEquipped ? '해제' : '장착하기'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeSection === 'photo' && (
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-black text-slate-900">
                  📸 내 얼굴 사진 → AI 캐릭터화
                </h2>
                <p className="text-[11px] text-slate-500">
                  셀카 또는 앨범 사진을 올리면 Lv.{currentLevelTier.minLevel} 탐험가로 변환됩니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowApiConfig((prev) => !prev)}
                className="text-[10px] font-bold text-slate-500 underline cursor-pointer"
              >
                ⚙️ AI 키
              </button>
            </div>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="user"
              onChange={handleFileSelect}
              className="hidden"
            />
            <input
              ref={albumInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileSelect}
              className="hidden"
            />

            {facePreviewUrl && (
              <div className="flex items-center gap-2.5 bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
                <img
                  src={facePreviewUrl}
                  alt="Uploaded Face"
                  className="w-11 h-11 rounded-xl object-cover"
                />
                <span className="text-xs font-bold text-slate-700">
                  업로드된 얼굴 특징 반영 완료
                </span>
              </div>
            )}

            <input
              type="text"
              value={traitNotes}
              onChange={(e) => setTraitNotes(e.target.value)}
              placeholder="특징 키워드 (예: 동그란 안경, 짧은 흑발, 미소)"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-emerald-600"
            />

            {showApiConfig && (
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => {
                  setApiKeyInput(e.target.value);
                  setConfiguredGeminiApiKey(e.target.value);
                }}
                placeholder="AIzaSy... (Google AI Studio API Key)"
                className="w-full rounded-xl bg-slate-900 text-white px-3 py-2 text-xs font-mono"
              />
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="py-3 rounded-2xl bg-emerald-600 text-white font-black text-xs cursor-pointer"
              >
                📷 셀카 촬영
              </button>
              <button
                type="button"
                onClick={() => albumInputRef.current?.click()}
                className="py-3 rounded-2xl bg-teal-600 text-white font-black text-xs cursor-pointer"
              >
                🖼️ 앨범 선택
              </button>
            </div>

            {uploadedPhotoData && (
              <button
                type="button"
                onClick={() => {
                  void triggerAiGeneration({
                    ...uploadedPhotoData,
                    tierNumber: selectedTierNumber,
                  });
                }}
                className="w-full py-2.5 rounded-xl bg-slate-900 text-white font-black text-xs cursor-pointer"
              >
                ✨ 현재 의상(Tier {selectedTierNumber})으로 재변환
              </button>
            )}
          </div>
        )}

        {activeSection === 'video' && (
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <h2 className="text-sm font-black text-slate-900">
              🎬 달리는 캐릭터 모션 영상 적용
            </h2>
            <p className="text-[11px] text-slate-500">
              캐릭터 이미지를 저장해 만든 달리는 영상을 올리면 홈과 랜딩페이지에 즉시 반영됩니다.
            </p>

            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*"
              onChange={handleVideoSelect}
              className="hidden"
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleDownloadCharacterImage}
                className="py-3 rounded-2xl bg-slate-100 text-slate-800 font-black text-xs cursor-pointer"
              >
                📥 이미지 저장
              </button>
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="py-3 rounded-2xl bg-emerald-600 text-white font-black text-xs cursor-pointer"
              >
                🎬 영상 올리기
              </button>
            </div>

            {customVideoUrl && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setDisplayMode('video');
                    setPreferredCharacterDisplayMode('video');
                  }}
                  className={`flex-1 py-2 rounded-xl text-xs font-black cursor-pointer ${
                    displayMode === 'video'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  영상 모드
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDisplayMode('image');
                    setPreferredCharacterDisplayMode('image');
                  }}
                  className={`flex-1 py-2 rounded-xl text-xs font-black cursor-pointer ${
                    displayMode === 'image'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  이미지 모드
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemoveCustomVideo()}
                  className="px-3 py-2 rounded-xl bg-rose-100 text-rose-700 text-xs font-black cursor-pointer"
                >
                  삭제
                </button>
              </div>
            )}

            <Link
              to="/"
              className="block w-full py-2.5 text-center rounded-xl bg-slate-900 text-amber-300 text-xs font-black"
            >
              🌟 랜딩페이지(/)에서 영상 확인 →
            </Link>
          </div>
        )}

        {activeSection === 'profile' && (
          <div className="space-y-3">
            <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <label className="block">
                <span className="text-[10px] font-black uppercase text-slate-400 block mb-1">
                  Explorer Nickname
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={15}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900"
                />
              </label>

              <div>
                <span className="text-[10px] font-black uppercase text-slate-400 block mb-1.5">
                  Explorer Class
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {mockCharacters.map((cls) => (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => setSelectedClassIdState(cls.id)}
                      className={`py-2 px-2 rounded-xl border text-center text-[11px] font-black cursor-pointer ${
                        cls.id === selectedClassId
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {cls.name.replace('The ', '')}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
              <span className="text-xs font-black text-slate-900 block">
                📜 캐릭터 생성 표준 규칙
              </span>
              {CHARACTER_GENERATION_RULES.map((rule) => (
                <div key={rule.id} className="text-[11px] text-slate-600 flex gap-2">
                  <span>{rule.icon}</span>
                  <span>
                    <strong className="text-slate-800">{rule.title}</strong>: {rule.description}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
