// src/App.jsx
import React, { useState, useEffect } from 'react';
import { fetchInitialData } from './services/quizService.js';
import { Header } from './components/navigation/Header.jsx';
import { BottomNav } from './components/navigation/BottomNav.jsx';
import { Icon } from '@iconify/react';
import { HomeView } from './views/HomeView.jsx';
import { MyQuizzesView } from './views/MyQuizzesView.jsx';
import { GroupHostView } from './views/GroupHostView.jsx';
import { LeaderboardView } from './views/LeaderboardView.jsx';
import { ProfileView } from './views/ProfileView.jsx';
import { QuizModeModal } from './components/quiz/QuizModeModal.jsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.jsx';
import { Spinner } from './components/common/Spinner.jsx';
import { HomeSkeleton } from './components/common/HomeSkeleton.jsx';
import { WelcomeDrawer } from './components/common/WelcomeDrawer.jsx';
import { XpDrawer } from './components/common/XpDrawer.jsx';
import { Card } from './components/common/Card.jsx';
import { Button } from './components/common/Button.jsx';
import { useTranslation } from './hooks/useTranslation.js';

// Code-split heavy secondary views with automatic one-shot reload on stale deploy chunks
function lazyWithRetry(importer) {
  return React.lazy(() =>
    importer().catch((err) => {
      const key = 'queasy_chunk_reload';
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        window.location.reload();
        return new Promise(() => {});
      }
      sessionStorage.removeItem(key);
      throw err;
    })
  );
}

const ArenaView = lazyWithRetry(() => import('./views/ArenaView.jsx').then(m => ({ default: m.ArenaView })));
const KiutView = lazyWithRetry(() => import('./views/KiutView.jsx').then(m => ({ default: m.KiutView })));
const MistakesView = lazyWithRetry(() => import('./views/MistakesView.jsx').then(m => ({ default: m.MistakesView })));
const QuizCreatorView = lazyWithRetry(() => import('./views/QuizCreatorView.jsx').then(m => ({ default: m.QuizCreatorView })));
const TournamentView = lazyWithRetry(() => import('./views/TournamentView.jsx').then(m => ({ default: m.TournamentView })));
const LiveRoomView = lazyWithRetry(() => import('./views/LiveRoomView.jsx').then(m => ({ default: m.LiveRoomView })));
const QuizDetailView = lazyWithRetry(() => import('./views/QuizDetailView.jsx').then(m => ({ default: m.QuizDetailView })));
const AdminView = lazyWithRetry(() => import('./views/AdminView.jsx').then(m => ({ default: m.AdminView })));
const AiBatchView = lazyWithRetry(() => import('./views/AiBatchView.jsx').then(m => ({ default: m.AiBatchView })));
const FlashcardsView = lazyWithRetry(() => import('./views/FlashcardsView.jsx').then(m => ({ default: m.FlashcardsView })));
const SubscriptionView = lazyWithRetry(() => import('./views/SubscriptionView.jsx').then(m => ({ default: m.SubscriptionView })));
const MyAiBatchesView = lazyWithRetry(() => import('./views/MyAiBatchesView.jsx').then(m => ({ default: m.MyAiBatchesView })));
import {
  NAV_HOME,
  NAV_MY_QUIZZES,
  NAV_GROUP_HOST,
  NAV_LEADERBOARD,
  NAV_PROFILE,
  VIEW_ARENA,
} from './constants/routes.js';
import { getCachedData, setCachedData, CACHE_KEYS } from './utils/cacheManager.js';

