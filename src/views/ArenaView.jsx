// src/views/ArenaView.jsx
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { useQuizTimer } from '../hooks/useQuizTimer.js';
import {
  fetchQuizDetail,
  startSoloSession,
  submitSoloResult,
  fetchLiveRoomState,
  submitLiveRoomResult,
  fetchLiveQuestion,
  submitLiveAnswer,
} from '../services/quizService.js';
import { shuffleQuestionOptions, shuffleArray, extractDisplayPhotoSrc } from '../utils/quizHelpers.js';
import { TimerRing } from '../components/quiz/TimerRing.jsx';
import { ProgressBar } from '../components/quiz/ProgressBar.jsx';
import { OptionCard } from '../components/quiz/OptionCard.jsx';
import { MathText } from '../components/quiz/MathText.jsx';
import { ResultCard } from '../components/quiz/ResultCard.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { Card } from '../components/common/Card.jsx';
import { MediaImage } from '../components/common/MediaImage.jsx';
import { Spinner } from '../components/common/Spinner.jsx';

export function ArenaView({
  quizId,
  customQuestions = null,
  customTitle = null,
  mode = 'full',
  range = null,
  randomCount = null,
  timeLimit: customTimeLimit = null,
  liveRoomCode = null,
  onExit,
  onSubscriptionRequired,
}) {

  const { t } = useTranslation();
  const { haptic, backButton } = useTelegram();

  const [quiz, setQuiz] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState(null);
  const [isRevealed, setIsRevealed] = useState(false);
  const [correctCount, setCorrectCount] = useState(0);
  const [wrongCount, setWrongCount] = useState(0);
  const [isFinished, setIsFinished] = useState(false);
  const [isRetryingMistakes, setIsRetryingMistakes] = useState(false);
  const [inactivityStopped, setInactivityStopped] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);
  const [liveRoomResult, setLiveRoomResult] = useState(null);

  // Live battle synchronous state
  const [liveTotalQuestions, setLiveTotalQuestions] = useState(1);
  const [liveScoreAwarded, setLiveScoreAwarded] = useState(null);
  const [scoreToastVisible, setScoreToastVisible] = useState(false);
  const [serverCorrectId, setServerCorrectId] = useState(null);

  useEffect(() => {
    if (liveScoreAwarded === null) {
      setScoreToastVisible(false);
      return;
    }
    const showRaf = requestAnimationFrame(() => setScoreToastVisible(true));
    const hideTimer = setTimeout(() => setScoreToastVisible(false), 1500);
    const clearTimer = setTimeout(() => setLiveScoreAwarded(null), 1850);
    return () => {
      cancelAnimationFrame(showRaf);
      clearTimeout(hideTimer);
      clearTimeout(clearTimer);
    };
  }, [liveScoreAwarded]);
  const [countdown, setCountdown] = useState(liveRoomCode ? 3 : 0);

  const startTimeRef = useRef(Date.now());
  const [totalTimeSpent, setTotalTimeSpent] = useState(0);
  const correctCountRef = useRef(0);
  const wrongCountRef = useRef(0);
  const consecutiveMissesRef = useRef(0);
  const failedQuestionsRef = useRef([]);
  const resolvedMistakeIdsRef = useRef([]);
  const sessionIdRef = useRef(null);

  // Live battle 3-2-1 countdown
  useEffect(() => {
    if (!liveRoomCode || countdown <= 0) return;
    haptic.impact('light');
    const timer = setTimeout(() => {
      setCountdown((prev) => prev - 1);
      if (countdown === 1) {
        haptic.notification('success');
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [liveRoomCode, countdown, haptic]);

  // Load quiz details or use custom questions with option shuffling
  const loadQuiz = useCallback(async () => {
    correctCountRef.current = 0;
    wrongCountRef.current = 0;

    // A. Mistakes Mode
    if (customQuestions && customQuestions.length > 0) {
      setQuiz({
        id: 0,
        title: customTitle || t('MISTAKES_PRACTICE_TITLE'),
        timeLimit: 30,
        shuffleOptions: true,
      });

      const preparedMistakes = customQuestions.map((q) => {
        const shuf = shuffleQuestionOptions(q.options || [], q.correctOptionId ?? 0);
        return {
          ...q,
          options: shuf.options,
          correctOptionId: shuf.correctOptionId,
        };
      });

      setQuestions(preparedMistakes);
      setLoading(false);
      return;
    }

    // B. Live Battle Mode (Anti-Cheat: Fetch initial question from server)
    if (liveRoomCode) {
      setLoading(true);
      try {
        const stateRes = await fetchLiveRoomState(liveRoomCode);
        if (stateRes && stateRes.success) {
          const room = stateRes.room || {};
          if (room.isFinished || room.status === 'finished') {
            setIsFinished(true);
            setLoading(false);
            return;
          }

          const targetIdx = Number(room.currentQuestionIndex || 0);
          const liveRes = await fetchLiveQuestion(liveRoomCode, targetIdx);
          if (liveRes && liveRes.success && liveRes.question) {
            setQuiz({
              id: quizId || stateRes.quiz?.id || 0,
              title: customTitle || stateRes.quiz?.title || t('GROUP_BATTLE_DEFAULT_TITLE'),
              timeLimit: liveRes.timeLimit || stateRes.quiz?.timeLimit || 30,
              shuffleOptions: false,
            });
            setQuestions((prev) => {
              const updated = [...prev];
              updated[targetIdx] = liveRes.question;
              return updated;
            });
            setCurrentIndex(targetIdx);
            setLiveTotalQuestions(liveRes.totalQuestions || stateRes.quiz?.questionCount || 1);

            if (room.roundPhase === 'countdown') {
              setCountdown(Math.max(1, room.timeRemaining || 3));
            } else {
              setCountdown(0);
              if (room.roundPhase === 'answering') {
                resetTimer(Math.max(1, room.timeRemaining || liveRes.timeLimit || 30));
              } else if (room.roundPhase === 'revealing') {
                setIsRevealed(true);
                pauseTimer();
              }
            }
          }
        }
      } catch (err) {
        console.error('Failed to load initial live question:', err);
      } finally {
        setLoading(false);
      }
      return;
    }

    // C. Standard Solo Quiz Mode
    setLoading(true);
    try {
      const data = await fetchQuizDetail(quizId);
      if (data && data.quiz && data.questions?.length > 0) {
        setQuiz({
          ...data.quiz,
          timeLimit: Number(customTimeLimit) > 0 ? Number(customTimeLimit) : (data.quiz.timeLimit || 30),
        });
        let pool = [...data.questions];

        if (mode === 'range' && Array.isArray(range) && range.length === 2) {
          const start = Math.max(1, Math.min(Number(range[0]) || 1, pool.length));
          const end = Math.max(start, Math.min(Number(range[1]) || pool.length, pool.length));
          pool = pool.slice(start - 1, end);
        } else if (mode === 'random' && randomCount) {
          const count = Math.min(pool.length, Math.max(1, Number(randomCount) || 10));
          pool = shuffleArray(pool).slice(0, count);
        }

        const shouldShuffle = data.quiz.shuffleOptions !== false;
        const preparedQuestions = pool.map((q) => {
          if (shouldShuffle && Array.isArray(q.options) && q.options.length >= 2) {
            const shuf = shuffleQuestionOptions(q.options, q.correctOptionId ?? 0);
            return {
              ...q,
              options: shuf.options,
              correctOptionId: shuf.correctOptionId,
            };
          }
          return q;
        });

        setQuestions(preparedQuestions);
        if (!liveRoomCode) {
          startSoloSession({
            quizId: data.quiz?.id || quizId || 0,
            mode: Boolean(customQuestions) ? 'mistakes' : mode,
            totalQuestions: preparedQuestions.length,
          }).then((res) => {
            if (res?.error === 'SUBSCRIPTION_REQUIRED') {
              onSubscriptionRequired?.(res.subscription);
              return;
            }
            if (res?.sessionId) {
              sessionIdRef.current = res.sessionId;
            }
          }).catch(() => {});
        }
      }
    } catch (err) {
      console.error('Failed to load quiz:', err);
    } finally {
      setLoading(false);
    }
  }, [quizId, customQuestions, customTitle, mode, range, randomCount, customTimeLimit, liveRoomCode, t]);

  useEffect(() => {
    loadQuiz();
  }, [loadQuiz]);

  // Current question data
  const currentQ = questions[currentIndex];
  const timeLimit = Number(customTimeLimit) > 0 ? Number(customTimeLimit) : (quiz?.timeLimit || 30);
  const totalCount = liveRoomCode ? liveTotalQuestions : questions.length;

  // Next question step
  const handleAdvance = useCallback(async (autoStop = false) => {
    setIsRevealed(false);
    setSelectedOption(null);
    setLiveScoreAwarded(null);
    setServerCorrectId(null);

    const questionLimit = liveRoomCode ? liveTotalQuestions : questions.length;

    if (!autoStop && currentIndex + 1 < questionLimit) {
      const nextIdx = currentIndex + 1;
      if (liveRoomCode) {
        try {
          const nextQ = await fetchLiveQuestion(liveRoomCode, nextIdx);
          if (nextQ && nextQ.success && nextQ.question) {
            setQuestions((prev) => {
              const updated = [...prev];
              updated[nextIdx] = nextQ.question;
              return updated;
            });
            setCurrentIndex(nextIdx);
          } else {
            setIsFinished(true);
          }
        } catch (err) {
          console.error('Failed to fetch next live question:', err);
          setIsFinished(true);
        }
      } else {
        setCurrentIndex((prev) => prev + 1);
      }
    } else {
      // Finished
      const elapsed = Math.round((Date.now() - startTimeRef.current) / 1000);
      setTotalTimeSpent(elapsed);
      setIsFinished(true);
      try {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } catch {}

      const finalCorrect = correctCountRef.current;
      const finalWrong = wrongCountRef.current;

      if (liveRoomCode) {
        liveRedirectCancelledRef.current = false;
        submitLiveRoomResult({
          roomCode: liveRoomCode,
          score: finalCorrect,
          totalQuestions: questionLimit,
          totalTimeSeconds: elapsed,
        }).then((res) => {
          if (res && res.success) {
            setLiveRoomResult(res);
          }
        }).catch((err) => {
          console.error('Failed to submit live room result:', err);
        }).finally(() => {
          if (!liveRedirectCancelledRef.current) {
            liveRedirectCancelledRef.current = true;
            onExit(true);
          }
        });
      } else {
        submitSoloResult({
          sessionId: sessionIdRef.current,
          quizId: quizId || 0,
          isMistakesMode: Boolean(customQuestions || isRetryingMistakes),
          mode: (customQuestions || isRetryingMistakes) ? 'mistakes' : mode,
          correctCount: finalCorrect,
          wrongCount: finalWrong,
          timeSpent: elapsed,
          failedQuestions: failedQuestionsRef.current,
          resolvedMistakeIds: resolvedMistakeIdsRef.current,
        }).catch((err) => {
          console.error('Failed to submit solo result:', err);
        });
      }
    }
  }, [currentIndex, questions.length, liveTotalQuestions, liveRoomCode, quizId, customQuestions, mode]);

  // Timeout handler
  const advanceTimerRef = useRef(null);
  const liveRedirectCancelledRef = useRef(false);
  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    liveRedirectCancelledRef.current = true;
    clearAdvanceTimer();
  }, [clearAdvanceTimer]);

  const handleTimeout = useCallback(() => {
    if (isRevealed || isFinished) return;
    haptic.notification('error');
    setIsRevealed(true);
    wrongCountRef.current += 1;
    setWrongCount((prev) => prev + 1);
    consecutiveMissesRef.current += 1;

    if (!liveRoomCode && currentQ) {
      failedQuestionsRef.current.push({
        id: currentQ.id,
        mistakeId: currentQ.mistakeId,
        questionText: currentQ.questionText,
        options: currentQ.options || [],
        correctOptionId: currentQ.correctOptionId ?? 0,
        explanation: currentQ.explanation || null,
        photoFileId: currentQ.photoFileId || null,
        imageUrl: currentQ.imageUrl || null,
        originalQuizId: currentQ.originalQuizId || quizId || null,
      });
    }

    if (liveRoomCode) {
      // In Live Battle, player remains on question until server round transitions (never auto-stop after 3 misses)
      return;
    }

    clearAdvanceTimer();
    if (consecutiveMissesRef.current >= 3) {
      setInactivityStopped(true);
      advanceTimerRef.current = setTimeout(() => {
        handleAdvance(true);
      }, 1000);
      return;
    }

    advanceTimerRef.current = setTimeout(() => {
      handleAdvance(false);
    }, 1200);
  }, [isRevealed, isFinished, haptic, handleAdvance, clearAdvanceTimer, customQuestions, currentQ, quizId, liveRoomCode]);

  // Timer hook
  const { timeLeft, isRunning: isTimerRunning, reset: resetTimer, pause: pauseTimer } = useQuizTimer(timeLimit, handleTimeout);
  const isTimerRunningRef = useRef(isTimerRunning);
  isTimerRunningRef.current = isTimerRunning;

  // Reset timer on question change (solo/tournament) or right when Live Battle 3-2-1 countdown ends on Q1
  useEffect(() => {
    if (loading || isFinished || countdown > 0) return;
    if (!liveRoomCode && questions.length === 0) return;
    if (liveRoomCode && !currentQ) return;
    if (!liveRoomCode) {
      resetTimer(timeLimit);
    } else if (!isTimerRunningRef.current && !isRevealedRef.current) {
      resetTimer(timeLimit);
    }
  }, [liveRoomCode, currentIndex, loading, isFinished, timeLimit, resetTimer, countdown, questions.length, currentQ]);

  // Synchronized Live Room Game Polling
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const isRevealedRef = useRef(isRevealed);
  isRevealedRef.current = isRevealed;

  const timeLeftRef = useRef(timeLeft);
  timeLeftRef.current = timeLeft;
  const countdownRef = useRef(countdown);
  countdownRef.current = countdown;

  useEffect(() => {
    if (!liveRoomCode || isFinished) return;

    let cancelled = false;
    let timeoutId = null;

    const getNextDelay = () => {
      // Poll every 3.5s during normal answering when >4s remain; 1.5s near transitions/reveal/countdown
      if (countdownRef.current > 0 || isRevealedRef.current || timeLeftRef.current <= 4) {
        return 1500;
      }
      return 3500;
    };

    const syncLoop = async () => {
      if (cancelled) return;
      try {
        const stateRes = await fetchLiveRoomState(liveRoomCode, { light: true });
        if (cancelled) return;
        if (stateRes && stateRes.success) {
          const room = stateRes.room || {};
          if (room.isFinished || room.status === 'finished') {
            handleAdvance(true);
            return;
          }

          const serverIdx = Number(room.currentQuestionIndex);
          if (!isNaN(serverIdx) && serverIdx !== currentIndexRef.current && serverIdx < (stateRes.quiz?.questionCount || liveTotalQuestions)) {
            // Round advanced on server!
            setIsRevealed(false);
            setSelectedOption(null);
            setLiveScoreAwarded(null);
            setServerCorrectId(null);

            const nextQ = await fetchLiveQuestion(liveRoomCode, serverIdx);
            if (!cancelled && nextQ && nextQ.success && nextQ.question) {
              setQuestions((prev) => {
                const updated = [...prev];
                updated[serverIdx] = nextQ.question;
                return updated;
              });
              setCurrentIndex(serverIdx);
              currentIndexRef.current = serverIdx;
              if (room.roundPhase === 'answering') {
                resetTimer(Math.max(1, room.timeRemaining || nextQ.timeLimit || 30));
              } else if (room.roundPhase === 'revealing') {
                setIsRevealed(true);
                pauseTimer();
              }
            }
          } else if (room.roundPhase === 'answering' && !isTimerRunningRef.current && !isRevealedRef.current) {
            setCountdown(0);
            resetTimer(Math.max(1, room.timeRemaining || timeLimit));
          } else if (room.roundPhase === 'revealing' && !isRevealedRef.current) {
            setIsRevealed(true);
            pauseTimer();
          }
        }
      } catch (err) {
        console.error('Failed to sync live room state:', err);
      } finally {
        if (!cancelled) {
          timeoutId = setTimeout(syncLoop, getNextDelay());
        }
      }
    };

    timeoutId = setTimeout(syncLoop, getNextDelay());

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [liveRoomCode, isFinished, liveTotalQuestions, handleAdvance, resetTimer, pauseTimer]);

  // Option selection handler
  const handleSelectOption = (optIndex) => {
    if (isRevealed) return;

    consecutiveMissesRef.current = 0;
    if (!liveRoomCode) pauseTimer();
    setSelectedOption(optIndex);
    setIsRevealed(true);

    // Live Room synchronous submission
    if (liveRoomCode) {
      const elapsed = Math.max(0, Math.round(timeLimit - timeLeft));
      submitLiveAnswer({
        roomCode: liveRoomCode,
        questionIndex: currentIndex,
        selectedOptionId: optIndex,
        timeTaken: elapsed,
      }).then((res) => {
        if (res && res.success) {
          setServerCorrectId(res.correctOptionId);
          setLiveScoreAwarded(res.scoreAwarded);
          if (res.isCorrect) {
            haptic.notification('success');
            correctCountRef.current += 1;
            setCorrectCount((prev) => prev + 1);
          } else {
            haptic.notification('error');
            wrongCountRef.current += 1;
            setWrongCount((prev) => prev + 1);
          }
        }
      }).catch((err) => {
        console.error('Failed to submit live answer:', err);
      });

      // In Live Battle, do not advance locally! Wait for server round clock transition.
      return;
    }

    // Solo or tournament answer calculation
    const isCorrect = optIndex === currentQ?.correctOptionId;
    if (isCorrect) {
      haptic.notification('success');
      correctCountRef.current += 1;
      setCorrectCount((prev) => prev + 1);
      if (customQuestions && (currentQ?.mistakeId || currentQ?.id)) {
        resolvedMistakeIdsRef.current.push(currentQ.mistakeId || currentQ.id);
      }
    } else {
      haptic.notification('error');
      wrongCountRef.current += 1;
      setWrongCount((prev) => prev + 1);
      if (!liveRoomCode && currentQ) {
        failedQuestionsRef.current.push({
          id: currentQ.id,
          mistakeId: currentQ.mistakeId,
          questionText: currentQ.questionText,
          options: currentQ.options || [],
          correctOptionId: currentQ.correctOptionId ?? 0,
          explanation: currentQ.explanation || null,
          photoFileId: currentQ.photoFileId || null,
          imageUrl: currentQ.imageUrl || null,
          originalQuizId: currentQ.originalQuizId || quizId || null,
        });
      }
    }

    clearAdvanceTimer();
    advanceTimerRef.current = setTimeout(() => {
      handleAdvance(false);
    }, 1200);
  };

  const handleConfirmExit = () => {
    clearAdvanceTimer();
    setShowExitModal(false);
    onExit(false);
  };

  // Telegram BackButton integration
  useEffect(() => {
    const handleBack = () => {
      if (isFinished) {
        onExit(false);
      } else {
        setShowExitModal(true);
      }
    };

    backButton.show(handleBack);
    return () => {
      backButton.hide(handleBack);
    };
  }, [backButton, isFinished, onExit]);

  // Loading skeleton
  if (loading && !currentQ) {
    return (
      <div style={{ padding: '36px 16px', textAlign: 'center' }} className="animate-fade-in">
        <Icon icon="solar:hourglass-line-bold" width="36" height="36" className="animate-spin" style={{ color: 'var(--accent-primary)', margin: '0 auto 12px' }} />
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>{t('LOADING')}</p>
      </div>
    );
  }

  // Live battle 3-2-1 visual countdown
  if (countdown > 0) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '80vh',
          textAlign: 'center',
          gap: '16px',
        }}
        className="animate-fade-in"
      >
        <span style={{ fontSize: '1rem', fontWeight: '800', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '1px' }}>
          {t('BATTLE_STARTING_TITLE')}
        </span>
        <div
          style={{
            fontSize: '5.5rem',
            fontWeight: '900',
            color: 'var(--accent-primary)',
            fontFamily: 'var(--font-family-display)',
            textShadow: '0 0 35px rgba(99, 102, 241, 0.6)',
          }}
          className="animate-bounce"
        >
          {countdown}
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem' }}>
          {t('BATTLE_STARTING_SUB')}
        </p>
      </div>
    );
  }

  // Results Screen (Scorecard) — Live Room goes straight to Podium without flashing ResultCard
  if (isFinished) {
    if (liveRoomCode) {
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '70vh',
            gap: '12px',
          }}
          className="animate-fade-in"
        >
          <Spinner size={36} />
        </div>
      );
    }
    return (
      <ResultCard
        quiz={quiz}
        correctCount={correctCount}
        wrongCount={wrongCount}
        totalTimeSeconds={totalTimeSpent}
        liveRoomResult={liveRoomResult}
        liveRoomCode={liveRoomCode}
        inactivityStopped={inactivityStopped}
        quizMode={(customQuestions || isRetryingMistakes) ? 'mistakes' : mode}
        failedQuestionsCount={failedQuestionsRef.current.length}
        onRetryMistakes={() => {
          const pool = [...failedQuestionsRef.current];
          if (pool.length === 0) return;
          setIsRetryingMistakes(true);
          const shouldShuffle = quiz?.shuffleOptions !== false;
          const preparedMistakes = pool.map((q) => {
            if (shouldShuffle && Array.isArray(q.options) && q.options.length >= 2) {
              const shuf = shuffleQuestionOptions(q.options, q.correctOptionId ?? 0);
              return { ...q, options: shuf.options, correctOptionId: shuf.correctOptionId };
            }
            return q;
          });
          setQuestions(preparedMistakes);
          setCurrentIndex(0);
          setCorrectCount(0);
          setWrongCount(0);
          correctCountRef.current = 0;
          wrongCountRef.current = 0;
          consecutiveMissesRef.current = 0;
          setInactivityStopped(false);
          setLiveRoomResult(null);
          failedQuestionsRef.current = [];
          resolvedMistakeIdsRef.current = [];
          setIsFinished(false);
          setIsRevealed(false);
          setSelectedOption(null);
          setLiveScoreAwarded(null);
          setServerCorrectId(null);
          startTimeRef.current = Date.now();
          sessionIdRef.current = null;
          if (true) {
            startSoloSession({
              quizId: quiz?.id || quizId || 0,
              mode: 'mistakes',
              totalQuestions: preparedMistakes.length,
            }).then((res) => {
              if (res?.sessionId) sessionIdRef.current = res.sessionId;
            }).catch(() => {});
          }
        }}
        onRetry={() => {
          setIsRetryingMistakes(false);
          setCurrentIndex(0);
          setCorrectCount(0);
          setWrongCount(0);
          correctCountRef.current = 0;
          wrongCountRef.current = 0;
          consecutiveMissesRef.current = 0;
          setInactivityStopped(false);
          setLiveRoomResult(null);
          failedQuestionsRef.current = [];
          resolvedMistakeIdsRef.current = [];
          setIsFinished(false);
          setIsRevealed(false);
          setSelectedOption(null);
          setLiveScoreAwarded(null);
          setServerCorrectId(null);
          startTimeRef.current = Date.now();
          loadQuiz();
        }}
        onBackHome={() => {
          liveRedirectCancelledRef.current = true;
          onExit(Boolean(liveRoomCode));
        }}
      />
    );
  }

  // Empty State for 0-question tests (prevent crash and infinite timer loop)
  if (!questions || questions.length === 0) {
    return (
      <div
        style={{
          padding: '24px 16px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '80vh',
          maxWidth: '480px',
          margin: '0 auto',
          textAlign: 'center',
          gap: '20px',
        }}
        className="animate-fade-in"
      >
        <Card
          style={{
            padding: '36px 24px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '16px',
            border: '1px solid var(--surface-border)',
            borderRadius: '20px',
            width: '100%',
          }}
        >
          <div
            style={{
              width: '68px',
              height: '68px',
              borderRadius: '50%',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              color: 'var(--color-error)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon icon="solar:danger-triangle-bold" width="38" height="38" />
          </div>

          <h3 style={{ fontSize: '1.25rem', fontWeight: '800', color: 'var(--text-primary)' }}>
            {t('ERR_QUIZ_EMPTY') || "Ushbu testda savollar mavjud emas"}
          </h3>

          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: '1.5' }}>
            {quiz?.title ? `"${quiz.title}" ` : ''}
            {t('ERR_QUIZ_EMPTY_DESC') || "Ushbu test bazada mavjud, biroq uning ichida hali savollar yuklanmagan yoki 0 ta savol mavjud."}
          </p>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onExit(false)}
            style={{
              width: '100%',
              marginTop: '8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '12px 20px',
              fontWeight: '700',
              borderRadius: '12px',
              cursor: 'pointer',
            }}
          >
            <Icon icon="solar:arrow-left-bold" width="20" height="20" />
            <span>{t('BTN_BACK') || 'Orqaga qaytish'}</span>
          </button>
        </Card>
      </div>
    );
  }

  // Resolve true correct option ID
  const trueCorrectId = liveRoomCode
    ? (serverCorrectId !== null ? serverCorrectId : -1)
    : currentQ?.correctOptionId;

  return (
    <div
      style={{
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        maxWidth: '520px',
        margin: '0 auto',
        width: '100%',
        minHeight: '100vh',
      }}
      className="animate-fade-in"
    >
      {/* Top Bar: Progress, Timer, and Exit Button */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
        <button
          type="button"
          onClick={() => {
            haptic.impact('light');
            setShowExitModal(true);
          }}
          className="glass-pill"
          style={{
            width: '36px',
            height: '36px',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            color: 'var(--text-secondary)',
            cursor: 'pointer',
          }}
          title={t('BTN_EXIT')}
        >
          <Icon icon="solar:close-circle-bold" width="22" height="22" />
        </button>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: '700', color: 'var(--text-secondary)' }}>
            <span>{t('QUESTION_PROGRESS', { current: currentIndex + 1, total: totalCount })}</span>
            <span style={{ color: 'var(--color-success)' }}>{correctCount} ✓</span>
          </div>
          <ProgressBar current={currentIndex + 1} total={totalCount} />
        </div>

        <TimerRing timeLeft={timeLeft} totalTime={timeLimit} size={54} strokeWidth={4} />
      </div>

      {/* Floating Score Toast for Live Battles (no layout shift) */}
      {liveRoomCode && liveScoreAwarded !== null && (
        <div
          style={{
            position: 'fixed',
            top: '68px',
            left: '50%',
            zIndex: 300,
            pointerEvents: 'none',
            padding: '8px 16px',
            borderRadius: 'var(--radius-full)',
            background: 'var(--surface-dock)',
            backdropFilter: 'blur(20px) saturate(180%)',
            WebkitBackdropFilter: 'blur(20px) saturate(180%)',
            border: liveScoreAwarded > 0
              ? '1.5px solid var(--color-success)'
              : '1.5px solid var(--color-error)',
            boxShadow: 'var(--shadow-lg)',
            fontWeight: '800',
            fontSize: '0.88rem',
            color: liveScoreAwarded > 0 ? 'var(--color-success)' : 'var(--color-error)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            whiteSpace: 'nowrap',
            opacity: scoreToastVisible ? 1 : 0,
            transform: scoreToastVisible
              ? 'translate(-50%, 0) scale(1)'
              : 'translate(-50%, -10px) scale(0.92)',
            transition: 'opacity 0.28s ease, transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <Icon icon={liveScoreAwarded > 0 ? 'solar:cup-star-bold' : 'solar:close-circle-bold'} width="18" height="18" />
          <span>{liveScoreAwarded > 0 ? t('LIVE_SCORE_AWARDED', { score: liveScoreAwarded }) : t('LIVE_SCORE_ZERO')}</span>
        </div>
      )}

      {/* Waiting for next round notification for Live Battles */}
      {liveRoomCode && isRevealed && !isFinished && (
        <div
          className="animate-fade-in"
          style={{
            padding: '7px 14px',
            borderRadius: 'var(--radius-full)',
            backgroundColor: 'var(--accent-soft)',
            border: '1px solid var(--accent-border)',
            textAlign: 'center',
            fontSize: '0.8rem',
            fontWeight: '600',
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
          }}
        >
          <Icon icon="solar:clock-circle-bold" width="15" height="15" className="animate-spin" style={{ color: 'var(--accent-primary)' }} />
          <span>{t('LIVE_WAITING_NEXT_ROUND')}</span>
        </div>
      )}

      {/* Question Card */}
      <Card
        style={{
          padding: '24px 20px',
          minHeight: '130px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          border: '1px solid var(--surface-border)',
          maxWidth: '100%',
          overflow: 'hidden',
        }}
      >
        <h3
          style={{
            fontSize: '1.15rem',
            fontWeight: '700',
            lineHeight: '1.45',
            color: 'var(--text-primary)',
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
            maxWidth: '100%',
          }}
        >
          <MathText text={currentQ?.questionText} />
        </h3>

        {(() => {
          const photoSrc = extractDisplayPhotoSrc(currentQ);
          return photoSrc ? (
            <div style={{ marginTop: '14px', display: 'flex', justifyContent: 'center' }}>
              <MediaImage
                src={photoSrc}
                alt="Savol rasmi"
                style={{
                  maxWidth: '100%',
                  maxHeight: '320px',
                  borderRadius: '12px',
                  objectFit: 'contain',
                  boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
                  border: '1px solid var(--surface-border, rgba(255,255,255,0.08))',
                }}
              />
            </div>
          ) : null;
        })()}
      </Card>

      {/* Options List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {currentQ?.options?.map((opt, idx) => {
          const isSelected = selectedOption === idx;
          const hasKnownAnswer = !liveRoomCode || serverCorrectId !== null;
          const isCorrect = isRevealed && hasKnownAnswer && idx === trueCorrectId;
          const isWrong = isRevealed && hasKnownAnswer && isSelected && !isCorrect;

          return (
            <OptionCard
              key={idx}
              index={idx}
              text={opt}
              isSelected={isSelected}
              isCorrect={isCorrect}
              isWrong={isWrong}
              isRevealed={isRevealed}
              disabled={isRevealed}
              onClick={handleSelectOption}
            />
          );
        })}
      </div>

      {/* Explanation Banner (if revealed and explanation exists) */}
      {isRevealed && currentQ?.explanation && (
        <Card
          className="animate-fade-in"
          style={{
            padding: '12px 16px',
            backgroundColor: 'rgba(99, 102, 241, 0.1)',
            borderColor: 'rgba(99, 102, 241, 0.25)',
          }}
        >
          <div style={{ fontWeight: '700', fontSize: '0.85rem', color: 'var(--accent-primary)', marginBottom: '4px' }}>
            {t('EXPLANATION_TITLE')}
          </div>
          <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
            <MathText text={currentQ.explanation} />
          </div>
        </Card>
      )}

      {/* Exit Confirmation Modal */}
      <Modal
        isOpen={showExitModal}
        title={t('CONFIRM_EXIT_TITLE')}
        icon="solar:danger-triangle-bold"
        confirmText={t('BTN_EXIT')}
        confirmVariant="danger"
        cancelText={t('BTN_CONTINUE')}
        onConfirm={handleConfirmExit}
        onClose={() => setShowExitModal(false)}
      >
        {t('CONFIRM_EXIT_DESC')}
      </Modal>
    </div>
  );
}
