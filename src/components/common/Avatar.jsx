// src/components/common/Avatar.jsx
import React, { useState, useEffect } from 'react';
import { callEndpoint } from '../../services/api.js';
import { EP_GET_USER_AVATAR } from '../../constants/endpoints.js';

// In-memory avatar cache per userId so non-username users are fetched at most once per session
const avatarCache = new Map();
const avatarInflight = new Map();

function fetchAvatarByUserId(uid) {
  if (avatarCache.has(uid)) {
    return Promise.resolve(avatarCache.get(uid));
  }
  const ssKey = `queasy_avatar_${uid}`;
  try {
    const stored = sessionStorage.getItem(ssKey);
    if (stored !== null) {
      const val = stored === 'NONE' ? null : stored;
      avatarCache.set(uid, val);
      return Promise.resolve(val);
    }
  } catch {}

  if (avatarInflight.has(uid)) {
    return avatarInflight.get(uid);
  }

  const req = callEndpoint(EP_GET_USER_AVATAR, { userId: uid })
    .then((res) => {
      const url = res?.success && res?.dataUrl ? res.dataUrl : null;
      avatarCache.set(uid, url);
      try {
        sessionStorage.setItem(ssKey, url || 'NONE');
      } catch {}
      avatarInflight.delete(uid);
      return url;
    })
    .catch(() => {
      avatarCache.set(uid, null);
      avatarInflight.delete(uid);
      return null;
    });

  avatarInflight.set(uid, req);
  return req;
}

export function Avatar({ user, size = 40, showRing = true, level = null }) {
  const [imageError, setImageError] = useState(false);
  const [fetchedUrl, setFetchedUrl] = useState(null);

  const uid = Number(user?.id || user?.telegramId || 0);
  const directUrl =
    user?.photo_url ||
    (user?.username ? `https://t.me/i/userpic/320/${user.username}.jpg` : null);

  useEffect(() => {
    setImageError(false);
    setFetchedUrl(null);
  }, [uid, directUrl]);

  useEffect(() => {
    // Only call Telegram Bot API fallback when no direct URL exists (or direct URL failed) and uid is valid
    if ((!directUrl || imageError) && uid > 0) {
      if (avatarCache.has(uid)) {
        const cached = avatarCache.get(uid);
        if (cached) setFetchedUrl(cached);
        return;
      }
      let active = true;
      fetchAvatarByUserId(uid).then((url) => {
        if (active && url) {
          setImageError(false);
          setFetchedUrl(url);
        }
      });
      return () => {
        active = false;
      };
    }
  }, [uid, directUrl, imageError]);

  const candidateUrl = (!imageError && directUrl) ? directUrl : fetchedUrl;

  const initial = (user?.first_name || user?.name || 'Q')[0].toUpperCase();

  return (
    <div
      style={{
        position: 'relative',
        width: `${size}px`,
        height: `${size}px`,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          borderRadius: '50%',
          padding: showRing ? '2px' : '0',
          background: showRing
            ? 'linear-gradient(135deg, var(--accent-primary) 0%, #38bdf8 100%)'
            : 'transparent',
          boxShadow: showRing ? '0 4px 14px var(--accent-glow)' : 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          transition: 'transform var(--transition-fast)',
        }}
      >
        {candidateUrl && !imageError ? (
          <img
            src={candidateUrl}
            alt={user?.first_name || 'Avatar'}
            onError={() => setImageError(true)}
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              objectFit: 'cover',
              display: 'block',
              backgroundColor: 'var(--surface-card)',
            }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              background: 'var(--accent-primary)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '800',
              fontSize: `${Math.round(size * 0.42)}px`,
              textShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
            }}
          >
            {initial}
          </div>
        )}
      </div>

      {level !== null && (
        <div
          style={{
            position: 'absolute',
            bottom: '-2px',
            right: '-2px',
            backgroundColor: 'var(--accent-primary)',
            color: '#fff',
            fontSize: '0.62rem',
            fontWeight: '800',
            padding: '1px 5px',
            borderRadius: '10px',
            border: '2px solid var(--surface-card)',
            boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
          }}
        >
          {level}
        </div>
      )}
    </div>
  );
}
