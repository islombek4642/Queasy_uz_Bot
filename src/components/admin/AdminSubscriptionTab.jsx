// src/components/admin/AdminSubscriptionTab.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../../hooks/useTranslation.js';
import { useTelegram } from '../../hooks/useTelegram.js';
import { Card } from '../common/Card.jsx';
import { Badge } from '../common/Badge.jsx';
import { Modal } from '../common/Modal.jsx';
import { Pagination } from '../common/Pagination.jsx';
import {
  adminFetchSubConfig,
  adminFetchSubOverview,
  adminSetSubRollout,
  adminSetTezCheckKey,
  adminTestTezCheck,
  adminLookupSubUser,
  adminGrantSub,
  adminRevokeSub,
  adminListPromos,
  adminCreatePromo,
  adminTogglePromo,
  adminUpdatePromo,
  adminDeletePromo,
} from '../../services/quizService.js';
import { formatTashkentDateTime, formatRemainingTime } from '../../utils/subTimeFormat.js';
import { getCachedData, setCachedData, CACHE_KEYS } from '../../utils/cacheManager.js';

function randomPromoCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'PRO';
  for (let i = 0; i < 5; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function AdminSubscriptionTab({ refreshSignal = 0 }) {
  const { t, lang } = useTranslation();
  const { haptic } = useTelegram();

  const openTelegramProfile = (e, username, telegramId) => {
    e?.stopPropagation?.();
    haptic.selection();
    const tgWebApp = window.Telegram?.WebApp;
    if (username) {
      const url = `https://t.me/${username}`;
      if (tgWebApp && typeof tgWebApp.openTelegramLink === 'function') {
        tgWebApp.openTelegramLink(url);
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    if (telegramId) {
      const tgUrl = `tg://user?id=${telegramId}`;
      const opened = window.open(tgUrl, '_blank');
      if (!opened) window.location.href = tgUrl;
    }
  };
  const [confirmState, setConfirmState] = useState(null);
  const [editingPromo, setEditingPromo] = useState(null);
  const [savingPromoEdit, setSavingPromoEdit] = useState(false);

  const SUB_PAGE_SIZE = 20;
  const PROMOS_PAGE_SIZE = 15;
  const [prosPage, setProsPage] = useState(1);
  const [prosFilter, setProsFilter] = useState('all'); // 'all' | 'paid' | 'promo' | 'manual'
  const [billsPage, setBillsPage] = useState(1);
  const [promosPage, setPromosPage] = useState(1);

  const [subTab, setSubTab] = useState('control'); // 'control' | 'pros' | 'bills' | 'promos'
  const cachedSubState = React.useMemo(() => getCachedData(CACHE_KEYS.ADMIN_SUB_STATE), []);
  const [subRollout, setSubRollout] = useState(cachedSubState?.rolloutMode ?? null);
  const [hasTezCheckKey, setHasTezCheckKey] = useState(Boolean(cachedSubState?.hasTezCheckKey));
  const [overview, setOverview] = useState(() => cachedSubState?.overview || {
    activeProCount: 0,
    filteredProCount: 0,
    totalPaidCount: 0,
    totalBillsCount: 0,
    totalRevenueUzs: 0,
    activeSubscribers: [],
    recentBills: [],
  });

  // User lookup & manual grant
  const [userQuery, setUserQuery] = useState('');
  const [searchingUser, setSearchingUser] = useState(false);
  const [foundUsers, setFoundUsers] = useState(null);
  const [grantBusyId, setGrantBusyId] = useState(null);
  const [expandedProId, setExpandedProId] = useState(null);

  // Tech settings
  const [tezKeyInput, setTezKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keySavedMsg, setKeySavedMsg] = useState(false);
  const [testingTez, setTestingTez] = useState(false);
  const [tezTestResult, setTezTestResult] = useState(null);

  // Promos
  const [promos, setPromos] = useState(() => (Array.isArray(cachedSubState?.promos) ? cachedSubState.promos : []));
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoDaysInput, setPromoDaysInput] = useState('3');
  const [promoAiInput, setPromoAiInput] = useState('2');
  const [promoMaxInput, setPromoMaxInput] = useState('50');
  const [promoExpDaysInput, setPromoExpDaysInput] = useState('30');
  const [creatingPromo, setCreatingPromo] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');

  const loadAll = useCallback(async (pPage = prosPage, bPage = billsPage, pFilter = prosFilter) => {
    const [cfg, ov, pr] = await Promise.all([
      adminFetchSubConfig().catch(() => null),
      adminFetchSubOverview({ prosPage: Math.max(0, pPage - 1), billsPage: Math.max(0, bPage - 1), pageSize: SUB_PAGE_SIZE, prosFilter: pFilter }).catch(() => null),
      adminListPromos().catch(() => null),
    ]);
    if (cfg?.success) {
      setSubRollout(cfg.rolloutMode || 'admin_only');
      setHasTezCheckKey(Boolean(cfg.hasTezCheckKey));
    }
    const nextOverview = ov?.success ? {
      activeProCount: Number(ov.activeProCount || 0),
      filteredProCount: Number(ov.filteredProCount ?? ov.activeProCount ?? 0),
      totalPaidCount: Number(ov.totalPaidCount || 0),
      totalBillsCount: Number(ov.totalBillsCount ?? ov.recentBills?.length ?? 0),
      totalRevenueUzs: Number(ov.totalRevenueUzs || 0),
      activeSubscribers: Array.isArray(ov.activeSubscribers) ? ov.activeSubscribers : [],
      recentBills: Array.isArray(ov.recentBills) ? ov.recentBills : [],
    } : null;
    if (nextOverview) {
      setOverview(nextOverview);
    }
    if (pr?.success && Array.isArray(pr.promos)) {
      setPromos(pr.promos);
    }
    if (cfg?.success || nextOverview || pr?.success) {
      const prev = getCachedData(CACHE_KEYS.ADMIN_SUB_STATE) || {};
      setCachedData(CACHE_KEYS.ADMIN_SUB_STATE, {
        rolloutMode: cfg?.success ? (cfg.rolloutMode || 'admin_only') : prev.rolloutMode,
        hasTezCheckKey: cfg?.success ? Boolean(cfg.hasTezCheckKey) : prev.hasTezCheckKey,
        overview: nextOverview || prev.overview,
        promos: pr?.success && Array.isArray(pr.promos) ? pr.promos : prev.promos,
      });
    }
  }, []);

  useEffect(() => {
    loadAll(prosPage, billsPage, prosFilter);
  }, [loadAll, prosPage, billsPage, prosFilter, refreshSignal]);

  const handleSearchUser = async (e) => {
    e?.preventDefault();
    const q = userQuery.trim();
    if (!q) return;
    haptic.selection();
    setSearchingUser(true);
    try {
      const res = await adminLookupSubUser(q);
      setFoundUsers(res?.success && Array.isArray(res.users) ? res.users : []);
    } finally {
      setSearchingUser(false);
    }
  };

  const handleGrant = (userObj, days, aiQuota) => {
    const name = [userObj.firstName, userObj.lastName].filter(Boolean).join(' ') || `ID ${userObj.telegramId}`;
    setConfirmState({
      title: t('SUB_ADM_USER_SEARCH_TITLE'),
      message: t('SUB_ADM_CONFIRM_GRANT', { name, days, ai: aiQuota }),
      confirmText: `+${days}${t('SUB_DAY_SHORT')}`,
      confirmVariant: 'primary',
      icon: 'solar:crown-bold-duotone',
      onConfirm: async () => {
        setConfirmState(null);
        haptic.impact('medium');
        setGrantBusyId(userObj.telegramId);
        try {
          const res = await adminGrantSub({ telegramId: userObj.telegramId, days, aiQuota });
          if (res?.overview) setOverview(res.overview);
          if (res?.user && Array.isArray(foundUsers)) {
            setFoundUsers((prev) => prev.map((u) => (u.telegramId === userObj.telegramId ? res.user : u)));
          }
        } finally {
          setGrantBusyId(null);
        }
      },
    });
  };

  const handleRevoke = (userObj) => {
    const name = [userObj.firstName, userObj.lastName].filter(Boolean).join(' ') || `ID ${userObj.telegramId}`;
    setConfirmState({
      title: t('SUB_ADM_REVOKE_BTN'),
      message: t('SUB_ADM_CONFIRM_REVOKE', { name }),
      confirmText: t('SUB_ADM_REVOKE_BTN'),
      confirmVariant: 'danger',
      icon: 'solar:shield-warning-bold-duotone',
      onConfirm: async () => {
        setConfirmState(null);
        haptic.impact('medium');
        setGrantBusyId(userObj.telegramId);
        try {
          const res = await adminRevokeSub(userObj.telegramId);
          if (res?.overview) setOverview(res.overview);
          if (res?.user && Array.isArray(foundUsers)) {
            setFoundUsers((prev) => prev.map((u) => (u.telegramId === userObj.telegramId ? res.user : u)));
          }
        } finally {
          setGrantBusyId(null);
        }
      },
    });
  };

  const handleCopyPromo = async (code) => {
    try {
      await navigator.clipboard.writeText(`/promo ${code}`);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(''), 1600);
    } catch {}
  };

  const subTabs = [
    { id: 'control', label: t('SUB_ADM_TAB_CONTROL') },
    { id: 'pros', label: `${t('SUB_ADM_TAB_PROS')} (${overview.activeProCount})` },
    { id: 'bills', label: t('SUB_ADM_TAB_BILLS') },
    { id: 'promos', label: t('SUB_ADM_TAB_PROMOS') },
  ];

  return (
    <div key="tab-subscription" className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', minWidth: 0 }}>
      {/* Top Sub-Navigation */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: '4px',
          padding: '4px',
          borderRadius: 'var(--radius-md)',
          backgroundColor: 'var(--bg-secondary)',
          border: '1px solid var(--surface-border)',
        }}
      >
        {subTabs.map((tb) => {
          const active = subTab === tb.id;
          return (
            <button
              key={tb.id}
              type="button"
              onClick={() => {
                haptic.selection();
                setSubTab(tb.id);
              }}
              style={{
                padding: '7px 4px',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                backgroundColor: active ? 'var(--surface-card)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                fontWeight: active ? '700' : '600',
                fontSize: '0.72rem',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                cursor: 'pointer',
                boxShadow: active ? 'var(--shadow-sm)' : 'none',
              }}
            >
              {tb.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONTROL */}
      {subTab === 'control' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* KPI + Rollout Card */}
          <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ fontWeight: '700', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon icon="solar:crown-bold-duotone" width="18" height="18" style={{ color: 'var(--color-warning)' }} />
                <span>{t('ADMIN_SUB_TITLE')}</span>
              </div>
              <Badge variant={subRollout === 'public' ? 'success' : subRollout === 'admin_only' ? 'warning' : 'default'} size="sm">
                {subRollout === 'public' ? 'PROD' : subRollout === 'admin_only' ? 'DEV' : '...'}
              </Badge>
            </div>

            {/* 3 Mini KPI Tiles */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px' }}>
              <div style={{ padding: '9px 6px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', textAlign: 'center' }}>
                <div style={{ fontSize: '1.02rem', fontWeight: '800', color: 'var(--color-success)' }}>{overview.activeProCount}</div>
                <div style={{ fontSize: '0.67rem', color: 'var(--text-muted)', marginTop: '2px' }}>{t('SUB_ADM_KPI_PROS')}</div>
              </div>
              <div style={{ padding: '9px 6px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', textAlign: 'center' }}>
                <div style={{ fontSize: '0.95rem', fontWeight: '800', color: 'var(--accent-primary)' }}>{overview.totalRevenueUzs.toLocaleString('en-US')}</div>
                <div style={{ fontSize: '0.67rem', color: 'var(--text-muted)', marginTop: '2px' }}>{t('SUB_ADM_KPI_REV')}</div>
              </div>
              <div style={{ padding: '9px 6px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', textAlign: 'center' }}>
                <div style={{ fontSize: '1.02rem', fontWeight: '800', color: 'var(--text-primary)' }}>{overview.totalPaidCount}</div>
                <div style={{ fontSize: '0.67rem', color: 'var(--text-muted)', marginTop: '2px' }}>{t('SUB_ADM_KPI_BILLS')}</div>
              </div>
            </div>

            {/* Dev/Prod Toggle */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
              {[
                { id: 'admin_only', label: t('ADMIN_SUB_MODE_ADMIN') },
                { id: 'public', label: t('ADMIN_SUB_MODE_PUBLIC') },
              ].map((opt) => {
                const active = subRollout === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={async () => {
                      haptic.selection();
                      const res = await adminSetSubRollout(opt.id).catch(() => null);
                      if (res?.success) {
                        setSubRollout(res.rolloutMode);
                        const prev = getCachedData(CACHE_KEYS.ADMIN_SUB_STATE) || {};
                        setCachedData(CACHE_KEYS.ADMIN_SUB_STATE, { ...prev, rolloutMode: res.rolloutMode });
                      }
                    }}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      border: active ? '2px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-secondary)',
                      color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      fontWeight: '700',
                      fontSize: '0.75rem',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Manual Grant / User Lookup Card */}
          <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontWeight: '700', fontSize: '0.88rem', color: 'var(--text-primary)' }}>
              {t('SUB_ADM_USER_SEARCH_TITLE')}
            </div>
            <form onSubmit={handleSearchUser} style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder={t('SUB_ADM_USER_SEARCH_PH')}
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--surface-border)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '0.82rem',
                }}
              />
              <button
                type="submit"
                disabled={searchingUser || !userQuery.trim()}
                style={{
                  padding: '8px 14px',
                  borderRadius: 'var(--radius-sm)',
                  border: 'none',
                  backgroundColor: 'var(--accent-primary)',
                  color: '#fff',
                  fontWeight: '700',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                {searchingUser ? '...' : t('SUB_ADM_SEARCH_BTN')}
              </button>
            </form>

            {foundUsers !== null && (
              foundUsers.length === 0 ? (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{t('SUB_ADM_USER_NOT_FOUND')}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {foundUsers.map((u) => {
                    const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || `User ${u.telegramId}`;
                    const busy = grantBusyId === u.telegramId;
                    return (
                      <div
                        key={u.telegramId}
                        style={{
                          padding: '10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--bg-secondary)',
                          border: '1px solid var(--surface-border)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '700', fontSize: '0.84rem', color: 'var(--text-primary)' }}>{name}</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {u.username ? `@${u.username} • ` : ''}ID: {u.telegramId}
                            </div>
                          </div>
                          <Badge variant={u.isActive ? 'success' : 'warning'} size="sm">
                            {u.isActive ? `PRO • AI: ${u.aiQuotaRemaining}` : 'FREE'}
                          </Badge>
                        </div>

                        {u.isActive && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '0.74rem', color: 'var(--text-secondary)', padding: '6px 8px', borderRadius: '6px', backgroundColor: 'var(--surface-card)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                              <span>{t('SUB_STARTED_LABEL')}</span>
                              <strong>{formatTashkentDateTime(u.startedAt)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                              <span>{t('SUB_EXPIRES_LABEL')}</span>
                              <strong>{formatTashkentDateTime(u.expiresAt)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                              <span>{t('SUB_REMAINING_LABEL')}</span>
                              <strong style={{ color: 'var(--color-success)' }}>{formatRemainingTime(u.expiresAt, lang)}</strong>
                            </div>
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                          {!u.isActive ? (
                            [
                              { d: 1, ai: 1, label: `+1${t('SUB_DAY_SHORT')} (1 AI)` },
                              { d: 3, ai: 2, label: `+3${t('SUB_DAY_SHORT')} (2 AI)` },
                              { d: 7, ai: 5, label: `+7${t('SUB_DAY_SHORT')} (5 AI)` },
                              { d: 30, ai: 15, label: `+30${t('SUB_DAY_SHORT')}` },
                            ].map((preset) => (
                              <button
                                key={preset.d}
                                type="button"
                                disabled={busy}
                                onClick={() => handleGrant(u, preset.d, preset.ai)}
                                style={{
                                  padding: '5px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid var(--surface-border)',
                                  backgroundColor: 'var(--surface-card)',
                                  color: 'var(--accent-primary)',
                                  fontSize: '0.72rem',
                                  fontWeight: '700',
                                  cursor: 'pointer',
                                }}
                              >
                                {preset.label}
                              </button>
                            ))
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRevoke(u)}
                              style={{
                                padding: '5px 8px',
                                borderRadius: '6px',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                                color: '#ef4444',
                                fontSize: '0.72rem',
                                fontWeight: '700',
                                cursor: 'pointer',
                              }}
                            >
                              {t('SUB_ADM_REVOKE_BTN')}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </Card>

          {/* Technical Payment Gateway Settings */}
          <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem' }}>
              <span style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{t('SUB_ADM_TECH_TITLE')}</span>
              <Badge variant={hasTezCheckKey ? 'success' : 'warning'} size="sm">
                {hasTezCheckKey ? t('ADMIN_SUB_KEY_SET_BADGE') : t('ADMIN_SUB_KEY_MISSING_BADGE')}
              </Badge>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="password"
                value={tezKeyInput}
                onChange={(e) => setTezKeyInput(e.target.value)}
                placeholder="aps_..."
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--surface-border)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '0.8rem',
                }}
              />
              <button
                type="button"
                disabled={savingKey || !tezKeyInput.trim()}
                onClick={async () => {
                  setSavingKey(true);
                  setKeySavedMsg(false);
                  try {
                    const res = await adminSetTezCheckKey(tezKeyInput.trim());
                    if (res?.success) {
                      setHasTezCheckKey(Boolean(res.hasTezCheckKey));
                      setTezKeyInput('');
                      setKeySavedMsg(true);
                    }
                  } finally {
                    setSavingKey(false);
                  }
                }}
                style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  border: 'none',
                  backgroundColor: 'var(--accent-primary)',
                  color: '#fff',
                  fontWeight: '700',
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                {t('ADMIN_SUB_SAVE_KEY')}
              </button>
            </div>
            {keySavedMsg && (
              <div style={{ fontSize: '0.74rem', color: 'var(--color-success)', fontWeight: '600' }}>
                {t('ADMIN_SUB_KEY_SAVED')}
              </div>
            )}
            {hasTezCheckKey && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={testingTez}
                  onClick={async () => {
                    setTestingTez(true);
                    setTezTestResult(null);
                    try {
                      const res = await adminTestTezCheck();
                      setTezTestResult(res);
                    } catch (err) {
                      setTezTestResult({ success: false, error: err?.message || t('SUB_ERR_GENERIC') });
                    } finally {
                      setTestingTez(false);
                    }
                  }}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.74rem',
                    fontWeight: '700',
                    cursor: testingTez ? 'wait' : 'pointer',
                  }}
                >
                  {testingTez ? '...' : 'GET /me (HMAC)'}
                </button>
                {tezTestResult && (
                  <span style={{ fontSize: '0.74rem', fontWeight: '700', color: tezTestResult.requestSigned ? 'var(--color-success)' : '#ef4444' }}>
                    {tezTestResult.success
                      ? `HTTP ${tezTestResult.status} • request_signed: ${String(tezTestResult.requestSigned)}`
                      : (tezTestResult.error || `HTTP ${tezTestResult.status || 401}`)}
                  </span>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: ACTIVE PRO SUBSCRIBERS */}
      {subTab === 'pros' && (
        <Card style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '2px' }}>
            {[
              { id: 'all', label: t('SUB_PRO_FILTER_ALL') },
              { id: 'paid', label: t('SUB_PRO_FILTER_PAID') },
              { id: 'promo', label: t('SUB_PRO_FILTER_PROMO') },
              { id: 'manual', label: t('SUB_PRO_FILTER_MANUAL') },
            ].map((flt) => {
              const active = prosFilter === flt.id;
              return (
                <button
                  key={flt.id}
                  type="button"
                  onClick={() => {
                    haptic.selection();
                    setProsFilter(flt.id);
                    setProsPage(1);
                  }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '999px',
                    border: active ? '1px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-secondary)',
                    color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    fontSize: '0.72rem',
                    fontWeight: active ? '700' : '600',
                    cursor: 'pointer',
                  }}
                >
                  {flt.label}
                </button>
              );
            })}
          </div>
          {overview.activeSubscribers.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center', padding: '14px 0' }}>
              {t('SUB_ADM_EMPTY_PROS')}
            </div>
          ) : (
            overview.activeSubscribers.map((s) => {
              const name = [s.firstName, s.lastName].filter(Boolean).join(' ') || `User ${s.telegramId}`;
              const isExpanded = expandedProId === s.telegramId;
              return (
                <div
                  key={s.telegramId}
                  style={{
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--bg-secondary)',
                    border: '1px solid var(--surface-border)',
                    overflow: 'hidden',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      haptic.selection();
                      setExpandedProId(isExpanded ? null : s.telegramId);
                    }}
                    style={{
                      width: '100%',
                      padding: '10px',
                      border: 'none',
                      background: 'transparent',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: '700', fontSize: '0.84rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {name}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {s.username ? `@${s.username} • ` : ''}ID: {s.telegramId}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                      {s.source && (
                        <Badge
                          variant={s.source === 'paid' ? 'success' : s.source === 'promo' ? 'info' : 'default'}
                          size="sm"
                        >
                          {t(
                            s.source === 'paid'
                              ? 'SUB_PRO_FILTER_PAID'
                              : s.source === 'promo'
                                ? 'SUB_PRO_FILTER_PROMO'
                                : 'SUB_PRO_FILTER_MANUAL'
                          )}
                        </Badge>
                      )}
                      <Badge variant="warning" size="sm" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <Icon icon="solar:crown-bold" width="12" height="12" />
                        <span>PRO</span>
                      </Badge>
                      <Icon
                        icon="solar:alt-arrow-down-linear"
                        width="14"
                        height="14"
                        style={{
                          color: 'var(--text-muted)',
                          transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                          transition: 'transform 0.2s ease',
                        }}
                      />
                    </div>
                  </button>

                  {isExpanded && (
                    <div
                      style={{
                        padding: '0 10px 10px',
                        borderTop: '1px solid var(--surface-border)',
                        paddingTop: '8px',
                        fontSize: '0.75rem',
                        color: 'var(--text-secondary)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{t('SUB_STARTED_LABEL')}</span>
                        <strong>{formatTashkentDateTime(s.startedAt)}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{t('SUB_EXPIRES_LABEL')}</span>
                        <strong>{formatTashkentDateTime(s.expiresAt)}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{t('SUB_REMAINING_LABEL')}</span>
                        <strong style={{ color: 'var(--color-success)' }}>{formatRemainingTime(s.expiresAt, lang)}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{t('SUB_AI_QUOTA_LABEL')}</span>
                        <strong>{s.aiQuotaRemaining}</strong>
                      </div>
                      <button
                        type="button"
                        disabled={grantBusyId === s.telegramId}
                        onClick={() => handleRevoke(s)}
                        style={{
                          marginTop: '4px',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: '1px solid rgba(239, 68, 68, 0.35)',
                          backgroundColor: 'rgba(239, 68, 68, 0.1)',
                          color: '#ef4444',
                          fontSize: '0.72rem',
                          fontWeight: '700',
                          cursor: 'pointer',
                          alignSelf: 'flex-start',
                        }}
                      >
                        {t('SUB_ADM_REVOKE_BTN')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
          <Pagination
            currentPage={prosPage}
            totalPages={Math.max(1, Math.ceil((overview.filteredProCount ?? overview.activeProCount ?? 0) / SUB_PAGE_SIZE))}
            onPageChange={setProsPage}
            style={{ marginTop: '6px' }}
          />
        </Card>
      )}

      {/* TAB 3: PAYMENTS */}
      {subTab === 'bills' && (
        <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {overview.recentBills.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center', padding: '14px 0' }}>
              {t('SUB_ADM_EMPTY_BILLS')}
            </div>
          ) : (
            overview.recentBills.map((b) => {
              const name = [b.firstName, b.lastName].filter(Boolean).join(' ') || `User ${b.userId}`;
              const isPaid = b.status === 'paid';
              return (
                <div
                  key={b.id}
                  onClick={(e) => openTelegramProfile(e, b.username, b.userId)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') openTelegramProfile(e, b.username, b.userId);
                  }}
                  style={{
                    padding: '10px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--bg-secondary)',
                    border: '1px solid var(--surface-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: '700', fontSize: '0.82rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                      <span>{name} {b.username ? `(@${b.username})` : ''}</span>
                      <Icon icon="solar:user-circle-linear" width="14" height="14" style={{ flexShrink: 0 }} />
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      ID: {b.userId} • {b.tierDays}{t('SUB_DAY_SHORT')} (+{b.aiQuota} AI) • {formatTashkentDateTime(b.paidAt || b.createdAt)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontWeight: '800', fontSize: '0.82rem', color: 'var(--text-primary)' }}>
                      {b.amountUzs.toLocaleString('en-US')} {t('SUB_CURRENCY')}
                    </div>
                    <Badge
                      variant={
                        isPaid
                          ? 'success'
                          : b.status === 'pending'
                            ? 'warning'
                            : b.status === 'failed'
                              ? 'danger'
                              : 'default'
                      }
                      size="sm"
                    >
                      {t(
                        {
                          paid: 'SUB_BILL_STATUS_PAID',
                          pending: 'SUB_BILL_STATUS_PENDING',
                          expired: 'SUB_BILL_STATUS_EXPIRED',
                          canceled: 'SUB_BILL_STATUS_CANCELLED',
                          cancelled: 'SUB_BILL_STATUS_CANCELLED',
                          failed: 'SUB_BILL_STATUS_FAILED',
                        }[String(b.status || '').toLowerCase()] || 'SUB_BILL_STATUS_PENDING'
                      )}
                    </Badge>
                  </div>
                </div>
              );
            })
          )}
          <Pagination
            currentPage={billsPage}
            totalPages={Math.max(1, Math.ceil((overview.totalBillsCount || overview.recentBills.length || 0) / SUB_PAGE_SIZE))}
            onPageChange={setBillsPage}
            style={{ marginTop: '6px' }}
          />
        </Card>
      )}

      {/* TAB 4: PROMO CODES */}
      {subTab === 'promos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontWeight: '700', fontSize: '0.88rem', color: 'var(--text-primary)' }}>
              {t('ADMIN_PROMO_TITLE')}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '600', marginBottom: '4px' }}>
                {t('SUB_ADM_PROMO_CODE_LBL')}
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                  placeholder={t('ADMIN_PROMO_CODE_PH')}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: '700',
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    haptic.selection();
                    setPromoCodeInput(randomPromoCode());
                  }}
                  title="Generate"
                  style={{
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--accent-primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <Icon icon="solar:refresh-bold" width="16" height="16" />
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '6px' }}>
              {[
                { lbl: t('SUB_ADM_PROMO_DAYS_LBL'), val: promoDaysInput, set: setPromoDaysInput, min: '1' },
                { lbl: t('SUB_ADM_PROMO_AI_LBL'), val: promoAiInput, set: setPromoAiInput, min: '0' },
                { lbl: t('SUB_ADM_PROMO_MAX_LBL'), val: promoMaxInput, set: setPromoMaxInput, min: '1' },
                { lbl: t('SUB_ADM_PROMO_EXP_LBL'), val: promoExpDaysInput, set: setPromoExpDaysInput, min: '1' },
              ].map((fld) => (
                <div key={fld.lbl}>
                  <label style={{ display: 'block', fontSize: '0.67rem', color: 'var(--text-muted)', fontWeight: '600', marginBottom: '3px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {fld.lbl}
                  </label>
                  <input
                    type="number"
                    min={fld.min}
                    value={fld.val}
                    onChange={(e) => fld.set(e.target.value)}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--surface-border)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.8rem',
                      fontWeight: '700',
                    }}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={creatingPromo || !promoCodeInput.trim()}
              onClick={async () => {
                setCreatingPromo(true);
                try {
                  const res = await adminCreatePromo({
                    code: promoCodeInput.trim(),
                    days: Number(promoDaysInput) || 1,
                    aiQuota: Number(promoAiInput) || 0,
                    maxUses: Number(promoMaxInput) || 1,
                    expiresInDays: Number(promoExpDaysInput) || 30,
                  });
                  if (res?.success) {
                    setPromoCodeInput('');
                    const listRes = await adminListPromos().catch(() => null);
                    if (listRes?.success) setPromos(listRes.promos || []);
                  }
                } finally {
                  setCreatingPromo(false);
                }
              }}
              style={{
                width: '100%',
                padding: '9px',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                backgroundColor: 'var(--accent-primary)',
                color: '#fff',
                fontWeight: '700',
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              {creatingPromo ? '...' : t('ADMIN_PROMO_CREATE_BTN')}
            </button>
          </Card>

          {/* Promo List */}
          <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {promos.length === 0 ? (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textAlign: 'center', padding: '10px 0' }}>
                {t('ADMIN_PROMO_EMPTY')}
              </div>
            ) : (
              promos
                .slice((promosPage - 1) * PROMOS_PAGE_SIZE, promosPage * PROMOS_PAGE_SIZE)
                .map((p) => {
                const used = Number(p.usedCount ?? p.used_count ?? 0);
                const max = Math.max(1, Number(p.maxUses ?? p.max_uses ?? 1));
                const pct = Math.min(100, Math.round((used / max) * 100));
                const isActive = Number(p.isActive ?? p.is_active ?? 1) === 1;
                return (
                  <div
                    key={p.code}
                    style={{
                      padding: '10px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-secondary)',
                      border: '1px solid var(--surface-border)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      opacity: isActive ? 1 : 0.65,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <button
                        type="button"
                        onClick={() => handleCopyPromo(p.code)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          cursor: 'pointer',
                          color: 'var(--text-primary)',
                          fontWeight: '800',
                          fontSize: '0.86rem',
                        }}
                      >
                        <span>{p.code}</span>
                        <Icon icon="solar:copy-linear" width="14" height="14" style={{ color: 'var(--accent-primary)' }} />
                        {copiedCode === p.code && (
                          <span style={{ fontSize: '0.7rem', color: 'var(--color-success)' }}>{t('SUB_ADM_COPY')}</span>
                        )}
                      </button>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <button
                          type="button"
                          aria-label={t('SUB_ADM_EDIT_PROMO')}
                          onClick={() => {
                            const nowSec = Math.floor(Date.now() / 1000);
                            const remDays = p.expiresAt && Number(p.expiresAt) > nowSec
                              ? String(Math.max(1, Math.ceil((Number(p.expiresAt) - nowSec) / 86400)))
                              : '';
                            setEditingPromo({
                              origCode: p.code,
                              newCode: p.code,
                              days: String(p.days ?? 1),
                              aiQuota: String(p.aiQuota ?? p.ai_quota ?? 0),
                              maxUses: String(p.maxUses ?? p.max_uses ?? 1),
                              expiresInDays: remDays,
                            });
                          }}
                          style={{
                            padding: '4px 6px',
                            borderRadius: '6px',
                            border: '1px solid var(--surface-border)',
                            backgroundColor: 'var(--surface-card)',
                            color: 'var(--accent-primary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <Icon icon="solar:pen-new-square-linear" width="14" height="14" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await adminTogglePromo(p.code, !isActive).catch(() => null);
                            const listRes = await adminListPromos().catch(() => null);
                            if (listRes?.success) setPromos(listRes.promos || []);
                          }}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '6px',
                            border: '1px solid var(--surface-border)',
                            backgroundColor: 'var(--surface-card)',
                            color: isActive ? '#f59e0b' : 'var(--color-success)',
                            fontSize: '0.7rem',
                            fontWeight: '700',
                            cursor: 'pointer',
                          }}
                        >
                          {isActive ? t('ADMIN_PROMO_DEACTIVATE') : t('SUB_ADM_ENABLE')}
                        </button>
                        <button
                          type="button"
                          aria-label={t('FLASHCARDS_DELETE_BTN')}
                          onClick={() => {
                            setConfirmState({
                              title: t('ADMIN_PROMO_TITLE'),
                              message: t('SUB_ADM_CONFIRM_DEL_PROMO', { code: p.code }),
                              confirmText: t('FLASHCARDS_DELETE_BTN'),
                              confirmVariant: 'danger',
                              icon: 'solar:trash-bin-trash-bold-duotone',
                              onConfirm: async () => {
                                setConfirmState(null);
                                await adminDeletePromo(p.code).catch(() => null);
                                const listRes = await adminListPromos().catch(() => null);
                                if (listRes?.success) setPromos(listRes.promos || []);
                              },
                            });
                          }}
                          style={{
                            padding: '4px 6px',
                            borderRadius: '6px',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            backgroundColor: 'rgba(239, 68, 68, 0.1)',
                            color: '#ef4444',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <Icon icon="solar:trash-bin-trash-linear" width="14" height="14" />
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      <span>{p.days}{t('SUB_DAY_SHORT')} • AI: {p.aiQuota ?? p.ai_quota ?? 0}</span>
                      <span>{used} / {max}</span>
                    </div>

                    <div style={{ height: '5px', borderRadius: '999px', backgroundColor: 'var(--surface-border)', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', backgroundColor: isActive ? 'var(--accent-primary)' : 'var(--text-muted)' }} />
                    </div>

                    {p.expiresAt && (
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                        {t('SUB_EXPIRES_LABEL')} {formatTashkentDateTime(p.expiresAt)}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <Pagination
              currentPage={promosPage}
              totalPages={Math.max(1, Math.ceil(promos.length / PROMOS_PAGE_SIZE))}
              onPageChange={setPromosPage}
              style={{ marginTop: '6px' }}
            />
          </Card>
        </div>
      )}

      <Modal
        isOpen={Boolean(editingPromo)}
        onClose={() => setEditingPromo(null)}
        title={t('SUB_ADM_EDIT_PROMO')}
        icon="solar:pen-new-square-bold-duotone"
        confirmText={savingPromoEdit ? '...' : t('SUB_ADM_SAVE_BTN')}
        cancelText={t('FLASHCARDS_CANCEL_BTN')}
        confirmVariant="primary"
        onConfirm={async () => {
          if (!editingPromo || savingPromoEdit) return;
          setSavingPromoEdit(true);
          try {
            const res = await adminUpdatePromo({
              code: editingPromo.origCode,
              newCode: editingPromo.newCode.trim().toUpperCase(),
              days: Number(editingPromo.days) || 1,
              aiQuota: Math.max(0, Number(editingPromo.aiQuota) || 0),
              maxUses: Math.max(1, Number(editingPromo.maxUses) || 1),
              expiresInDays: editingPromo.expiresInDays === '' ? null : Number(editingPromo.expiresInDays),
            });
            if (res?.success) {
              const listRes = await adminListPromos().catch(() => null);
              if (listRes?.success) setPromos(listRes.promos || []);
              setEditingPromo(null);
            }
          } finally {
            setSavingPromoEdit(false);
          }
        }}
        maxWidth="390px"
      >
        {editingPromo && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', textAlign: 'left' }}>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '4px' }}>
                {t('SUB_ADM_PROMO_CODE_LBL')}
              </div>
              <input
                type="text"
                value={editingPromo.newCode}
                onChange={(e) => setEditingPromo((prev) => ({ ...prev, newCode: e.target.value.toUpperCase() }))}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--surface-border)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '0.84rem',
                  fontWeight: '700',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '4px' }}>
                  {t('SUB_ADM_PROMO_DAYS_LBL')}
                </div>
                <input
                  type="number"
                  min="1"
                  value={editingPromo.days}
                  onChange={(e) => setEditingPromo((prev) => ({ ...prev, days: e.target.value }))}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.84rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '4px' }}>
                  {t('SUB_ADM_PROMO_AI_LBL')}
                </div>
                <input
                  type="number"
                  min="0"
                  value={editingPromo.aiQuota}
                  onChange={(e) => setEditingPromo((prev) => ({ ...prev, aiQuota: e.target.value }))}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.84rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '4px' }}>
                  {t('SUB_ADM_PROMO_MAX_LBL')}
                </div>
                <input
                  type="number"
                  min="1"
                  value={editingPromo.maxUses}
                  onChange={(e) => setEditingPromo((prev) => ({ ...prev, maxUses: e.target.value }))}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.84rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '4px' }}>
                  {t('SUB_ADM_PROMO_EXP_LBL')}
                </div>
                <input
                  type="number"
                  min="0"
                  value={editingPromo.expiresInDays}
                  onChange={(e) => setEditingPromo((prev) => ({ ...prev, expiresInDays: e.target.value }))}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.84rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(confirmState)}
        onClose={() => setConfirmState(null)}
        title={confirmState?.title || ''}
        icon={confirmState?.icon}
        confirmText={confirmState?.confirmText}
        cancelText={t('FLASHCARDS_CANCEL_BTN')}
        confirmVariant={confirmState?.confirmVariant || 'primary'}
        onConfirm={confirmState?.onConfirm}
        maxWidth="380px"
      >
        <p style={{ margin: 0, fontSize: '0.88rem', lineHeight: 1.45, color: 'var(--text-secondary)' }}>
          {confirmState?.message}
        </p>
      </Modal>
    </div>
  );
}

