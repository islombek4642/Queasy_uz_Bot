// src/components/common/WelcomeDrawer.jsx
import React, { useState, useEffect } from 'react';
import { Avatar } from './Avatar.jsx';
import { Button } from './Button.jsx';
import { useTelegram } from '../../hooks/useTelegram.js';
import { useTranslation } from '../../hooks/useTranslation.js';

export function WelcomeDrawer({ isOpen, onClose }) {
  const { user, haptic } = useTelegram();
  const { t } = useTranslation();
  const [rendered, setRendered] = useState(isOpen);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRendered(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    } else {
      setVisible(false);
      const timer = setTimeout(() => setRendered(false), 320);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const handleClose = () => {
    haptic.selection();
    setVisible(false);
    setTimeout(() => {
      onClose();
    }, 280);
  };

  if (!rendered) return null;

  const displayName = user?.first_name || t('DEFAULT_USER_NAME') || 'Foydalanuvchi';

  return (
    <div
      onClick={handleClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        backgroundColor: visible ? 'rgba(0, 0, 0, 0.45)' : 'rgba(0, 0, 0, 0)',
        backdropFilter: visible ? 'blur(6px)' : 'blur(0px)',
        WebkitBackdropFilter: visible ? 'blur(6px)' : 'blur(0px)',
        transition: 'background-color 0.34s ease, backdrop-filter 0.34s ease',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        padding: '0 8px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '580px',
          background: 'var(--surface-dock)',
          backdropFilter: 'blur(28px) saturate(180%)',
          WebkitBackdropFilter: 'blur(28px) saturate(180%)',
          border: '1px solid var(--surface-border)',
          borderBottom: 'none',
          borderRadius: '24px 24px 0 0',
          boxShadow: 'var(--shadow-lg), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
          padding: '10px 20px calc(22px + var(--safe-bottom))',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '14px',
          transform: visible ? 'translateY(0)' : 'translateY(105%)',
          opacity: visible ? 1 : 0.6,
          transition: visible
            ? 'transform 0.44s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.28s ease'
            : 'transform 0.28s cubic-bezier(0.4, 0, 1, 1), opacity 0.22s ease',
          willChange: 'transform',
        }}
      >
        {/* Drag handle */}
        <div
          style={{
            width: '38px',
            height: '4px',
            borderRadius: '9999px',
            backgroundColor: 'var(--surface-border)',
            marginBottom: '4px',
          }}
        />

        <Avatar user={user} size={64} showRing={true} />

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <h2 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--text-primary)', margin: 0 }}>
            {t('WELCOME_GREETING_TITLE', { name: displayName })}
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.45, margin: 0, maxWidth: '320px' }}>
            {t('WELCOME_GREETING_SUB')}
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          fullWidth
          onClick={handleClose}
          style={{ borderRadius: 'var(--radius-full)', marginTop: '4px' }}
        >
          {t('BTN_START_QUIZ')}
        </Button>
      </div>
    </div>
  );
}

export default WelcomeDrawer;
