// src/components/common/WelcomeDrawer.jsx
import React from 'react';
import { Avatar } from './Avatar.jsx';
import { Button } from './Button.jsx';
import { BottomDrawer } from './BottomDrawer.jsx';
import { useTelegram } from '../../hooks/useTelegram.js';
import { useTranslation } from '../../hooks/useTranslation.js';

export function WelcomeDrawer({ isOpen, onClose }) {
  const { user } = useTelegram();
  const { t } = useTranslation();
  const displayName = user?.first_name || t('DEFAULT_USER_NAME') || 'Foydalanuvchi';

  return (
    <BottomDrawer isOpen={isOpen} onClose={onClose}>
      {(handleClose) => (
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '14px' }}>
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
      )}
    </BottomDrawer>
  );
}

export default WelcomeDrawer;
