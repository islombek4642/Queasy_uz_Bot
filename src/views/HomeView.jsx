import React, { useState, useEffect } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { fetchUserMistakes } from '../services/quizService.js';
import { listMyAiBatches } from '../services/aiBatchService.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { NAV_MY_QUIZZES } from '../constants/routes.js';
import { getCachedData, setCachedData, CACHE_KEYS } from '../utils/cacheManager.js';

function WeeklyActivityBars({ data = [] }) {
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

  const values = points.map((p) => Number(p.value) || 0);
  const maxVal = Math.max(...values, 1);
  const totalWeekly = values.reduce((a, b) => a + b, 0);
  const selected = selectedIdx !== null ? points[selectedIdx] : null;
  const selectedDayLabel = selected ? (selected.dayKey ? t(selected.dayKey) : selected.label) : null;

  return (
    <div style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Icon icon="solar:chart-square-bold-duotone" width="18" height="18" style={{ color: 'var(--accent-primary)' }} />
          <span style={{ fontSize: '0.88rem', fontWeight: '800', color: 'var(--text-primary)' }}>
            {t('WEEKLY_ACTIVITY_TITLE')}
          </span>
        </div>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '3px 9px',
            borderRadius: 'var(--radius-full)',
            background: 'var(--accent-soft)',
            border: '1px solid var(--accent-border)',
            fontSize: '0.74rem',
            fontWeight: '700',
            color: 'var(--accent-primary)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {selected ? (
            <span>{selectedDayLabel}: +{Number(selected.value) || 0}</span>
          ) : (
            <span>+{totalWeekly} {t('CORRECT_ANSWERS_LABEL')}</span>
          )}
        </div>
      </div>

      {/* 7-day compact pill bars */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '6px', alignItems: 'end' }}>
        {points.map((p, i) => {
          const val = Number(p.value) || 0;
          const ratio = val > 0 ? Math.max(0.22, val / maxVal) : 0;
          const barHeight = val > 0 ? Math.round(ratio * 42) : 6;
          const isSelected = selectedIdx === i;
          const isToday = i === points.length - 1;
          const dayLabel = p.dayKey ? t(p.dayKey) : p.label;

          return (
            <button
              key={i}
              type="button"
              onClick={() => {
                haptic.selection();
                setSelectedIdx(isSelected ? null : i);
              }}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '6px',
                padding: '2px 0',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <div
                style={{
                  width: '100%',
                  maxWidth: '24px',
                  height: '44px',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'center',
                }}
              >
                <div
                  style={{
                    width: '100%',
                    height: `${barHeight}px`,
                    borderRadius: 'var(--radius-full)',
                    background: val > 0
                      ? (isSelected ? 'var(--accent-primary-hover)' : 'var(--accent-primary)')
                      : 'var(--surface-border)',
                    opacity: val > 0 ? (selectedIdx !== null && !isSelected ? 0.5 : 1) : 0.7,
                    boxShadow: isSelected && val > 0 ? '0 0 0 2px var(--accent-soft)' : 'none',
                    transition: 'height 0.3s ease, opacity 0.2s ease, transform 0.15s ease',
                    transform: isSelected ? 'scaleY(1.06)' : 'scaleY(1)',
                  }}
                />
              </div>
              <span
                style={{
                  fontSize: '0.68rem',
                  color: isSelected || isToday ? 'var(--accent-primary)' : 'var(--text-muted)',
                  fontWeight: isSelected || isToday ? '700' : '500',
                }}
              >
                {dayLabel}
              </span>
            </button>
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
  onOpenFlashcards,
  onOpenMyAiBatches,
}) {
  const { t } = useTranslation();
  const { user, haptic } = useTelegram();
  const [myAiJobs, setMyAiJobs] = useState(() => getCachedData(CACHE_KEYS.MY_AI_JOBS) || []);
  const [mistakesData, setMistakesData] = useState(() => {
    return getCachedData(CACHE_KEYS.MISTAKES) || { mistakes: [], count: 0 };
  });
  const [expandedQuizId, setExpandedQuizId] = useState(null);

  useEffect(() => {
    fetchUserMistakes()
      .then((res) => {
        if (res && res.success !== false && typeof res.count === 'number') {
          setMistakesData(res);
          setCachedData(CACHE_KEYS.MISTAKES, res);
        }
      })
      .catch(() => {
        // Keep cached if network failed
      });
  }, [initialData]);

  useEffect(() => {
    if (!initialData?.user?.id) return;
    listMyAiBatches(6)
      .then((res) => {
        if (Array.isArray(res?.jobs)) {
          setMyAiJobs(res.jobs);
          setCachedData(CACHE_KEYS.MY_AI_JOBS, res.jobs);
        }
      })
      .catch(() => {});
  }, [initialData?.user?.id]);

  const myQuizzes = initialData?.myQuizzes || [];
  const stats = initialData?.stats || { totalSolved: 0, accuracy: 0, globalRank: '-' };

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '20px' }} className="animate-fade-in">
      {/* Compact Liquid Glass Weekly Activity Card */}
      <Card style={{ padding: '16px' }}>
        <WeeklyActivityBars data={stats.weeklyActivity} />
      </Card>

      {/* Bento Liquid Glass Quick Actions: KIUT & Create Quiz */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
        <Card
          interactive
          onClick={() => {
            haptic.selection();
            if (onOpenKiut) onOpenKiut();
          }}
          style={{
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
            background: 'linear-gradient(155deg, var(--accent-soft) 0%, var(--surface-dock) 70%)',
            border: '1px solid var(--accent-border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: 'var(--radius-full)',
                background: 'var(--accent-primary)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: 'var(--shadow-accent)',
              }}
            >
              <Icon icon="solar:diploma-verified-bold-duotone" width="20" height="20" />
            </div>
            <Icon icon="solar:alt-arrow-right-bold" width="18" height="18" style={{ color: 'var(--accent-primary)' }} />
          </div>
          <div style={{ fontWeight: '800', fontSize: '0.92rem', color: 'var(--text-primary)', lineHeight: 1.25 }}>
            {t('KIUT_TEST_TITLE')}
          </div>
        </Card>

        <Card
          interactive
          onClick={onOpenCreator}
          style={{
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent-primary)',
                border: '1px solid var(--accent-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon icon="solar:add-circle-bold-duotone" width="20" height="20" />
            </div>
            <Icon icon="solar:alt-arrow-right-bold" width="18" height="18" style={{ color: 'var(--text-muted)' }} />
          </div>
          <div style={{ fontWeight: '800', fontSize: '0.92rem', color: 'var(--text-primary)', lineHeight: 1.25 }}>
            {t('CREATE_QUIZ_TITLE')}
          </div>
        </Card>
      </div>

      {/* Quick Action: Word Flashcards */}
      <Card
        interactive
        onClick={() => {
          haptic.selection();
          if (onOpenFlashcards) onOpenFlashcards();
        }}
        style={{
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, var(--surface-dock) 75%)',
          border: '1px solid rgba(16, 185, 129, 0.24)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              color: '#10b981',
              border: '1px solid rgba(16, 185, 129, 0.28)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Icon icon="solar:layers-bold-duotone" width="20" height="20" />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: '800', fontSize: '0.92rem', color: 'var(--text-primary)' }}>
              {t('FLASHCARDS_TITLE')}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t('FLASHCARDS_SUBTITLE')}
            </div>
          </div>
        </div>
        <Icon icon="solar:alt-arrow-right-bold" width="18" height="18" style={{ color: '#10b981', flexShrink: 0 }} />
      </Card>

      {/* Quick Action: AI Answer Resolver (visible when Pro is enforced, active, admin, or user has AI jobs) */}
      {(myAiJobs.length > 0 || initialData?.subscription?.isActive || initialData?.subscription?.enforced || initialData?.isAdmin || initialData?.user?.isAdmin) && (
        <Card
          interactive
          onClick={() => {
            haptic.selection();
            onOpenMyAiBatches?.();
          }}
          style={{
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            background: 'linear-gradient(135deg, rgba(37, 137, 255, 0.08) 0%, var(--surface-dock) 75%)',
            border: '1px solid var(--accent-border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent-primary)',
                border: '1px solid var(--accent-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Icon icon="solar:cpu-bolt-bold-duotone" width="20" height="20" />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: '800', fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                {t('AI_BATCH_TITLE')}
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {t('AI_BATCH_MODEL_LABEL')}{myAiJobs.length > 0 ? ` • ${myAiJobs.length}` : ''}
              </div>
            </div>
          </div>
          <Icon icon="solar:alt-arrow-right-bold" width="18" height="18" style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
        </Card>
      )}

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
          <Card style={{ textAlign: 'center', padding: '24px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
            <Icon icon="solar:document-add-bold-duotone" width="44" height="44" style={{ color: 'var(--accent-primary)' }} />
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0, maxWidth: '280px', lineHeight: 1.4 }}>
              {t('NO_LAUNCHABLE_QUIZZES')}
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center', width: '100%' }}>
              {onOpenCreator && (
                <Button
                  size="sm"
                  variant="primary"
                  icon="solar:add-circle-bold"
                  onClick={() => {
                    haptic.impact('light');
                    onOpenCreator();
                  }}
                >
                  {t('BTN_CREATE_QUIZ')}
                </Button>
              )}
              {onOpenKiut && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="solar:book-2-bold-duotone"
                  onClick={() => {
                    haptic.selection();
                    onOpenKiut();
                  }}
                >
                  {t('KIUT_CATALOG_BTN')}
                </Button>
              )}
            </div>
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
                      disabled={!quiz.questionCount}
                      style={{
                        flexShrink: 0,
                        padding: '7px 14px',
                        fontSize: '0.82rem',
                        whiteSpace: 'nowrap',
                        borderRadius: 'var(--radius-full)',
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
                variant="glass"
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
                  borderRadius: 'var(--radius-full)',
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
