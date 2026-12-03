// src/utils/gamification.js

/**
 * Progressive level curve:
 * Cumulative XP for level L = 50 * L * (L - 1)
 * L1: 0, L2: 100, L3: 300, L5: 1000, L10: 4500, L20: 19000
 */
export function calculateLevelFromXp(xp = 0) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor((1 + Math.sqrt(1 + (8 * safeXp) / 100)) / 2));
}

export function calculateLevelProgress(xp = 0) {
  const safeXp = Math.max(0, Number(xp) || 0);
  const level = calculateLevelFromXp(safeXp);
  const currentLevelStart = 50 * level * (level - 1);
  const nextLevelStart = 50 * (level + 1) * level;
  const currentLevelXp = safeXp - currentLevelStart;
  const nextLevelXp = nextLevelStart - currentLevelStart; // 100 * level
  const percentage = Math.min(100, Math.round((currentLevelXp / nextLevelXp) * 100));

  let rankKey = 'RANK_NOVICE';
  let rankColor = '#94a3b8';

  if (level >= 20) {
    rankKey = 'RANK_MASTER';
    rankColor = '#ef4444';
  } else if (level >= 10) {
    rankKey = 'RANK_SCHOLAR';
    rankColor = '#8b5cf6';
  } else if (level >= 5) {
    rankKey = 'RANK_EXPLORER';
    rankColor = '#3b82f6';
  }

  return {
    level,
    currentLevelXp,
    nextLevelXp,
    percentage,
    rankKey,
    rankColor,
  };
}

/**
 * Quality & volume-based session XP calculator (mirrors backend xp_service.js).
 */
export function calculateSessionXp(correctCount = 0, wrongCount = 0, mode = 'full') {
  const correct = Math.max(0, Number(correctCount) || 0);
  const wrong = Math.max(0, Number(wrongCount) || 0);
  const total = correct + wrong;

  if (total === 0 || correct <= 0) {
    return { baseXp: 0, bonusXp: 0, totalXp: 0, isMistakes: mode === 'mistakes' };
  }

  if (mode === 'mistakes' || mode === 'mode_mistakes') {
    const baseXp = correct * 3;
    return { baseXp, bonusXp: 0, totalXp: baseXp, isMistakes: true };
  }

  // Low-quality (< 50% accuracy) earns reduced base XP and no bonus
  if (correct * 100 < total * 50) {
    const baseXp = Math.floor(correct * 2.5);
    return { baseXp, bonusXp: 0, totalXp: baseXp, isMistakes: false };
  }

  const baseXp = correct * 5;
  let bonusXp = 0;
  const isPerfect = wrong === 0;
  const isHigh = correct * 100 >= total * 80;

  if (total >= 50) {
    if (isPerfect) bonusXp = 120;
    else if (isHigh) bonusXp = 80;
  } else if (total >= 25) {
    if (isPerfect) bonusXp = 60;
    else if (isHigh) bonusXp = 40;
  } else if (total >= 10) {
    if (isPerfect) bonusXp = 25;
    else if (isHigh) bonusXp = 15;
  }

  return {
    baseXp,
    bonusXp,
    totalXp: baseXp + bonusXp,
    isMistakes: false,
  };
}