export default function App() {
  const { t } = useTranslation();
  const [initialData, setInitialData] = useState(() => {
    try { localStorage.removeItem('queasy_cache_initial_data'); } catch {}
    const cached = getCachedData(CACHE_KEYS.INITIAL_DATA);
    if (!cached) return null;
    const tgId = window.Telegram?.WebApp?.initDataUnsafe?.user?.id;
    if (tgId && Number(cached.user?.id) !== Number(tgId)) {
      try { localStorage.removeItem(CACHE_KEYS.MY_AI_JOBS); } catch {}
      return null;
    }
    return {
      ...cached,
      isAdmin: false,
      user: cached.user ? { ...cached.user, isAdmin: false } : cached.user,
    };
  });
  const [checkingSub, setCheckingSub] = useState(false);
  const [subFailedMsg, setSubFailedMsg] = useState('');
  const [activeTab, setActiveTab] = useState(NAV_HOME);
  const [showKiutView, setShowKiutView] = useState(false);
  const [showMistakesView, setShowMistakesView] = useState(false);
  const [showFlashcardsView, setShowFlashcardsView] = useState(false);
  const [showAdminView, setShowAdminView] = useState(false);
  const [showSubView, setShowSubView] = useState(false);
  const [subViewReasonLimit, setSubViewReasonLimit] = useState(false);
  const [showMyAiBatchesView, setShowMyAiBatchesView] = useState(false);
  const [adminInitialTab, setAdminInitialTab] = useState('stats');
  const [activeAiBatchId, setActiveAiBatchId] = useState(null);
  const [aiBatchFromAdmin, setAiBatchFromAdmin] = useState(false);
  const [inspectAiFlaggedMap, setInspectAiFlaggedMap] = useState(null);
  const [inspectAiTierFilter, setInspectAiTierFilter] = useState('ALL');
  const [activeQuizId, setActiveQuizId] = useState(null);
  const [activeCustomQuestions, setActiveCustomQuestions] = useState(null);
  const [activeCustomTitle, setActiveCustomTitle] = useState(null);
  const [showCreator, setShowCreator] = useState(false);
  const [editQuizId, setEditQuizId] = useState(null);
  const [inspectQuizId, setInspectQuizId] = useState(null);
  const [activeTournamentCode, setActiveTournamentCode] = useState(null);
  const [activeRoomCode, setActiveRoomCode] = useState(null);
  const [activeLiveRoomCode, setActiveLiveRoomCode] = useState(null);
  const [skipLiveAutoStart, setSkipLiveAutoStart] = useState(false);
  const [loading, setLoading] = useState(() => !getCachedData(CACHE_KEYS.INITIAL_DATA));
  const [initError, setInitError] = useState('');
  const [showWelcomeDrawer, setShowWelcomeDrawer] = useState(false);
  const [showXpDrawer, setShowXpDrawer] = useState(false);

  const getTashkentDateStr = () =>
    new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);

  useEffect(() => {
    if (loading || !initialData?.user) return;
    if (activeTournamentCode || activeRoomCode || activeLiveRoomCode || activeAiBatchId || activeQuizId) return;
    try {
      const today = getTashkentDateStr();
      const forceWelcome = new URLSearchParams(window.location.search).get('welcome') === '1';
      if (forceWelcome || localStorage.getItem('queasy_welcome_seen_date') !== today) {
        setShowWelcomeDrawer(true);
      }
    } catch {}
  }, [loading, initialData, activeTournamentCode, activeRoomCode, activeLiveRoomCode, activeAiBatchId, activeQuizId]);

  const handleCloseWelcome = () => {
    try {
      localStorage.setItem('queasy_welcome_seen_date', getTashkentDateStr());
    } catch {}
    setShowWelcomeDrawer(false);
  };

  // Quiz Mode Modal state
  const [modeModalQuizId, setModeModalQuizId] = useState(null);
  const [activeQuizMode, setActiveQuizMode] = useState('full');
  const [activeQuizRange, setActiveQuizRange] = useState(null);
  const [activeQuizRandomCount, setActiveQuizRandomCount] = useState(null);
  const [activeQuizTimeLimit, setActiveQuizTimeLimit] = useState(null);

  const sanitizeCacheData = (data) => ({
    ...data,
    isAdmin: false,
    user: data.user ? { ...data.user, isAdmin: false } : data.user,
  });

  const lastFetchedAtRef = React.useRef(0);
  const inFlightInitRef = React.useRef(false);

  const refreshData = () => {
    setInitError('');
    fetchInitialData()
      .then((data) => {
        if (data && data.success !== false && Number(data.user?.id) > 0) {
          lastFetchedAtRef.current = Date.now();
          setInitialData(data);
          setCachedData(CACHE_KEYS.INITIAL_DATA, sanitizeCacheData(data));
          if (!data.isAdmin && !data.user?.isAdmin) {
            setShowAdminView(false);
          }
        } else if (data?.error) {
          setInitError(String(data.error));
        }
      })
      .catch((err) => {
        console.error('Failed to load initial data:', err);
        setInitError(String(err?.message || t('SUB_ERR_GENERIC')));
      })
      .finally(() => {
        setLoading(false);
      });
  };


  const handleQuizSaved = (savedQuiz) => {
    if (savedQuiz && savedQuiz.id) {
      setInitialData((prev) => {
        if (!prev) return prev;
        const prevList = Array.isArray(prev.myQuizzes) ? prev.myQuizzes : [];
        if (prevList.some((q) => q.id === savedQuiz.id || q.title === savedQuiz.title)) {
          return prev;
        }
        const next = { ...prev, myQuizzes: [savedQuiz, ...prevList] };
        setCachedData(CACHE_KEYS.INITIAL_DATA, sanitizeCacheData(next));
        return next;
      });
    }
    refreshData();
  };

  useEffect(() => {
    // 1. Check deep-link start parameter (e.g. gt_12_abc123)
    try {
      const tgParam = window.Telegram?.WebApp?.initDataUnsafe?.start_param;
      const urlParams = new URLSearchParams(window.location.search);
      const startParam = tgParam || urlParams.get('startapp') || urlParams.get('tgWebAppStartParam');
      if (startParam && startParam.startsWith('gt_')) {
        setActiveTournamentCode(startParam);
      } else if (startParam && startParam.startsWith('battle_')) {
        setActiveRoomCode(startParam.replace('battle_', ''));
      } else if (startParam && startParam.startsWith('room_')) {
        setActiveRoomCode(startParam.replace('room_', ''));
      } else if (startParam && startParam.startsWith('ai_batch_')) {
        const parsedId = Number(startParam.replace('ai_batch_', ''));
        if (Number.isInteger(parsedId) && parsedId > 0) {
          setActiveAiBatchId(parsedId);
        }
      }
    } catch (e) {
      console.error('Failed to parse start param:', e);
    }


    // 2. Fetch initial app data with automatic retry on transient failures
    let active = true;
    const loadWithRetry = async (attempt = 0, lastErr = '') => {
      if (attempt === 0) {
        if (inFlightInitRef.current) return;
        inFlightInitRef.current = true;
      }
      let errText = lastErr;
      try {
        const data = await fetchInitialData();
        if (!active) {
          inFlightInitRef.current = false;
          return;
        }
        if (data && data.success !== false && Number(data.user?.id) > 0) {
          lastFetchedAtRef.current = Date.now();
          setInitError('');
          setInitialData(data);
          setCachedData(CACHE_KEYS.INITIAL_DATA, sanitizeCacheData(data));
          if (!data.isAdmin && !data.user?.isAdmin) {
            setShowAdminView(false);
          }
          setLoading(false);
          inFlightInitRef.current = false;
          return;
        }
        errText = data?.error || (Number(data?.user?.id) === 0 ? t('ERR_TG_USER_MISSING') : errText);
      } catch (err) {
        console.error('Failed to load initial data:', err);
        errText = err?.message || errText;
      }
      if (!active) {
        inFlightInitRef.current = false;
        return;
      }
      if (attempt < 2) {
        setTimeout(() => {
          if (active) loadWithRetry(attempt + 1, errText);
          else inFlightInitRef.current = false;
        }, attempt === 0 ? 1000 : 2200);
      } else {
        if (errText) setInitError(String(errText));
        setLoading(false);
        inFlightInitRef.current = false;
      }
    };
    loadWithRetry();

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchedAtRef.current > 60000) {
        loadWithRetry(0);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      active = false;
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);


  const handleStartQuiz = (quizId) => {
    setModeModalQuizId(quizId);
  };

  const handleConfirmMode = ({ quizId, mode, range, randomCount, timeLimit }) => {
    setModeModalQuizId(null);
    setActiveCustomQuestions(null);
    setActiveCustomTitle(null);
    setActiveQuizId(quizId);
    setActiveQuizMode(mode);
    setActiveQuizRange(range);
    setActiveQuizRandomCount(randomCount);
    setActiveQuizTimeLimit(timeLimit ? Number(timeLimit) : null);
  };

  const handleStartMistakes = (mistakes, title = null) => {
    setActiveQuizId(null);
    setActiveCustomQuestions(mistakes);
    setActiveCustomTitle(title);
    setActiveQuizMode('mistakes');
    setActiveQuizRange(null);
    setActiveQuizRandomCount(null);
    setActiveQuizTimeLimit(null);
  };

  const handleExitArena = (returnToLiveRoom = false) => {
    setActiveQuizId(null);
    setActiveCustomQuestions(null);
    setActiveCustomTitle(null);
    setActiveQuizMode('full');
    setActiveQuizRange(null);
    setActiveQuizRandomCount(null);
    setActiveQuizTimeLimit(null);
    setActiveLiveRoomCode(null);
    if (!returnToLiveRoom) {
      setActiveRoomCode(null);
      setSkipLiveAutoStart(false);
    } else {
      setSkipLiveAutoStart(true);
    }
    setActiveTournamentCode(null);
    refreshData();
  };

  const handleQuizCreated = (savedQuizId) => {
    setEditQuizId(null);
    refreshData();
    if (savedQuizId) {
      handleStartQuiz(savedQuizId);
    }
  };

  const handleOpenCreator = () => {
    setEditQuizId(null);
    setShowCreator(true);
  };

  const handleEditQuiz = (quizId) => {
    setEditQuizId(quizId);
    setShowCreator(true);
  };

  const handleCheckSubscription = async () => {
    if (checkingSub) return;
    setCheckingSub(true);
    setSubFailedMsg('');
    try {
      const data = await fetchInitialData();
      if (data && data.success !== false && Number(data.user?.id) > 0) {
        setInitialData(data);
        setCachedData(CACHE_KEYS.INITIAL_DATA, sanitizeCacheData(data));
        if (data?.subscriptionRequired?.missingChannels?.length > 0) {
          setSubFailedMsg(t('FORCE_SUB_WEBAPP_FAILED'));
        }
      } else {
        setSubFailedMsg(data?.error || t('SUB_ERR_GENERIC'));
      }
    } catch (err) {
      console.error('Subscription check failed:', err);
      setSubFailedMsg(err?.message || t('SUB_ERR_GENERIC'));
    } finally {
      setCheckingSub(false);
    }
  };

  const missingSubChannels = !initialData?.isAdmin
    ? initialData?.subscriptionRequired?.missingChannels || []
    : [];

  if (missingSubChannels.length > 0) {
    return (
      <div className="app-shell" style={{ padding: '16px 14px 32px' }}>
        <Header
        userStats={initialData?.user}
        subscription={initialData?.subscription}
        isAdmin={Boolean(initialData?.isAdmin || initialData?.user?.isAdmin)}
        onOpenXpDrawer={() => setShowXpDrawer(true)}
        onOpenSubscription={() => {
          setSubViewReasonLimit(false);
          setShowSubView(true);
        }}
      />
        <main style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Card style={{ width: '100%', padding: '22px 16px', display: 'flex', flexDirection: 'column', gap: '14px', textAlign: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  backgroundColor: 'rgba(99, 102, 241, 0.14)',
                  color: 'var(--accent-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon icon="solar:bell-bing-bold-duotone" width="26" height="26" />
              </div>
              <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                {t('FORCE_SUB_WEBAPP_TITLE')}
              </h2>
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {t('FORCE_SUB_WEBAPP_DESC')}
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {missingSubChannels.map((ch) => (
                <Button
                  key={ch.id || ch.channelId}
                  size="md"
                  variant="secondary"
                  icon="solar:plain-bold-duotone"
                  onClick={() => {
                    const tgWebApp = window.Telegram?.WebApp;
                    if (tgWebApp && typeof tgWebApp.openTelegramLink === 'function' && ch.inviteLink?.startsWith('https://t.me/')) {
                      tgWebApp.openTelegramLink(ch.inviteLink);
                    } else if (ch.inviteLink) {
                      window.open(ch.inviteLink, '_blank', 'noopener,noreferrer');
                    }
                  }}
                  style={{ width: '100%' }}
                >
                  {ch.title || ch.channelUsername || 'Kanal'}
                </Button>
              ))}
            </div>

            {subFailedMsg && (
              <p style={{ margin: 0, fontSize: '0.8rem', fontWeight: '700', color: 'var(--color-danger)' }}>
                {subFailedMsg}
              </p>
            )}

            <Button
              size="lg"
              variant="primary"
              icon={checkingSub ? 'line-md:loading-loop' : 'solar:check-circle-bold-duotone'}
              disabled={checkingSub}
              onClick={handleCheckSubscription}
              style={{ width: '100%' }}
            >
              {t('FORCE_SUB_WEBAPP_BTN_CHECK')}
            </Button>
          </Card>
        </main>
      </div>
    );
  }

  // If playing a quiz in arena, render arena in fullscreen (no bottom nav)
  if (activeQuizId || activeCustomQuestions) {
    return (
      <ErrorBoundary>
        <React.Suspense
          fallback={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }} className="animate-fade-in">
              <Spinner size={38} />
            </div>
          }
        >
          <ArenaView
            quizId={activeQuizId}
            customQuestions={activeCustomQuestions}
            customTitle={activeCustomTitle}
            mode={activeQuizMode}
            range={activeQuizRange}
            randomCount={activeQuizRandomCount}
            timeLimit={activeQuizTimeLimit}
            tournamentShareCode={activeTournamentCode}
            liveRoomCode={activeLiveRoomCode}
            onExit={handleExitArena}
            onSubscriptionRequired={(sub) => {
              if (sub) {
                setInitialData((prev) => (prev ? { ...prev, subscription: sub } : prev));
              }
              setActiveQuizId(null);
              setActiveCustomQuestions(null);
              setActiveTournamentCode(null);
              setActiveRoomCode(null);
              setActiveLiveRoomCode(null);
              setSubViewReasonLimit(true);
              setShowSubView(true);
            }}
          />
        </React.Suspense>
      </ErrorBoundary>
    );
  }

  const renderActiveView = () => {
    if (activeRoomCode) {
      return (
        <LiveRoomView
          roomCode={activeRoomCode}
          skipAutoStart={skipLiveAutoStart}
          onStartGame={(quizId, roomCode, modeConfig = {}) => {
            setSkipLiveAutoStart(false);
            setActiveQuizId(quizId);
            setActiveQuizMode(modeConfig?.mode || 'full');
            setActiveQuizRange(modeConfig?.range || null);
            setActiveQuizRandomCount(modeConfig?.randomCount || null);
            setActiveLiveRoomCode(roomCode || activeRoomCode);
          }}
          onBack={() => {
            setActiveRoomCode(null);
            setActiveLiveRoomCode(null);
            setSkipLiveAutoStart(false);
          }}
        />
      );
    }

    if (activeTournamentCode) {
      return (
        <TournamentView
          shareCode={activeTournamentCode}
          onStartTournament={(quizId, code, modeConfig = {}) => {
            setActiveQuizId(quizId);
            setActiveQuizMode(modeConfig?.mode || 'full');
            setActiveQuizRange(modeConfig?.range || null);
            setActiveQuizRandomCount(modeConfig?.randomCount || null);
            setActiveTournamentCode(code);
          }}
          onBack={() => {
            setActiveTournamentCode(null);
          }}
        />
      );
    }

    if (showFlashcardsView) {
      return (
        <div style={{ padding: '16px' }}>
          <FlashcardsView onBack={() => setShowFlashcardsView(false)} />
        </div>
      );
    }

    if (showKiutView) {
      return (
        <KiutView
          onBack={() => setShowKiutView(false)}
          onStartQuiz={handleStartQuiz}
          myQuizzes={initialData?.myQuizzes}
          onQuizSaved={handleQuizSaved}
        />
      );
    }

    if (showMistakesView) {
      return (
        <MistakesView
          onBack={() => setShowMistakesView(false)}
          onStartMistakesPractice={(questions, title) => {
            setShowMistakesView(false);
            handleStartMistakes(questions, title);
          }}
        />
      );
    }

    if (showSubView) {
      return (
        <SubscriptionView
          onBack={() => setShowSubView(false)}
          initialStatus={initialData?.subscription || null}
          reasonLimit={subViewReasonLimit}
          onStatusUpdated={(sub) => {
            if (sub) {
              setInitialData((prev) => {
                const next = prev ? { ...prev, subscription: sub } : prev;
                if (next) setCachedData(CACHE_KEYS.INITIAL_DATA, sanitizeCacheData(next));
                return next;
              });
            }
          }}
        />
      );
    }

    if (activeAiBatchId) {
      const isUserAdminFlag = Boolean(initialData?.isAdmin || initialData?.user?.isAdmin);
      return (
        <AiBatchView
          jobId={activeAiBatchId}
          isAdmin={isUserAdminFlag}
          onBack={() => {
            setActiveAiBatchId(null);
            if (isUserAdminFlag && aiBatchFromAdmin) {
              setAdminInitialTab('ai_batch');
              setShowAdminView(true);
            } else {
              setAiBatchFromAdmin(false);
            }
          }}
          onInspectQuiz={(qid, flaggedMap, tierFilter = 'ALL') => {
            setActiveAiBatchId(null);
            setShowMyAiBatchesView(false);
            setInspectAiFlaggedMap(isUserAdminFlag ? (flaggedMap || null) : null);
            setInspectAiTierFilter(isUserAdminFlag ? (tierFilter || 'ALL') : 'ALL');
            setInspectQuizId(qid);
          }}
          onStartQuiz={(qid) => {
            setActiveAiBatchId(null);
            handleStartQuiz(qid);
          }}
          onOpenSubscription={() => {
            setSubViewReasonLimit(true);
            setShowSubView(true);
          }}
        />
      );
    }

    if (showMyAiBatchesView && !activeAiBatchId) {
      return (
        <MyAiBatchesView
          onBack={() => setShowMyAiBatchesView(false)}
          onOpenAiBatch={(jobId) => {
            setAiBatchFromAdmin(false);
            setActiveAiBatchId(jobId);
          }}
        />
      );
    }

    if (showAdminView && (initialData?.isAdmin || initialData?.user?.isAdmin)) {
      return (
        <AdminView
          initialTab={adminInitialTab}
          activeTab={adminInitialTab}
          onTabChange={(tab) => setAdminInitialTab(tab)}
          onBack={() => {
            setShowAdminView(false);
            setAdminInitialTab('stats');
          }}
          onOpenAiBatch={(jobId) => {
            setShowAdminView(false);
            setAdminInitialTab('ai_batch');
            setAiBatchFromAdmin(true);
            setActiveAiBatchId(jobId);
          }}
          onInspectQuiz={(qid) => {
            setShowAdminView(false);
            setAdminInitialTab('users');
            setInspectQuizId(qid);
          }}
        />
      );
    }

    if (showCreator) {
      return (
        <QuizCreatorView
          quizIdToEdit={editQuizId}
          onBack={() => {
            setShowCreator(false);
            setEditQuizId(null);
          }}
          onCreated={handleQuizCreated}
        />
      );
    }

    if (inspectQuizId) {
      return (
        <QuizDetailView
          quizId={inspectQuizId}
          aiFlaggedMap={inspectAiFlaggedMap}
          initialTierFilter={inspectAiTierFilter}
          onBack={() => {
            setInspectQuizId(null);
            setInspectAiFlaggedMap(null);
            setInspectAiTierFilter('ALL');
          }}
          onStartQuiz={(qid) => {
            setInspectQuizId(null);
            setInspectAiFlaggedMap(null);
            setInspectAiTierFilter('ALL');
            handleStartQuiz(qid);
          }}
          onEditQuiz={(qid) => {
            setInspectQuizId(null);
            setInspectAiFlaggedMap(null);
            setInspectAiTierFilter('ALL');
            handleEditQuiz(qid);
          }}
        />
      );
    }

    switch (activeTab) {
      case NAV_MY_QUIZZES:
        return (
          <MyQuizzesView
            initialData={initialData}
            onStartQuiz={handleStartQuiz}
            onOpenCreator={handleOpenCreator}
            onEditQuiz={handleEditQuiz}
            onInspectQuiz={(qid) => setInspectQuizId(qid)}
            onRefreshData={refreshData}
          />
        );
      case NAV_GROUP_HOST:
        return (
          <GroupHostView
            onOpenLiveRoom={(code) => setActiveRoomCode(code)}
            onOpenCreator={() => setShowCreator(true)}
            onOpenKiut={() => setShowKiutView(true)}
            onSubscriptionRequired={(sub) => {
              if (sub) {
                setInitialData((prev) => (prev ? { ...prev, subscription: sub } : prev));
              }
              setSubViewReasonLimit(true);
              setShowSubView(true);
            }}
          />
        );

      case NAV_LEADERBOARD:

        return <LeaderboardView />;
      case NAV_PROFILE:
        return (
          <ProfileView
            initialData={initialData}
            onOpenAdmin={() => setShowAdminView(true)}
            onOpenSubscription={() => {
              setSubViewReasonLimit(false);
              setShowSubView(true);
            }}
          />
        );
      case NAV_HOME:
      default:
        if (loading && !initialData) {
          return <HomeSkeleton />;
        }
        return (
          <>
            {!initialData && initError && (
              <div style={{ margin: '12px 16px 0', padding: '12px 14px', borderRadius: '14px', backgroundColor: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--color-danger)', fontWeight: '600', wordBreak: 'break-word' }}>
                  {initError}
                </span>
                <button
                  type="button"
                  onClick={() => { setLoading(true); refreshData(); }}
                  style={{ padding: '6px 12px', borderRadius: '10px', border: 'none', backgroundColor: 'var(--accent-primary)', color: '#fff', fontSize: '0.76rem', fontWeight: '700', cursor: 'pointer', flexShrink: 0 }}
                >
                  {t('BTN_REFRESH')}
                </button>
              </div>
            )}
            <HomeView
            initialData={initialData}
            onStartQuiz={handleStartQuiz}
            onNavigateToTab={(tab) => {
              setShowKiutView(false);
              setShowMistakesView(false);
              setShowFlashcardsView(false);
              setShowAdminView(false);
              setShowCreator(false);
              setInspectQuizId(null);
              setEditQuizId(null);
              setActiveTab(tab);
            }}
            onOpenCreator={handleOpenCreator}
            onStartMistakesPractice={handleStartMistakes}
            onOpenKiut={() => setShowKiutView(true)}
            onOpenMistakes={() => setShowMistakesView(true)}
            onOpenFlashcards={() => setShowFlashcardsView(true)}
            onOpenMyAiBatches={() => setShowMyAiBatchesView(true)}
          />
          </>
        );
    }
  };

  return (
    <div className="app-shell" style={{ paddingBottom: 'calc(108px + var(--safe-bottom))' }}>
      <Header
        userStats={initialData?.user}
        subscription={initialData?.subscription}
        isAdmin={Boolean(initialData?.isAdmin || initialData?.user?.isAdmin)}
        onOpenXpDrawer={() => setShowXpDrawer(true)}
        onOpenSubscription={() => {
          setSubViewReasonLimit(false);
          setShowSubView(true);
        }}
      />
      <main style={{ flex: 1 }}>
        <ErrorBoundary>
          <React.Suspense
            fallback={
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '40vh' }} className="animate-fade-in">
                <Spinner size={38} />
              </div>
            }
          >
            {renderActiveView()}
          </React.Suspense>
        </ErrorBoundary>
      </main>
      <BottomNav
        activeTab={showKiutView || showMistakesView || showFlashcardsView || showCreator || inspectQuizId || showAdminView || showSubView || showMyAiBatchesView || activeAiBatchId ? null : activeTab}
        isAdminMode={Boolean(showAdminView && (initialData?.isAdmin || initialData?.user?.isAdmin))}
        adminTab={adminInitialTab}
        onSelectAdminTab={(tab) => {
          setAdminInitialTab(tab);
          try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch {}
        }}
        onExitAdmin={() => {
          setShowAdminView(false);
          setAdminInitialTab('stats');
          try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch {}
        }}
        onSelectTab={(tab) => {
          setShowKiutView(false);
          setShowMistakesView(false);
          setShowFlashcardsView(false);
          setShowAdminView(false);
          setShowSubView(false);
          setShowMyAiBatchesView(false);
          setAdminInitialTab('stats');
          setActiveAiBatchId(null);
          setShowCreator(false);
          setInspectQuizId(null);
          setInspectAiFlaggedMap(null);
          setInspectAiTierFilter('ALL');
          setEditQuizId(null);
          setActiveTab(tab);
          try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch {}
        }}
      />

      <QuizModeModal
        isOpen={Boolean(modeModalQuizId)}
        onClose={() => setModeModalQuizId(null)}
        quizId={modeModalQuizId}
        onConfirmMode={handleConfirmMode}
      />
      <WelcomeDrawer isOpen={showWelcomeDrawer} onClose={handleCloseWelcome} />
      <XpDrawer isOpen={showXpDrawer} onClose={() => setShowXpDrawer(false)} initialData={initialData} />
    </div>
  );
}

