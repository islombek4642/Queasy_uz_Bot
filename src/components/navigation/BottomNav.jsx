// src/components/navigation/BottomNav.jsx
import React from 'react';
import { Icon } from '@iconify/react';
import { Avatar } from '../common/Avatar.jsx';
import { useTelegram } from '../../hooks/useTelegram.js';
import { useTranslation } from '../../hooks/useTranslation.js';
import {
  NAV_HOME,
  NAV_MY_QUIZZES,
  NAV_GROUP_HOST,
  NAV_LEADERBOARD,
  NAV_PROFILE,
} from '../../constants/routes.js';

export function BottomNav({ activeTab, onSelectTab }) {
  const { user, haptic } = useTelegram();
  const { t } = useTranslation();

  const tabs = [
    { id: NAV_HOME, label: t('NAV_HOME'), icon: 'solar:home-2-bold-duotone' },
    { id: NAV_MY_QUIZZES, label: t('NAV_MY_QUIZZES'), icon: 'solar:folder-with-files-bold-duotone' },
    { id: NAV_GROUP_HOST, label: t('NAV_GROUP_HOST'), icon: 'solar:users-group-rounded-bold-duotone' },
    { id: NAV_LEADERBOARD, label: t('NAV_LEADERBOARD'), icon: 'solar:cup-star-bold-duotone' },
  ];

  const handleTabClick = (tabId) => {
    if (tabId === activeTab) return;
    haptic.selection();
    onSelectTab(tabId);
  };

  const isProfileActive = activeTab === NAV_PROFILE;

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 'calc(10px + var(--safe-bottom))',
        left: '50%',
        transform: 'translateX(-50%)',
        width: '100%',
        maxWidth: '580px',
        padding: '0 12px',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        pointerEvents: 'none',
        boxSizing: 'border-box',
      }}
    >
      {/* Floating Liquid Glass Dock */}
      <nav
        aria-label="Asosiy navigatsiya"
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '2px',
          padding: '5px',
          borderRadius: 'var(--radius-full)',
          background: 'var(--surface-dock)',
          backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          border: '1px solid var(--surface-border)',
          boxShadow: 'var(--shadow-lg)',
          pointerEvents: 'auto',
        }}
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabClick(tab.id)}
              style={{
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '2px',
                padding: '6px 4px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: isActive ? 'var(--dock-active-bg)' : 'transparent',
                color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)',
                transition: 'background-color var(--transition-fast), color var(--transition-fast), transform var(--transition-fast)',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <Icon
                icon={tab.icon}
                width="20"
                height="20"
                style={{
                  transform: isActive ? 'scale(1.06)' : 'scale(1)',
                  transition: 'transform var(--transition-fast)',
                }}
              />
              <span
                style={{
                  fontSize: '0.67rem',
                  fontWeight: isActive ? '700' : '500',
                  letterSpacing: '-0.15px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: '100%',
                }}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Detached Circular Profile Avatar Button */}
      <button
        type="button"
        onClick={() => handleTabClick(NAV_PROFILE)}
        aria-label={t('NAV_PROFILE')}
        title={t('NAV_PROFILE')}
        style={{
          width: '52px',
          height: '52px',
          flexShrink: 0,
          borderRadius: '9999px',
          padding: '4px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--surface-dock)',
          backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          border: isProfileActive
            ? '2px solid var(--accent-primary)'
            : '1px solid var(--surface-border)',
          boxShadow: isProfileActive
            ? '0 6px 20px var(--accent-glow)'
            : 'var(--shadow-lg)',
          transition: 'all var(--transition-fast)',
          pointerEvents: 'auto',
          WebkitTapHighlightColor: 'transparent',
        }}
      >
        <Avatar user={user} size={40} showRing={false} />
      </button>
    </div>
  );
}
