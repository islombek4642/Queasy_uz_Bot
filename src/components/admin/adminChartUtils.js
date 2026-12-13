// src/components/admin/adminChartUtils.js
// Pure SVG geometry and distribution helpers for AdminCharts.

const DEFAULT_PADDING = { top: 14, right: 12, bottom: 26, left: 28 };

/**
 * Computes SVG coordinates, polylines, and y-axis ticks for weekly trend data.
 * Safe for empty arrays and all-zero datasets (clamps maxVal >= 1 to prevent NaN).
 */
export function buildTrendGeometry(
  data = [],
  width = 320,
  height = 160,
  padding = DEFAULT_PADDING
) {
  const safeData = Array.isArray(data) ? data : [];
  const pad = { ...DEFAULT_PADDING, ...(padding || {}) };
  const innerWidth = Math.max(1, width - pad.left - pad.right);
  const innerHeight = Math.max(1, height - pad.top - pad.bottom);

  let maxVal = 1;
  for (const item of safeData) {
    const u = Math.max(0, Number(item?.newUsers) || 0);
    const s = Math.max(0, Number(item?.sessions) || 0);
    const q = Math.max(0, Number(item?.quizzes) || 0);
    if (u > maxVal) maxVal = u;
    if (s > maxVal) maxVal = s;
    if (q > maxVal) maxVal = q;
  }

  const yTicks = [
    { value: 0, y: pad.top + innerHeight },
    { value: Math.round(maxVal / 2), y: pad.top + innerHeight / 2 },
    { value: maxVal, y: pad.top },
  ];

  const count = safeData.length;
  const points = safeData.map((item, index) => {
    const newUsers = Math.max(0, Number(item?.newUsers) || 0);
    const sessions = Math.max(0, Number(item?.sessions) || 0);
    const quizzes = Math.max(0, Number(item?.quizzes) || 0);
    const x = count <= 1
      ? pad.left + innerWidth / 2
      : pad.left + (index / (count - 1)) * innerWidth;
    const yUsers = pad.top + innerHeight - (newUsers / maxVal) * innerHeight;
    const ySessions = pad.top + innerHeight - (sessions / maxVal) * innerHeight;
    const yQuizzes = pad.top + innerHeight - (quizzes / maxVal) * innerHeight;

    return {
      index,
      dateKey: item?.dateKey || '',
      label: item?.label || '',
      newUsers,
      sessions,
      quizzes,
      x: Number(x.toFixed(2)),
      yUsers: Number(yUsers.toFixed(2)),
      ySessions: Number(ySessions.toFixed(2)),
      yQuizzes: Number(yQuizzes.toFixed(2)),
    };
  });

  const usersPolyline = points.map((p) => `${p.x},${p.yUsers}`).join(' ');
  const sessionsPolyline = points.map((p) => `${p.x},${p.ySessions}`).join(' ');
  const quizzesPolyline = points.map((p) => `${p.x},${p.yQuizzes}`).join(' ');

  return {
    width,
    height,
    padding: pad,
    maxVal,
    yTicks,
    points,
    usersPolyline,
    sessionsPolyline,
    quizzesPolyline,
  };
}

/**
 * Computes active session distribution segments with integer percentages summing to 100.
 */
export function computeDistributionSegments(stats = {}) {
  const safe = stats || {};
  const raw = [
    {
      key: 'botPrivate',
      labelKey: 'ADMIN_DIST_BOT_PRIVATE',
      color: 'var(--accent-primary)',
      count: Math.max(0, Number(safe.botPrivateSessions) || 0),
    },
    {
      key: 'botGroup',
      labelKey: 'ADMIN_DIST_BOT_GROUP',
      color: 'var(--color-success)',
      count: Math.max(0, Number(safe.botGroupSessions) || 0),
    },
    {
      key: 'webappSolo',
      labelKey: 'ADMIN_DIST_WEBAPP_SOLO',
      color: 'var(--color-warning)',
      count: Math.max(0, Number(safe.webappSoloSessions) || 0),
    },
    {
      key: 'webappLive',
      labelKey: 'ADMIN_DIST_WEBAPP_LIVE',
      color: '#8b5cf6',
      count: Math.max(0, Number(safe.webappLiveSessions) || 0),
    },
  ];

  const total = raw.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) {
    return {
      total: 0,
      segments: raw.map((item) => ({ ...item, pct: 0 })),
    };
  }

  // Largest-remainder method so integer percentages sum cleanly to 100
  const withExact = raw.map((item, idx) => {
    const exact = (item.count / total) * 100;
    const floor = Math.floor(exact);
    return { ...item, idx, pct: floor, remainder: exact - floor };
  });

  let remainderPoints = 100 - withExact.reduce((sum, item) => sum + item.pct, 0);
  const byRemainder = [...withExact].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRemainder.length && remainderPoints > 0; i++) {
    if (byRemainder[i].count > 0) {
      byRemainder[i].pct += 1;
      remainderPoints -= 1;
    }
  }

  const segments = withExact.map(({ idx: _idx, remainder: _rem, ...rest }) => rest);
  return { total, segments };
}
