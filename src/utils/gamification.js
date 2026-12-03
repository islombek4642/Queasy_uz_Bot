// src/utils/gamification.js

export function calculateSessionXp(correctCount = 0, wrongCount = 0) {
  const correct = Math.max(0, Number(correctCount) || 0);
  const wrong = Math.max(0, Number(wrongCount) || 0);
  const total = correct + wrong;
  const baseXp = correct * 10;
  let bonusXp = 0;
  if (total >= 3 && correct > 0) {
    if (wrong === 0) bonusXp = 30;
    else if (correct * 100 >= total * 80) bonusXp = 15;
  }
  return {
    baseXp,
    bonusXp,
    totalXp: baseXp + bonusXp,
  };
}

export function calculateLevelProgress(xp = 0) {
  const safeXp = Math.max(0, Number(xp) || 0);
  const level = Math.floor(safeXp / 100) + 1;
  const currentLevelXp = safeXp % 100;
  const nextLevelXp = 100;
  const percentage = Math.min(100, Math.round((currentLevelXp / nextLevelXp) * 100));

  let rankKey = 'RANK_NOVICE';
  let rankColor = '#94a3b8'; // gray/novice

  if (level >= 20) {
    rankKey = 'RANK_MASTER';
    rankColor = '#ef4444'; // red/mythic
  } else if (level >= 10) {
    rankKey = 'RANK_SCHOLAR';
    rankColor = '#8b5cf6'; // purple/scholar
  } else if (level >= 5) {
    rankKey = 'RANK_EXPLORER';
    rankColor = '#3b82f6'; // blue/explorer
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
