// src/components/common/WelcomeDrawer.jsx
import React from 'react';
import { Avatar } from './Avatar.jsx';
import { Button } from './Button.jsx';
import { useTelegram } from '../../hooks/useTelegram.js';
import { useTranslation } from '../../hooks/useTranslation.js';

export function WelcomeDrawer({ isOpen, onClose }) {
  const { user } = useTelegram();
  const { t } = useTranslation();

  if (!isOpen) return null;

  const displayName = user?.first_name || t('DEFAULT_USER_NAME') || 'Foydalanuvchi';

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        backgroundColor: 'rgba(0, 0, 0, 0.45)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        padding: '0 8px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up"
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
          onClick={onClose}
          style={{ borderRadius: 'var(--radius-full)', marginTop: '4px' }}
        >
          {t('BTN_START_QUIZ')}
        </Button>
      </div>
    </div>
  );
}

export default WelcomeDrawer;
