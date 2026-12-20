// src/components/subscription/SubscriptionModal.jsx
import React, { useState, useEffect } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../../hooks/useTranslation.js';
import { useTelegram } from '../../hooks/useTelegram.js';
import {
  fetchSubscriptionStatus,
  createSubscriptionBill,
  checkSubscriptionBill,
  redeemSubscriptionPromo,
} from '../../services/quizService.js';

function formatUzs(amount) {
  return Number(amount || 0).toLocaleString('en-US') + ' UZS';
}

function formatExpiry(unixSec) {
  if (!unixSec) return '-';
  try {
    return new Date(Number(unixSec) * 1000).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '-';
  }
}

export function SubscriptionModal({ isOpen, onClose, initialStatus = null, reasonLimit = false, onStatusUpdated }) {
  const { t } = useTranslation();
  const { tg, haptic } = useTelegram();

  const [status, setStatus] = useState(initialStatus);
  const [selectedDays, setSelectedDays] = useState(3);
  const [creatingBill, setCreatingBill] = useState(false);
  const [pendingBill, setPendingBill] = useState(null);
  const [checkingBill, setCheckingBill] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  useEffect(() => {
    if (!isOpen) return;
    setStatus(initialStatus);
    setFeedback({ type: '', text: '' });
    fetchSubscriptionStatus()
      .then((res) => {
        if (res?.success && res.status) {
          setStatus(res.status);
          onStatusUpdated?.(res.status);
        }
      })
      .catch(() => {});
  }, [isOpen, initialStatus]);

  if (!isOpen) return null;

  const tiers = [
    {
      days: 1,
      price: 8000,
      oldPrice: null,
      titleKey: 'SUB_TIER_1_TITLE',
      descKey: 'SUB_TIER_1_DESC',
      tagKey: null,
    },
    {
      days: 3,
      price: 18000,
      oldPrice: '24,000',
      titleKey: 'SUB_TIER_3_TITLE',
      descKey: 'SUB_TIER_3_DESC',
      tagKey: 'SUB_POPULAR_TAG',
    },
    {
      days: 7,
      price: 39000,
      oldPrice: '56,000',
      titleKey: 'SUB_TIER_7_TITLE',
      descKey: 'SUB_TIER_7_DESC',
      tagKey: 'SUB_BEST_VALUE_TAG',
    },
  ];

  const activeTier = tiers.find((tr) => tr.days === selectedDays) || tiers[1];
  const activePriceFormatted = Number(activeTier.price || 0).toLocaleString('en-US');

  const handleCreateBill = async () => {
    haptic.impact('medium');
    setCreatingBill(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await createSubscriptionBill(selectedDays, window.location.href);
      if (!res?.success || !res.paymentUrl) {
        setFeedback({ type: 'error', text: res?.error || 'Bill creation failed' });
        return;
      }
      setPendingBill({
        billId: res.billId,
        paymentUrl: res.paymentUrl,
        amountUzs: res.amountUzs,
        tierDays: res.tierDays,
      });
      try {
        if (tg?.openLink) tg.openLink(res.paymentUrl);
        else window.open(res.paymentUrl, '_blank', 'noopener');
      } catch {
        window.open(res.paymentUrl, '_blank', 'noopener');
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Error' });
    } finally {
      setCreatingBill(false);
    }
  };

  const handleCheckBill = async () => {
    if (!pendingBill?.billId) return;
    haptic.selection();
    setCheckingBill(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await checkSubscriptionBill(pendingBill.billId);
      if (res?.status) {
        setStatus(res.status);
        onStatusUpdated?.(res.status);
      }
      if (res?.paid) {
        setPendingBill(null);
        setFeedback({ type: 'success', text: t('SUB_PAYMENT_SUCCESS') });
      } else {
        setFeedback({ type: 'info', text: t('SUB_PAYMENT_PENDING') });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Error' });
    } finally {
      setCheckingBill(false);
    }
  };

  const handleRedeemPromo = async (e) => {
    e.preventDefault();
    const clean = promoCode.trim();
    if (!clean) return;
    haptic.selection();
    setRedeeming(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await redeemSubscriptionPromo(clean);
      if (res?.status) {
        setStatus(res.status);
        onStatusUpdated?.(res.status);
      }
      if (res?.success) {
        setPromoCode('');
        setFeedback({ type: 'success', text: t('SUB_PROMO_SUCCESS') });
      } else {
        setFeedback({ type: 'error', text: t('SUB_PROMO_ERR') });
      }
    } catch {
      setFeedback({ type: 'error', text: t('SUB_PROMO_ERR') });
    } finally {
      setRedeeming(false);
    }
  };

  const isPro = Boolean(status?.isActive);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        padding: '12px',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '460px',
          maxHeight: '88vh',
          overflowY: 'auto',
          borderRadius: '20px',
          backgroundColor: 'var(--surface-card)',
          border: '1px solid var(--surface-border)',
          padding: '18px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          boxShadow: 'var(--shadow-lg)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon icon="solar:crown-bold-duotone" width="24" height="24" style={{ color: 'var(--color-warning)' }} />
              <h3 style={{ fontSize: '1.1rem', fontWeight: '800', margin: 0 }}>
                {reasonLimit ? t('SUB_LIMIT_REACHED_TITLE') : t('SUB_TITLE')}
              </h3>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '4px 0 0' }}>
              {reasonLimit ? t('SUB_LIMIT_REACHED_DESC') : t('SUB_SUBTITLE')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              border: '1px solid var(--surface-border)',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <Icon icon="solar:close-circle-linear" width="18" height="18" />
          </button>
        </div>

        {/* Status Banner */}
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '12px',
            backgroundColor: isPro ? 'rgba(16, 185, 129, 0.12)' : 'var(--bg-secondary)',
            border: `1px solid ${isPro ? 'rgba(16, 185, 129, 0.35)' : 'var(--surface-border)'}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            fontSize: '0.8rem',
          }}
        >
          {isPro ? (
            <>
              <div style={{ fontWeight: '700', color: 'var(--color-success)' }}>
                {t('SUB_ACTIVE_BADGE')}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
                <span>{t('SUB_EXPIRES_LABEL')}</span>
                <strong style={{ color: 'var(--text-primary)' }}>{formatExpiry(status?.expiresAt)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
                <span>{t('SUB_AI_QUOTA_LABEL')}</span>
                <strong style={{ color: 'var(--text-primary)' }}>{status?.aiQuotaRemaining ?? 0}</strong>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{t('SUB_FREE_BADGE')}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
                <span>{t('SUB_FREE_REMAINING_LABEL')}</span>
                <strong style={{ color: 'var(--text-primary)' }}>{status?.freeRemaining ?? 0}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
                <span>{t('SUB_DAILY_REMAINING_LABEL')}</span>
                <strong style={{ color: 'var(--text-primary)' }}>{status?.dailyRemaining ?? 0}</strong>
              </div>
            </>
          )}
        </div>

        {/* Features List */}
        <div
          style={{
            padding: '12px',
            borderRadius: '12px',
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--surface-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: '700', color: 'var(--text-primary)', marginBottom: '2px' }}>
            {t('SUB_FEATURES_TITLE')}
          </div>
          {[
            'SUB_FEAT_SOLO_GROUP',
            'SUB_FEAT_MISTAKES',
            'SUB_FEAT_AI',
            'SUB_FEAT_MEDIA',
            'SUB_FEAT_LIVE',
          ].map((k) => (
            <div key={k} style={{ display: 'flex', alignItems: 'flex-start', gap: '7px', fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.35 }}>
              <Icon icon="solar:check-circle-bold" width="15" height="15" style={{ color: 'var(--color-success)', flexShrink: 0, marginTop: '1px' }} />
              <span>{t(k)}</span>
            </div>
          ))}
        </div>

        {/* Tier Selector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {tiers.map((tier) => {
            const active = selectedDays === tier.days;
            return (
              <button
                key={tier.days}
                type="button"
                onClick={() => {
                  haptic.selection();
                  setSelectedDays(tier.days);
                }}
                style={{
                  textAlign: 'left',
                  padding: '12px',
                  borderRadius: '12px',
                  border: active ? '2px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-secondary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: '800', fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                      {t(tier.titleKey)}
                    </span>
                    {tier.tagKey && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: '700',
                          padding: '2px 6px',
                          borderRadius: '999px',
                          backgroundColor: 'var(--accent-primary)',
                          color: '#fff',
                        }}
                      >
                        {t(tier.tagKey)}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {t(tier.descKey)}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  {tier.oldPrice && (
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textDecoration: 'line-through' }}>
                      {tier.oldPrice}
                    </div>
                  )}
                  <div style={{ fontSize: '0.9rem', fontWeight: '800', color: 'var(--accent-primary)' }}>
                    {formatUzs(tier.price)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Payment Action */}
        {!pendingBill ? (
          <button
            type="button"
            disabled={creatingBill}
            onClick={handleCreateBill}
            style={{
              width: '100%',
              padding: '12px',
              borderRadius: '12px',
              border: 'none',
              backgroundColor: 'var(--accent-primary)',
              color: '#fff',
              fontWeight: '800',
              fontSize: '0.9rem',
              cursor: creatingBill ? 'wait' : 'pointer',
              opacity: creatingBill ? 0.7 : 1,
            }}
          >
            {creatingBill ? '...' : t('SUB_PAY_BTN', { price: activePriceFormatted })}
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <a
              href={pendingBill.paymentUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                width: '100%',
                padding: '11px',
                borderRadius: '12px',
                backgroundColor: 'var(--accent-primary)',
                color: '#fff',
                fontWeight: '700',
                fontSize: '0.88rem',
                textAlign: 'center',
                textDecoration: 'none',
                boxSizing: 'border-box',
              }}
            >
              {t('SUB_OPEN_PAYMENT')}
            </a>
            <button
              type="button"
              disabled={checkingBill}
              onClick={handleCheckBill}
              style={{
                width: '100%',
                padding: '11px',
                borderRadius: '12px',
                border: '1px solid var(--accent-primary)',
                backgroundColor: 'transparent',
                color: 'var(--accent-primary)',
                fontWeight: '700',
                fontSize: '0.88rem',
                cursor: checkingBill ? 'wait' : 'pointer',
              }}
            >
              {checkingBill ? '...' : t('SUB_CHECK_PAYMENT')}
            </button>
          </div>
        )}

        {/* Promo Code Form */}
        <form onSubmit={handleRedeemPromo} style={{ display: 'flex', gap: '8px' }}>
          <input
            type="text"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
            placeholder={t('SUB_PROMO_PLACEHOLDER')}
            style={{
              flex: 1,
              minWidth: 0,
              padding: '9px 12px',
              borderRadius: '10px',
              border: '1px solid var(--surface-border)',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              fontSize: '0.84rem',
            }}
          />
          <button
            type="submit"
            disabled={redeeming || !promoCode.trim()}
            style={{
              padding: '9px 14px',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--accent-primary)',
              fontWeight: '700',
              fontSize: '0.82rem',
              cursor: redeeming ? 'wait' : 'pointer',
              flexShrink: 0,
            }}
          >
            {t('SUB_PROMO_BTN')}
          </button>
        </form>

        {/* Feedback */}
        {feedback.text && (
          <div
            style={{
              fontSize: '0.8rem',
              fontWeight: '600',
              padding: '8px 10px',
              borderRadius: '8px',
              backgroundColor:
                feedback.type === 'success'
                  ? 'rgba(16, 185, 129, 0.14)'
                  : feedback.type === 'error'
                  ? 'rgba(239, 68, 68, 0.14)'
                  : 'var(--bg-secondary)',
              color:
                feedback.type === 'success'
                  ? 'var(--color-success)'
                  : feedback.type === 'error'
                  ? '#ef4444'
                  : 'var(--text-primary)',
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>
    </div>
  );
}

