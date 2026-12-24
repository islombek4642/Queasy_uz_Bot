// src/views/MyAiBatchesView.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { listMyAiBatches, deleteAiBatch } from '../services/aiBatchService.js';

function formatShortDate(value) {
  if (!value) return '-';
  let ms = NaN;
  if (typeof value === 'number') {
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

export function MyAiBatchesView({ onBack, onOpenAiBatch }) {
  const { t } = useTranslation();
  const { haptic, backButton } = useTelegram();

  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  useEffect(() => {
    const handleTgBack = () => {
      haptic.selection();
      onBack?.();
    };
    backButton.show(handleTgBack);
    return () => backButton.hide(handleTgBack);
  }, [backButton, haptic, onBack]);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await listMyAiBatches(30);
      if (res?.success === false) {
        setLoadError(res?.error || t('SUB_ERR_GENERIC'));
      } else {
        setJobs(Array.isArray(res?.jobs) ? res.jobs : []);
      }
    } catch (err) {
      setLoadError(err?.message || t('SUB_ERR_GENERIC'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  const handleConfirmDelete = async () => {
    const id = confirmDeleteId;
    setConfirmDeleteId(null);
    if (!id) return;
    setDeletingId(id);
    try {
      const res = await deleteAiBatch(id);
      if (res?.success === false) {
        setLoadError(res?.error || t('SUB_ERR_GENERIC'));
      } else {
        setJobs((prev) => prev.filter((j) => j.id !== id));
      }
    } catch (err) {
      setLoadError(err?.message || t('SUB_ERR_GENERIC'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }} className="animate-fade-in">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <button
            type="button"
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
          <h2 style={{ fontSize: '1.1rem', fontWeight: '800', margin: 0, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {t('AI_BATCH_TITLE')}
          </h2>
        </div>

        <button
          type="button"
          onClick={() => {
            haptic.selection();
            loadJobs();
          }}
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

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {[0, 1, 2].map((i) => (
            <Card key={i} style={{ padding: '14px', height: '74px' }} />
          ))}
        </div>
      ) : loadError && jobs.length === 0 ? (
        <Card style={{ padding: '24px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
          <div style={{ fontSize: '0.86rem', color: 'var(--color-error)' }}>{loadError}</div>
          <Button size="sm" variant="primary" onClick={loadJobs}>{t('BTN_REFRESH')}</Button>
        </Card>
      ) : jobs.length === 0 ? (
        <Card style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
          {t('AI_BATCH_LIST_EMPTY')}
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {jobs.map((job) => {
            const st = job.status;
            const statusLabel =
              st === 'ended'
                ? t('AI_BATCH_STATUS_ENDED')
                : st === 'in_progress' || st === 'finalizing'
                ? t('AI_BATCH_STATUS_RUNNING')
                : st === 'failed'
                ? t('AI_BATCH_STATUS_FAILED')
                : t('AI_BATCH_STATUS_DRAFT');
            const statusColor =
              st === 'ended'
                ? 'var(--color-success)'
                : st === 'failed'
                ? '#ef4444'
                : st === 'in_progress' || st === 'finalizing'
                ? 'var(--accent-primary)'
                : 'var(--text-primary)';
            const statusBg =
              st === 'ended'
                ? 'rgba(16, 185, 129, 0.12)'
                : st === 'failed'
                ? 'rgba(239, 68, 68, 0.12)'
                : st === 'in_progress' || st === 'finalizing'
                ? 'var(--accent-soft)'
                : 'var(--bg-secondary)';

            return (
              <Card
                key={job.id}
                interactive
                onClick={() => {
                  haptic.selection();
                  onOpenAiBatch?.(job.id);
                }}
                style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px', cursor: 'pointer' }}
              >
                <div style={{ fontWeight: '700', fontSize: '0.94rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {job.title}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  <span>{job.totalQuestions} {t('QUESTIONS_COUNT')}</span>
                  <span>{formatShortDate(job.createdAt)}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <Badge
                    size="sm"
                    style={{
                      backgroundColor: statusBg,
                      color: statusColor,
                      border: '1px solid var(--surface-border)',
                    }}
                  >
                    {statusLabel}
                  </Badge>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      disabled={deletingId === job.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        haptic.impact('light');
                        setConfirmDeleteId(job.id);
                      }}
                      aria-label={t('FLASHCARDS_DELETE_BTN')}
                      style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: '8px',
                        border: '1px solid rgba(239, 68, 68, 0.25)',
                        backgroundColor: 'rgba(239, 68, 68, 0.1)',
                        color: '#ef4444',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <Icon icon="solar:trash-bin-trash-bold-duotone" width="16" height="16" />
                    </button>
                    <Icon icon="solar:alt-arrow-right-linear" width="16" height="16" style={{ color: 'var(--text-muted)' }} />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(confirmDeleteId)}
        onClose={() => setConfirmDeleteId(null)}
        title={t('AI_BATCH_TITLE')}
        icon="solar:trash-bin-trash-bold-duotone"
        confirmText={t('FLASHCARDS_DELETE_BTN')}
        cancelText={t('FLASHCARDS_CANCEL_BTN')}
        confirmVariant="danger"
        onConfirm={handleConfirmDelete}
        maxWidth="360px"
      >
        <p style={{ margin: 0, fontSize: '0.88rem', lineHeight: 1.45, color: 'var(--text-secondary)' }}>
          {t('FLASHCARDS_DELETE_CONFIRM')}
        </p>
      </Modal>
    </div>
  );
}

