// src/components/navigation/Header.jsx
import React from 'react';
import { Icon } from '@iconify/react';
import { useTelegram } from '../../hooks/useTelegram.js';
import { useTranslation } from '../../hooks/useTranslation.js';
import { useTheme } from '../../hooks/useTheme.js';
import { THEME_DARK, THEME_LIGHT, THEME_AUTO } from '../../constants/theme.js';

export function Header({ userStats, subscription, isAdmin = false, onOpenXpDrawer, onOpenSubscription }) {
  const { haptic } = useTelegram();
  const { t, lang, setLang } = useTranslation();
  const { theme, toggleTheme, isDark } = useTheme();

  const cycleLang = () => {
    haptic.selection();
    if (lang === 'UZ') setLang('RU');
    else if (lang === 'RU') setLang('EN');
    else setLang('UZ');
  };

  const getThemeIcon = () => {
    if (theme === THEME_AUTO) return 'solar:magic-stick-3-bold-duotone';
    return isDark ? 'solar:moon-bold-duotone' : 'solar:sun-2-bold-duotone';
  };

  const getLangFlagIcon = () => {
    if (lang === 'RU') return 'circle-flags:ru';
    if (lang === 'EN') return 'circle-flags:gb';
    return 'circle-flags:uz';
  };

  const themeTitle = theme === THEME_AUTO ? t('THEME_AUTO') : isDark ? t('THEME_DARK') : t('THEME_LIGHT');

  const glassPillStyle = {
    background: 'var(--surface-dock)',
    backdropFilter: 'blur(24px) saturate(180%)',
    WebkitBackdropFilter: 'blur(24px) saturate(180%)',
    border: '1px solid var(--surface-border)',
    boxShadow: 'var(--shadow-md)',
    pointerEvents: 'auto',
    WebkitTapHighlightColor: 'transparent',
  };

  return (
    <header
      style={{
        padding: 'calc(10px + var(--safe-top)) 12px 4px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        position: 'sticky',
        top: 0,
        zIndex: 100,
        pointerEvents: 'none',
      }}
    >
      {/* Left: Floating Language & Theme Glass Pills */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <button
          type="button"
          onClick={cycleLang}
          className="glass-panel-interactive"
          style={{
            ...glassPillStyle,
            width: '38px',
            height: '38px',
            borderRadius: 'var(--radius-full)',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          title={t('SETTINGS_LANG')}
          aria-label={t('SETTINGS_LANG')}
        >
          <Icon icon={getLangFlagIcon()} width="20" height="20" />
        </button>

        <button
          type="button"
          onClick={() => {
            haptic.selection();
            toggleTheme();
          }}
          className="glass-panel-interactive"
          style={{
            ...glassPillStyle,
            width: '38px',
            height: '38px',
            borderRadius: 'var(--radius-full)',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          title={themeTitle}
          aria-label={themeTitle}
        >
          <Icon icon={getThemeIcon()} width="18" height="18" style={{ color: 'var(--accent-primary)' }} />
        </button>
      </div>

      {/* Right: Floating PRO + XP Capsules */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {!userStats ? (
          <div
            className="skeleton-box"
            style={{ width: '132px', height: '38px', borderRadius: 'var(--radius-full)' }}
          />
        ) : (
          <>
            {(subscription?.enforced || isAdmin) && (
              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  onOpenSubscription?.();
                }}
                className="glass-panel-interactive"
                style={{
                  ...glassPillStyle,
                  height: '38px',
                  padding: '0 12px',
                  borderRadius: 'var(--radius-full)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '0.8rem',
                  fontWeight: '800',
                  color: subscription?.isActive ? 'var(--color-success)' : 'var(--color-warning)',
                  border: subscription?.isActive ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid var(--surface-border)',
                }}
                title={t('SUB_TITLE')}
                aria-label={t('SUB_TITLE')}
              >
                <Icon icon="solar:crown-bold-duotone" width="16" height="16" />
                <span>PRO</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                haptic.selection();
                if (onOpenXpDrawer) onOpenXpDrawer();
              }}
              className="glass-panel-interactive"
              style={{
                ...glassPillStyle,
                height: '38px',
                padding: '0 14px',
                borderRadius: 'var(--radius-full)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.84rem',
                fontWeight: '800',
                color: 'var(--text-primary)',
              }}
              title={t('XP')}
              aria-label={`${userStats?.xp || 0} ${t('XP')}`}
            >
              <Icon icon="solar:bolt-bold-duotone" width="16" height="16" style={{ color: 'var(--accent-primary)' }} />
              <span>{userStats?.xp || 0} {t('XP')}</span>
            </button>
          </>
        )}
      </div>
    </header>
  );
}
