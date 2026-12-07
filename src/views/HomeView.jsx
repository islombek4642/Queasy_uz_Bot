import React, { useState, useEffect } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { fetchUserMistakes } from '../services/quizService.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { calculateLevelProgress } from '../utils/gamification.js';
import { NAV_MY_QUIZZES } from '../constants/routes.js';
import { getCachedData, setCachedData, CACHE_KEYS } from '../utils/cacheManager.js';

function MiniLineChart({ data = [] }) {
  const { t } = useTranslation();
  const { haptic } = useTelegram();
  const [selectedIdx, setSelectedIdx] = useState(null);

  const points = (data && data.length >= 2) ? data : [
    { label: 'Du', dayKey: 'DAY_MON', value: 0 },
    { label: 'Se', dayKey: 'DAY_TUE', value: 0 },
    { label: 'Chor', dayKey: 'DAY_WED', value: 0 },
    { label: 'Pay', dayKey: 'DAY_THU', value: 0 },
    { label: 'Jum', dayKey: 'DAY_FRI', value: 0 },
    { label: 'Shan', dayKey: 'DAY_SAT', value: 0 },
    { label: 'Yak', dayKey: 'DAY_SUN', value: 0 },
  ];

  const values = points.map(p => Number(p.value) || 0);
  const maxVal = Math.max(...values, 5);
  const minVal = 0;
  const range = maxVal - minVal || 1;

  const width = 300;
  const height = 50;
  const paddingX = 12;
  const paddingY = 6;
  const chartW = width - paddingX * 2;
  const chartH = height - paddingY * 2;

  const coords = points.map((p, idx) => {
    const x = paddingX + (idx / (points.length - 1)) * chartW;
    const y = height - paddingY - ((Number(p.value) || 0) / range) * chartH;
    return { x, y, ...p };
  });

  const pathD = coords.reduce((acc, curr, i, arr) => {
    if (i === 0) return `M ${curr.x} ${curr.y}`;
    const prev = arr[i - 1];
    const cpX = (prev.x + curr.x) / 2;
    return `${acc} C ${cpX} ${prev.y}, ${cpX} ${curr.y}, ${curr.x} ${curr.y}`;
  }, '');

  const areaD = `${pathD} L ${coords[coords.length - 1].x} ${height} L ${coords[0].x} ${height} Z`;
  const totalWeekly = values.reduce((a, b) => a + b, 0);

  return (
    <div style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Icon icon="solar:chart-square-bold-duotone" width="18" height="18" style={{ color: 'var(--accent-primary)' }} />
          <span style={{ fontSize: '0.88rem', fontWeight: '800', color: 'var(--text-primary)' }}>
            {t('WEEKLY_ACTIVITY_TITLE')}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span style={{ fontSize: '0.8rem', fontWeight: '800', color: 'var(--accent-primary)' }}>
            +{totalWeekly}
          </span>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            {t('CORRECT_ANSWERS_LABEL')}
          </span>
        </div>
      </div>

      <div style={{ position: 'relative', width: '100%', height: `${height}px` }}>
        {selectedIdx !== null && coords[selectedIdx] && (() => {
          const sel = coords[selectedIdx];
          const dayLabel = sel.dayKey ? t(sel.dayKey) : sel.label;
          const pctX = (sel.x / width) * 100;
          const tx = selectedIdx === 0 ? '0%' : selectedIdx === coords.length - 1 ? '-100%' : '-50%';
          return (
            <div
              style={{
                position: 'absolute',
                left: `${pctX}%`,
                top: `${Math.max(0, sel.y - 24)}px`,
                transform: `translate(${tx}, 0)`,
                padding: '2px 7px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--accent-primary)',
                color: '#fff',
                fontSize: '0.68rem',
                fontWeight: '800',
                whiteSpace: 'nowrap',
                pointerEvents: 'none',
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.18)',
                zIndex: 2,
              }}
            >
              {dayLabel}: +{Number(sel.value) || 0}
            </div>
          );
        })()}
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', height: '100%', overflow: 'visible' }}
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="lineGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#818cf8" />
              <stop offset="100%" stopColor="#c084fc" />
            </linearGradient>
          </defs>

          <path d={areaD} fill="url(#chartGradient)" />

          <path
            d={pathD}
            fill="none"
            stroke="url(#lineGrad)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {coords.map((c, i) => {
            const isSelected = selectedIdx === i;
            const isToday = i === coords.length - 1;
            const handleSelect = () => {
              haptic.selection();
              setSelectedIdx(isSelected ? null : i);
            };
            return (
              <g key={i} onClick={handleSelect} style={{ cursor: 'pointer' }}>
                <circle cx={c.x} cy={c.y} r="14" fill="transparent" />
                {isSelected && (
                  <circle cx={c.x} cy={c.y} r="6" fill="rgba(99, 102, 241, 0.25)" />
                )}
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isSelected ? 4 : isToday ? 3.5 : 2.3}
                  fill={isSelected ? 'var(--accent-primary)' : isToday ? '#c084fc' : '#818cf8'}
                  stroke="var(--surface-card, #1e1e2d)"
                  strokeWidth="1.5"
                />
              </g>
            );
          })}
        </svg>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 4px', marginTop: '4px' }}>
        {coords.map((c, i) => {
          const isSelected = selectedIdx === i;
          const isToday = i === coords.length - 1;
          return (
            <span
              key={i}
              onClick={() => {
                haptic.selection();
                setSelectedIdx(isSelected ? null : i);
              }}
              style={{
                fontSize: '0.68rem',
                color: isSelected || isToday ? 'var(--accent-primary)' : 'var(--text-muted)',
                fontWeight: isSelected || isToday ? '700' : '500',
                cursor: 'pointer',
                padding: '2px 4px',
              }}
            >
              {c.dayKey ? t(c.dayKey) : c.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function HomeView({
  initialData,
  onStartQuiz,
  onNavigateToTab,
  onOpenCreator,
  onStartMistakesPractice,
  onOpenKiut,
  onOpenMistakes,
}) {
  const { t } = useTranslation();
  const { user, haptic } = useTelegram();
  const [mistakesData, setMistakesData] = useState(() => {
    return getCachedData(CACHE_KEYS.MISTAKES) || { mistakes: [], count: 0 };
  });
  const [expandedQuizId, setExpandedQuizId] = useState(null);

  useEffect(() => {
    fetchUserMistakes()
      .then((res) => {
        if (res && typeof res.count === 'number') {
          setMistakesData(res);
          setCachedData(CACHE_KEYS.MISTAKES, res);
        } else {
          setMistakesData({ mistakes: [], count: 0 });
        }
      })
      .catch(() => {
        // Keep cached if network failed
      });
  }, [initialData]);

  const myQuizzes = initialData?.myQuizzes || [];
  const stats = initialData?.stats || { totalSolved: 0, accuracy: 0, globalRank: '-' };
  const userXp = initialData?.user?.xp || 0;
  const progress = calculateLevelProgress(userXp);

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '20px' }} className="animate-fade-in">
      {/* Hero Welcome Card */}
      <Card
        glow
        style={{
          background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.25) 0%, rgba(139, 92, 246, 0.1) 100%)',
          border: '1px solid var(--surface-border-glow)',
          padding: '16px',
        }}
      >
        {/* Dynamic Activity Mini Line Chart */}
        <MiniLineChart data={stats.weeklyActivity} />

        {/* Level XP Progress Bar */}
        <div style={{ marginTop: '14px', background: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', padding: '10px 12px', borderRadius: 'var(--radius-sm)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '6px', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Icon icon="solar:shield-star-bold-duotone" width="16" height="16" style={{ color: 'var(--accent-primary)' }} />
              {t('LEVEL')} {progress.level} • {t(progress.rankKey)}
            </span>
            <span style={{ fontWeight: '700', color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
              {progress.currentLevelXp} / {progress.nextLevelXp} XP ({progress.percentage}%)
            </span>
          </div>
          <div style={{ height: '6px', background: 'var(--surface-border)', borderRadius: 'var(--radius-full)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${progress.percentage}%`,
                height: '100%',
                background: 'var(--accent-gradient)',
                borderRadius: 'var(--radius-full)',
                transition: 'width 0.4s ease',
              }}
            />
          </div>
          {stats?.streak && (stats.streak.days > 0 || !stats.streak.solvedToday) && (
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.73rem', flexWrap: 'wrap' }}>
              {stats.streak.days > 0 ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: '700', color: 'var(--color-warning)', fontVariantNumeric: 'tabular-nums' }}>
                  <Icon icon="solar:fire-bold-duotone" width="15" height="15" />
                  {t('STREAK_DAYS', { days: stats.streak.days })}
                  {stats.streak.savedByGrace && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: 'var(--color-success)', fontSize: '0.7rem' }}>
                      <Icon icon="solar:shield-check-bold-duotone" width="13" height="13" />
                      {t('STREAK_SAVED_GRACE')}
                    </span>
                  )}
                </span>
              ) : (
                <span />
              )}
              {!stats.streak.solvedToday && (
                <span style={{ color: 'var(--text-secondary)', fontWeight: '600', textAlign: 'right' }}>
                  {t('STREAK_KEEP_GOING')}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Stats Row */}
        <div
          style={{
            marginTop: '16px',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '10px',
          }}
        >
          <div
            className="glass-panel"
            style={{
              padding: '10px 6px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <Icon icon="solar:check-circle-bold-duotone" width="20" height="20" style={{ color: 'var(--accent-primary)' }} />
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--text-primary)', lineHeight: 1.1 }}>
              {stats.totalSolved}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {t('STATS_TOTAL_SOLVED')}
            </div>
          </div>

          <div
            className="glass-panel"
            style={{
              padding: '10px 6px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <Icon icon="solar:chart-2-bold-duotone" width="20" height="20" style={{ color: 'var(--color-success)' }} />
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--color-success)', lineHeight: 1.1 }}>
              {stats.accuracy}%
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {t('STATS_ACCURACY')}
            </div>
          </div>

          <div
            className="glass-panel"
            style={{
              padding: '10px 6px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <Icon icon="solar:cup-star-bold-duotone" width="20" height="20" style={{ color: 'var(--color-warning)' }} />
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--color-warning)', lineHeight: 1.1 }}>
              #{stats.globalRank}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {t('NAV_LEADERBOARD')}
            </div>
          </div>
        </div>
      </Card>

      {/* Featured Action: KIUT Tests Center */}
      <Card
        interactive
        onClick={() => {
          haptic.selection();
          if (onOpenKiut) onOpenKiut();
        }}
        style={{
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.18) 0%, rgba(99, 102, 241, 0.18) 100%)',
          border: '1px solid rgba(59, 130, 246, 0.4)',
          boxShadow: '0 4px 15px rgba(59, 130, 246, 0.12)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: 'var(--radius-sm)',
              background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 0 16px rgba(59, 130, 246, 0.4)',
            }}
          >
            <Icon icon="solar:diploma-verified-bold-duotone" width="24" height="24" />
          </div>
          <div style={{ fontWeight: '800', fontSize: '1rem', color: 'var(--text-primary)' }}>
            {t('KIUT_TEST_TITLE')}
          </div>
        </div>
        <div style={{ color: '#3b82f6', display: 'flex', alignItems: 'center' }}>
          <Icon icon="solar:alt-arrow-right-bold" width="20" height="20" />
        </div>
      </Card>

      {/* Quick Action: Create Quiz */}
      <Card
        interactive
        onClick={onOpenCreator}
        style={{
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'linear-gradient(90deg, rgba(99, 102, 241, 0.15) 0%, rgba(168, 85, 247, 0.15) 100%)',
          border: '1px dashed var(--accent-primary)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--accent-primary)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon icon="solar:add-circle-bold-duotone" width="24" height="24" />
          </div>
          <div style={{ fontWeight: '700', fontSize: '0.96rem', color: 'var(--text-primary)' }}>
            {t('CREATE_QUIZ_TITLE')}
          </div>
        </div>
        <div style={{ color: 'var(--accent-primary)', display: 'flex', alignItems: 'center' }}>
          <Icon icon="solar:alt-arrow-right-bold" width="20" height="20" />
        </div>
      </Card>

      {/* Quick Action: Mistakes Practice (if mistakes exist) */}
      {mistakesData.count > 0 && (
        <Card
          interactive
          onClick={() => {
            if (onOpenMistakes) {
              onOpenMistakes();
            } else if (onStartMistakesPractice) {
              onStartMistakesPractice(mistakesData.mistakes);
            }
          }}
          style={{
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'linear-gradient(90deg, rgba(245, 158, 11, 0.15) 0%, rgba(239, 68, 68, 0.12) 100%)',
            border: '1px solid rgba(245, 158, 11, 0.4)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--color-warning)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon icon="solar:target-bold-duotone" width="24" height="24" />
            </div>
            <div style={{ fontWeight: '700', fontSize: '0.96rem', color: 'var(--color-warning)' }}>
              {t('MISTAKES_PRACTICE_TITLE')} ({mistakesData.count})
            </div>
          </div>
          <Icon icon="solar:alt-arrow-right-bold" width="20" height="20" style={{ color: 'var(--color-warning)' }} />
        </Card>
      )}

      {/* Section: My Quizzes */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h3 style={{ fontSize: '1.05rem', fontWeight: '700', color: 'var(--text-primary)' }}>
            {t('SECTION_RECENT_QUIZZES')}
          </h3>
          {myQuizzes.length > 3 ? (
            <button
              onClick={() => {
                haptic.selection();
                if (onNavigateToTab) onNavigateToTab(NAV_MY_QUIZZES);
              }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent-primary)',
                fontSize: '0.84rem',
                fontWeight: '700',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '4px 0',
              }}
            >
              <span>{t('BTN_VIEW_ALL')} ({myQuizzes.length})</span>
              <Icon icon="solar:arrow-right-linear" width="16" height="16" />
            </button>
          ) : (
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', fontWeight: '600' }}>
              {myQuizzes.length}
            </span>
          )}
        </div>

        {myQuizzes.length === 0 ? (
          <Card style={{ textAlign: 'center', padding: '32px 16px' }}>
            <Icon icon="solar:document-add-bold-duotone" width="48" height="48" style={{ color: 'var(--text-muted)', marginBottom: '8px' }} />
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              {t('NO_QUIZZES_YET')}
            </p>
          </Card>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {myQuizzes.slice(0, 3).map((quiz) => {
              const isExpanded = expandedQuizId === quiz.id;
              return (
                <Card
                  key={quiz.id}
                  style={{
                    padding: '14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    overflow: 'hidden',
                  }}
                >
                  {/* Header area - click anywhere to expand/collapse */}
                  <div
                    onClick={() => {
                      haptic.selection();
                      setExpandedQuizId(isExpanded ? null : quiz.id);
                    }}
                    style={{ minWidth: 0, cursor: 'pointer' }}
                  >
                    <div
                      style={{
                        fontWeight: '800',
                        fontSize: '0.96rem',
                        color: 'var(--text-primary)',
                        whiteSpace: isExpanded ? 'normal' : 'nowrap',
                        overflow: isExpanded ? 'visible' : 'hidden',
                        textOverflow: isExpanded ? 'clip' : 'ellipsis',
                        wordBreak: 'break-word',
                        overflowWrap: 'anywhere',
                        lineHeight: '1.35',
                      }}
                      title={quiz.title}
                    >
                      {quiz.title}
                    </div>

                    {quiz.description && (
                      <div
                        style={{
                          fontSize: '0.8rem',
                          color: 'var(--text-muted)',
                          marginTop: '2px',
                          whiteSpace: isExpanded ? 'normal' : 'nowrap',
                          overflow: isExpanded ? 'visible' : 'hidden',
                          textOverflow: isExpanded ? 'clip' : 'ellipsis',
                          wordBreak: 'break-word',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {quiz.description}
                      </div>
                    )}
                  </div>

                  {/* Action Toolbar */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingTop: '8px',
                      borderTop: '1px solid var(--surface-border)',
                      marginTop: '2px',
                      gap: '8px',
                    }}
                  >
                    {/* Badges on left */}
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <Badge size="sm">{quiz.questionCount || 0} {t('QUESTIONS_COUNT')}</Badge>
                      <Badge size="sm" variant="warning">{quiz.timeLimit}s</Badge>
                    </div>

                    {/* Start Button on right */}
                    <Button
                      size="sm"
                      variant="primary"
                      icon="solar:play-bold"
                      style={{
                        flexShrink: 0,
                        padding: '7px 14px',
                        fontSize: '0.82rem',
                        whiteSpace: 'nowrap',
                      }}
                      onClick={() => {
                        haptic.impact('medium');
                        onStartQuiz(quiz.id);
                      }}
                    >
                      {t('BTN_START_QUIZ')}
                    </Button>
                  </div>
                </Card>
              );
            })}

            {/* View All Button if user has more than 3 quizzes */}
            {myQuizzes.length > 3 && (
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                onClick={() => {
                  haptic.selection();
                  if (onNavigateToTab) onNavigateToTab(NAV_MY_QUIZZES);
                }}
                icon="solar:folder-with-files-bold-duotone"
                style={{
                  marginTop: '4px',
                  padding: '11px 16px',
                  fontSize: '0.86rem',
                  fontWeight: '700',
                }}
              >
                {t('BTN_VIEW_ALL_QUIZZES', { count: myQuizzes.length })}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
