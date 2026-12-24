// src/components/common/BottomDrawer.jsx
import React, { useState, useEffect, useRef } from 'react';
import { useTelegram } from '../../hooks/useTelegram.js';

export function BottomDrawer({ isOpen, onClose, children }) {
  const { haptic, backButton } = useTelegram();
  const [rendered, setRendered] = useState(isOpen);
  const [visible, setVisible] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartYRef = useRef(0);
  const dragStartTimeRef = useRef(0);
  const closeTimerRef = useRef(null);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (isOpen) {
      closingRef.current = false;
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setRendered(true);
      setDragY(0);
      setIsDragging(false);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    } else {
      setVisible(false);
      const timer = setTimeout(() => setRendered(false), 320);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, []);

  const handleClose = React.useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    haptic.selection();
    setIsDragging(false);
    setDragY(0);
    setVisible(false);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onCloseRef.current?.();
    }, 280);
  }, [haptic]);

  useEffect(() => {
    if (!isOpen) return undefined;
    backButton.show(handleClose);
    return () => backButton.hide(handleClose);
  }, [isOpen, backButton, handleClose]);

  const handlePointerDown = (e) => {
    if (e.target.closest('button')) return;
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = Date.now();
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handlePointerMove = (e) => {
    if (!isDragging) return;
    const delta = Math.max(0, e.clientY - dragStartYRef.current);
    setDragY(delta);
  };

  const handlePointerEnd = () => {
    if (!isDragging) return;
    const elapsed = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = dragY / elapsed;
    setIsDragging(false);
    if (dragY > 70 || (dragY > 24 && velocity > 0.45)) {
      handleClose();
    } else {
      setDragY(0);
    }
  };

  if (!rendered) return null;

  return (
    <div
      onClick={handleClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        backgroundColor: visible ? 'rgba(0, 0, 0, 0.45)' : 'rgba(0, 0, 0, 0)',
        backdropFilter: visible ? 'blur(6px)' : 'blur(0px)',
        WebkitBackdropFilter: visible ? 'blur(6px)' : 'blur(0px)',
        transition: 'background-color 0.34s ease, backdrop-filter 0.34s ease',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        padding: 0,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{
          width: '100%',
          maxWidth: '580px',
          background: 'var(--surface-dock)',
          backdropFilter: 'blur(28px) saturate(180%)',
          WebkitBackdropFilter: 'blur(28px) saturate(180%)',
          borderTop: '1px solid var(--surface-border)',
          borderLeft: 'none',
          borderRight: 'none',
          borderBottom: 'none',
          borderRadius: '24px 24px 0 0',
          boxShadow: 'var(--shadow-lg), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
          padding: '12px 20px calc(22px + var(--safe-bottom))',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          touchAction: 'pan-y',
          transform: !visible ? 'translateY(105%)' : `translateY(${dragY}px)`,
          opacity: visible ? Math.max(0.4, 1 - dragY / 360) : 0.6,
          transition: isDragging
            ? 'none'
            : visible
              ? 'transform 0.44s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.28s ease'
              : 'transform 0.28s cubic-bezier(0.4, 0, 1, 1), opacity 0.22s ease',
          willChange: 'transform',
        }}
      >
        {/* Drag handle */}
        <div
          style={{
            width: '42px',
            height: '4px',
            borderRadius: '9999px',
            backgroundColor: 'var(--text-muted)',
            opacity: 0.4,
            marginBottom: '14px',
          }}
        />
        {typeof children === 'function' ? children(handleClose) : children}
      </div>
    </div>
  );
}

export default BottomDrawer;

