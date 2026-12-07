// src/App.jsx
import React, { useState, useEffect } from 'react';
import { fetchInitialData } from './services/quizService.js';
import { Header } from './components/navigation/Header.jsx';
import { BottomNav } from './components/navigation/BottomNav.jsx';
import { Icon } from '@iconify/react';
import { HomeView } from './views/HomeView.jsx';
import { ProfileView } from './views/ProfileView.jsx';
import { QuizModeModal } from './components/quiz/QuizModeModal.jsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.jsx';
import { Spinner } from './components/common/Spinner.jsx';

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

const MyQuizzesView = lazyWithRetry(() => import('./views/MyQuizzesView.jsx').then(m => ({ default: m.MyQuizzesView })));
const GroupHostView = lazyWithRetry(() => import('./views/GroupHostView.jsx').then(m => ({ default: m.GroupHostView })));
const LeaderboardView = lazyWithRetry(() => import('./views/LeaderboardView.jsx').then(m => ({ default: m.LeaderboardView })));
const ArenaView = lazyWithRetry(() => import('./views/ArenaView.jsx').then(m => ({ default: m.ArenaView })));
const KiutView = lazyWithRetry(() => import('./views/KiutView.jsx').then(m => ({ default: m.KiutView })));
const MistakesView = lazyWithRetry(() => import('./views/MistakesView.jsx').then(m => ({ default: m.MistakesView })));
const QuizCreatorView = lazyWithRetry(() => import('./views/QuizCreatorView.jsx').then(m => ({ default: m.QuizCreatorView })));
const TournamentView = lazyWithRetry(() => import('./views/TournamentView.jsx').then(m => ({ default: m.TournamentView })));
const LiveRoomView = lazyWithRetry(() => import('./views/LiveRoomView.jsx').then(m => ({ default: m.LiveRoomView })));
const QuizDetailView = lazyWithRetry(() => import('./views/QuizDetailView.jsx').then(m => ({ default: m.QuizDetailView })));
const AdminView = lazyWithRetry(() => import('./views/AdminView.jsx').then(m => ({ default: m.AdminView })));
const AiBatchView = lazyWithRetry(() => import('./views/AiBatchView.jsx').then(m => ({ default: m.AiBatchView })));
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
  const [initialData, setInitialData] = useState(() => getCachedData(CACHE_KEYS.INITIAL_DATA));
  const [activeTab, setActiveTab] = useState(NAV_HOME);
  const [showKiutView, setShowKiutView] = useState(false);
  const [showMistakesView, setShowMistakesView] = useState(false);
  const [showAdminView, setShowAdminView] = useState(false);
  const [adminInitialTab, setAdminInitialTab] = useState('stats');
  const [activeAiBatchId, setActiveAiBatchId] = useState(null);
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
  const [loading, setLoading] = useState(() => !getCachedData(CACHE_KEYS.INITIAL_DATA));

  // Quiz Mode Modal state
  const [modeModalQuizId, setModeModalQuizId] = useState(null);
  const [activeQuizMode, setActiveQuizMode] = useState('full');
  const [activeQuizRange, setActiveQuizRange] = useState(null);
  const [activeQuizRandomCount, setActiveQuizRandomCount] = useState(null);
  const [activeQuizTimeLimit, setActiveQuizTimeLimit] = useState(null);

  const refreshData = () => {
    fetchInitialData()
      .then((data) => {
        if (data && data.user) {
          setInitialData(data);
          setCachedData(CACHE_KEYS.INITIAL_DATA, data);
        }
      })
      .catch((err) => {
        console.error('Failed to load initial data:', err);
      });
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


    // 2. Fetch initial app data
    fetchInitialData()
      .then((data) => {
        if (data) {
          setInitialData(data);
          if (data.user) {
            setCachedData(CACHE_KEYS.INITIAL_DATA, data);
          }
        }
      })
      .catch((err) => {
        console.error('Failed to load initial data:', err);
      })
      .finally(() => {
        setLoading(false);
      });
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

  const handleExitArena = () => {
    setActiveQuizId(null);
    setActiveCustomQuestions(null);
    setActiveCustomTitle(null);
    setActiveQuizMode('full');
    setActiveQuizRange(null);
    setActiveQuizRandomCount(null);
    setActiveQuizTimeLimit(null);
    setActiveLiveRoomCode(null);
    setActiveRoomCode(null);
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
          onStartGame={(quizId, roomCode, modeConfig = {}) => {
            setActiveQuizId(quizId);
            setActiveQuizMode(modeConfig?.mode || 'full');
            setActiveQuizRange(modeConfig?.range || null);
            setActiveQuizRandomCount(modeConfig?.randomCount || null);
            setActiveLiveRoomCode(roomCode || activeRoomCode);
          }}
          onBack={() => {
            setActiveRoomCode(null);
            setActiveLiveRoomCode(null);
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

    if (showKiutView) {
      return (
        <KiutView
          onBack={() => setShowKiutView(false)}
          onStartQuiz={handleStartQuiz}
          myQuizzes={initialData?.myQuizzes}
          onQuizSaved={refreshData}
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

    if (activeAiBatchId && (initialData?.isAdmin || initialData?.user?.isAdmin)) {
      return (
        <AiBatchView
          jobId={activeAiBatchId}
          onBack={() => {
            setActiveAiBatchId(null);
            setAdminInitialTab('ai_batch');
            setShowAdminView(true);
          }}
          onInspectQuiz={(qid, flaggedMap, tierFilter = 'ALL') => {
            setActiveAiBatchId(null);
            setInspectAiFlaggedMap(flaggedMap || null);
            setInspectAiTierFilter(tierFilter || 'ALL');
            setInspectQuizId(qid);
          }}
          onStartQuiz={(qid) => {
            setActiveAiBatchId(null);
            handleStartQuiz(qid);
          }}
        />
      );
    }

    if (showAdminView && (initialData?.isAdmin || initialData?.user?.isAdmin)) {
      return (
        <AdminView
          initialTab={adminInitialTab}
          onBack={() => {
            setShowAdminView(false);
            setAdminInitialTab('stats');
          }}
          onOpenAiBatch={(jobId) => {
            setShowAdminView(false);
            setAdminInitialTab('ai_batch');
            setActiveAiBatchId(jobId);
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
          />
        );

      case NAV_LEADERBOARD:

        return <LeaderboardView />;
      case NAV_PROFILE:
        return <ProfileView initialData={initialData} onOpenAdmin={() => setShowAdminView(true)} />;
      case NAV_HOME:
      default:
        return (
          <HomeView
            initialData={initialData}
            onStartQuiz={handleStartQuiz}
            onNavigateToTab={(tab) => {
              setShowKiutView(false);
              setShowMistakesView(false);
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
          />
        );
    }
  };

  return (
    <div className="app-shell" style={{ paddingBottom: '96px' }}>
      <Header userStats={initialData?.user} />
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
        activeTab={showKiutView || showMistakesView || showCreator || inspectQuizId || showAdminView || activeAiBatchId ? null : activeTab}
        onSelectTab={(tab) => {
          setShowKiutView(false);
          setShowMistakesView(false);
          setShowAdminView(false);
          setAdminInitialTab('stats');
          setActiveAiBatchId(null);
          setShowCreator(false);
          setInspectQuizId(null);
          setInspectAiFlaggedMap(null);
          setInspectAiTierFilter('ALL');
          setEditQuizId(null);
          setActiveTab(tab);
        }}
      />

      <QuizModeModal
        isOpen={Boolean(modeModalQuizId)}
        onClose={() => setModeModalQuizId(null)}
        quizId={modeModalQuizId}
        onConfirmMode={handleConfirmMode}
      />
    </div>
  );
}

