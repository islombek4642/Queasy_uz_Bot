// src/utils/subTimeFormat.js
export function formatTashkentDateTime(unixSec) {
  if (!unixSec) return '-';
  try {
    const d = new Date((Number(unixSec) + 5 * 3600) * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  } catch {
    return '-';
  }
}

export function formatRemainingTime(expiresAtSec, lang = 'UZ') {
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, Number(expiresAtSec || 0) - nowSec);
  if (diff <= 0) return '-';

  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);

  const l = String(lang || 'UZ').toUpperCase();
  const unitD = l === 'RU' ? 'д' : l === 'EN' ? 'd' : 'kun';
  const unitH = l === 'RU' ? 'ч' : l === 'EN' ? 'h' : 'soat';
  const unitM = l === 'RU' ? 'мин' : l === 'EN' ? 'm' : 'daq';

  const parts = [];
  if (days > 0) parts.push(`${days} ${unitD}`);
  if (hours > 0) parts.push(`${hours} ${unitH}`);
  if (days === 0 && mins > 0) parts.push(`${mins} ${unitM}`);
  if (parts.length === 0) return `< 1 ${unitM}`;
  return parts.join(' ');
}

