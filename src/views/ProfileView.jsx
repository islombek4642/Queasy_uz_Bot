// src/views/ProfileView.jsx
import React from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { useTheme } from '../hooks/useTheme.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Avatar } from '../components/common/Avatar.jsx';
import { AchievementGrid } from '../components/profile/AchievementGrid.jsx';
import { calculateLevelProgress } from '../utils/gamification.js';
import { THEME_DARK, THEME_LIGHT, THEME_AUTO } from '../constants/theme.js';
import { formatTashkentDateTime, formatRemainingTime } from '../utils/subTimeFormat.js';

export function ProfileView({ initialData, onOpenAdmin, onOpenSubscription }) {
  const { t, lang, setLang, supportedLangs } = useTranslation();
  const { user, haptic } = useTelegram();
  const { theme, setTheme } = useTheme();

  const isAdmin = Boolean(initialData?.isAdmin || initialData?.user?.isAdmin);

  const stats = initialData?.stats || { totalSolved: 0, accuracy: 0, globalRank: '-' };
  const userXp = initialData?.user?.xp || 0;
  const progress = calculateLevelProgress(userXp);

  const langDetails = {
    UZ: { label: "O'zbek", icon: 'circle-flags:uz' },
    RU: { label: 'Русский', icon: 'circle-flags:ru' },
    EN: { label: 'English', icon: 'circle-flags:gb' },
  };

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }} className="animate-fade-in">
      <h2 style={{ fontSize: '1.25rem', fontWeight: '800' }}>{t('NAV_PROFILE')}</h2>

      {/* Centered Hero Profile Card */}
      <Card
        style={{
          padding: '22px 18px 18px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '14px',
          background: 'linear-gradient(180deg, var(--accent-soft) 0%, var(--surface-card) 65%)',
          border: '1px solid var(--surface-border)',
        }}
      >
        <Avatar user={user} size={72} showRing={true} level={progress.level} />

        <div style={{ textAlign: 'center', minWidth: 0, width: '100%' }}>
          <div style={{ fontWeight: '800', fontSize: '1.18rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {user?.first_name || t('DEFAULT_USER_NAME')}
          </div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.84rem', marginTop: '2px' }}>
            @{user?.username || 'user'}
          </div>
          <div style={{ marginTop: '10px', display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <Badge variant="primary" size="sm">{t('LEVEL')} {progress.level}</Badge>
            <Badge variant="success" size="sm">{userXp} {t('XP')}</Badge>
            {Number(initialData?.stats?.reputation || initialData?.user?.reputation || 0) > 0 && (
              <Badge variant="warning" size="sm">
                {t('REPUTATION_LABEL')}: {initialData?.stats?.reputation || initialData?.user?.reputation || 0}
              </Badge>
            )}
            <Badge size="sm" style={{ backgroundColor: `${progress.rankColor}22`, color: progress.rankColor, border: `1px solid ${progress.rankColor}44` }}>
              {t(progress.rankKey)}
            </Badge>
          </div>
        </div>

        {/* 3 Clean Glass Mini-Stats inside Hero */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', width: '100%' }}>
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', borderRadius: 'var(--radius-md)', padding: '10px 6px', textAlign: 'center' }}>
            <div style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--accent-primary)' }}>
              {stats.totalSolved}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              {t('STATS_TOTAL_SOLVED')}
            </div>
          </div>

          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', borderRadius: 'var(--radius-md)', padding: '10px 6px', textAlign: 'center' }}>
            <div style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--color-success)' }}>
              {stats.accuracy}%
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              {t('STATS_ACCURACY')}
            </div>
          </div>

          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', borderRadius: 'var(--radius-md)', padding: '10px 6px', textAlign: 'center' }}>
            <div style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--color-warning)' }}>
              #{stats.globalRank}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              {t('NAV_LEADERBOARD')}
            </div>
          </div>
        </div>

        {/* Level XP Progress Bar */}
        <div style={{ width: '100%', background: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', padding: '12px', borderRadius: 'var(--radius-md)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '6px' }}>
            <span>{t('XP_PROGRESS_LABEL')}</span>
            <span style={{ fontWeight: '700', color: 'var(--text-primary)' }}>
              {progress.currentLevelXp} / {progress.nextLevelXp} XP ({progress.percentage}%)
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
        </div>
      </Card>

      {/* Queasy Pro Subscription Card (visible when enforced or admin) */}
      {(initialData?.subscription?.enforced || isAdmin) && (
        <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: initialData?.subscription?.isActive ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-secondary)',
                  border: '1px solid var(--surface-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Icon
                  icon="solar:crown-bold-duotone"
                  width="22"
                  height="22"
                  style={{ color: initialData?.subscription?.isActive ? 'var(--color-success)' : 'var(--color-warning)' }}
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                  {t('SUB_TITLE')}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {initialData?.subscription?.isActive
                    ? `${formatRemainingTime(initialData?.subscription?.expiresAt, lang)} • ${formatTashkentDateTime(initialData?.subscription?.expiresAt)} • AI: ${initialData?.subscription?.aiQuotaRemaining ?? 0}`
                    : `${t('SUB_FREE_REMAINING_LABEL')} ${initialData?.subscription?.freeRemaining ?? 0} • ${t('SUB_DAILY_REMAINING_LABEL')} ${initialData?.subscription?.dailyRemaining ?? 0}`}
                </div>
              </div>
            </div>
            <Badge variant={initialData?.subscription?.isActive ? 'success' : 'warning'} size="sm">
              {initialData?.subscription?.isActive ? t('SUB_ACTIVE_BADGE') : t('SUB_FREE_BADGE')}
            </Badge>
          </div>
          <button
            type="button"
            onClick={() => {
              haptic.selection();
              onOpenSubscription?.();
            }}
            style={{
              width: '100%',
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--accent-primary)',
              color: '#fff',
              fontWeight: '700',
              fontSize: '0.84rem',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            <span>{initialData?.subscription?.isActive ? t('SUB_MANAGE_BTN') : t('SUB_UPGRADE_BTN')}</span>
            <Icon icon="solar:alt-arrow-right-linear" width="16" height="16" />
          </button>
        </Card>
      )}

      {/* Admin Panel Entry (visible to bot admins only) */}
      {isAdmin && (
        <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--bg-secondary)',
                border: '1px solid var(--surface-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Icon icon="solar:shield-user-bold-duotone" width="22" height="22" style={{ color: 'var(--accent-primary)' }} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                {t('ADMIN_PANEL_TITLE')}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.35, marginTop: '2px' }}>
                {t('ADMIN_PANEL_SUBTITLE')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              haptic.selection();
              onOpenAdmin?.();
            }}
            style={{
              width: '100%',
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--accent-primary)',
              color: '#fff',
              fontWeight: '700',
              fontSize: '0.84rem',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            <span>{t('ADMIN_OPEN_BTN')}</span>
            <Icon icon="solar:alt-arrow-right-linear" width="16" height="16" />
          </button>
        </Card>
      )}

      {/* Achievements & Badges Card */}
      <Card style={{ padding: '16px' }}>
        <div style={{ fontWeight: '700', fontSize: '0.95rem', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Icon icon="solar:cup-star-bold-duotone" width="22" height="22" style={{ color: 'var(--color-warning)' }} />
          <span>{t('ACHIEVEMENTS_TITLE')}</span>
        </div>
        <AchievementGrid
          stats={stats}
          user={initialData?.user}
          myQuizzes={initialData?.myQuizzes}
        />
      </Card>

      {/* Settings Card: Language */}
      <Card style={{ padding: '16px' }}>
        <div style={{ fontWeight: '700', fontSize: '0.95rem', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Icon icon="solar:translation-2-bold-duotone" width="22" height="22" style={{ color: 'var(--accent-primary)' }} />
          <span>{t('SETTINGS_LANG')}</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
          {supportedLangs.map((l) => {
            const isSelected = lang === l;
            const item = langDetails[l] || { label: l, icon: 'solar:translation-bold' };
            return (
              <button
                key={l}
                onClick={() => {
                  haptic.selection();
                  setLang(l);
                }}
                className="glass-panel-interactive"
                style={{
                  padding: '12px 8px',
                  borderRadius: 'var(--radius-md)',
                  fontWeight: '700',
                  fontSize: '0.85rem',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '6px',
                  backgroundColor: isSelected ? 'rgba(99, 102, 241, 0.2)' : 'var(--bg-secondary)',
                  color: isSelected ? 'var(--accent-primary)' : 'var(--text-primary)',
                  border: isSelected ? '2px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                  boxShadow: isSelected ? '0 0 15px rgba(99, 102, 241, 0.3)' : 'none',
                  transition: 'all var(--transition-fast)',
                }}
              >
                <Icon icon={item.icon} width="24" height="24" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Settings Card: Theme */}
      <Card style={{ padding: '16px' }}>
        <div style={{ fontWeight: '700', fontSize: '0.95rem', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Icon icon="solar:moon-bold-duotone" width="20" height="20" style={{ color: 'var(--accent-primary)' }} />
          <span>{t('SETTINGS_THEME')}</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
          {[
            { id: THEME_AUTO, label: t('THEME_AUTO'), icon: 'solar:magic-stick-3-bold-duotone' },
            { id: THEME_DARK, label: t('THEME_DARK'), icon: 'solar:moon-bold-duotone' },
            { id: THEME_LIGHT, label: t('THEME_LIGHT'), icon: 'solar:sun-2-bold-duotone' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => {
                haptic.selection();
                setTheme(item.id);
              }}
              style={{
                padding: '10px 4px',
                borderRadius: 'var(--radius-sm)',
                fontWeight: '700',
                fontSize: '0.82rem',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '4px',
                backgroundColor: theme === item.id ? 'var(--accent-primary)' : 'var(--bg-secondary)',
                color: theme === item.id ? '#fff' : 'var(--text-primary)',
                border: '1px solid var(--surface-border)',
                transition: 'all var(--transition-fast)',
              }}
            >
              <Icon icon={item.icon} width="18" height="18" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
