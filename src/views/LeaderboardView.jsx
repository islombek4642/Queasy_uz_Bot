// src/views/LeaderboardView.jsx
import React, { useState, useEffect } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { fetchLeaderboard } from '../services/quizService.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Avatar } from '../components/common/Avatar.jsx';
import { getCachedData, setCachedData, CACHE_KEYS } from '../utils/cacheManager.js';

export function LeaderboardView() {
  const { t } = useTranslation();
  const { haptic } = useTelegram();
  const [timeframe, setTimeframe] = useState('all');
  const [leaderboardData, setLeaderboardData] = useState(() => {
    return getCachedData(CACHE_KEYS.LEADERBOARD_PREFIX + 'all') || { topUsers: [], currentUserRank: null };
  });
  const [loading, setLoading] = useState(() => !getCachedData(CACHE_KEYS.LEADERBOARD_PREFIX + 'all'));
  const [loadError, setLoadError] = useState('');

  const loadBoard = React.useCallback((tf) => {
    const cached = getCachedData(CACHE_KEYS.LEADERBOARD_PREFIX + tf);
    setLoadError('');
    if (cached) {
      setLeaderboardData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    return fetchLeaderboard(tf)
      .then((data) => {
        if (data && data.success !== false) {
          setCachedData(CACHE_KEYS.LEADERBOARD_PREFIX + tf, data);
          setLeaderboardData(data);
        } else if (!cached) {
          setLoadError(data?.error || t('SUB_ERR_GENERIC'));
        }
      })
      .catch((err) => {
        console.error('Failed to load leaderboard:', err);
        if (!cached) setLoadError(err?.message || t('SUB_ERR_GENERIC'));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [t]);

  useEffect(() => {
    loadBoard(timeframe);
  }, [timeframe, loadBoard]);

  const handleTabChange = (newTab) => {
    if (newTab === timeframe) return;
    haptic.selection();
    setTimeframe(newTab);
  };

  const topUsers = leaderboardData?.topUsers || [];
  const top1 = topUsers[0];
  const top2 = topUsers[1];
  const top3 = topUsers[2];
  const restUsers = topUsers.slice(3);
  const currentUser = leaderboardData?.currentUserRank;

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }} className="animate-fade-in">
      <div>
        <h2 style={{ fontSize: '1.25rem', fontWeight: '800' }}>{t('LEADERBOARD_TITLE')}</h2>
      </div>

      {/* Liquid Glass Capsule Segmented Control */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          padding: '4px',
          background: 'var(--surface-dock)',
          backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          borderRadius: 'var(--radius-full)',
          border: '1px solid var(--surface-border)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '4px',
            bottom: '4px',
            left: '4px',
            width: 'calc((100% - 8px) / 2)',
            borderRadius: 'var(--radius-full)',
            backgroundColor: 'var(--dock-active-bg)',
            boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.14)',
            transform: `translateX(${timeframe === 'weekly' ? '100%' : '0%'})`,
            transition: 'transform 0.36s cubic-bezier(0.32, 1.25, 0.45, 1)',
            pointerEvents: 'none',
          }}
        />
        <button
          type="button"
          onClick={() => handleTabChange('all')}
          style={{
            position: 'relative',
            zIndex: 1,
            flex: 1,
            padding: '9px 8px',
            borderRadius: 'var(--radius-full)',
            fontWeight: timeframe === 'all' ? '700' : '600',
            fontSize: '0.85rem',
            color: timeframe === 'all' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            transition: 'color 0.22s ease',
          }}
        >
          {t('TAB_ALL_TIME')}
        </button>
        <button
          type="button"
          onClick={() => handleTabChange('weekly')}
          style={{
            position: 'relative',
            zIndex: 1,
            flex: 1,
            padding: '9px 8px',
            borderRadius: 'var(--radius-full)',
            fontWeight: timeframe === 'weekly' ? '700' : '600',
            fontSize: '0.85rem',
            color: timeframe === 'weekly' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            transition: 'color 0.22s ease',
          }}
        >
          {t('TAB_WEEKLY')}
        </button>
      </div>

      {loading ? (
        <div style={{ padding: '40px', display: 'flex', justifyContent: 'center' }}>
          <Icon icon="line-md:loading-loop" width="36" height="36" style={{ color: 'var(--accent-primary)' }} />
        </div>
      ) : topUsers.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--text-muted)' }}>
          <Icon icon="solar:cup-star-bold-duotone" width="48" height="48" style={{ marginBottom: '12px' }} />
          <p style={{ fontSize: '0.9rem' }}>{t('LEADERBOARD_EMPTY')}</p>
        </div>
      ) : (
        <>
          {/* Podium Top 3 */}
          {top1 && (() => {
            const podiumSlots = [
              {
                rank: 2,
                user: top2,
                avatarSize: 44,
                minHeight: '148px',
                padding: '14px 6px',
                icon: 'solar:medal-ribbons-star-bold-duotone',
                iconSize: 20,
                accent: '#94A3B8',
                ringColor: 'rgba(148, 163, 184, 0.85)',
                badgeBg: 'linear-gradient(135deg, #F1F5F9 0%, #64748B 100%)',
                badgeColor: '#0F172A',
                cardBg: 'linear-gradient(180deg, rgba(148, 163, 184, 0.14) 0%, var(--surface-card) 100%)',
                cardBorder: '1px solid rgba(148, 163, 184, 0.35)',
                glow: false,
              },
              {
                rank: 1,
                user: top1,
                avatarSize: 54,
                minHeight: '176px',
                padding: '16px 6px',
                icon: 'solar:crown-star-bold-duotone',
                iconSize: 24,
                accent: '#FBBF24',
                ringColor: '#FBBF24',
                badgeBg: 'linear-gradient(135deg, #FDE047 0%, #D97706 100%)',
                badgeColor: '#1E1B08',
                cardBg: 'linear-gradient(180deg, rgba(245, 158, 11, 0.16) 0%, var(--surface-card) 100%)',
                cardBorder: '2px solid rgba(245, 158, 11, 0.6)',
                cardShadow: '0 8px 24px rgba(245, 158, 11, 0.25)',
                glow: true,
              },
              {
                rank: 3,
                user: top3,
                avatarSize: 42,
                minHeight: '138px',
                padding: '12px 6px',
                icon: 'solar:medal-ribbons-star-bold-duotone',
                iconSize: 20,
                accent: '#FB923C',
                ringColor: 'rgba(217, 119, 6, 0.85)',
                badgeBg: 'linear-gradient(135deg, #FDBA74 0%, #B45309 100%)',
                badgeColor: '#1C0D02',
                cardBg: 'linear-gradient(180deg, rgba(217, 119, 6, 0.14) 0%, var(--surface-card) 100%)',
                cardBorder: '1px solid rgba(217, 119, 6, 0.35)',
                glow: false,
              },
            ].filter((s) => Boolean(s.user));

            return (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${podiumSlots.length}, minmax(0, 1fr))`,
                  gap: '8px',
                  alignItems: 'end',
                  marginTop: '12px',
                  maxWidth: podiumSlots.length === 1 ? '180px' : '100%',
                  width: '100%',
                  marginLeft: 'auto',
                  marginRight: 'auto',
                }}
              >
                {podiumSlots.map((slot) => (
                  <Card
                    key={slot.rank}
                    glow={slot.glow}
                    style={{
                      padding: slot.padding,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '7px',
                      minHeight: slot.minHeight,
                      background: slot.cardBg,
                      border: slot.cardBorder,
                      ...(slot.cardShadow ? { boxShadow: slot.cardShadow } : {}),
                    }}
                  >
                    <Icon
                      icon={slot.icon}
                      width={slot.iconSize}
                      height={slot.iconSize}
                      style={{
                        color: slot.accent,
                        filter: `drop-shadow(0 2px 8px ${slot.ringColor})`,
                      }}
                    />
                    <div style={{ position: 'relative', display: 'inline-flex', paddingBottom: '7px' }}>
                      <div
                        style={{
                          borderRadius: '9999px',
                          padding: '2px',
                          border: `2px solid ${slot.ringColor}`,
                          boxShadow: slot.rank === 1 ? '0 0 14px rgba(251, 191, 36, 0.35)' : 'none',
                          display: 'inline-flex',
                        }}
                      >
                        <Avatar user={slot.user} size={slot.avatarSize} showRing={false} />
                      </div>
                      <span
                        style={{
                          position: 'absolute',
                          bottom: 0,
                          left: '50%',
                          transform: 'translateX(-50%)',
                          background: slot.badgeBg,
                          color: slot.badgeColor,
                          fontSize: '0.68rem',
                          fontWeight: '900',
                          lineHeight: 1,
                          padding: '3px 7px',
                          borderRadius: '9999px',
                          border: '2px solid var(--bg-primary)',
                          boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
                          letterSpacing: '0.02em',
                        }}
                      >
                        #{slot.rank}
                      </span>
                    </div>
                    <div
                      style={{
                        fontWeight: slot.rank === 1 ? '800' : '700',
                        fontSize: slot.rank === 1 ? '0.88rem' : '0.82rem',
                        textAlign: 'center',
                        color: slot.rank === 1 ? 'var(--color-warning)' : 'var(--text-primary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: slot.rank === 1 ? '100px' : '85px',
                      }}
                    >
                      {slot.user?.name || '-'}
                    </div>
                    <Badge
                      variant={slot.rank === 1 ? 'warning' : 'neutral'}
                      size="sm"
                      icon="solar:bolt-bold-duotone"
                    >
                      {slot.user?.xp || 0}
                    </Badge>
                  </Card>
                ))}
              </div>
            );
          })()}

          {/* Rest of the list (#4 downwards) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' }}>
            {restUsers.map((u) => {
              const isMe = u.isCurrentUser;
              return (
                <Card
                  key={u.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 14px',
                    border: isMe ? '2px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                    backgroundColor: isMe ? 'var(--accent-soft)' : 'var(--surface-card)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                    <span style={{ fontWeight: '800', width: '22px', flexShrink: 0, color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                      #{u.rank}
                    </span>
                    <Avatar user={u} size={36} showRing={false} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{
                        fontWeight: '700',
                        fontSize: '0.9rem',
                        color: isMe ? 'var(--accent-primary)' : 'var(--text-primary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}>
                        {u.name} {isMe && '⭐'}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                        {t('LEVEL')} {u.level || 1}
                      </div>
                    </div>
                  </div>

                  <Badge variant={isMe ? 'primary' : 'neutral'} icon="solar:bolt-bold-duotone">{u.xp}</Badge>
                </Card>
              );
            })}
          </div>

          {/* Total participants count at the bottom */}
          {leaderboardData?.totalUsers > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '12px 16px',
                color: 'var(--text-muted)',
                fontSize: '0.84rem',
                fontWeight: '600',
              }}
            >
              <Icon icon="solar:users-group-two-rounded-bold" width="18" height="18" style={{ color: 'var(--accent-primary)' }} />
              <span>
                {t('TOTAL_PARTICIPANTS', { count: leaderboardData.totalUsers.toLocaleString() })}
              </span>
            </div>
          )}

          {/* Sticky Current User Rank if not in top list */}
          {currentUser && currentUser.rank > 3 && (
            <div
              className="glass-panel"
              style={{
                position: 'sticky',
                bottom: 'calc(84px + var(--safe-bottom))',
                zIndex: 50,
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderRadius: 'var(--radius-lg)',
                border: '2px solid var(--accent-primary)',
                boxShadow: 'var(--shadow-accent)',
                backgroundColor: 'var(--surface-card-active)',
                color: 'var(--text-primary)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                <span style={{ fontWeight: '800', fontSize: '1rem', color: 'var(--accent-primary)', flexShrink: 0 }}>
                  #{currentUser.rank}
                </span>
                <Avatar user={currentUser} size={36} showRing={true} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{
                    fontWeight: '800',
                    fontSize: '0.88rem',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: '160px',
                  }}>{t('YOU_ARE_RANKED', { rank: currentUser.rank })}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                    <Icon icon="solar:bolt-bold-duotone" width="12" height="12" style={{ color: 'var(--accent-primary)' }} />
                    <span>{currentUser.xp || 0}</span>
                  </div>
                </div>
              </div>
              <Badge variant="primary" icon="solar:bolt-bold-duotone">{currentUser.xp}</Badge>
            </div>
          )}
        </>
      )}
    </div>
  );
}
