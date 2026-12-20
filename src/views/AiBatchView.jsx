// src/views/AiBatchView.jsx
// Admin-only AI Batch Answer Resolver view: Pre-AI Preview -> Progress/Sync -> Result & Post-AI Preview
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import {
  getAiBatch,
  startAiBatch,
  syncAiBatch,
  exportAiBatchTxt,
} from '../services/aiBatchService.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Pagination } from '../components/common/Pagination.jsx';
import { MathText } from '../components/quiz/MathText.jsx';
import { MediaImage } from '../components/common/MediaImage.jsx';
import { extractDisplayPhotoSrc } from '../utils/quizHelpers.js';

const PAGE_SIZE = 10;
const AUTO_POLL_MS = 12000;

function formatTimeOfDay(sec) {
  if (!sec) return '-';
  const d = new Date(sec < 1e12 ? sec * 1000 : sec);
  if (Number.isNaN(d.getTime())) return '-';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatDuration(startSec, endSec) {
  if (!startSec || !endSec) return null;
  const diff = Math.max(0, Math.round(endSec - startSec));
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m ${secs}s`;
  }
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export function AiBatchView({ jobId, isAdmin = false, onBack, onInspectQuiz, onStartQuiz, onOpenSubscription }) {
  const { t, lang } = useTranslation();
  const { haptic, backButton } = useTelegram();

  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [filterAnomalousOnly, setFilterAnomalousOnly] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState(null);
  const syncingRef = useRef(false);

  useEffect(() => {
    const handleTgBack = () => {
      haptic.selection();
      if (onBack) onBack();
    };
    backButton.show(handleTgBack);
    return () => backButton.hide(handleTgBack);
  }, [backButton, haptic, onBack]);

  const loadJob = useCallback(async () => {
    if (!jobId) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await getAiBatch(jobId);
      if (res?.job) {
        setJob(res.job);
      } else {
        setErrorMsg(res?.error || t('AI_BATCH_ERR_LOAD'));
      }
    } catch (err) {
      setErrorMsg(err?.message || t('AI_BATCH_ERR_LOAD'));
    } finally {
      setLoading(false);
    }
  }, [jobId, t]);

  useEffect(() => {
    loadJob();
  }, [loadJob]);

  const handleSync = useCallback(
    async (silent = false) => {
      if (!jobId) return;
      if (syncingRef.current && silent) return;
      syncingRef.current = true;
      if (!silent) {
        haptic.selection();
        setSyncing(true);
      }
      try {
        const res = await syncAiBatch(jobId, lang);
        if (res?.job) {
          setJob(res.job);
          setErrorMsg('');
        } else if (res?.success === false && !silent) {
          setErrorMsg(res.error || t('AI_BATCH_ERR_LOAD'));
        }
        setLastCheckedAt(Math.floor(Date.now() / 1000));
      } catch (err) {
        if (!silent) {
          setErrorMsg(err?.message || t('AI_BATCH_ERR_LOAD'));
        }
      } finally {
        syncingRef.current = false;
        if (!silent) setSyncing(false);
      }
    },
    [jobId, lang, haptic, t]
  );

  // Auto-poll every 12s while batch is running on Claude servers
  useEffect(() => {
    if (!job) return;
    const isRunning =
      job.status === 'in_progress' ||
      job.status === 'submitting' ||
      job.status === 'finalizing';
    if (!isRunning) return;

    const timer = setInterval(() => {
      handleSync(true);
    }, AUTO_POLL_MS);
    return () => clearInterval(timer);
  }, [job?.status, handleSync]);

  const handleStartBatch = async () => {
    if (!job || submitting) return;
    haptic.impact('medium');
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await startAiBatch(job.id);
      if (res?.job) {
        setJob(res.job);
      } else if (res?.success === false) {
        const msg = String(res?.error || '');
        if (res?.code === 'SUBSCRIPTION_REQUIRED' || msg.includes('Subscription') || msg.includes('quota')) {
          onOpenSubscription?.();
        } else {
          setErrorMsg(msg || t('AI_BATCH_ERR_LOAD'));
          await loadJob();
        }
      }
    } catch (err) {
      const msg = String(err?.message || '');
      if (err?.code === 'SUBSCRIPTION_REQUIRED' || msg.includes('Subscription') || msg.includes('quota')) {
        onOpenSubscription?.();
      } else {
        setErrorMsg(msg || t('AI_BATCH_ERR_LOAD'));
        await loadJob();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportTxt = async () => {
    if (!job || exporting) return;
    haptic.selection();
    setExporting(true);
    try {
      const res = await exportAiBatchTxt(job.id, true);
      if (res?.sent) {
        haptic.notification('success');
        const msg = t('FILE_SENT_TO_CHAT');
        if (window.Telegram?.WebApp?.showAlert) {
          window.Telegram.WebApp.showAlert(msg);
        } else {
          alert(msg);
        }
      } else if (res?.content) {
        const blob = new Blob([res.content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = res.filename || 'quiz_marked.txt';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (res?.success === false) {
        setErrorMsg(res.error || t('FILE_SEND_ERR'));
      }
    } catch (err) {
      setErrorMsg(err?.message || t('FILE_SEND_ERR'));
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '60vh',
          gap: '12px',
        }}
        className="animate-fade-in"
      >
        <Icon icon="line-md:loading-loop" width="40" height="40" style={{ color: 'var(--accent-primary)' }} />
        <span style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>{t('LOADING')}</span>
      </div>
    );
  }

  if (!job) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          padding: '4px 12px 32px',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
        }}
        className="animate-fade-in"
      >
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <Button size="sm" variant="secondary" icon="solar:alt-arrow-left-bold" onClick={onBack}>
            {t('BTN_BACK')}
          </Button>
        </div>
        <Card
          style={{
            padding: '28px 20px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              color: 'var(--color-danger)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon icon="solar:danger-triangle-bold-duotone" width="26" height="26" />
          </div>
          <p style={{ color: 'var(--text-primary)', fontWeight: '800', fontSize: '0.96rem', margin: 0 }}>
            {t('AI_BATCH_ERR_LOAD')}
          </p>
          {errorMsg && errorMsg !== t('AI_BATCH_ERR_LOAD') && (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', margin: 0 }}>
              {typeof errorMsg === 'string' ? errorMsg : String(errorMsg?.message || t('AI_BATCH_ERR_LOAD'))}
            </p>
          )}
        </Card>
      </div>
    );
  }

  const questions = Array.isArray(job.questions) ? job.questions : [];
  const meta = job.resultMeta || {};
  const dominantOptionCount = job.dominantOptionCount ?? meta.dominantOptionCount ?? null;
  const anomalousOptionItems = Array.isArray(job.anomalousOptionItems)
    ? job.anomalousOptionItems
    : Array.isArray(meta.anomalousOptionItems)
    ? meta.anomalousOptionItems
    : [];

  const anomalousIndexSet = new Set(anomalousOptionItems.map((it) => it.index));
  const indexedQuestions = questions.map((q, idx) => ({
    ...q,
    _origNum: (q.orderIndex ?? idx) + 1,
  }));
  const displayQuestions =
    filterAnomalousOnly && anomalousIndexSet.size > 0
      ? indexedQuestions.filter((q) => anomalousIndexSet.has(q._origNum))
      : indexedQuestions;

  const totalPages = Math.max(1, Math.ceil(displayQuestions.length / PAGE_SIZE));
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const currentQuestions = displayQuestions.slice(startIndex, startIndex + PAGE_SIZE);

  const isPreviewable = job.status === 'draft' || job.status === 'failed' || job.status === 'submitting';
  const isRunning = job.status === 'in_progress' || job.status === 'finalizing';
  const isEnded = job.status === 'ended';

  const progressPct =
    job.totalChunks > 0 ? Math.min(100, Math.round(((job.succeededChunks || 0) / job.totalChunks) * 100)) : 0;

  const submittedAt = meta.submittedAt || job.createdAt || null;
  const completedAt = meta.completedAt || (isEnded ? job.updatedAt : null);
  const durationLabel = formatDuration(submittedAt, completedAt);
  const titleLen = String(job.title || '').length;
  const titleFontSize = titleLen > 42 ? '0.94rem' : titleLen > 26 ? '1.02rem' : '1.12rem';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        padding: '4px 12px 32px',
        width: '100%',
        maxWidth: '100%',
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
      className="animate-fade-in"
    >
      {/* Top Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', minWidth: 0 }}>
        <Button
          size="sm"
          variant="secondary"
          icon="solar:alt-arrow-left-bold"
          onClick={() => {
            haptic.selection();
            if (onBack) onBack();
          }}
        >
          {t('BTN_BACK')}
        </Button>
        <Badge variant="primary" icon="solar:magic-stick-3-bold-duotone" size="sm">
          {t('AI_BATCH_MODEL_LABEL')}
        </Badge>
      </div>

      {/* Summary Card */}
      <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0, width: '100%', boxSizing: 'border-box' }}>
        <h2
          style={{
            fontSize: titleFontSize,
            fontWeight: '800',
            color: 'var(--text-primary)',
            margin: 0,
            lineHeight: 1.35,
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
            minWidth: 0,
          }}
        >
          {job.title}
        </h2>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
          <Badge variant="primary" icon="solar:question-circle-bold" size="sm">
            {t('AI_BATCH_QUESTIONS_COUNT', { count: job.totalQuestions || questions.length })}
          </Badge>
          {meta.mode === 'generate' && (
            <Badge variant="warning" icon="solar:magic-stick-3-bold" size="sm">
              {t('AI_BATCH_MODE_GENERATE')}
            </Badge>
          )}
          {meta.mode !== 'generate' && dominantOptionCount && (
            <Badge variant="neutral" icon="solar:list-check-bold" size="sm">
              {t('AI_BATCH_OPTIONS_DIST', { count: dominantOptionCount })}
            </Badge>
          )}
          {anomalousOptionItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                haptic.selection();
                setFilterAnomalousOnly((prev) => !prev);
                setCurrentPage(1);
              }}
              style={{
                background: 'none',
                border: filterAnomalousOnly ? '1.5px solid var(--color-warning)' : '1.5px solid transparent',
                borderRadius: 'var(--radius-full)',
                padding: 0,
                cursor: 'pointer',
                display: 'inline-flex',
              }}
            >
              <Badge variant="warning" icon="solar:danger-triangle-bold" size="sm">
                {t('AI_BATCH_OPTIONS_ANOMALY', { count: anomalousOptionItems.length })}
                {filterAnomalousOnly ? ' ✕' : ''}
              </Badge>
            </button>
          )}
        </div>

        {(errorMsg || job.errorMessage) && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid var(--color-danger)',
              color: 'var(--color-danger)',
              fontSize: '0.82rem',
              fontWeight: '600',
            }}
          >
            {typeof (errorMsg || job.errorMessage) === 'string'
              ? (errorMsg || job.errorMessage)
              : String((errorMsg || job.errorMessage)?.message || t('AI_BATCH_ERR_LOAD'))}
          </div>
        )}

        {/* Action Button for Draft / Failed */}
        {isPreviewable && (
          <Button
            size="lg"
            variant="primary"
            icon={submitting || job.status === 'submitting' ? 'line-md:loading-loop' : 'solar:rocket-bold-duotone'}
            disabled={submitting || job.status === 'submitting' || questions.length === 0}
            onClick={handleStartBatch}
            style={{ marginTop: '4px', width: '100%' }}
          >
            {submitting || job.status === 'submitting'
              ? t('AI_BATCH_BTN_SUBMITTING')
              : job.status === 'failed'
              ? t('AI_BATCH_BTN_RETRY')
              : t('AI_BATCH_BTN_START')}
          </Button>
        )}
      </Card>

      {/* Running Progress Card */}
      {isRunning && (
        <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontWeight: '800', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
              {job.status === 'finalizing' ? t('AI_BATCH_STATUS_FINALIZING') : t('AI_BATCH_STATUS_IN_PROGRESS')}
            </span>
            {job.batchId && (
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                {job.batchId.slice(0, 18)}...
              </span>
            )}
          </div>

          <div
            style={{
              height: '8px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'var(--bg-secondary)',
              overflow: 'hidden',
            }}
          >
            <div
              className={(job.succeededChunks || 0) === 0 ? 'animate-pulse' : undefined}
              style={{
                width: (job.succeededChunks || 0) > 0 ? `${progressPct}%` : '35%',
                height: '100%',
                backgroundColor: 'var(--accent-primary)',
                borderRadius: 'var(--radius-full)',
                transition: 'width 0.3s ease',
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span>
                {(job.succeededChunks || 0) > 0
                  ? t('AI_BATCH_PROGRESS_CHUNKS', { done: job.succeededChunks || 0, total: job.totalChunks || 0 })
                  : t('AI_BATCH_TOTAL_CHUNKS', { total: job.totalChunks || 0 })}
              </span>
              <strong>{job.totalChunks || 0}</strong>
            </div>
            {submittedAt && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span>{t('AI_BATCH_SUBMITTED_AT')}:</span>
                <strong>{formatTimeOfDay(submittedAt)}</strong>
              </div>
            )}
            {lastCheckedAt && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                <span>{t('AI_BATCH_LAST_CHECKED')}:</span>
                <span>{formatTimeOfDay(lastCheckedAt)}</span>
              </div>
            )}
          </div>

          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0, lineHeight: 1.45 }}>
            {t('AI_BATCH_PROGRESS_HINT')}
          </p>

          <Button
            size="md"
            variant="secondary"
            icon={syncing ? 'line-md:loading-loop' : 'solar:refresh-bold'}
            disabled={syncing}
            onClick={() => handleSync(false)}
            style={{ width: '100%' }}
          >
            {t('AI_BATCH_BTN_CHECK')}
          </Button>
        </Card>
      )}

      {/* Completed Result Card */}
      {isEnded && (
        <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon icon="solar:check-circle-bold-duotone" width="24" height="24" style={{ color: 'var(--color-success)' }} />
            <span style={{ fontWeight: '800', fontSize: '1rem', color: 'var(--text-primary)' }}>
              {t('AI_BATCH_RESULT_TITLE')}
            </span>
          </div>

          {(submittedAt || completedAt || durationLabel) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', padding: '10px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              {submittedAt && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>{t('AI_BATCH_SUBMITTED_AT')}</span>
                  <strong style={{ color: 'var(--text-primary)' }}>{formatTimeOfDay(submittedAt)}</strong>
                </div>
              )}
              {completedAt && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>{t('AI_BATCH_COMPLETED_AT')}</span>
                  <strong style={{ color: 'var(--text-primary)' }}>{formatTimeOfDay(completedAt)}</strong>
                </div>
              )}
              {durationLabel && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>{t('AI_BATCH_DURATION')}</span>
                  <strong style={{ color: 'var(--accent-primary)' }}>{durationLabel}</strong>
                </div>
              )}
            </div>
          )}

          {isAdmin && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {[
                { tier: 'TRUSTED', variant: 'success', label: t('AI_BATCH_TIER_TRUSTED'), count: meta.trusted || 0 },
                { tier: 'WARNING', variant: 'warning', label: t('AI_BATCH_TIER_WARNING'), count: meta.warning || 0 },
                { tier: 'MANUAL_REVIEW', variant: 'danger', label: t('AI_BATCH_TIER_MANUAL'), count: meta.manualReview || 0 },
              ].map((item) => {
                const clickable = Boolean(job.quizId && onInspectQuiz);
                return (
                  <button
                    key={item.tier}
                    type="button"
                    disabled={!clickable}
                    onClick={() => {
                      if (!clickable) return;
                      haptic.selection();
                      onInspectQuiz(job.quizId, meta.flaggedMap || null, item.tier);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      cursor: clickable ? 'pointer' : 'default',
                    }}
                  >
                    <Badge variant={item.variant} size="sm">
                      {item.label}: {item.count}
                    </Badge>
                  </button>
                );
              })}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
            {job.quizId && onInspectQuiz && (
              <Button
                size="lg"
                variant="primary"
                icon="solar:eye-bold-duotone"
                onClick={() => {
                  haptic.selection();
                  onInspectQuiz(job.quizId, isAdmin ? (meta.flaggedMap || null) : null);
                }}
                style={{ width: '100%' }}
              >
                {t('AI_BATCH_BTN_PREVIEW')}
              </Button>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: job.quizId && onStartQuiz ? '1fr 1fr' : '1fr', gap: '8px' }}>
              <Button
                size="md"
                variant="outline"
                icon={exporting ? 'line-md:loading-loop' : 'solar:file-text-bold-duotone'}
                disabled={exporting}
                onClick={handleExportTxt}
              >
                {t('AI_BATCH_BTN_EXPORT_TXT')}
              </Button>

              {job.quizId && onStartQuiz && (
                <Button
                  size="md"
                  variant="secondary"
                  icon="solar:play-bold"
                  onClick={() => {
                    haptic.impact('medium');
                    onStartQuiz(job.quizId);
                  }}
                >
                  {t('AI_BATCH_BTN_START_QUIZ')}
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Pre-AI Paginated Question Preview (only before submission) */}
      {isPreviewable && displayQuestions.length > 0 && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
            <h3 style={{ fontSize: '0.96rem', fontWeight: '800', margin: 0, color: 'var(--text-primary)' }}>
              {t('AI_BATCH_BTN_PREVIEW')}
            </h3>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: '600' }}>
              {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, displayQuestions.length)} / {displayQuestions.length}
            </span>
          </div>

          {totalPages > 1 && (
            <Pagination currentPage={currentPage} totalPages={totalPages} onPageChange={setCurrentPage} style={{ padding: 0 }} />
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {currentQuestions.map((q) => {
              const origNum = q._origNum;
              const isAnomalous = anomalousIndexSet.has(origNum);
              const photoSrc = extractDisplayPhotoSrc(q);
              return (
                <Card
                  key={origNum}
                  style={{
                    padding: '14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    minWidth: 0,
                    width: '100%',
                    boxSizing: 'border-box',
                    border: isAnomalous ? '1px solid var(--color-warning)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <span
                      style={{
                        fontWeight: '800',
                        color: 'var(--accent-primary)',
                        fontSize: '0.84rem',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'rgba(99, 102, 241, 0.12)',
                        flexShrink: 0,
                      }}
                    >
                      #{origNum}
                    </span>
                    <div style={{ fontWeight: '700', fontSize: '0.9rem', color: 'var(--text-primary)', lineHeight: 1.45, flex: 1, wordBreak: 'break-word' }}>
                      <MathText text={q.questionText} />
                    </div>
                    {isAnomalous && (
                      <Badge variant="warning" size="sm" style={{ flexShrink: 0 }}>
                        {q.options?.length || 0}
                      </Badge>
                    )}
                  </div>

                  {photoSrc && (
                    <div style={{ textAlign: 'center', margin: '4px 0' }}>
                      <MediaImage
                        src={photoSrc}
                        alt="Question"
                        style={{ maxWidth: '100%', maxHeight: '200px', borderRadius: '8px', objectFit: 'contain' }}
                      />
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {(q.options || []).map((opt, oIdx) => {
                      const letter = String.fromCharCode(65 + oIdx);
                      return (
                        <div
                          key={oIdx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '7px 10px',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: 'var(--bg-secondary)',
                            border: '1px solid var(--surface-border)',
                            fontSize: '0.84rem',
                            color: 'var(--text-primary)',
                            wordBreak: 'break-word',
                          }}
                        >
                          <span
                            style={{
                              width: '20px',
                              height: '20px',
                              borderRadius: 'var(--radius-full)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontWeight: '800',
                              fontSize: '0.74rem',
                              backgroundColor: 'rgba(255, 255, 255, 0.08)',
                              flexShrink: 0,
                            }}
                          >
                            {letter}
                          </span>
                          <span style={{ flex: 1 }}>
                            <MathText text={opt} />
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>

          {totalPages > 1 && (
            <Pagination currentPage={currentPage} totalPages={totalPages} onPageChange={setCurrentPage} style={{ padding: 0 }} />
          )}
        </>
      )}
    </div>
  );
}

