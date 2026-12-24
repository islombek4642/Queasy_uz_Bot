// src/views/SubscriptionView.jsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import { Card } from '../components/common/Card.jsx';
import { Badge } from '../components/common/Badge.jsx';
import {
  fetchSubscriptionStatus,
  createSubscriptionBill,
  checkSubscriptionBill,
  redeemSubscriptionPromo,
} from '../services/quizService.js';
import { formatTashkentDateTime, formatRemainingTime } from '../utils/subTimeFormat.js';

export function SubscriptionView({ onBack, initialStatus = null, reasonLimit = false, onStatusUpdated }) {
  const { t, lang } = useTranslation();
  const { tg, haptic, backButton } = useTelegram();

  const [status, setStatus] = useState(initialStatus);
  const [serverTiers, setServerTiers] = useState(null);
  const [selectedDays, setSelectedDays] = useState(3);
  const [creatingBill, setCreatingBill] = useState(false);
  const [pendingBill, setPendingBill] = useState(null);
  const [checkingBill, setCheckingBill] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });
  const autoCheckingRef = useRef(false);

  useEffect(() => {
    const handleTgBack = () => {
      haptic.selection();
      onBack?.();
    };
    backButton.show(handleTgBack);
    return () => {
      backButton.hide(handleTgBack);
    };
  }, [backButton, haptic, onBack]);

  useEffect(() => {
    setStatus(initialStatus);
    setFeedback({ type: '', text: '' });
    fetchSubscriptionStatus()
      .then((res) => {
        if (res?.success && res.status) {
          setStatus(res.status);
          if (res.tiers) setServerTiers(res.tiers);
          onStatusUpdated?.(res.status);
        }
      })
      .catch(() => {});
  }, [initialStatus]);

  const formatPrice = (amount) => `${Number(amount || 0).toLocaleString('en-US')} ${t('SUB_CURRENCY')}`;

  const tiers = [
    {
      days: 1,
      price: Number(serverTiers?.[1]?.priceUzs ?? 8000),
      oldPrice: null,
      titleKey: 'SUB_TIER_1_TITLE',
      descKey: 'SUB_TIER_1_DESC',
      tagKey: null,
    },
    {
      days: 3,
      price: Number(serverTiers?.[3]?.priceUzs ?? 18000),
      oldPrice: '24,000',
      titleKey: 'SUB_TIER_3_TITLE',
      descKey: 'SUB_TIER_3_DESC',
      tagKey: 'SUB_POPULAR_TAG',
    },
    {
      days: 7,
      price: Number(serverTiers?.[7]?.priceUzs ?? 39000),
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
      const res = await createSubscriptionBill(selectedDays);
      if (!res?.success || !res.paymentUrl) {
        setFeedback({ type: 'error', text: res?.error || t('SUB_BILL_ERR') });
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
      setFeedback({ type: 'error', text: err?.message || t('SUB_ERR_GENERIC') });
    } finally {
      setCreatingBill(false);
    }
  };

  const checkBillNow = useCallback(
    async ({ silent = false } = {}) => {
      const billId = pendingBill?.billId;
      if (!billId || autoCheckingRef.current) return;
      autoCheckingRef.current = true;
      if (!silent) {
        haptic.selection();
        setCheckingBill(true);
        setFeedback({ type: '', text: '' });
      }
      try {
        const res = await checkSubscriptionBill(billId);
        if (res?.status) {
          setStatus(res.status);
          onStatusUpdated?.(res.status);
        }
        if (res?.paid) {
          setPendingBill(null);
          haptic.notification('success');
          setFeedback({ type: 'success', text: t('SUB_PAYMENT_SUCCESS') });
        } else if (!silent) {
          setFeedback({ type: 'info', text: t('SUB_PAYMENT_PENDING') });
        }
      } catch (err) {
        if (!silent) {
          setFeedback({ type: 'error', text: err?.message || t('SUB_ERR_GENERIC') });
        }
      } finally {
        autoCheckingRef.current = false;
        if (!silent) setCheckingBill(false);
      }
    },
    [pendingBill?.billId, haptic, onStatusUpdated, t]
  );

  const handleCheckBill = () => checkBillNow({ silent: false });

  useEffect(() => {
    if (!pendingBill?.billId) return undefined;
    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkBillNow({ silent: true });
      }
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkBillNow({ silent: true });
      }
    }, 5000);
    window.addEventListener('focus', onVisibleOrFocus);
    document.addEventListener('visibilitychange', onVisibleOrFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
    };
  }, [pendingBill?.billId, checkBillNow]);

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
        setPendingBill(null);
        setFeedback({ type: 'success', text: t('SUB_PROMO_SUCCESS') });
      } else {
        setFeedback({ type: 'error', text: res?.error || t('SUB_PROMO_ERR') });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || t('SUB_PROMO_ERR') });
    } finally {
      setRedeeming(false);
    }
  };

  const isPro = Boolean(status?.isActive);

  return (
    <div
      style={{
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        width: '100%',
        boxSizing: 'border-box',
      }}
      className="animate-fade-in"
    >
      {/* Page Header */}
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
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Icon icon="solar:crown-bold-duotone" width="22" height="22" style={{ color: 'var(--color-warning)', flexShrink: 0 }} />
            <h2 style={{ fontSize: '1.12rem', fontWeight: '800', margin: 0, lineHeight: 1.25, wordBreak: 'break-word' }}>
              {reasonLimit ? t('SUB_LIMIT_REACHED_TITLE') : t('SUB_TITLE')}
            </h2>
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '3px 0 0', lineHeight: 1.35, wordBreak: 'break-word' }}>
            {reasonLimit ? t('SUB_LIMIT_REACHED_DESC') : t('SUB_SUBTITLE')}
          </p>
        </div>
      </div>

      {/* Status Summary Card */}
      <Card
        style={{
          padding: '14px',
          backgroundColor: isPro ? 'rgba(16, 185, 129, 0.1)' : 'var(--surface-card)',
          border: `1px solid ${isPro ? 'rgba(16, 185, 129, 0.35)' : 'var(--surface-border)'}`,
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: '800', fontSize: '0.9rem', color: isPro ? 'var(--color-success)' : 'var(--text-primary)' }}>
            {isPro ? t('SUB_ACTIVE_BADGE') : t('SUB_FREE_BADGE')}
          </span>
          <Badge variant={isPro ? 'success' : 'warning'} size="sm">
            {isPro ? 'PRO' : 'FREE'}
          </Badge>
        </div>

        {isPro ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem' }}>
            {Boolean(status?.startedAt) && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--text-muted)' }}>{t('SUB_STARTED_LABEL')}</span>
                <strong style={{ color: 'var(--text-primary)' }}>{formatTashkentDateTime(status?.startedAt)}</strong>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--text-muted)' }}>{t('SUB_EXPIRES_LABEL')}</span>
              <strong style={{ color: 'var(--text-primary)' }}>{formatTashkentDateTime(status?.expiresAt)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--text-muted)' }}>{t('SUB_REMAINING_LABEL')}</span>
              <strong style={{ color: 'var(--color-success)' }}>{formatRemainingTime(status?.expiresAt, lang)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--text-muted)' }}>{t('SUB_AI_QUOTA_LABEL')}</span>
              <strong style={{ color: 'var(--text-primary)' }}>{status?.aiQuotaRemaining ?? 0}</strong>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
            <div style={{ padding: '10px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', lineHeight: 1.3 }}>{t('SUB_FREE_REMAINING_LABEL')}</div>
              <div style={{ fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-primary)', marginTop: '2px' }}>
                {status?.freeRemaining ?? 0}
              </div>
            </div>
            <div style={{ padding: '10px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--surface-border)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', lineHeight: 1.3 }}>{t('SUB_DAILY_REMAINING_LABEL')}</div>
              <div style={{ fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-primary)', marginTop: '2px' }}>
                {status?.dailyRemaining ?? 0}
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Full Features List */}
      <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ fontSize: '0.84rem', fontWeight: '800', color: 'var(--text-primary)', lineHeight: 1.3 }}>
          {t('SUB_FEATURES_TITLE')}
        </div>
        {[
          'SUB_FEAT_SOLO_GROUP',
          'SUB_FEAT_MISTAKES',
          'SUB_FEAT_AI',
          'SUB_FEAT_MEDIA',
          'SUB_FEAT_LIVE',
        ].map((k) => (
          <div
            key={k}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              lineHeight: 1.4,
            }}
          >
            <Icon icon="solar:check-circle-bold" width="16" height="16" style={{ color: 'var(--color-success)', flexShrink: 0, marginTop: '2px' }} />
            <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{t(k)}</span>
          </div>
        ))}
      </Card>

      {/* Tier Plans & Payment (only shown when user does NOT already have active Pro) */}
      {!isPro && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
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
                width: '100%',
                boxSizing: 'border-box',
                textAlign: 'left',
                padding: '13px 14px',
                borderRadius: 'var(--radius-md)',
                border: active ? '2px solid var(--accent-primary)' : '1px solid var(--surface-border)',
                backgroundColor: active ? 'var(--accent-soft)' : 'var(--surface-card)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: '800', fontSize: '0.96rem', color: 'var(--text-primary)' }}>
                    {t(tier.titleKey)}
                  </span>
                  {tier.tagKey && (
                    <span
                      style={{
                        fontSize: '0.66rem',
                        fontWeight: '700',
                        padding: '2px 7px',
                        borderRadius: '999px',
                        backgroundColor: 'var(--accent-primary)',
                        color: '#fff',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {t(tier.tagKey)}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '3px', lineHeight: 1.35, wordBreak: 'break-word' }}>
                  {t(tier.descKey)}
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                {tier.oldPrice && (
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', textDecoration: 'line-through' }}>
                    {tier.oldPrice}
                  </div>
                )}
                <div style={{ fontSize: '0.95rem', fontWeight: '800', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>
                  {formatPrice(tier.price)}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* TezCheck Payment Action */}
      {!pendingBill ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <button
            type="button"
            disabled={creatingBill}
            onClick={handleCreateBill}
            style={{
              width: '100%',
              padding: '13px',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              backgroundColor: 'var(--accent-primary)',
              color: '#fff',
              fontWeight: '800',
              fontSize: '0.92rem',
              cursor: creatingBill ? 'wait' : 'pointer',
              opacity: creatingBill ? 0.7 : 1,
            }}
          >
            {creatingBill ? '...' : t('SUB_PAY_BTN', { price: activePriceFormatted })}
          </button>
          <div style={{ textAlign: 'center', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
            {t('SUB_FREE_DAILY_RESET_HINT')}
          </div>
          {reasonLimit && onBack && (
            <button
              type="button"
              onClick={() => {
                haptic.selection();
                onBack();
              }}
              style={{
                width: '100%',
                padding: '10px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--surface-border)',
                backgroundColor: 'transparent',
                color: 'var(--text-secondary)',
                fontWeight: '700',
                fontSize: '0.84rem',
                cursor: 'pointer',
              }}
            >
              {t('SUB_ESCAPE_HATCH')}
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <a
            href={pendingBill.paymentUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              width: '100%',
              padding: '12px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--accent-primary)',
              color: '#fff',
              fontWeight: '700',
              fontSize: '0.9rem',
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
              padding: '12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--accent-primary)',
              backgroundColor: 'transparent',
              color: 'var(--accent-primary)',
              fontWeight: '700',
              fontSize: '0.9rem',
              cursor: checkingBill ? 'wait' : 'pointer',
            }}
          >
            {checkingBill ? '...' : t('SUB_CHECK_PAYMENT')}
          </button>
        </div>
      )}
        </>
      )}

      {/* Promo Code Card */}
      <Card style={{ padding: '12px' }}>
        <form onSubmit={handleRedeemPromo} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            type="text"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
            placeholder={t('SUB_PROMO_PLACEHOLDER')}
            style={{
              flex: '1 1 160px',
              minWidth: 0,
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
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
              padding: '10px 16px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--surface-border)',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--accent-primary)',
              fontWeight: '700',
              fontSize: '0.84rem',
              cursor: redeeming ? 'wait' : 'pointer',
              flexShrink: 0,
            }}
          >
            {t('SUB_PROMO_BTN')}
          </button>
        </form>
      </Card>

      {/* Feedback Banner */}
      {feedback.text && (
        <div
          style={{
            fontSize: '0.82rem',
            fontWeight: '600',
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            lineHeight: 1.35,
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
          {typeof feedback.text === 'string' ? feedback.text : String(feedback.text?.message || t('SUB_ERR_GENERIC'))}
        </div>
      )}
    </div>
  );
}

