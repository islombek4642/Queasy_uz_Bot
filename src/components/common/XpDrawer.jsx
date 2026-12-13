// src/components/common/XpDrawer.jsx
import React from 'react';
import { Icon } from '@iconify/react';
import { Badge } from './Badge.jsx';
import { Button } from './Button.jsx';
import { BottomDrawer } from './BottomDrawer.jsx';
import { useTranslation } from '../../hooks/useTranslation.js';
import { calculateLevelProgress } from '../../utils/gamification.js';

export function XpDrawer({ isOpen, onClose, initialData }) {
  const { t } = useTranslation();
  const userXp = initialData?.user?.xp || 0;
  const stats = initialData?.stats || {};
  const progress = calculateLevelProgress(userXp);
  const remainingXp = Math.max(0, (progress.nextLevelXp || 0) - (progress.currentLevelXp || 0));

  const rules = [
    { icon: 'solar:document-text-bold-duotone', label: t('XP_RULE_SOLO'), value: t('XP_RULE_SOLO_VAL') },
    { icon: 'solar:target-bold-duotone', label: t('XP_RULE_MISTAKES'), value: t('XP_RULE_MISTAKES_VAL') },
    { icon: 'solar:users-group-rounded-bold-duotone', label: t('XP_RULE_GROUP'), value: t('XP_RULE_GROUP_VAL') },
  ];

  return (
    <BottomDrawer isOpen={isOpen} onClose={onClose}>
      {(handleClose) => (
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Hero XP & Level */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', textAlign: 'center' }}>
            <div
              style={{
                width: '50px',
                height: '50px',
                borderRadius: 'var(--radius-full)',
                background: 'var(--accent-soft)',
                border: '1px solid var(--accent-border)',
                color: 'var(--accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon icon="solar:bolt-bold-duotone" width="26" height="26" />
            </div>

            <div style={{ fontSize: '1.65rem', fontWeight: '800', color: 'var(--text-primary)', lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
              {userXp} {t('XP')}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <Badge variant="primary" size="sm">
                {t('LEVEL')} {progress.level}
              </Badge>
              <Badge size="sm" style={{ backgroundColor: `${progress.rankColor}22`, color: progress.rankColor, border: `1px solid ${progress.rankColor}44` }}>
                {t(progress.rankKey)}
              </Badge>
            </div>
          </div>

          {/* Progress Bar Box */}
          <div
            style={{
              background: 'var(--dock-active-bg)',
              border: '1px solid var(--surface-border)',
              borderRadius: 'var(--radius-md)',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
              <span>{t('XP_NEXT_LEVEL_REMAINING', { xp: remainingXp })}</span>
              <span style={{ fontWeight: '700', color: 'var(--text-primary)' }}>
                {progress.currentLevelXp} / {progress.nextLevelXp} ({progress.percentage}%)
              </span>
            </div>
            <div style={{ height: '7px', background: 'var(--surface-border)', borderRadius: 'var(--radius-full)', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${progress.percentage}%`,
                  height: '100%',
                  background: 'var(--accent-primary)',
                  borderRadius: 'var(--radius-full)',
                  transition: 'width 0.4s ease',
                }}
              />
            </div>

            {/* Streak */}
            {stats?.streak && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', paddingTop: '4px', fontSize: '0.76rem', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: '700', color: stats.streak.days > 0 ? 'var(--color-warning)' : 'var(--text-muted)' }}>
                  <Icon icon="solar:fire-bold-duotone" width="15" height="15" />
                  {t('STREAK_DAYS', { days: stats.streak.days || 0 })}
                </span>
                {!stats.streak.solvedToday && (
                  <span style={{ color: 'var(--text-secondary)', fontWeight: '600' }}>
                    {t('STREAK_KEEP_GOING')}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* How XP works */}
          <div
            style={{
              background: 'var(--dock-active-bg)',
              border: '1px solid var(--surface-border)',
              borderRadius: 'var(--radius-md)',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '9px',
            }}
          >
            <div style={{ fontSize: '0.78rem', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              {t('XP_HOW_IT_WORKS')}
            </div>
            {rules.map((r, idx) => (
              <div key={idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.82rem' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', color: 'var(--text-primary)', fontWeight: '600' }}>
                  <Icon icon={r.icon} width="16" height="16" style={{ color: 'var(--accent-primary)' }} />
                  <span>{r.label}</span>
                </span>
                <span style={{ color: 'var(--accent-primary)', fontWeight: '700', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                  {r.value}
                </span>
              </div>
            ))}
          </div>

          <Button
            variant="glass"
            size="md"
            fullWidth
            onClick={handleClose}
            style={{ borderRadius: 'var(--radius-full)' }}
          >
            {t('CLOSE')}
          </Button>
        </div>
      )}
    </BottomDrawer>
  );
}

export default XpDrawer;

