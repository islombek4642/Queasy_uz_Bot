// src/components/common/HomeSkeleton.jsx
import React from 'react';
import { Card } from './Card.jsx';

export function HomeSkeleton() {
  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '20px' }} className="animate-fade-in">
      {/* 1. Activity & Level Card Skeleton */}
      <Card style={{ padding: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <div className="skeleton-box" style={{ width: '130px', height: '16px', borderRadius: 'var(--radius-full)' }} />
          <div className="skeleton-box" style={{ width: '96px', height: '22px', borderRadius: 'var(--radius-full)' }} />
        </div>

        {/* 7 bar placeholders */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '6px', alignItems: 'end', marginBottom: '14px' }}>
          {[18, 28, 12, 38, 22, 14, 26].map((h, idx) => (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
              <div className="skeleton-box" style={{ width: '24px', height: `${h}px`, borderRadius: 'var(--radius-full)' }} />
              <div className="skeleton-box" style={{ width: '18px', height: '8px', borderRadius: 'var(--radius-full)' }} />
            </div>
          ))}
        </div>

        {/* Level XP box */}
        <div style={{ background: 'var(--dock-active-bg)', borderRadius: 'var(--radius-md)', padding: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
            <div className="skeleton-box" style={{ width: '120px', height: '12px', borderRadius: 'var(--radius-full)' }} />
            <div className="skeleton-box" style={{ width: '90px', height: '12px', borderRadius: 'var(--radius-full)' }} />
          </div>
          <div className="skeleton-box" style={{ width: '100%', height: '6px', borderRadius: 'var(--radius-full)' }} />
        </div>
      </Card>

      {/* 2. Bento 2-Col Skeleton */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
        {[0, 1].map((i) => (
          <Card key={i} style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div className="skeleton-box" style={{ width: '38px', height: '38px', borderRadius: 'var(--radius-full)' }} />
            <div className="skeleton-box" style={{ width: '80%', height: '14px', borderRadius: 'var(--radius-full)' }} />
          </Card>
        ))}
      </div>

      {/* 3. Recent Quizzes Skeleton */}
      <div>
        <div className="skeleton-box" style={{ width: '130px', height: '16px', borderRadius: 'var(--radius-full)', marginBottom: '12px' }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {[0, 1].map((i) => (
            <Card key={i} style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div className="skeleton-box" style={{ width: '75%', height: '16px', borderRadius: 'var(--radius-full)' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid var(--surface-border)' }}>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <div className="skeleton-box" style={{ width: '64px', height: '22px', borderRadius: 'var(--radius-full)' }} />
                  <div className="skeleton-box" style={{ width: '40px', height: '22px', borderRadius: 'var(--radius-full)' }} />
                </div>
                <div className="skeleton-box" style={{ width: '88px', height: '30px', borderRadius: 'var(--radius-full)' }} />
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

export default HomeSkeleton;
