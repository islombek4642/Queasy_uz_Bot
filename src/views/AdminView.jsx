// src/views/AdminView.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { WeeklyTrendChart, ActiveDistributionBar } from '../components/admin/AdminCharts.jsx';
import {
  fetchAdminDashboard,
  fetchAdminEntities,
  adminFetchSubConfig,
  adminSetSubRollout,
  adminSetTezCheckKey,
  adminTestTezCheck,
  adminListPromos,
  adminCreatePromo,
  adminDeactivatePromo,
} from '../services/quizService.js';
import { listAiBatches, deleteAiBatch } from '../services/aiBatchService.js';

const PAGE_SIZE = 20;

function formatShortDate(value) {
  if (!value) return '-';
  let ms = NaN;
  if (value instanceof Date) {
    ms = value.getTime();
  } else if (typeof value === 'number') {
    ms = value < 1e12 ? value * 1000 : value;
  } else {
    ms = Date.parse(value);
  }
  if (!Number.isFinite(ms)) return '-';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function getInitial(label) {
  const str = String(label || '?').trim();
  return (str[0] || '?').toUpperCase();
}

function StatsSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} style={{ padding: '14px', height: '86px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div style={{ width: '55%', height: '12px', borderRadius: 'var(--radius-xs)', backgroundColor: 'var(--bg-secondary)' }} />
            <div style={{ width: '40%', height: '22px', borderRadius: 'var(--radius-xs)', backgroundColor: 'var(--bg-secondary)' }} />
          </Card>
        ))}
      </div>
      <Card style={{ padding: '16px', height: '190px', backgroundColor: 'var(--surface-card)' }}>
        <div style={{ width: '45%', height: '14px', borderRadius: 'var(--radius-xs)', backgroundColor: 'var(--bg-secondary)' }} />
      </Card>
      <Card style={{ padding: '16px', height: '120px', backgroundColor: 'var(--surface-card)' }}>
        <div style={{ width: '50%', height: '14px', borderRadius: 'var(--radius-xs)', backgroundColor: 'var(--bg-secondary)' }} />
      </Card>
    </div>
  );
}

function DirectorySkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Card key={i} style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ width: '36px', height: '36px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--bg-secondary)', flexShrink: 0 }} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div style={{ width: '50%', height: '12px', borderRadius: 'var(--radius-xs)', backgroundColor: 'var(--bg-secondary)' }} />
            <div style={{ width: '35%', height: '10px', borderRadius: 'var(--radius-xs)', backgroundColor: 'var(--bg-secondary)' }} />
          </div>
        </Card>
      ))}
    </div>
  );
}

