// src/components/navigation/BottomNav.jsx
import React, { useState, useEffect, useRef } from 'react';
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
  const [isHidden, setIsHidden] = useState(false);
  const [pressedId, setPressedId] = useState(null);
  const lastScrollYRef = useRef(0);

  const tabs = [
    { id: NAV_HOME, label: t('NAV_HOME'), icon: 'solar:home-2-bold-duotone' },
    { id: NAV_MY_QUIZZES, label: t('NAV_MY_QUIZZES'), icon: 'solar:folder-with-files-bold-duotone' },
    { id: NAV_GROUP_HOST, label: t('NAV_GROUP_HOST'), icon: 'solar:users-group-rounded-bold-duotone' },
    { id: NAV_LEADERBOARD, label: t('NAV_LEADERBOARD'), icon: 'solar:cup-star-bold-duotone' },
  ];

  const getPageScrollY = () =>
    Math.max(
      0,
      window.scrollY ||
        window.pageYOffset ||
        document.documentElement?.scrollTop ||
        document.body?.scrollTop ||
        0
    );

  // Always reveal dock when switching tabs
  useEffect(() => {
    setIsHidden(false);
    lastScrollYRef.current = getPageScrollY();
  }, [activeTab]);

  // Auto-hide dock on scroll down, reveal immediately on scroll up or near top
  useEffect(() => {
    lastScrollYRef.current = getPageScrollY();
    const onScroll = (e) => {
      const target = e?.target;
      const isPageTarget =
        !target ||
        target === window ||
        target === document ||
        target === document.documentElement ||
        target === document.body;

      const currentY = isPageTarget
        ? getPageScrollY()
        : Math.max(0, target.scrollTop || 0);

      // Ignore tiny inner scrollable widgets (like small dropdowns/cards)
      if (!isPageTarget && target.clientHeight < window.innerHeight * 0.5) {
        return;
      }

      const delta = currentY - lastScrollYRef.current;

      if (currentY <= 16) {
        setIsHidden(false);
      } else if (delta > 4 && currentY > 32) {
        setIsHidden(true);
      } else if (delta < -3) {
        setIsHidden(false);
      }
      lastScrollYRef.current = currentY;
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, []);

  const handleTabClick = (tabId) => {
    if (tabId === activeTab) return;
    haptic.selection();
    onSelectTab(tabId);
  };

  const activeIndex = tabs.findIndex((tab) => tab.id === activeTab);
  const isProfileActive = activeTab === NAV_PROFILE;

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 'calc(10px + var(--safe-bottom))',
        left: '50%',
        transform: `translate(-50%, ${isHidden ? 'calc(100% + 28px)' : '0'})`,
        opacity: isHidden ? 0 : 1,
        transition: 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease',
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
          position: 'relative',
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '5px',
          borderRadius: 'var(--radius-full)',
          background: 'var(--surface-dock)',
          backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          border: '1px solid var(--surface-border)',
          boxShadow: 'var(--shadow-lg)',
          pointerEvents: isHidden ? 'none' : 'auto',
        }}
      >
        {/* Sliding Liquid Pill Indicator */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '5px',
            bottom: '5px',
            left: '5px',
            width: 'calc((100% - 10px) / 4)',
            borderRadius: 'var(--radius-full)',
            backgroundColor: 'var(--dock-active-bg)',
            boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.12)',
            transform: `translateX(${Math.max(0, activeIndex) * 100}%) scale(${pressedId === activeTab ? 0.94 : 1})`,
            opacity: activeIndex === -1 ? 0 : 1,
            transition: 'transform 0.38s cubic-bezier(0.32, 1.25, 0.45, 1), opacity 0.2s ease',
            pointerEvents: 'none',
          }}
        />

        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const isPressed = pressedId === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabClick(tab.id)}
              onPointerDown={() => setPressedId(tab.id)}
              onPointerUp={() => setPressedId(null)}
              onPointerLeave={() => setPressedId(null)}
              onPointerCancel={() => setPressedId(null)}
              style={{
                position: 'relative',
                zIndex: 1,
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '6px 4px',
                borderRadius: 'var(--radius-full)',
                color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)',
                cursor: 'pointer',
                userSelect: 'none',
                WebkitUserSelect: 'none',
                touchAction: 'manipulation',
                transition: 'color 0.22s ease',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '2px',
                  width: '100%',
                  pointerEvents: 'none',
                  transform: isPressed ? 'scale(0.91)' : 'scale(1)',
                  transition: 'transform 0.24s cubic-bezier(0.32, 1.25, 0.45, 1)',
                }}
              >
                <Icon
                  icon={tab.icon}
                  width="20"
                  height="20"
                  style={{
                    transform: isActive ? 'scale(1.08)' : 'scale(1)',
                    transition: 'transform 0.32s cubic-bezier(0.32, 1.25, 0.45, 1)',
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
              </div>
            </button>
          );
        })}
      </nav>

      {/* Detached Circular Profile Avatar Button */}
      <button
        type="button"
        onClick={() => handleTabClick(NAV_PROFILE)}
        onPointerDown={() => setPressedId(NAV_PROFILE)}
        onPointerUp={() => setPressedId(null)}
        onPointerLeave={() => setPressedId(null)}
        onPointerCancel={() => setPressedId(null)}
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
          cursor: 'pointer',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          touchAction: 'manipulation',
          transition: 'border-color 0.22s ease, box-shadow 0.22s ease',
          pointerEvents: isHidden ? 'none' : 'auto',
          WebkitTapHighlightColor: 'transparent',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            transform: pressedId === NAV_PROFILE ? 'scale(0.91)' : 'scale(1)',
            transition: 'transform 0.24s cubic-bezier(0.32, 1.25, 0.45, 1)',
          }}
        >
          <Avatar user={user} size={40} showRing={false} />
        </div>
      </button>
    </div>
  );
}
