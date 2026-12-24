// src/views/LiveRoomView.jsx
import React, { useState, useEffect, useRef } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { fetchLiveRoomState, startLiveRoom, finishLiveRoom, toggleLiveReady } from '../services/quizService.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Avatar } from '../components/common/Avatar.jsx';
import { Spinner } from '../components/common/Spinner.jsx';
import { APP_CONFIG } from '../constants/config.js';

export function LiveRoomView({ roomCode, skipAutoStart = false, onStartGame, onBack }) {
  const { t } = useTranslation();
  const { haptic, backButton } = useTelegram();

  useEffect(() => {
    const handleTgBack = () => {
      haptic.selection();
      onBack?.();
    };
    backButton.show(handleTgBack);
    return () => backButton.hide(handleTgBack);
  }, [backButton, haptic, onBack]);

  const [roomData, setRoomData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [togglingReady, setTogglingReady] = useState(false);
  const prevStatusRef = useRef(null);

  const loadState = async () => {
    try {
      const res = await fetchLiveRoomState(roomCode);
      if (res && res.success) {
        setRoomData(res);
        // Trigger onStartGame when room is active (for both waiting players and mid-game joiners)
        if (
          !skipAutoStart &&
          res.room?.status === 'active' &&
          !res.hasFinished
        ) {
          prevStatusRef.current = 'active';
          haptic.notification('success');
          onStartGame(res.quiz.id, roomCode, res.modeConfig);
          return;
        }
        prevStatusRef.current = res.room?.status;
      } else if (res && res.error === 'ROOM_FULL') {
        setRoomData({ error: 'ROOM_FULL', message: res.message || t('ROOM_FULL') });
      } else if (res && !res.success) {
        setRoomData({ error: res.error || 'ERROR', message: res.message || res.error || t('LIVE_ROOM_NOT_FOUND') });
      }
    } catch (err) {
      console.error('Failed to poll room state:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timeoutId = null;

    const poll = async () => {
      if (cancelled) return;
      await loadState();
      if (cancelled) return;
      // Stop polling once room is finished; poll slower (3.5s) while active scoreboard, 2.5s in waiting lobby
      if (prevStatusRef.current === 'finished') return;
      const delay = prevStatusRef.current === 'active' ? 3500 : 2500;
      timeoutId = setTimeout(poll, delay);
    };

    poll();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [roomCode]);

  const handleStart = async () => {
    haptic.impact('heavy');
    setStarting(true);
    try {
      const modeConfig = roomData?.modeConfig || {};
      const res = await startLiveRoom(roomCode, modeConfig);
      if (res && res.success) {
        onStartGame(roomData.quiz.id, roomCode, modeConfig);
      } else if (res?.message) {
        alert(res.message);
      }
    } catch (err) {
      console.error('Failed to start room:', err);
    } finally {
      setStarting(false);
    }
  };

  const readySeqRef = React.useRef(0);

  const handleToggleReady = async (isReady) => {
    const seq = ++readySeqRef.current;
    haptic.selection();
    setTogglingReady(true);

    // Optimistic UI update for instant feedback
    setRoomData((prev) => {
      if (!prev) return prev;
      const updatedPlayers = (prev.players || []).map((p) =>
        p.isCurrentUser ? { ...p, isReady } : p
      );
      const readyCount = updatedPlayers.filter((p) => p.isReady).length;
      return {
        ...prev,
        players: updatedPlayers,
        readyCount,
        canStart: updatedPlayers.length >= 2 && readyCount >= 2,
      };
    });

    try {
      const myUserId = roomData?.players?.find((p) => p.isCurrentUser)?.userId;
      const res = await toggleLiveReady(roomCode, isReady, myUserId);
      if (!res || !res.success) {
        console.warn('Failed to toggle ready status:', res?.error);
      }
      if (seq === readySeqRef.current) {
        await loadState();
      }
    } catch (err) {
      console.error('Failed to toggle ready status:', err);
      if (seq === readySeqRef.current) {
        await loadState();
      }
    } finally {
      if (seq === readySeqRef.current) {
        setTogglingReady(false);
      }
    }
  };

  const handleFinishRoom = async () => {
    haptic.impact('medium');
    setFinishing(true);
    try {
      const res = await finishLiveRoom(roomCode);
      if (res && res.success) {
        loadState();
      }
    } catch (err) {
      console.error('Failed to finish room:', err);
    } finally {
      setFinishing(false);
    }
  };

  const handleShareToTelegram = () => {
    haptic.impact('medium');
    const quizTitle = roomData?.quiz?.title || t('DEFAULT_QUIZ_FALLBACK');
    const shareLink = `https://t.me/${APP_CONFIG.BOT_USERNAME}/app?startapp=battle_${roomCode}`;
    const text = t('LIVE_ROOM_SHARE_TEXT', { title: quizTitle });
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareLink)}&text=${encodeURIComponent(text)}`;

    if (window.Telegram?.WebApp?.openTelegramLink) {
      window.Telegram.WebApp.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank');
    }
  };

  if (loading && !roomData) {
    return (
      <div style={{ padding: '36px 16px', textAlign: 'center' }} className="animate-fade-in">
        <Spinner size={36} style={{ margin: '0 auto 12px' }} />
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>{t('LIVE_ROOM_LOADING')}</p>
      </div>
    );
  }

  if (roomData?.error === 'ROOM_FULL') {
    return (
      <div style={{ padding: '24px 16px', textAlign: 'center' }}>
        <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <Icon icon="solar:users-group-two-rounded-bold" width="40" height="40" style={{ color: 'var(--color-warning)', margin: '0 auto' }} />
          <h3 style={{ fontSize: '1.1rem', fontWeight: '800' }}>{t('ROOM_FULL')}</h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            {roomData.message || t('ROOM_FULL')}
          </p>
          <Button variant="primary" style={{ marginTop: '12px' }} onClick={onBack}>{t('BTN_BACK')}</Button>
        </Card>
      </div>
    );
  }

  if (!roomData) {
    return (
      <div style={{ padding: '24px 16px', textAlign: 'center' }}>
        <Card style={{ padding: '24px' }}>
          <p style={{ color: 'var(--color-error)', fontWeight: '700' }}>{t('LIVE_ROOM_NOT_FOUND')}</p>
          <Button variant="primary" style={{ marginTop: '16px' }} onClick={onBack}>{t('BTN_BACK')}</Button>
        </Card>
      </div>
    );
  }

  const room = roomData?.room || {};
  const quiz = roomData?.quiz || {};
  const players = Array.isArray(roomData?.players) ? roomData.players : [];
  const isHost = Boolean(room.isHost);
  const isFinished = room.status === 'finished' || Boolean(roomData?.hasFinished);
  const readyCount = roomData?.readyCount || 0;
  const canStart = Boolean(roomData?.canStart);
  const maxPlayers = roomData?.maxPlayers || 10;

  const currentUser = players.find((p) => p.isCurrentUser);
  const isCurrentUserReady = Boolean(currentUser?.isReady);

  // --------------------------------------------------------------------------
  // STATE A: PODIUM / RESULTS SCREEN (When finished or player completed)
  // --------------------------------------------------------------------------
  if (isFinished) {
    const topThree = players.slice(0, 3);
    const podiumSlots = [
      {
        rank: 2,
        player: topThree[1],
        avatarSize: 44,
        minHeight: '148px',
        padding: '14px 6px',
        icon: 'solar:medal-ribbons-star-bold-duotone',
        iconSize: 20,
        accent: '#94A3B8',
        ringColor: 'rgba(148, 163, 184, 0.85)',
        badgeBg: 'linear-gradient(135deg, #F1F5F9 0%, #64748B 100%)',
        badgeColor: '#0F172A',
        cardBg: 'linear-gradient(180deg, rgba(148, 163, 184, 0.14) 0%, var(--surface-dock) 100%)',
        cardBorder: '1px solid rgba(148, 163, 184, 0.35)',
        glow: false,
      },
      {
        rank: 1,
        player: topThree[0],
        avatarSize: 54,
        minHeight: '176px',
        padding: '16px 6px',
        icon: 'solar:crown-star-bold-duotone',
        iconSize: 24,
        accent: '#FBBF24',
        ringColor: '#FBBF24',
        badgeBg: 'linear-gradient(135deg, #FDE047 0%, #D97706 100%)',
        badgeColor: '#1E1B08',
        cardBg: 'linear-gradient(180deg, rgba(245, 158, 11, 0.16) 0%, var(--surface-dock) 100%)',
        cardBorder: '2px solid rgba(245, 158, 11, 0.6)',
        cardShadow: '0 8px 24px rgba(245, 158, 11, 0.25)',
        glow: true,
      },
      {
        rank: 3,
        player: topThree[2],
        avatarSize: 42,
        minHeight: '138px',
        padding: '12px 6px',
        icon: 'solar:medal-ribbons-star-bold-duotone',
        iconSize: 20,
        accent: '#FB923C',
        ringColor: 'rgba(217, 119, 6, 0.85)',
        badgeBg: 'linear-gradient(135deg, #FDBA74 0%, #B45309 100%)',
        badgeColor: '#1C0D02',
        cardBg: 'linear-gradient(180deg, rgba(217, 119, 6, 0.14) 0%, var(--surface-dock) 100%)',
        cardBorder: '1px solid rgba(217, 119, 6, 0.35)',
        glow: false,
      },
    ].filter((s) => Boolean(s.player));

    return (
      <div style={{ padding: '16px 16px 28px', display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0, overflowX: 'hidden' }} className="animate-fade-in">
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              haptic.selection();
              onBack();
            }}
            className="glass-pill glass-panel-interactive"
            style={{
              padding: '6px 12px',
              fontSize: '0.82rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'var(--surface-dock)',
              backdropFilter: 'blur(20px) saturate(180%)',
              WebkitBackdropFilter: 'blur(20px) saturate(180%)',
            }}
          >
            <Icon icon="solar:arrow-left-bold" width="16" height="16" />
            <span>{t('BTN_BACK')}</span>
          </button>

          <Badge variant="success" size="sm" icon="solar:cup-star-bold">
            {room.status === 'finished' ? t('STATUS_FINISHED') : t('STATUS_RESULTS')}
          </Badge>
        </div>

        {/* Liquid Glass Title & Quiz Header */}
        <Card style={{ padding: '18px 16px', textAlign: 'center', minWidth: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
            <Icon icon="solar:cup-star-bold-duotone" width="22" height="22" style={{ color: 'var(--color-warning)' }} />
            <h2 style={{ fontSize: '1.18rem', fontWeight: '800', margin: 0, color: 'var(--text-primary)' }}>
              {t('LIVE_ROOM_PODIUM_TITLE')}
            </h2>
          </div>
          <p
            style={{
              color: 'var(--text-secondary)',
              fontSize: '0.82rem',
              lineHeight: 1.35,
              margin: 0,
              overflowWrap: 'anywhere',
              wordBreak: 'break-word',
            }}
          >
            {quiz.title}
          </p>
        </Card>

        {/* Premium Liquid Glass Podium */}
        {podiumSlots.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${podiumSlots.length}, minmax(0, 1fr))`,
              gap: '8px',
              alignItems: 'end',
              maxWidth: podiumSlots.length === 1 ? '180px' : '100%',
              width: '100%',
              margin: '0 auto',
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
                  minWidth: 0,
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
                    <Avatar
                      user={{ id: slot.player.userId, name: slot.player.userName, photo_url: slot.player.userAvatar }}
                      size={slot.avatarSize}
                      showRing={false}
                    />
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
                    }}
                  >
                    #{slot.rank}
                  </span>
                </div>
                <div
                  style={{
                    fontWeight: slot.rank === 1 ? '800' : '700',
                    fontSize: slot.rank === 1 ? '0.86rem' : '0.8rem',
                    textAlign: 'center',
                    color: slot.rank === 1 ? 'var(--color-warning)' : 'var(--text-primary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: '100%',
                  }}
                  title={slot.player?.userName || t('ROLE_PLAYER')}
                >
                  {slot.player?.userName || t('ROLE_PLAYER')}
                </div>
                <Badge
                  variant={slot.rank === 1 ? 'warning' : 'neutral'}
                  size="sm"
                  icon="solar:bolt-bold-duotone"
                >
                  {slot.player?.score || 0}
                </Badge>
              </Card>
            ))}
          </div>
        )}

        {/* Full Leaderboard Table */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
          <h3 style={{ fontSize: '0.92rem', fontWeight: '800', color: 'var(--text-secondary)', margin: 0 }}>
            {t('ALL_PARTICIPANTS_COUNT', { count: players.length })}
          </h3>
          {players.map((p, idx) => (
            <Card
              key={p.id || p.userId || idx}
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                minWidth: 0,
                background: p.isCurrentUser ? 'var(--accent-soft)' : undefined,
                border: p.isCurrentUser ? '1px solid var(--accent-border)' : undefined,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                <span style={{ fontWeight: '800', fontSize: '0.88rem', color: idx < 3 ? 'var(--accent-primary)' : 'var(--text-muted)', width: '24px', flexShrink: 0 }}>
                  #{idx + 1}
                </span>
                <Avatar
                  user={{ id: p.userId, name: p.userName, photo_url: p.userAvatar }}
                  size={34}
                  showRing={false}
                />
                <span
                  style={{
                    fontWeight: p?.isCurrentUser ? '800' : '600',
                    fontSize: '0.86rem',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: p?.isCurrentUser ? 'var(--accent-primary)' : 'var(--text-primary)',
                  }}
                  title={p?.userName || t('ROLE_PLAYER')}
                >
                  {p?.userName || t('ROLE_PLAYER')} {p?.isCurrentUser && t('CURRENT_USER_TAG')}
                </span>
              </div>
              <Badge variant={p?.isCurrentUser ? 'primary' : 'success'} size="sm">
                {p?.score || 0} {t('SCORE_POINTS')}
              </Badge>
            </Card>
          ))}
        </div>

        {/* Action Controls */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
          {isHost && room.status !== 'finished' && (
            <Button
              variant="warning"
              fullWidth
              loading={finishing}
              icon="solar:stop-circle-bold"
              onClick={handleFinishRoom}
              style={{ borderRadius: 'var(--radius-full)' }}
            >
              {t('LIVE_ROOM_FINISH_BTN')}
            </Button>
          )}

          <Button
            variant="primary"
            fullWidth
            icon="solar:arrow-left-bold"
            onClick={onBack}
            style={{ borderRadius: 'var(--radius-full)' }}
          >
            {t('LIVE_ROOM_EXIT')}
          </Button>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // STATE B: LOBBY (WAITING ROOM)
  // --------------------------------------------------------------------------
  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }} className="animate-fade-in">
      {/* Top Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <button
          onClick={() => {
            haptic.selection();
            onBack();
          }}
          className="glass-pill"
          style={{ padding: '6px 12px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          <Icon icon="solar:arrow-left-bold" width="16" height="16" />
          <span>{t('BTN_BACK')}</span>
        </button>

        <Badge variant="warning" size="sm">
          <Icon icon="solar:bolt-bold" width="14" height="14" style={{ marginRight: '4px' }} />
          {t('LIVE_ROOM_TITLE')}
        </Badge>
      </div>

      {/* Quiz Info & Invite Card */}
      <Card
        glow
        style={{
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.12) 0%, rgba(139, 92, 246, 0.15) 100%)',
          border: '1px solid var(--accent-glow)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: '700' }}>
              {t('LIVE_ROOM_TITLE')}
            </span>
            <Badge variant="warning" size="sm">
              {quiz.questionCount || 0} {t('QUESTIONS_COUNT')}
            </Badge>
          </div>
          <h2 style={{ fontSize: '1.1rem', fontWeight: '800', wordBreak: 'break-word', overflowWrap: 'anywhere', lineHeight: '1.35' }}>
            {quiz.title}
          </h2>
        </div>

        {/* Invite Friends Button (Directly under the test name) */}
        <Button
          variant="primary"
          size="md"
          fullWidth
          icon="solar:user-plus-bold"
          onClick={handleShareToTelegram}
          style={{ height: '42px', fontSize: '0.94rem', fontWeight: '700' }}
        >
          {t('BTN_INVITE_FRIENDS')}
        </Button>
      </Card>

      {/* Lobby / Players Waiting Area */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '6px' }}>
          <h3 style={{ fontSize: '0.96rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10b981', boxShadow: '0 0 10px #10b981' }} />
            {t('LIVE_ROOM_LOBBY_TITLE')} ({players.length} / {maxPlayers})
          </h3>
          <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
            {isHost ? t('LIVE_ROOM_YOU_ARE_HOST') : t('LIVE_ROOM_WAITING_HOST')}
          </span>
        </div>

        {players.length === 0 ? (
          <Card style={{ padding: '28px 16px', textAlign: 'center' }}>
            <Icon icon="solar:users-group-two-rounded-bold-duotone" width="40" height="40" style={{ color: 'var(--text-muted)', margin: '0 auto 8px' }} />
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
              {t('LIVE_ROOM_EMPTY_PLAYERS')}
            </p>
          </Card>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px' }}>
            {players.map((p) => {
              const isPlayerHost = Number(p.userId) === Number(room.hostId);

              return (
                <Card
                  key={p.id || p.userId}
                  style={{
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    border: p.isCurrentUser ? '1.5px solid var(--accent-glow)' : '1px solid var(--surface-border)',
                    background: p.isCurrentUser ? 'rgba(99, 102, 241, 0.1)' : 'var(--surface-card)',
                    minWidth: 0,
                  }}
                >
                  <div style={{ position: 'relative', flexShrink: 0 }}>
                    <Avatar
                      user={{ id: p.userId, name: p.userName, photo_url: p.userAvatar }}
                      size={34}
                      showRing={isPlayerHost}
                    />
                    {isPlayerHost && (
                      <div
                        style={{
                          position: 'absolute',
                          bottom: '-2px',
                          right: '-2px',
                          width: '16px',
                          height: '16px',
                          borderRadius: '50%',
                          background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                          border: '1.5px solid var(--surface-card)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#fff',
                        }}
                      >
                        <Icon icon="solar:crown-bold" width="9" height="9" />
                      </div>
                    )}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: '0.82rem',
                        fontWeight: '700',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        color: p?.isCurrentUser ? 'var(--accent-primary)' : 'var(--text-primary)',
                      }}
                      title={p?.userName || t('ROLE_PLAYER')}
                    >
                      {p?.userName || t('ROLE_PLAYER')}
                    </div>
                    <div style={{ marginTop: '2px' }}>
                      {isPlayerHost ? (
                        <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#f59e0b' }}>
                          {t('ROLE_HOST')}
                        </span>
                      ) : p.isReady ? (
                        <span style={{ fontSize: '0.68rem', fontWeight: '800', color: 'var(--color-success)' }}>
                          ✅ {t('PLAYER_READY')}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.68rem', fontWeight: '600', color: 'var(--text-muted)' }}>
                          ⏳ {t('PLAYER_NOT_READY')}
                        </span>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Host Controls or Participant Ready Toggle */}
      <div style={{ marginTop: '10px' }}>
        {room.status === 'active' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <Button
              variant="success"
              size="lg"
              fullWidth
              icon="solar:play-bold"
              onClick={() => onStartGame(quiz.id, roomCode, roomData?.modeConfig)}
              style={{ fontSize: '1rem', fontWeight: '800', padding: '14px' }}
            >
              🚀 {t('LIVE_ROOM_JOIN_ACTIVE_GAME')}
            </Button>
            {isHost && (
              <Button
                variant="warning"
                fullWidth
                loading={finishing}
                icon="solar:stop-circle-bold"
                onClick={handleFinishRoom}
              >
                {t('LIVE_ROOM_FINISH_BTN')}
              </Button>
            )}
            <Button
              variant="glass"
              fullWidth
              icon="solar:arrow-left-bold"
              onClick={onBack}
            >
              {t('LIVE_ROOM_EXIT')}
            </Button>
          </div>
        ) : isHost ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <Button
              variant="success"
              size="lg"
              fullWidth
              disabled={!canStart}
              loading={starting}
              icon="solar:play-bold"
              onClick={handleStart}
              style={{
                fontSize: '1rem',
                fontWeight: '800',
                padding: '14px',
                opacity: canStart ? 1 : 0.65,
                cursor: canStart ? 'pointer' : 'not-allowed',
              }}
            >
              {players.length < 2
                ? t('MIN_PLAYERS_HINT')
                : readyCount < 2
                ? t('MIN_READY_HINT')
                : t('LIVE_ROOM_START_READY_BTN', { ready: readyCount, total: players.length })}
            </Button>
            {!canStart && (
              <p style={{ textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>
                {players.length < 2 ? t('MIN_PLAYERS_HINT') : t('MIN_READY_HINT')}
              </p>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {/* Player Readiness Toggle Button */}
            <Button
              variant={isCurrentUserReady ? 'glass' : 'success'}
              size="lg"
              fullWidth
              loading={togglingReady}
              icon={isCurrentUserReady ? 'solar:clock-circle-bold' : 'solar:check-circle-bold'}
              onClick={() => handleToggleReady(!isCurrentUserReady)}
              style={{ fontSize: '1rem', fontWeight: '800', padding: '14px' }}
            >
              {isCurrentUserReady ? t('BTN_TOGGLE_UNREADY') : t('BTN_TOGGLE_READY')}
            </Button>

            <Card
              style={{
                padding: '12px 16px',
                textAlign: 'center',
                backgroundColor: 'rgba(99, 102, 241, 0.08)',
                border: '1px solid rgba(99, 102, 241, 0.2)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                <Spinner size={16} />
                <span style={{ fontSize: '0.86rem', fontWeight: '700', color: 'var(--text-primary)' }}>
                  {t('LIVE_ROOM_WAITING_CARD_TITLE')}
                </span>
              </div>
              <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                {readyCount < 2 ? t('MIN_READY_HINT') : t('LIVE_ROOM_WAITING_CARD_SUB')}
              </p>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

export default LiveRoomView;