function ErrorRetryCard({ message, retryLabel, onRetry }) {
  return (
    <Card style={{ padding: '20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
      <Icon icon="solar:danger-triangle-bold-duotone" width="28" height="28" style={{ color: 'var(--color-error)' }} />
      <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>{message}</div>
      <button
        onClick={onRetry}
        style={{
          padding: '8px 16px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor: 'var(--accent-primary)',
          color: '#fff',
          fontWeight: '600',
          fontSize: '0.82rem',
          border: 'none',
          cursor: 'pointer',
        }}
      >
        {retryLabel}
      </button>
    </Card>
  );
}

export function AdminView({ onBack, onOpenAiBatch, onInspectQuiz, initialTab = 'stats', activeTab: controlledTab, onTabChange }) {
  const { t } = useTranslation();
  const { haptic, backButton } = useTelegram();

  const [internalTab, setInternalTab] = useState(controlledTab || initialTab); // 'stats' | 'users' | 'groups' | 'ai_batch'
  const activeTab = controlledTab ?? internalTab;

  // AI Batch jobs state
  const [aiJobs, setAiJobs] = useState([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(false);
  const [expandedAiJobId, setExpandedAiJobId] = useState(null);
  const [deletingAiId, setDeletingAiId] = useState(null);

  // Dashboard state
  const [dashboard, setDashboard] = useState(null);
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState(false);

  // Subscription & Promo admin state
  const [subRollout, setSubRollout] = useState('admin_only');
  const [hasTezCheckKey, setHasTezCheckKey] = useState(false);
  const [tezKeyInput, setTezKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keySavedMsg, setKeySavedMsg] = useState(false);
  const [testingTez, setTestingTez] = useState(false);
  const [tezTestResult, setTezTestResult] = useState(null);
  const [promos, setPromos] = useState([]);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoDaysInput, setPromoDaysInput] = useState('1');
  const [promoAiInput, setPromoAiInput] = useState('1');
  const [promoMaxInput, setPromoMaxInput] = useState('50');
  const [creatingPromo, setCreatingPromo] = useState(false);

  // Directory (users/groups) state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [userSortBy, setUserSortBy] = useState('recent'); // 'recent' | 'quizzes'
  const [selectedUserDetail, setSelectedUserDetail] = useState(null);
  const [userDetailQuizzes, setUserDetailQuizzes] = useState([]);
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const [entities, setEntities] = useState({ items: [], total: 0, page: 0, pageSize: PAGE_SIZE, hasMore: false });
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState(false);

  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    setDashError(false);
    try {
      const [data, subCfg, promoRes] = await Promise.all([
        fetchAdminDashboard(),
        adminFetchSubConfig().catch(() => null),
        adminListPromos().catch(() => null),
      ]);
      setDashboard(data);
      if (subCfg?.success) {
        setSubRollout(subCfg.rolloutMode || 'admin_only');
        setHasTezCheckKey(Boolean(subCfg.hasTezCheckKey));
      }
      if (promoRes?.success && Array.isArray(promoRes.promos)) {
        setPromos(promoRes.promos);
      }
    } catch {
      setDashError(true);
    } finally {
      setDashLoading(false);
    }
  }, []);

  const [selectedDistCat, setSelectedDistCat] = useState(null);
  const [distSessions, setDistSessions] = useState([]);
  const [distLoading, setDistLoading] = useState(false);
  const [expandedDistId, setExpandedDistId] = useState(null);

  useEffect(() => {
    const handleTgBack = () => {
      haptic.selection();
      if (selectedUserDetail) {
        setSelectedUserDetail(null);
      } else if (selectedDistCat) {
        setSelectedDistCat(null);
      } else {
        onBack?.();
      }
    };
    backButton.show(handleTgBack);
    return () => backButton.hide(handleTgBack);
  }, [backButton, haptic, onBack, selectedUserDetail, selectedDistCat]);

  const loadDistCategory = useCallback(async (catKey) => {
    setSelectedDistCat(catKey);
    setExpandedDistId(null);
    setDistLoading(true);
    setDistSessions([]);
    try {
      const res = await fetchAdminEntities({ type: 'active_sessions', category: catKey });
      setDistSessions(Array.isArray(res?.items) ? res.items : []);
    } catch {
      setDistSessions([]);
    } finally {
      setDistLoading(false);
    }
  }, []);

  const handleSelectDistCategory = useCallback((catKey) => {
    haptic.selection();
    loadDistCategory(catKey);
  }, [haptic, loadDistCategory]);

  const loadEntities = useCallback(async (type, targetPage, searchTerm, sortBy = 'recent') => {
    setDirLoading(true);
    setDirError(false);
    try {
      const data = await fetchAdminEntities({
        type,
        page: targetPage,
        pageSize: PAGE_SIZE,
        search: searchTerm,
        sortBy: type === 'users' ? sortBy : 'recent',
      });
      setEntities(data || { items: [], total: 0, page: targetPage, pageSize: PAGE_SIZE, hasMore: false });
    } catch {
      setDirError(true);
    } finally {
      setDirLoading(false);
    }
  }, []);

  const openTelegramProfile = (e, username, telegramId) => {
    e.stopPropagation();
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

  const openUserDetail = useCallback(async (userObj) => {
    const uid = typeof userObj === 'object' ? (userObj?.telegramId || userObj?.id) : userObj;
    if (!uid) return;
    haptic.selection();
    setSelectedUserDetail(typeof userObj === 'object' ? userObj : { telegramId: uid });
    setUserDetailQuizzes([]);
    setUserDetailLoading(true);
    try {
      const res = await fetchAdminEntities({ type: 'user_quizzes', userId: uid });
      if (res?.profile) {
        setSelectedUserDetail(res.profile);
      }
      setUserDetailQuizzes(Array.isArray(res?.items) ? res.items : []);
    } catch {
      setUserDetailQuizzes([]);
    } finally {
      setUserDetailLoading(false);
    }
  }, [haptic]);

  const refreshUserDetail = useCallback(async () => {
    if (!selectedUserDetail?.telegramId) return;
    haptic.selection();
    setUserDetailLoading(true);
    try {
      const res = await fetchAdminEntities({ type: 'user_quizzes', userId: selectedUserDetail.telegramId });
      if (res?.profile) {
        setSelectedUserDetail(res.profile);
      }
      setUserDetailQuizzes(Array.isArray(res?.items) ? res.items : []);
    } catch {
      // Keep current list on error
    } finally {
      setUserDetailLoading(false);
    }
  }, [selectedUserDetail, haptic]);

  // Load dashboard on mount
  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Debounce search input (300ms) and reset page to 0
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(0);
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadAiBatches = useCallback(async () => {
    setAiLoading(true);
    setAiError(false);
    try {
      const data = await listAiBatches(30);
      if (data?.success === false || !Array.isArray(data?.jobs)) {
        setAiError(true);
        return;
      }
      setAiJobs(data.jobs);
    } catch {
      setAiError(true);
    } finally {
      setAiLoading(false);
    }
  }, []);

  const handleDeleteAiJob = async (e, jobId) => {
    e.stopPropagation();
    if (deletingAiId === jobId) return;
    haptic.impact('light');
    setDeletingAiId(jobId);
    try {
      await deleteAiBatch(jobId);
      setAiJobs((prev) => prev.filter((j) => j.id !== jobId));
    } catch {
      // Keep list unchanged on error
    } finally {
      setDeletingAiId(null);
    }
  };

  const loadSubAdmin = useCallback(async () => {
    const [subCfg, promoRes] = await Promise.all([
      adminFetchSubConfig().catch(() => null),
      adminListPromos().catch(() => null),
    ]);
    if (subCfg?.success) {
      setSubRollout(subCfg.rolloutMode || 'admin_only');
      setHasTezCheckKey(Boolean(subCfg.hasTezCheckKey));
    }
    if (promoRes?.success && Array.isArray(promoRes.promos)) {
      setPromos(promoRes.promos);
    }
  }, []);

  // Fetch directory, AI batches, or subscription settings whenever tab changes
  useEffect(() => {
    if (activeTab === 'users' || activeTab === 'groups') {
      loadEntities(activeTab, page, debouncedSearch, userSortBy);
    } else if (activeTab === 'ai_batch') {
      loadAiBatches();
    } else if (activeTab === 'subscription') {
      loadSubAdmin();
    }
  }, [activeTab, page, debouncedSearch, userSortBy, loadEntities, loadAiBatches, loadSubAdmin]);

  const handleTabChange = (tab) => {
    if (tab === activeTab && !selectedUserDetail) return;
    haptic.selection();
    setSelectedUserDetail(null);
    setInternalTab(tab);
    onTabChange?.(tab);
    setPage(0);
    setSearchInput('');
    setDebouncedSearch('');
  };

  useEffect(() => {
    if (controlledTab) {
      setSelectedUserDetail(null);
      setPage(0);
      setSearchInput('');
      setDebouncedSearch('');
    }
  }, [controlledTab]);

  const handleRefresh = () => {
    haptic.selection();
    if (selectedUserDetail) {
      refreshUserDetail();
      return;
    }
    if (activeTab === 'stats') {
      loadDashboard();
    } else if (activeTab === 'ai_batch') {
      loadAiBatches();
    } else if (activeTab === 'subscription') {
      loadSubAdmin();
    } else {
      loadEntities(activeTab, page, debouncedSearch, userSortBy);
    }
  };

  const stats = dashboard?.stats || {};
  const totalPages = Math.max(1, Math.ceil((entities.total || 0) / (entities.pageSize || PAGE_SIZE)));

  const kpiItems = [
    {
      key: 'users',
      icon: 'solar:users-group-rounded-bold-duotone',
      color: 'var(--accent-primary)',
      label: t('ADMIN_KPI_USERS'),
      value: stats.totalUsers ?? 0,
      sub: `+${stats.todayUsers ?? 0} ${t('ADMIN_KPI_TODAY')}`,
    },
    {
      key: 'groups',
      icon: 'solar:chat-round-dots-bold-duotone',
      color: 'var(--color-success)',
      label: t('ADMIN_KPI_GROUPS'),
      value: stats.activeGroups ?? 0,
      sub: null,
    },
    {
      key: 'quizzes',
      icon: 'solar:document-text-bold-duotone',
      color: 'var(--color-warning)',
      label: t('ADMIN_KPI_QUIZZES'),
      value: stats.totalQuizzes ?? 0,
      sub: `+${stats.todayQuizzes ?? 0} ${t('ADMIN_KPI_TODAY')}`,
    },
    {
      key: 'sessions',
      icon: 'solar:play-circle-bold-duotone',
      color: '#8b5cf6',
      label: t('ADMIN_KPI_SESSIONS'),
      value: stats.totalSessions ?? 0,
      sub: `${stats.activeTotalSessions ?? 0} ${t('ADMIN_KPI_ACTIVE_NOW')}`,
    },
  ];

  return (
    <div
      style={{
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        minHeight: '76vh',
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
      className="animate-fade-in"
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <button
            onClick={() => {
              haptic.selection();
              onBack?.();
            }}
            aria-label="Back"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--surface-border)',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              cursor: 'pointer',
            }}
          >
            <Icon icon="solar:arrow-left-linear" width="20" height="20" />
          </button>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--text-primary)', lineHeight: 1.2 }}>
              {t('ADMIN_PANEL_TITLE')}
            </h2>
          </div>
        </div>

        <button
          onClick={handleRefresh}
          aria-label="Refresh"
          style={{
            width: '36px',
            height: '36px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--surface-border)',
            backgroundColor: 'var(--bg-secondary)',
            color: 'var(--text-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            cursor: 'pointer',
          }}
        >
          <Icon icon="solar:refresh-linear" width="18" height="18" />
        </button>
      </div>

      {/* Inner Sub-page: User Detail */}
      {selectedUserDetail ? (() => {
        const detailName = [selectedUserDetail.firstName, selectedUserDetail.lastName].filter(Boolean).join(' ')
          || `User ${selectedUserDetail.telegramId}`;
        const avatarLetter = (detailName.trim()[0] || 'U').toUpperCase();
        const langLabel = String(selectedUserDetail.lang || 'uz').toUpperCase();
        return (
          <div key={`user-detail-${selectedUserDetail.telegramId}`} className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', minWidth: 0 }}>
            {/* Sub-page Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  setSelectedUserDetail(null);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--surface-border)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '0.8rem',
                  fontWeight: '700',
                  cursor: 'pointer',
                }}
              >
                <Icon icon="solar:alt-arrow-left-bold" width="16" height="16" />
                <span>Orqaga</span>
              </button>
              <div style={{ fontSize: '0.9rem', fontWeight: '800', color: 'var(--text-primary)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {detailName}
              </div>
              <button
                type="button"
                onClick={refreshUserDetail}
                aria-label="Refresh user"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--surface-border)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  cursor: 'pointer',
                }}
              >
                <Icon icon="solar:refresh-linear" width="16" height="16" />
              </button>
            </div>

            {/* Top Profile Card */}
            <Card padding="14px">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <div
                  style={{
                    width: '46px',
                    height: '46px',
                    borderRadius: '50%',
                    backgroundColor: 'rgba(59, 130, 246, 0.14)',
                    color: 'var(--accent-primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '1.15rem',
                    fontWeight: '800',
                    flexShrink: 0,
                  }}
                >
                  {avatarLetter}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: '0.98rem', fontWeight: '800', color: 'var(--text-primary)', wordBreak: 'break-word', lineHeight: 1.25 }}>
                    {detailName}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginTop: '5px' }}>
                    <button
                      type="button"
                      onClick={(e) => openTelegramProfile(e, selectedUserDetail.username, selectedUserDetail.telegramId)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        border: 'none',
                        backgroundColor: 'rgba(59, 130, 246, 0.12)',
                        color: 'var(--accent-primary)',
                        fontSize: '0.74rem',
                        fontWeight: '700',
                        cursor: 'pointer',
                      }}
                    >
                      <span>{selectedUserDetail.username ? `@${selectedUserDetail.username}` : `ID: ${selectedUserDetail.telegramId}`}</span>
                      <Icon icon="solar:arrow-right-up-linear" width="12" height="12" />
                    </button>
                    <Badge variant="default" size="sm">{langLabel}</Badge>
                    {selectedUserDetail.isBlocked && (
                      <Badge variant="error" size="sm">Bloklangan</Badge>
                    )}
                    {selectedUserDetail.createdAt && (
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '600' }}>
                        {formatShortDate(selectedUserDetail.createdAt)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* 3 Compact Stat Tiles */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginTop: '12px' }}>
                <div style={{ padding: '8px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.98rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                    {selectedUserDetail.quizCount ?? userDetailQuizzes.length}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '2px' }}>
                    Testlari
                  </div>
                </div>
                <div style={{ padding: '8px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.98rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                    {selectedUserDetail.sessionsCount ?? 0}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '2px' }}>
                    Yechganlari
                  </div>
                </div>
                <div style={{ padding: '8px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.98rem', fontWeight: '800', color: 'var(--accent-primary)' }}>
                    {selectedUserDetail.xp ?? 0}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '2px' }}>
                    XP
                  </div>
                </div>
              </div>
            </Card>

            {/* Bottom Quizzes List */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px' }}>
              <span style={{ fontSize: '0.84rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                Testlari ({userDetailQuizzes.length})
              </span>
            </div>

            {userDetailLoading ? (
              <Card padding="18px">
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                  ...
                </div>
              </Card>
            ) : userDetailQuizzes.length === 0 ? (
              <Card padding="18px">
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                  {t('ADMIN_USER_QUIZZES_EMPTY')}
                </div>
              </Card>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {userDetailQuizzes.map((q) => (
                  <Card
                    key={q.id}
                    padding="11px 12px"
                    interactive={Boolean(onInspectQuiz)}
                    onClick={() => {
                      onInspectQuiz?.(q.id);
                    }}
                    style={{ cursor: onInspectQuiz ? 'pointer' : 'default' }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: '0.86rem', fontWeight: '700', color: 'var(--text-primary)', wordBreak: 'break-word', lineHeight: 1.35 }}>
                          {q.title}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                          {q.questionCount} {t('QUESTIONS_COUNT')} • {q.timeLimit || 30}s • {formatShortDate(q.createdAt)}
                        </div>
                      </div>
                      <Icon icon="solar:alt-arrow-right-linear" width="16" height="16" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        );
      })() : (
        <>
      {/* Tab Content: Statistics */}
      {activeTab === 'stats' && (
        selectedDistCat ? (
          <div key={`dist-${selectedDistCat}`} className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  setSelectedDistCat(null);
                  setExpandedDistId(null);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontWeight: '700',
                  fontSize: '0.82rem',
                  border: '1px solid var(--surface-border)',
                  cursor: 'pointer',
                }}
              >
                <Icon icon="solar:alt-arrow-left-bold" width="16" height="16" />
                <span>{t('BTN_BACK')}</span>
              </button>

              <span style={{ fontWeight: '800', fontSize: '0.9rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, textAlign: 'center' }}>
                {t(
                  selectedDistCat === 'botPrivate'
                    ? 'ADMIN_DIST_BOT_PRIVATE'
                    : selectedDistCat === 'botGroup'
                      ? 'ADMIN_DIST_BOT_GROUP'
                      : selectedDistCat === 'webappSolo'
                        ? 'ADMIN_DIST_WEBAPP_SOLO'
                        : 'ADMIN_DIST_WEBAPP_LIVE'
                )}
              </span>

              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  loadDistCategory(selectedDistCat);
                }}
                style={{
                  padding: '8px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--surface-border)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                title="Refresh"
              >
                <Icon icon={distLoading ? 'line-md:loading-loop' : 'solar:refresh-bold'} width="16" height="16" />
              </button>
            </div>

            {distLoading ? (
              <StatsSkeleton />
            ) : distSessions.length === 0 ? (
              <Card style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                {t('ADMIN_CHART_NO_ACTIVE')}
              </Card>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {distSessions.map((item) => {
                  const isExpanded = expandedDistId === item.id;
                  const diffMin = item.startedAt ? Math.max(0, Math.floor((Date.now() / 1000 - item.startedAt) / 60)) : null;
                  const agoLabel =
                    diffMin === null
                      ? ''
                      : diffMin < 1
                        ? 'hozir'
                        : diffMin >= 60
                          ? `${Math.floor(diffMin / 60)}h${diffMin % 60 ? ` ${diffMin % 60}m` : ''}`
                          : `${diffMin}m`;
                  const startedTime = item.startedAt
                    ? new Date(item.startedAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '';

                  return (
                    <Card
                      key={`${selectedDistCat}-${item.id}`}
                      style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px', cursor: 'pointer' }}
                      interactive
                      onClick={() => setExpandedDistId(isExpanded ? null : item.id)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: '0.88rem', fontWeight: '700', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: isExpanded ? 'normal' : 'nowrap', wordBreak: 'break-word' }}>
                            {item.title}
                          </div>
                          {!isExpanded && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: '2px' }}>
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          {agoLabel && (
                            <span style={{ fontSize: '0.72rem', fontWeight: '600', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                              {agoLabel}
                            </span>
                          )}
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            {isExpanded ? '▲' : '▼'}
                          </span>
                        </div>
                      </div>

                      {isExpanded && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '8px', borderTop: '1px solid var(--surface-border)', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                          <div style={{ wordBreak: 'break-word', lineHeight: 1.4 }}>
                            <strong style={{ color: 'var(--text-primary)' }}>Test / Tafsilot: </strong>
                            {item.subtitle}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                            {startedTime && (
                              <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                                Boshlangan: <strong>{startedTime}</strong> ({agoLabel})
                              </span>
                            )}
                            {(item.username || item.userId) && (
                              <button
                                type="button"
                                onClick={(e) => openTelegramProfile(e, item.username, item.userId)}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: 'var(--radius-full)',
                                  backgroundColor: 'var(--accent-soft)',
                                  color: 'var(--accent-primary)',
                                  fontWeight: '700',
                                  fontSize: '0.74rem',
                                  border: 'none',
                                  cursor: 'pointer',
                                }}
                              >
                                {item.username ? `@${item.username}` : `ID: ${item.userId}`} ↗
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        ) : dashLoading ? (
          <StatsSkeleton />
        ) : dashError ? (
          <ErrorRetryCard
            message={t('ADMIN_ERR_LOAD')}
            retryLabel={t('ADMIN_BTN_RETRY')}
            onRetry={loadDashboard}
          />
        ) : (
          <div key="tab-stats" className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', minWidth: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
              {kpiItems.map((kpi) => (
                <Card key={kpi.key} style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                    <span style={{ fontSize: '0.76rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
                      {kpi.label}
                    </span>
                    <Icon icon={kpi.icon} width="18" height="18" style={{ color: kpi.color, flexShrink: 0 }} />
                  </div>
                  <div style={{ fontSize: '1.35rem', fontWeight: '800', color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
                    {Number(kpi.value).toLocaleString()}
                  </div>
                  {kpi.sub && (
                    <div style={{ fontSize: '0.72rem', fontWeight: '600', color: kpi.color, fontVariantNumeric: 'tabular-nums' }}>
                      {kpi.sub}
                    </div>
                  )}
                </Card>
              ))}
            </div>

            <WeeklyTrendChart data={dashboard?.weeklyTrends || []} t={t} />
            <ActiveDistributionBar
              stats={stats}
              t={t}
              onSelectCategory={handleSelectDistCategory}
            />

            {/* Top Quiz Creators */}
            <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontWeight: '700', fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                  {t('ADMIN_TOP_CREATORS_TITLE')}
                </span>
                <Icon icon="solar:crown-bold-duotone" width="18" height="18" style={{ color: 'var(--color-warning)' }} />
              </div>
              {(!dashboard?.topCreators || dashboard.topCreators.length === 0) ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', padding: '6px 0' }}>
                  {t('ADMIN_TOP_CREATORS_EMPTY')}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {dashboard.topCreators.map((creator, idx) => {
                    const cname = [creator.firstName, creator.lastName].filter(Boolean).join(' ') || `User ${creator.telegramId}`;
                    return (
                      <div
                        key={creator.telegramId}
                        onClick={() => openUserDetail(creator)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--bg-secondary)',
                          border: '1px solid var(--surface-border)',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <span style={{ fontSize: '0.76rem', fontWeight: '800', color: 'var(--text-muted)', width: '18px', textAlign: 'center', flexShrink: 0 }}>
                            #{idx + 1}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '0.84rem', fontWeight: '700', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {cname}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {creator.username ? `@${creator.username}` : `ID: ${creator.telegramId}`}
                            </div>
                          </div>
                        </div>
                        <Badge variant="warning" size="sm" style={{ flexShrink: 0 }}>
                          {t('ADMIN_USER_QUIZZES_COUNT', { count: creator.quizCount })}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        )
      )}

      {/* Tab Content: Subscription Settings (Dev/Prod, TezCheck Key, Promo Codes) */}
      {activeTab === 'subscription' && (
        <div key="tab-subscription" className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', minWidth: 0 }}>
          <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ fontWeight: '700', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon icon="solar:crown-bold-duotone" width="18" height="18" style={{ color: 'var(--color-warning)' }} />
                <span>{t('ADMIN_SUB_TITLE')}</span>
              </div>
              <Badge variant={subRollout === 'public' ? 'success' : 'warning'} size="sm">
                  {subRollout === 'public' ? 'PROD' : 'DEV'}
                </Badge>
              </div>

              {/* Rollout Toggle */}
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
                        if (res?.success) setSubRollout(res.rolloutMode);
                      }}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        border: active ? '2px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-secondary)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                        fontWeight: '700',
                        fontSize: '0.76rem',
                        cursor: 'pointer',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* TezCheck API Key */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                  <span style={{ color: 'var(--text-muted)', fontWeight: '600' }}>{t('ADMIN_SUB_KEY_LABEL')}</span>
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
                          setTezTestResult({ success: false, error: err?.message || 'Error' });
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
                      <span
                        style={{
                          fontSize: '0.74rem',
                          fontWeight: '700',
                          color: tezTestResult.requestSigned ? 'var(--color-success)' : '#ef4444',
                        }}
                      >
                        {tezTestResult.success
                          ? `HTTP ${tezTestResult.status} • request_signed: ${String(tezTestResult.requestSigned)}`
                          : (tezTestResult.error || `HTTP ${tezTestResult.status || 401}`)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Promo Code Manager */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid var(--surface-border)', paddingTop: '10px' }}>
                <div style={{ fontWeight: '700', fontSize: '0.82rem', color: 'var(--text-primary)' }}>
                  {t('ADMIN_PROMO_TITLE')}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '6px' }}>
                  <input
                    type="text"
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder={t('ADMIN_PROMO_CODE_PH')}
                    style={{
                      minWidth: 0,
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--surface-border)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.76rem',
                    }}
                  />
                  <input
                    type="number"
                    min="1"
                    value={promoDaysInput}
                    onChange={(e) => setPromoDaysInput(e.target.value)}
                    placeholder={t('ADMIN_PROMO_DAYS_PH')}
                    style={{
                      minWidth: 0,
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--surface-border)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.76rem',
                    }}
                  />
                  <input
                    type="number"
                    min="0"
                    value={promoAiInput}
                    onChange={(e) => setPromoAiInput(e.target.value)}
                    placeholder={t('ADMIN_PROMO_AI_PH')}
                    style={{
                      minWidth: 0,
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--surface-border)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.76rem',
                    }}
                  />
                  <input
                    type="number"
                    min="1"
                    value={promoMaxInput}
                    onChange={(e) => setPromoMaxInput(e.target.value)}
                    placeholder={t('ADMIN_PROMO_MAX_PH')}
                    style={{
                      minWidth: 0,
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--surface-border)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.76rem',
                    }}
                  />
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
                        expiresInDays: 30,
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
                    padding: '8px',
                    borderRadius: 'var(--radius-sm)',
                    border: 'none',
                    backgroundColor: 'var(--accent-primary)',
                    color: '#fff',
                    fontWeight: '700',
                    fontSize: '0.78rem',
                    cursor: 'pointer',
                  }}
                >
                  {t('ADMIN_PROMO_CREATE_BTN')}
                </button>

                {promos.length === 0 ? (
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('ADMIN_PROMO_EMPTY')}</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {promos.slice(0, 10).map((p) => (
                      <div
                        key={p.code}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '7px 10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--bg-secondary)',
                          border: '1px solid var(--surface-border)',
                          fontSize: '0.76rem',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ color: 'var(--text-primary)' }}>{p.code}</strong>
                          <span style={{ color: 'var(--text-muted)', marginLeft: '6px' }}>
                            {p.days}d • AI:{p.ai_quota ?? p.aiQuota ?? 0} • {p.used_count ?? p.usedCount ?? 0}/{p.max_uses ?? p.maxUses ?? 0}
                          </span>
                        </div>
                        {Number(p.is_active ?? p.isActive ?? 1) === 1 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await adminDeactivatePromo(p.code).catch(() => null);
                              const listRes = await adminListPromos().catch(() => null);
                              if (listRes?.success) setPromos(listRes.promos || []);
                            }}
                            style={{
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: '1px solid var(--surface-border)',
                              backgroundColor: 'transparent',
                              color: '#ef4444',
                              fontSize: '0.7rem',
                              fontWeight: '700',
                              cursor: 'pointer',
                            }}
                          >
                            {t('ADMIN_PROMO_DEACTIVATE')}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
        </div>
      )}

      {/* Tab Content: Users & Groups Directory */}
      {(activeTab === 'users' || activeTab === 'groups') && (
        <div key={`tab-${activeTab}`} className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', minWidth: 0 }}>
          {/* Search Input */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '0 12px',
              height: '42px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--surface-border)',
            }}
          >
            <Icon icon="solar:magnifer-linear" width="18" height="18" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={activeTab === 'users' ? t('ADMIN_SEARCH_USERS') : t('ADMIN_SEARCH_GROUPS')}
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                backgroundColor: 'transparent',
                color: 'var(--text-primary)',
                fontSize: '0.85rem',
                minWidth: 0,
              }}
            />
            {searchInput && (
              <button
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  padding: '2px',
                }}
              >
                <Icon icon="solar:close-circle-linear" width="16" height="16" />
              </button>
            )}
          </div>

          {/* Sort Pills for Users */}
          {activeTab === 'users' && (
            <div style={{ display: 'flex', gap: '6px' }}>
              {[
                { id: 'recent', label: t('ADMIN_SORT_RECENT') },
                { id: 'quizzes', label: t('ADMIN_SORT_QUIZZES') },
              ].map((s) => {
                const active = userSortBy === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      if (active) return;
                      haptic.selection();
                      setPage(0);
                      setUserSortBy(s.id);
                    }}
                    style={{
                      padding: '5px 10px',
                      borderRadius: 'var(--radius-full)',
                      border: active ? '1px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                      backgroundColor: active ? 'rgba(99, 102, 241, 0.14)' : 'var(--bg-secondary)',
                      color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      fontSize: '0.74rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                    }}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          )}

          {dirLoading ? (
            <DirectorySkeleton />
          ) : dirError ? (
            <ErrorRetryCard
              message={t('ADMIN_ERR_LOAD')}
              retryLabel={t('ADMIN_BTN_RETRY')}
              onRetry={() => loadEntities(activeTab, page, debouncedSearch, userSortBy)}
            />
          ) : !entities.items || entities.items.length === 0 ? (
            <Card style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
              {activeTab === 'users' ? t('ADMIN_EMPTY_USERS') : t('ADMIN_EMPTY_GROUPS')}
            </Card>
          ) : (
            <div key="tab-ai" className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', minWidth: 0 }}>
              {entities.items.map((item) => {
                const isUser = activeTab === 'users';
                const id = isUser ? item.telegramId : item.groupId;
                const displayName = isUser
                  ? [item.firstName, item.lastName].filter(Boolean).join(' ') || `User ${id}`
                  : item.title || `Group ${id}`;
                const usernameLabel = item.username ? `@${item.username}` : t('ADMIN_NO_USERNAME');

                return (
                  <Card
                    key={id}
                    style={{
                      padding: '12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div
                      onClick={isUser ? () => openUserDetail(item) : undefined}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        cursor: isUser ? 'pointer' : 'default',
                      }}
                    >
                      <div
                        style={{
                          width: '36px',
                          height: '36px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--bg-secondary)',
                          border: '1px solid var(--surface-border)',
                          color: 'var(--accent-primary)',
                          fontWeight: '700',
                          fontSize: '0.88rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {getInitial(displayName)}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span
                            style={{
                              fontWeight: '700',
                              fontSize: '0.88rem',
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {displayName}
                          </span>
                          {isUser && item.isBlocked && (
                            <Badge variant="error" size="sm">{t('ADMIN_BLOCKED_BADGE')}</Badge>
                          )}
                        </div>

                        <div
                          style={{
                            marginTop: '2px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '0.75rem',
                            color: 'var(--text-muted)',
                            flexWrap: 'wrap',
                          }}
                        >
                          {isUser ? (
                            <button
                              type="button"
                              onClick={(e) => openTelegramProfile(e, item.username, id)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                color: 'var(--accent-primary)',
                                fontWeight: '600',
                                fontSize: '0.75rem',
                                padding: 0,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title="Telegram profili"
                            >
                              <Icon icon="solar:plain-bold-duotone" width="12" height="12" />
                              <span>{usernameLabel}</span>
                            </button>
                          ) : (
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {usernameLabel}
                            </span>
                          )}
                          <span>•</span>
                          <span style={{ fontVariantNumeric: 'tabular-nums' }}>ID: {id}</span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                          {isUser && (
                            <Badge variant={(item.quizCount || 0) > 0 ? 'warning' : 'neutral'} size="sm">
                              {t('ADMIN_USER_QUIZZES_COUNT', { count: item.quizCount || 0 })}
                            </Badge>
                          )}
                          <div
                            style={{
                              fontSize: '0.71rem',
                              color: 'var(--text-muted)',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {formatShortDate(item.createdAt)}
                          </div>
                        </div>
                        {isUser && (
                          <button
                            type="button"
                            onClick={(e) => openTelegramProfile(e, item.username, id)}
                            title="Telegram profili"
                            aria-label="Telegram profili"
                            style={{
                              width: '30px',
                              height: '30px',
                              borderRadius: 'var(--radius-full)',
                              backgroundColor: 'var(--accent-soft)',
                              border: '1px solid var(--accent-border)',
                              color: 'var(--accent-primary)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <Icon icon="solar:user-bold-duotone" width="15" height="15" />
                          </button>
                        )}
                      </div>
                    </div>

                  </Card>
                );
              })}

              {/* Pagination Footer */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  paddingTop: '4px',
                }}
              >
                <button
                  disabled={page <= 0}
                  onClick={() => {
                    haptic.selection();
                    setPage((p) => Math.max(0, p - 1));
                  }}
                  style={{
                    padding: '8px 14px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: page <= 0 ? 'var(--text-muted)' : 'var(--text-primary)',
                    fontWeight: '600',
                    fontSize: '0.8rem',
                    opacity: page <= 0 ? 0.5 : 1,
                    cursor: page <= 0 ? 'default' : 'pointer',
                  }}
                >
                  {t('ADMIN_BTN_PREV')}
                </button>

                <span style={{ fontSize: '0.78rem', fontWeight: '600', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                  {t('ADMIN_PAGE_INFO', { page: page + 1, totalPages, total: entities.total || 0 })}
                </span>

                <button
                  disabled={!entities.hasMore}
                  onClick={() => {
                    haptic.selection();
                    setPage((p) => p + 1);
                  }}
                  style={{
                    padding: '8px 14px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--surface-border)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: !entities.hasMore ? 'var(--text-muted)' : 'var(--text-primary)',
                    fontWeight: '600',
                    fontSize: '0.8rem',
                    opacity: !entities.hasMore ? 0.5 : 1,
                    cursor: !entities.hasMore ? 'default' : 'pointer',
                  }}
                >
                  {t('ADMIN_BTN_NEXT')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab Content: AI Batch Jobs */}
      {activeTab === 'ai_batch' && (
        aiLoading ? (
          <DirectorySkeleton />
        ) : aiError ? (
          <ErrorRetryCard
            message={t('AI_BATCH_ERR_LOAD')}
            retryLabel={t('ADMIN_BTN_RETRY')}
            onRetry={loadAiBatches}
          />
        ) : aiJobs.length === 0 ? (
          <Card style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
            {t('AI_BATCH_EMPTY')}
          </Card>
        ) : (
          <div key="tab-ai" className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', minWidth: 0 }}>
            {aiJobs.map((job) => {
              const statusVariant =
                job.status === 'ended'
                  ? 'success'
                  : job.status === 'in_progress' || job.status === 'submitting' || job.status === 'finalizing'
                  ? 'warning'
                  : job.status === 'failed'
                  ? 'danger'
                  : 'neutral';
              const statusLabel =
                job.status === 'ended'
                  ? t('AI_BATCH_STATUS_ENDED')
                  : job.status === 'in_progress'
                  ? t('AI_BATCH_STATUS_IN_PROGRESS')
                  : job.status === 'submitting'
                  ? t('AI_BATCH_STATUS_SUBMITTING')
                  : job.status === 'finalizing'
                  ? t('AI_BATCH_STATUS_FINALIZING')
                  : job.status === 'failed'
                  ? t('AI_BATCH_STATUS_FAILED')
                  : t('AI_BATCH_STATUS_DRAFT');
              const isExpanded = expandedAiJobId === job.id;
              return (
                <Card
                  key={job.id}
                  interactive
                  onClick={() => {
                    if (onOpenAiBatch) onOpenAiBatch(job.id);
                  }}
                  style={{
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    cursor: 'pointer',
                  }}
                >
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      haptic.selection();
                      setExpandedAiJobId(isExpanded ? null : job.id);
                    }}
                    style={{
                      width: '100%',
                      minWidth: 0,
                      fontWeight: '700',
                      fontSize: '0.88rem',
                      color: 'var(--text-primary)',
                      whiteSpace: isExpanded ? 'normal' : 'nowrap',
                      overflow: isExpanded ? 'visible' : 'hidden',
                      textOverflow: isExpanded ? 'clip' : 'ellipsis',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                      lineHeight: '1.35',
                    }}
                  >
                    {job.title}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    <span>{t('AI_BATCH_QUESTIONS_COUNT', { count: job.totalQuestions || 0 })}</span>
                    <span>{formatShortDate(job.createdAt)}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <Badge variant={statusVariant} size="sm">
                      {statusLabel}
                    </Badge>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                      {(job.status === 'draft' || job.status === 'failed' || job.status === 'ended') && (
                        <button
                          type="button"
                          onClick={(e) => handleDeleteAiJob(e, job.id)}
                          disabled={deletingAiId === job.id}
                          aria-label="Delete"
                          style={{
                            background: 'rgba(239, 68, 68, 0.1)',
                            border: 'none',
                            borderRadius: 'var(--radius-sm)',
                            padding: '5px 7px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--color-error)',
                            cursor: 'pointer',
                          }}
                        >
                          <Icon
                            icon={deletingAiId === job.id ? 'line-md:loading-loop' : 'solar:trash-bin-trash-bold'}
                            width="15"
                            height="15"
                          />
                        </button>
                      )}
                      <Icon icon="solar:alt-arrow-right-linear" width="16" height="16" style={{ color: 'var(--text-muted)' }} />
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      )}
        </>
      )}
    </div>
  );
}
