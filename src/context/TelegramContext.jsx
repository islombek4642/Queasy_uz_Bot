// src/context/TelegramContext.jsx
import React, { createContext, useEffect, useState, useMemo, useRef } from 'react';

export const TelegramContext = createContext(null);

export function TelegramProvider({ children }) {
  const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
  const [user, setUser] = useState(null);

  useEffect(() => {
    if (tg) {
      tg.ready();
      tg.expand();
      const tgUser = tg.initDataUnsafe?.user;
      if (tgUser) {
        setUser(tgUser);
      } else {
        // Fallback for development preview
        setUser({
          id: 8756078762,
          first_name: 'Islombek',
          username: 'islombek_dev',
        });
      }
    } else {
      setUser({
        id: 8756078762,
        first_name: 'Guest Player',
        username: 'guest',
      });
    }
  }, [tg]);

  const haptic = useMemo(
    () => ({
      impact: (style = 'light') => {
        try {
          tg?.HapticFeedback?.impactOccurred(style);
        } catch {}
      },
      notification: (type = 'success') => {
        try {
          tg?.HapticFeedback?.notificationOccurred(type);
        } catch {}
      },
      selection: () => {
        try {
          tg?.HapticFeedback?.selectionChanged();
        } catch {}
      },
    }),
    [tg]
  );

  const backStackRef = useRef([]);

  useEffect(() => {
    if (!tg?.BackButton) return;
    const handleMasterBack = () => {
      const top = backStackRef.current[backStackRef.current.length - 1];
      if (typeof top === 'function') {
        top();
      }
    };
    tg.BackButton.onClick(handleMasterBack);
    return () => {
      try {
        tg.BackButton.offClick(handleMasterBack);
      } catch {}
    };
  }, [tg]);

  const backButton = useMemo(
    () => ({
      show: (callback) => {
        if (typeof callback === 'function') {
          const stack = backStackRef.current;
          const idx = stack.indexOf(callback);
          if (idx !== -1) stack.splice(idx, 1);
          stack.push(callback);
        }
        if (tg?.BackButton) {
          tg.BackButton.show();
        }
      },
      hide: (callback) => {
        const stack = backStackRef.current;
        if (typeof callback === 'function') {
          const idx = stack.lastIndexOf(callback);
          if (idx !== -1) stack.splice(idx, 1);
        } else if (stack.length > 0) {
          stack.pop();
        }
        if (tg?.BackButton) {
          if (stack.length === 0) {
            tg.BackButton.hide();
          } else {
            tg.BackButton.show();
          }
        }
      },
    }),
    [tg]
  );

  return (
    <TelegramContext.Provider
      value={{
        tg,
        user,
        haptic,
        backButton,
        close: () => tg?.close(),
      }}
    >
      {children}
    </TelegramContext.Provider>
  );
}
