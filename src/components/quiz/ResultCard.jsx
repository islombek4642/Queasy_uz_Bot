// src/components/quiz/ResultCard.jsx
import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { Icon } from '@iconify/react';
import { useTranslation } from '../../hooks/useTranslation.js';
import { Card } from '../common/Card.jsx';
import { Button } from '../common/Button.jsx';
import { APP_CONFIG } from '../../constants/config.js';
import { calculateSessionXp } from '../../utils/gamification.js';

export function ResultCard({
  quiz = null,
  quizTitle,
  quizId,
  correctCount,
  wrongCount,
  totalTimeSeconds,
  liveRoomResult = null,
  liveRoomCode = null,
  inactivityStopped = false,
  quizMode = 'full',
  failedQuestionsCount = 0,
  onRetryMistakes = null,
  onRetry,
  onBackHome,
}) {
  const { t } = useTranslation();
  const resolvedQuizTitle = quizTitle || quiz?.title || 'Viktorina';
  const resolvedQuizId = quizId ?? quiz?.id ?? null;
  const totalQuestions = correctCount + wrongCount;
  const accuracy = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
  const isHighPerformance = accuracy >= 70;
  const sessionXp = calculateSessionXp(correctCount, wrongCount, quizMode);
  const formattedTime = totalTimeSeconds >= 60
    ? `${Math.floor(totalTimeSeconds / 60)}:${String(totalTimeSeconds % 60).padStart(2, '0')}`
    : `${totalTimeSeconds}s`;
  const headlineText = liveRoomCode && liveRoomResult?.rank
    ? (liveRoomResult.rank === 1
      ? t('LIVE_RANK_1_TITLE')
      : liveRoomResult.rank <= 3
        ? t('LIVE_RANK_PODIUM_TITLE', { rank: liveRoomResult.rank })
        : (accuracy >= 80 ? t('RESULT_EXCELLENT') : accuracy >= 50 ? t('RESULT_GOOD') : t('RESULT_TRY_AGAIN')))
    : (accuracy >= 80 ? t('RESULT_EXCELLENT') : accuracy >= 50 ? t('RESULT_GOOD') : t('RESULT_TRY_AGAIN'));

  useEffect(() => {
    if (isHighPerformance) {
      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch {}
    }
  }, [isHighPerformance]);

  const handleShare = () => {
    const targetUrl = resolvedQuizId
      ? `https://t.me/${APP_CONFIG.BOT_USERNAME}?start=quiz_${resolvedQuizId}`
      : `https://t.me/${APP_CONFIG.BOT_USERNAME}`;
    const text = encodeURIComponent(
      t('SHARE_QUIZ_CAPTION', { title: resolvedQuizTitle, score: accuracy })
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(targetUrl)}&text=${text}`;

    if (window.Telegram?.WebApp?.openTelegramLink) {
      window.Telegram.WebApp.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank');
    }
  };


  return (
    <div
      className="animate-pop-in"
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '12px 14px',
        maxWidth: '440px',
        margin: '0 auto',
        width: '100%',
        minHeight: '100dvh',
        boxSizing: 'border-box',
        gap: '10px',
      }}
    >
      {/* Diploma Header */}
      <Card
        glow={isHighPerformance}
        style={{
          textAlign: 'center',
          padding: '16px 14px',
          background: isHighPerformance
            ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.2) 0%, rgba(99, 102, 241, 0.15) 100%)'
            : 'var(--surface-card)',
        }}
      >
        {inactivityStopped && (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: 'var(--color-error, #ef4444)',
              fontSize: '0.78rem',
              fontWeight: '600',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              marginBottom: '10px',
              lineHeight: 1.3,
            }}
          >
            <Icon icon="solar:clock-circle-bold" width="16" height="16" style={{ flexShrink: 0 }} />
            <span>{t('INACTIVITY_TIMEOUT_BANNER')}</span>
          </div>
        )}
        <div
          style={{
            width: '48px',
            height: '48px',
            borderRadius: 'var(--radius-full)',
            background: isHighPerformance ? 'var(--color-success)' : 'var(--accent-gradient)',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 8px',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <Icon icon={isHighPerformance ? 'solar:cup-star-bold' : 'solar:medal-star-bold'} width="26" height="26" />
        </div>

        <h2 style={{ fontSize: '1.2rem', fontWeight: '800', marginBottom: '2px', lineHeight: 1.2 }}>
          {headlineText}
        </h2>
        <p
          style={{
            color: 'var(--text-secondary)',
            fontSize: '0.78rem',
            lineHeight: '1.3',
            margin: '2px 0 0',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={resolvedQuizTitle}
        >
          {resolvedQuizTitle}
        </p>

        {/* Accuracy Gauge */}
        <div style={{ marginTop: '10px' }}>
          <div
            style={{
              fontSize: '2.4rem',
              fontWeight: '900',
              lineHeight: 1,
              color: isHighPerformance ? 'var(--color-success)' : 'var(--accent-primary)',
              fontFamily: 'var(--font-family-display)',
            }}
          >
            {accuracy}%
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '2px' }}>
            {t('ACCURACY_LABEL')}
          </div>
          {sessionXp.totalXp > 0 && (
            <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 9px',
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: 'rgba(99, 102, 241, 0.14)',
                  color: 'var(--accent-primary)',
                  fontSize: '0.74rem',
                  fontWeight: '700',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <Icon icon="solar:bolt-bold-duotone" width="14" height="14" />
                {t('EARNED_XP', { xp: sessionXp.totalXp })}
              </span>
              {sessionXp.bonusXp > 0 && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '3px 9px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--color-success-bg)',
                    color: 'var(--color-success)',
                    fontSize: '0.72rem',
                    fontWeight: '700',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <Icon icon="solar:star-bold-duotone" width="13" height="13" />
                  {t('ACCURACY_BONUS_BADGE', { bonus: sessionXp.bonusXp })}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Detailed Stats */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '6px',
            marginTop: '12px',
            paddingTop: '10px',
            borderTop: '1px solid var(--surface-border)',
          }}
        >
          <div>
            <div style={{ fontWeight: '800', fontSize: '1rem', color: 'var(--color-success)' }}>
              {correctCount}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {t('CORRECT_COUNT')}
            </div>
          </div>

          <div>
            <div style={{ fontWeight: '800', fontSize: '1rem', color: 'var(--color-error)' }}>
              {wrongCount}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {t('WRONG_COUNT')}
            </div>
          </div>

          <div>
            <div style={{ fontWeight: '800', fontSize: '1rem', color: 'var(--accent-primary)' }}>
              {formattedTime}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {t('TIME_SPENT')}
            </div>
          </div>
        </div>

        {liveRoomResult && (
          <div
            style={{
              marginTop: '10px',
              padding: '8px 12px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{t('LIVE_ROOM_RANK_LABEL')}</div>
              <div style={{ fontSize: '1.1rem', fontWeight: '900', color: 'var(--color-success)' }}>
                #{liveRoomResult.rank} <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>/ {liveRoomResult.totalPlayers}</span>
              </div>
            </div>
            <div style={{ fontSize: '1.3rem' }}>
              {liveRoomResult.rank === 1 ? '🥇' : liveRoomResult.rank === 2 ? '🥈' : liveRoomResult.rank === 3 ? '🥉' : '⚡'}
            </div>
          </div>
        )}
      </Card>

      {/* Action Buttons: Full-width vertical stack ensures comfortable fit on all mobile screens */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', width: '100%', marginTop: '4px' }}>
        {liveRoomCode ? (
          <>
            <Button
              variant="primary"
              size="md"
              icon="solar:cup-star-bold"
              onClick={onBackHome}
              fullWidth
              style={{ height: '46px', fontSize: '0.96rem', fontWeight: '800' }}
            >
              {t('LIVE_ROOM_VIEW_RESULTS')}
            </Button>

            {failedQuestionsCount > 0 && typeof onRetryMistakes === 'function' && (
              <Button
                variant="secondary"
                size="md"
                icon="solar:shield-warning-bold"
                onClick={onRetryMistakes}
                fullWidth
                style={{ height: '44px', fontSize: '0.92rem', fontWeight: '700' }}
              >
                {t('BTN_RETRY_MISTAKES', { count: failedQuestionsCount })}
              </Button>
            )}

            <Button
              variant="glass"
              size="md"
              icon="solar:share-bold"
              onClick={handleShare}
              fullWidth
              style={{ height: '42px', fontSize: '0.9rem', color: 'var(--text-secondary)' }}
            >
              {t('BTN_SHARE')}
            </Button>
          </>
        ) : (
          <>
            {failedQuestionsCount > 0 && typeof onRetryMistakes === 'function' && (
              <Button
                variant="primary"
                size="md"
                icon="solar:shield-warning-bold"
                onClick={onRetryMistakes}
                fullWidth
                style={{
                  height: '46px',
                  fontSize: '0.96rem',
                  fontWeight: '800',
                  background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                  boxShadow: '0 4px 16px rgba(245, 158, 11, 0.3)',
                }}
              >
                {t('BTN_RETRY_MISTAKES', { count: failedQuestionsCount })}
              </Button>
            )}

            <Button
              variant={failedQuestionsCount > 0 && typeof onRetryMistakes === 'function' ? 'secondary' : 'primary'}
              size="md"
              icon="solar:restart-bold"
              onClick={onRetry}
              fullWidth
              style={{ height: '46px', fontSize: '0.98rem', fontWeight: '800' }}
            >
              {t('BTN_RETRY')}
            </Button>

            <Button
              variant="secondary"
              size="md"
              icon="solar:share-bold"
              onClick={handleShare}
              fullWidth
              style={{ height: '44px', fontSize: '0.92rem' }}
            >
              {isHighPerformance ? t('BTN_SHARE_CHALLENGE') : t('BTN_SHARE')}
            </Button>

            <Button
              variant="glass"
              fullWidth
              size="md"
              icon="solar:home-2-bold"
              onClick={onBackHome}
              style={{ height: '42px', fontSize: '0.9rem', color: 'var(--text-secondary)' }}
            >
              {t('BTN_BACK_HOME')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
