import React, { useState, useEffect, useRef } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from '../hooks/useTranslation.js';
import { useTelegram } from '../hooks/useTelegram.js';
import {
  fetchFlashcardDecks,
  fetchFlashcardDeck,
  parseFlashcardFile,
  parseFlashcardText,
  saveFlashcardDeck,
  updateFlashcardProgress,
  deleteFlashcardDeck,
} from '../services/quizService.js';
import { Card } from '../components/common/Card.jsx';
import { Button } from '../components/common/Button.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Modal } from '../components/common/Modal.jsx';

async function readFileAsBase64(file) {
  if (typeof file?.arrayBuffer === 'function') {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const chunkSize = 0x8000;
    let bin = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(bin);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('File read error'));
    reader.readAsDataURL(file);
  });
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function FlashcardsView({ onBack }) {
  const { t } = useTranslation();
  const { haptic, backButton } = useTelegram();

  const [mode, setMode] = useState('list'); // 'list' | 'preview' | 'study'
  const [decks, setDecks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Paste input state
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');

  // Preview state
  const [previewTitle, setPreviewTitle] = useState('');
  const [previewCards, setPreviewCards] = useState([]);
  const [previewFlip, setPreviewFlip] = useState(false);

  // Study state
  const [activeDeck, setActiveDeck] = useState(null);
  const [queue, setQueue] = useState([]);
  const [cardIdx, setCardIdx] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [swapSides, setSwapSides] = useState(false);
  const [masteredSet, setMasteredSet] = useState(new Set());
  const [reviewIds, setReviewIds] = useState([]);
  const [studyDone, setStudyDone] = useState(false);
  const [dragX, setDragX] = useState(0);

  // Delete confirmation modal
  const [deleteTargetId, setDeleteTargetId] = useState(null);

  const fileInputRef = useRef(null);
  const touchStartXRef = useRef(null);

  const loadDecks = async () => {
    setLoading(true);
    try {
      const res = await fetchFlashcardDecks();
      if (res?.success && Array.isArray(res.decks)) {
        setDecks(res.decks);
      }
    } catch (err) {
      console.error('Failed to load flashcard decks:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDecks();
  }, []);

  useEffect(() => {
    const handleBack = () => {
      if (mode === 'study' || mode === 'preview') {
        setMode('list');
        setErrorMsg('');
        loadDecks();
      } else {
        onBack?.();
      }
    };
    backButton.show(handleBack);
    return () => backButton.hide(handleBack);
  }, [mode, onBack, backButton]);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg('');
    setBusy(true);
    try {
      const base64 = await readFileAsBase64(file);
      const res = await parseFlashcardFile(file.name, base64);
      if (res?.success && Array.isArray(res.cards) && res.cards.length > 0) {
        haptic.notification('success');
        setPreviewTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 80));
        setPreviewCards(res.cards);
        setPreviewFlip(false);
        setShowPasteBox(false);
        setMode('preview');
      } else {
        haptic.notification('error');
        setErrorMsg(res?.error || t('FLASHCARDS_ERR_EMPTY'));
      }
    } catch (err) {
      haptic.notification('error');
      setErrorMsg(err?.message || t('FLASHCARDS_ERR_EMPTY'));
    } finally {
      setBusy(false);
    }
  };

  const handleParsePaste = async () => {
    if (!pasteText.trim()) return;
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await parseFlashcardText(pasteText);
      if (res?.success && Array.isArray(res.cards) && res.cards.length > 0) {
        haptic.notification('success');
        setPreviewTitle('');
        setPreviewCards(res.cards);
        setPreviewFlip(false);
        setMode('preview');
      } else {
        haptic.notification('error');
        setErrorMsg(t('FLASHCARDS_ERR_EMPTY'));
      }
    } catch (err) {
      haptic.notification('error');
      setErrorMsg(err?.message || t('FLASHCARDS_ERR_EMPTY'));
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreview = async () => {
    const finalTitle = previewTitle.trim() || `Words (${previewCards.length})`;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await saveFlashcardDeck({
        title: finalTitle,
        cards: previewCards,
        flipDefault: previewFlip,
      });
      if (res?.success && res.deck?.id) {
        haptic.notification('success');
        setPasteText('');
        setShowPasteBox(false);
        await loadDecks();
        await openDeckForStudy(res.deck.id);
      }
    } catch (err) {
      haptic.notification('error');
      setErrorMsg(err?.message || 'Error');
    } finally {
      setBusy(false);
    }
  };

  const openDeckForStudy = async (deckId) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await fetchFlashcardDeck(deckId);
      if (res?.success && res.deck) {
        const deck = res.deck;
        setActiveDeck(deck);
        setQueue(deck.cards || []);
        setCardIdx(0);
        setIsFlipped(false);
        setSwapSides(Boolean(deck.flipDefault));
        setMasteredSet(new Set(deck.masteredIds || []));
        setReviewIds([]);
        setStudyDone(false);
        setDragX(0);
        setMode('study');
      } else {
        setErrorMsg(res?.error || 'Error');
      }
    } catch (err) {
      console.error('Failed to open deck:', err);
      setErrorMsg(err?.message || 'Error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDeck = async () => {
    if (!deleteTargetId) return;
    const idToDel = deleteTargetId;
    setDeleteTargetId(null);
    try {
      await deleteFlashcardDeck(idToDel);
      haptic.notification('success');
      setDecks((prev) => prev.filter((d) => d.id !== idToDel));
    } catch {}
  };

  const advanceStudyCard = (known) => {
    if (!queue[cardIdx] || studyDone) return;
    const currentCard = queue[cardIdx];
    haptic.impact(known ? 'light' : 'medium');

    const nextMastered = new Set(masteredSet);
    let nextReview = [...reviewIds];

    if (known) {
      nextMastered.add(currentCard.id);
      nextReview = nextReview.filter((id) => id !== currentCard.id);
    } else {
      nextMastered.delete(currentCard.id);
      if (!nextReview.includes(currentCard.id)) {
        nextReview.push(currentCard.id);
      }
    }

    setMasteredSet(nextMastered);
    setReviewIds(nextReview);
    setIsFlipped(false);
    setDragX(0);

    if (activeDeck?.id) {
      const arr = Array.from(nextMastered);
      updateFlashcardProgress(activeDeck.id, arr, swapSides).catch(() => {});
      setDecks((prev) =>
        prev.map((d) => (d.id === activeDeck.id ? { ...d, masteredCount: arr.length } : d))
      );
    }

    if (cardIdx + 1 >= queue.length) {
      setStudyDone(true);
    } else {
      setCardIdx((i) => i + 1);
    }
  };

  const handleToggleSwapStudy = () => {
    haptic.selection();
    const next = !swapSides;
    setSwapSides(next);
    setIsFlipped(false);
    if (activeDeck?.id) {
      updateFlashcardProgress(activeDeck.id, Array.from(masteredSet), next).catch(() => {});
    }
  };

  const handleShuffleStudy = () => {
    haptic.impact('light');
    setQueue((prev) => shuffleArray(prev));
    setCardIdx(0);
    setIsFlipped(false);
    setStudyDone(false);
  };

  const handleReviewMissed = () => {
    if (!activeDeck) return;
    const missedCards = (activeDeck.cards || []).filter((c) => reviewIds.includes(c.id));
    if (missedCards.length === 0) return;
    haptic.impact('light');
    setQueue(missedCards);
    setCardIdx(0);
    setIsFlipped(false);
    setReviewIds([]);
    setStudyDone(false);
  };

  const handleRestartAll = () => {
    if (!activeDeck) return;
    haptic.impact('light');
    setQueue(activeDeck.cards || []);
    setCardIdx(0);
    setIsFlipped(false);
    setReviewIds([]);
    setStudyDone(false);
  };

  // --- STUDY VIEW ---
  if (mode === 'study' && activeDeck) {
    const currentCard = queue[cardIdx];
    const frontText = currentCard ? (swapSides ? currentCard.back : currentCard.front) : '';
    const backText = currentCard ? (swapSides ? currentCard.front : currentCard.back) : '';
    const progressPct = queue.length > 0 ? Math.round(((studyDone ? queue.length : cardIdx) / queue.length) * 100) : 0;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '24px' }} className="animate-fade-in">
        {/* Top bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <button
            type="button"
            className="glass-pill"
            onClick={() => {
              haptic.selection();
              setMode('list');
              loadDecks();
            }}
            style={{ padding: '7px 12px', display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--text-primary)', fontSize: '0.82rem', fontWeight: '700' }}
          >
            <Icon icon="solar:arrow-left-linear" width="16" height="16" />
            <span>{t('BTN_BACK')}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="glass-pill"
              onClick={handleToggleSwapStudy}
              title={t('FLASHCARDS_SWAP_COLS')}
              style={{ padding: '7px 11px', display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--accent-primary)', fontSize: '0.78rem', fontWeight: '700' }}
            >
              <Icon icon="solar:transfer-horizontal-bold" width="15" height="15" />
              <span>{swapSides ? '2 ↔ 1' : '1 ↔ 2'}</span>
            </button>
            <button
              type="button"
              className="glass-pill"
              onClick={handleShuffleStudy}
              title={t('FLASHCARDS_SHUFFLE')}
              style={{ padding: '7px 10px', display: 'inline-flex', alignItems: 'center', color: 'var(--text-secondary)' }}
            >
              <Icon icon="solar:shuffle-bold" width="16" height="16" />
            </button>
          </div>
        </div>

        {/* Deck title & progress bar */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '8px' }}>
            <h2 style={{ fontSize: '1rem', fontWeight: '800', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {activeDeck.title}
            </h2>
            <span style={{ fontSize: '0.8rem', fontWeight: '700', color: 'var(--accent-primary)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
              {studyDone ? queue.length : cardIdx + 1} / {queue.length}
            </span>
          </div>
          <div style={{ height: '6px', borderRadius: 'var(--radius-full)', background: 'var(--surface-border)', overflow: 'hidden' }}>
            <div style={{ width: `${progressPct}%`, height: '100%', background: 'var(--accent-primary)', borderRadius: 'var(--radius-full)', transition: 'width 0.25s ease' }} />
          </div>
        </div>

        {studyDone ? (
          <Card className="liquid-glass-card" style={{ padding: '28px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'rgba(16, 185, 129, 0.14)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon icon="solar:verified-check-bold-duotone" width="32" height="32" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--text-primary)' }}>
              {t('FLASHCARDS_DONE_TITLE')}
            </h3>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              {t('FLASHCARDS_DONE_SUB', {
                mastered: masteredSet.size,
                review: reviewIds.length,
              })}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', marginTop: '8px' }}>
              {reviewIds.length > 0 && (
                <Button variant="primary" fullWidth icon="solar:refresh-bold" onClick={handleReviewMissed}>
                  {t('FLASHCARDS_REVIEW_HARD')} ({reviewIds.length})
                </Button>
              )}
              <Button variant={reviewIds.length > 0 ? 'secondary' : 'primary'} fullWidth icon="solar:restart-bold" onClick={handleRestartAll}>
                {t('FLASHCARDS_RESTART_ALL')}
              </Button>
            </div>
          </Card>
        ) : currentCard ? (
          <>
            {/* 3D Flip Card */}
            <div
              onClick={() => {
                haptic.selection();
                setIsFlipped((f) => !f);
              }}
              onTouchStart={(e) => {
                touchStartXRef.current = e.touches[0].clientX;
              }}
              onTouchMove={(e) => {
                if (touchStartXRef.current === null) return;
                const delta = e.touches[0].clientX - touchStartXRef.current;
                setDragX(Math.max(-90, Math.min(90, delta)));
              }}
              onTouchEnd={() => {
                if (dragX > 55) advanceStudyCard(true);
                else if (dragX < -55) advanceStudyCard(false);
                else setDragX(0);
                touchStartXRef.current = null;
              }}
              style={{
                perspective: '1000px',
                cursor: 'pointer',
                minHeight: '250px',
                transform: `translateX(${dragX}px) rotate(${dragX * 0.04}deg)`,
                transition: touchStartXRef.current ? 'none' : 'transform 0.25s ease',
              }}
            >
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  minHeight: '250px',
                  transformStyle: 'preserve-3d',
                  transition: 'transform 0.48s cubic-bezier(0.22, 1, 0.36, 1)',
                  transform: isFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
                }}
              >
                {/* Front Face */}
                <Card
                  className="liquid-glass-card"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    backfaceVisibility: 'hidden',
                    WebkitBackfaceVisibility: 'hidden',
                    padding: '24px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    gap: '14px',
                  }}
                >
                  <Badge variant="primary" size="sm">
                    {swapSides ? '2' : '1'}
                  </Badge>
                  <div style={{ fontSize: frontText.length > 40 ? '1.15rem' : '1.45rem', fontWeight: '800', color: 'var(--text-primary)', lineHeight: '1.35', wordBreak: 'break-word' }}>
                    {frontText}
                  </div>
                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                    {t('FLASHCARDS_TAP_TO_FLIP')}
                  </span>
                </Card>

                {/* Back Face */}
                <Card
                  className="liquid-glass-card"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    backfaceVisibility: 'hidden',
                    WebkitBackfaceVisibility: 'hidden',
                    transform: 'rotateY(180deg)',
                    padding: '24px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    gap: '12px',
                    border: '1.5px solid var(--accent-border)',
                  }}
                >
                  <Badge variant="success" size="sm">
                    {swapSides ? '1' : '2'}
                  </Badge>
                  <div style={{ fontSize: backText.length > 40 ? '1.15rem' : '1.4rem', fontWeight: '800', color: 'var(--accent-primary)', lineHeight: '1.35', wordBreak: 'break-word' }}>
                    {backText}
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                    {frontText}
                  </div>
                </Card>
              </div>
            </div>

            {/* Study Action Buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                onClick={() => advanceStudyCard(false)}
                className="liquid-glass-card"
                style={{
                  padding: '14px 12px',
                  borderRadius: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  color: '#f59e0b',
                  fontWeight: '800',
                  fontSize: '0.92rem',
                  border: '1px solid rgba(245, 158, 11, 0.28)',
                }}
              >
                <Icon icon="solar:refresh-circle-bold-duotone" width="20" height="20" />
                <span>{t('FLASHCARDS_AGAIN')}</span>
              </button>
              <button
                type="button"
                onClick={() => advanceStudyCard(true)}
                className="liquid-glass-card"
                style={{
                  padding: '14px 12px',
                  borderRadius: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  color: '#10b981',
                  fontWeight: '800',
                  fontSize: '0.92rem',
                  border: '1px solid rgba(16, 185, 129, 0.32)',
                }}
              >
                <Icon icon="solar:check-circle-bold-duotone" width="20" height="20" />
                <span>{t('FLASHCARDS_GOT_IT')}</span>
              </button>
            </div>
          </>
        ) : null}
      </div>
    );
  }

  // --- PREVIEW VIEW ---
  if (mode === 'preview') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', paddingBottom: '24px' }} className="animate-fade-in">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <button
            type="button"
            className="glass-pill"
            onClick={() => setMode('list')}
            style={{ padding: '7px 12px', display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--text-primary)', fontSize: '0.82rem', fontWeight: '700' }}
          >
            <Icon icon="solar:arrow-left-linear" width="16" height="16" />
            <span>{t('BTN_BACK')}</span>
          </button>
          <Badge variant="primary">{t('FLASHCARDS_PREVIEW_FOUND', { count: previewCards.length })}</Badge>
        </div>

        <Card className="liquid-glass-card" style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <label style={{ fontSize: '0.78rem', fontWeight: '700', color: 'var(--text-secondary)' }}>
            {t('FLASHCARDS_DECK_NAME')}
          </label>
          <input
            type="text"
            value={previewTitle}
            onChange={(e) => setPreviewTitle(e.target.value)}
            placeholder={t('FLASHCARDS_DECK_NAME_PLACEHOLDER')}
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '12px',
              background: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--surface-border)',
              fontSize: '0.9rem',
              fontWeight: '600',
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: '600' }}>
              {t('FLASHCARDS_FRONT_LABEL')}:
            </span>
            <button
              type="button"
              className="glass-pill"
              onClick={() => {
                haptic.selection();
                setPreviewFlip((v) => !v);
              }}
              style={{ padding: '6px 12px', display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--accent-primary)', fontSize: '0.8rem', fontWeight: '700' }}
            >
              <Icon icon="solar:transfer-horizontal-bold" width="15" height="15" />
              <span>{previewFlip ? t('FLASHCARDS_COL_2_1') : t('FLASHCARDS_COL_1_2')}</span>
            </button>
          </div>
        </Card>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {previewCards.slice(0, 6).map((c) => (
            <Card key={c.id} style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '0.84rem', fontWeight: '700', color: 'var(--text-primary)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {previewFlip ? c.back : c.front}
              </span>
              <Icon icon="solar:arrow-right-linear" width="14" height="14" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              <span style={{ fontSize: '0.84rem', fontWeight: '600', color: 'var(--accent-primary)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}>
                {previewFlip ? c.front : c.back}
              </span>
            </Card>
          ))}
        </div>

        {errorMsg && (
          <p style={{ color: 'var(--color-error)', fontSize: '0.82rem', textAlign: 'center' }}>{errorMsg}</p>
        )}

        <Button variant="primary" fullWidth icon="solar:play-bold" loading={busy} onClick={handleSavePreview}>
          {t('FLASHCARDS_SAVE_START')}
        </Button>
      </div>
    );
  }

  // --- LIST VIEW ---
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', paddingBottom: '24px' }} className="animate-fade-in">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <button
          type="button"
          className="glass-pill"
          onClick={() => {
            haptic.selection();
            onBack?.();
          }}
          style={{ width: '36px', height: '36px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-primary)', flexShrink: 0 }}
        >
          <Icon icon="solar:arrow-left-linear" width="18" height="18" />
        </button>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--text-primary)' }}>
            {t('FLASHCARDS_TITLE')}
          </h2>
          <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            {t('FLASHCARDS_SUBTITLE')}
          </p>
        </div>
      </div>

      {/* Upload & Paste buttons */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.pdf,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        onChange={handleFileChange}
        style={{ display: 'none' }}
      />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <Button
          variant="primary"
          fullWidth
          icon="solar:upload-minimalistic-bold"
          loading={busy && !showPasteBox}
          onClick={() => {
            haptic.impact('light');
            fileInputRef.current?.click();
          }}
        >
          {t('FLASHCARDS_UPLOAD_BTN')}
        </Button>
        <Button
          variant="secondary"
          fullWidth
          icon="solar:clipboard-text-bold-duotone"
          onClick={() => {
            haptic.selection();
            setShowPasteBox((v) => !v);
            setErrorMsg('');
          }}
        >
          {t('FLASHCARDS_PASTE_BTN')}
        </Button>
      </div>

      {showPasteBox && (
        <Card className="liquid-glass-card" style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={t('FLASHCARDS_PASTE_PLACEHOLDER')}
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '12px',
              background: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--surface-border)',
              fontSize: '0.86rem',
              resize: 'vertical',
            }}
          />
          <Button variant="primary" fullWidth loading={busy} onClick={handleParsePaste}>
            {t('FLASHCARDS_PARSE_BTN')}
          </Button>
        </Card>
      )}

      {errorMsg && (
        <Card style={{ padding: '10px 12px', border: '1px solid rgba(239, 68, 68, 0.35)', background: 'rgba(239, 68, 68, 0.08)' }}>
          <p style={{ fontSize: '0.82rem', color: 'var(--color-error)' }}>{errorMsg}</p>
        </Card>
      )}

      {/* Decks List */}
      {loading ? (
        <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
          {t('LOADING')}
        </div>
      ) : decks.length === 0 ? (
        <Card className="liquid-glass-card" style={{ padding: '28px 18px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
          <Icon icon="solar:layers-bold-duotone" width="38" height="38" style={{ color: 'var(--accent-primary)', opacity: 0.75 }} />
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: '1.45' }}>
            {t('FLASHCARDS_EMPTY')}
          </p>
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {decks.map((d) => {
            const pct = d.totalCards > 0 ? Math.round((d.masteredCount / d.totalCards) * 100) : 0;
            return (
              <Card
                key={d.id}
                interactive
                className="liquid-glass-card"
                onClick={() => openDeckForStudy(d.id)}
                style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px', cursor: 'pointer' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.96rem', fontWeight: '800', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {d.title}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      <span>{t('FLASHCARDS_WORDS_COUNT', { count: d.totalCards })}</span>
                      <span>•</span>
                      <span style={{ color: '#10b981', fontWeight: '700' }}>
                        {t('FLASHCARDS_MASTERED', { done: d.masteredCount, total: d.totalCards })}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      haptic.selection();
                      setDeleteTargetId(d.id);
                    }}
                    style={{ padding: '6px', color: 'var(--text-muted)', flexShrink: 0 }}
                    title="Delete"
                  >
                    <Icon icon="solar:trash-bin-trash-linear" width="18" height="18" />
                  </button>
                </div>
                <div style={{ height: '5px', borderRadius: 'var(--radius-full)', background: 'var(--surface-border)', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: '#10b981', borderRadius: 'var(--radius-full)' }} />
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(deleteTargetId)}
        title={t('FLASHCARDS_TITLE')}
        icon="solar:trash-bin-trash-bold"
        confirmText={t('FLASHCARDS_DELETE_BTN')}
        confirmVariant="danger"
        cancelText={t('FLASHCARDS_CANCEL_BTN')}
        onConfirm={handleDeleteDeck}
        onClose={() => setDeleteTargetId(null)}
      >
        {t('FLASHCARDS_DELETE_CONFIRM')}
      </Modal>
    </div>
  );
}

