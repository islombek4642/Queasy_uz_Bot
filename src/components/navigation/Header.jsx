// src/components/navigation/Header.jsx
import React from 'react';
import { Icon } from '@iconify/react';
import { Avatar } from '../common/Avatar.jsx';
import { useTelegram } from '../../hooks/useTelegram.js';
import { useTranslation } from '../../hooks/useTranslation.js';
import { useTheme } from '../../hooks/useTheme.js';
import { THEME_DARK, THEME_LIGHT, THEME_AUTO } from '../../constants/theme.js';

export function Header({ userStats }) {
  const { user, haptic } = useTelegram();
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

  return (
    <header
      style={{
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        position: 'sticky',
        top: 0,
        zIndex: 100,
        backgroundColor: 'var(--surface-dock)',
        backdropFilter: 'blur(20px) saturate(160%)',
        WebkitBackdropFilter: 'blur(20px) saturate(160%)',
        borderBottom: '1px solid var(--surface-border)',
      }}
    >
      {/* Left: User profile brief */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <Avatar user={user} size={38} showRing={true} />
        <div>
          <div style={{ fontWeight: '700', fontSize: '0.92rem', color: 'var(--text-primary)' }}>
            {user?.first_name || t('APP_TITLE')}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            <span>{t('LEVEL')} {userStats?.level || 1}</span>
            <span>•</span>
            <span style={{ color: 'var(--accent-primary)', fontWeight: '600' }}>{userStats?.xp || 0} {t('XP')}</span>
          </div>
        </div>
      </div>

      {/* Right: Quick toggles (Language & Theme) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* Language Switcher */}
        <button
          onClick={cycleLang}
          className="glass-pill glass-panel-interactive"
          style={{
            width: '34px',
            height: '34px',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid var(--surface-border)',
          }}
          title={t('SETTINGS_LANG')}
          aria-label={t('SETTINGS_LANG')}
        >
          <Icon icon={getLangFlagIcon()} width="20" height="20" />
        </button>

        {/* Theme Switcher */}
        <button
          onClick={() => {
            haptic.selection();
            toggleTheme();
          }}
          className="glass-pill glass-panel-interactive"
          style={{
            width: '34px',
            height: '34px',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid var(--surface-border)',
          }}
          title={themeTitle}
          aria-label={themeTitle}
        >
          <Icon icon={getThemeIcon()} width="18" height="18" style={{ color: 'var(--accent-primary)' }} />
        </button>
      </div>
    </header>
  );
}
