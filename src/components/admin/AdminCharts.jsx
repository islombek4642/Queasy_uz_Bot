// src/components/admin/AdminCharts.jsx
import React, { useState, useMemo, useEffect } from 'react';
import { Card } from '../common/Card.jsx';
import { buildTrendGeometry, computeDistributionSegments } from './adminChartUtils.js';

export { buildTrendGeometry, computeDistributionSegments };

/**
 * 7-day SVG trend chart comparing daily new users and quiz sessions.
 */
export function WeeklyTrendChart({ data = [], t }) {
  const safeData = Array.isArray(data) ? data : [];
  const [selectedIdx, setSelectedIdx] = useState(() => Math.max(0, safeData.length - 1));

  useEffect(() => {
    if (safeData.length > 0) {
      setSelectedIdx(safeData.length - 1);
    } else {
      setSelectedIdx(0);
    }
  }, [safeData.length]);

  const geom = useMemo(() => buildTrendGeometry(safeData), [safeData]);
  const activePoint = geom.points[selectedIdx] || geom.points[geom.points.length - 1] || null;

  return (
    <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
            {t('ADMIN_CHART_WEEKLY_TITLE')}
          </div>
          {activePoint && (
            <div
              style={{
                marginTop: '4px',
                fontSize: '0.78rem',
                color: 'var(--text-secondary)',
                fontVariantNumeric: 'tabular-nums',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontWeight: '600', color: 'var(--text-primary)' }}>
                {activePoint.dateKey || activePoint.label}
              </span>
              <span style={{ color: 'var(--accent-primary)', fontWeight: '600' }}>
                {t('ADMIN_CHART_NEW_USERS')}: {activePoint.newUsers}
              </span>
              <span style={{ color: 'var(--color-success)', fontWeight: '600' }}>
                {t('ADMIN_CHART_SESSIONS')}: {activePoint.sessions}
              </span>
              <span style={{ color: 'var(--color-warning)', fontWeight: '600' }}>
                {t('ADMIN_CHART_QUIZZES')}: {activePoint.quizzes}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.74rem', color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--accent-primary)' }} />
            {t('ADMIN_CHART_NEW_USERS')}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--color-success)' }} />
            {t('ADMIN_CHART_SESSIONS')}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--color-warning)' }} />
            {t('ADMIN_CHART_QUIZZES')}
          </span>
        </div>
      </div>

      <div style={{ width: '100%' }}>
        <svg
          viewBox={`0 0 ${geom.width} ${geom.height}`}
          style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
          role="img"
          aria-label={t('ADMIN_CHART_WEEKLY_TITLE')}
        >
          {/* Horizontal dashed gridlines & Y-axis labels */}
          {geom.yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={geom.padding.left}
                y1={tick.y}
                x2={geom.width - geom.padding.right}
                y2={tick.y}
                stroke="var(--surface-border)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <text
                x={geom.padding.left - 6}
                y={tick.y + 3}
                textAnchor="end"
                fill="var(--text-muted)"
                fontSize="9"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {tick.value}
              </text>
            </g>
          ))}

          {/* Selected vertical guide */}
          {activePoint && (
            <line
              x1={activePoint.x}
              y1={geom.padding.top}
              x2={activePoint.x}
              y2={geom.height - geom.padding.bottom}
              stroke="var(--surface-border)"
              strokeWidth="1"
            />
          )}

          {/* Sessions line */}
          {geom.points.length > 1 && (
            <polyline
              fill="none"
              stroke="var(--color-success)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={geom.sessionsPolyline}
            />
          )}

          {/* New users line */}
          {geom.points.length > 1 && (
            <polyline
              fill="none"
              stroke="var(--accent-primary)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={geom.usersPolyline}
            />
          )}

          {/* Created quizzes line */}
          {geom.points.length > 1 && (
            <polyline
              fill="none"
              stroke="var(--color-warning)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={geom.quizzesPolyline}
            />
          )}

          {/* Interactive data points & X-axis labels */}
          {geom.points.map((pt) => {
            const isSelected = activePoint && pt.index === activePoint.index;
            return (
              <g
                key={pt.index}
                style={{ cursor: 'pointer' }}
                onClick={() => setSelectedIdx(pt.index)}
              >
                {/* Invisible wider hit target for touch */}
                <rect
                  x={pt.x - 16}
                  y={geom.padding.top}
                  width="32"
                  height={geom.height - geom.padding.top - geom.padding.bottom}
                  fill="transparent"
                />

                <circle
                  cx={pt.x}
                  cy={pt.ySessions}
                  r={isSelected ? 4 : 2.5}
                  fill="var(--color-success)"
                  stroke="var(--bg-primary)"
                  strokeWidth="1.5"
                />
                <circle
                  cx={pt.x}
                  cy={pt.yUsers}
                  r={isSelected ? 4 : 2.5}
                  fill="var(--accent-primary)"
                  stroke="var(--bg-primary)"
                  strokeWidth="1.5"
                />
                <circle
                  cx={pt.x}
                  cy={pt.yQuizzes}
                  r={isSelected ? 4 : 2.5}
                  fill="var(--color-warning)"
                  stroke="var(--bg-primary)"
                  strokeWidth="1.5"
                />

                <text
                  x={pt.x}
                  y={geom.height - 6}
                  textAnchor="middle"
                  fill={isSelected ? 'var(--text-primary)' : 'var(--text-muted)'}
                  fontWeight={isSelected ? '700' : '500'}
                  fontSize="9"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </Card>
  );
}

/**
 * Segmented bar + 2x2 legend showing live distribution across bot and Mini App modes.
 */
export function ActiveDistributionBar({
  stats,
  t,
  selectedCategory = null,
  sessionsLoading = false,
  sessionsList = [],
  onSelectCategory = null,
  onOpenProfile = null,
}) {
  const { total, segments } = useMemo(() => computeDistributionSegments(stats), [stats]);

  const formatStartedAgo = (sec) => {
    if (!sec) return '';
    const diffMin = Math.max(0, Math.floor((Date.now() / 1000 - sec) / 60));
    if (diffMin < 1) return 'hozir';
    return `${diffMin}m`;
  };

  return (
    <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
          {t('ADMIN_CHART_ACTIVE_DIST')}
        </span>
        <span style={{ fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
          {total}
        </span>
      </div>

      {total === 0 ? (
        <div
          style={{
            padding: '14px 12px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--bg-secondary)',
            color: 'var(--text-muted)',
            fontSize: '0.82rem',
            textAlign: 'center',
          }}
        >
          {t('ADMIN_CHART_NO_ACTIVE')}
        </div>
      ) : (
        <>
          <div
            style={{
              height: '10px',
              width: '100%',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'var(--bg-secondary)',
              overflow: 'hidden',
              display: 'flex',
              gap: '2px',
            }}
          >
            {segments
              .filter((s) => s.count > 0)
              .map((seg) => (
                <div
                  key={seg.key}
                  style={{
                    width: `${seg.pct}%`,
                    height: '100%',
                    backgroundColor: seg.color,
                    transition: 'width var(--transition-normal)',
                  }}
                />
              ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {segments.map((seg) => {
              const isSelected = selectedCategory === seg.key;
              return (
                <div key={seg.key} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => onSelectCategory && onSelectCategory(seg.key)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '6px',
                      padding: '9px 10px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-secondary)',
                      border: isSelected ? `1px solid ${seg.color}` : '1px solid transparent',
                      fontSize: '0.78rem',
                      cursor: onSelectCategory ? 'pointer' : 'default',
                      width: '100%',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0, color: 'var(--text-secondary)' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: 'var(--radius-full)', backgroundColor: seg.color, flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: isSelected ? '700' : '500', color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                        {t(seg.labelKey)}
                      </span>
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: '700', color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                      <span>{seg.count} ({seg.pct}%)</span>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                        {isSelected ? '▲' : '▼'}
                      </span>
                    </span>
                  </button>

                  {isSelected && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        padding: '8px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--bg-secondary)',
                        border: '1px solid var(--surface-border)',
                      }}
                    >
                      {sessionsLoading ? (
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', textAlign: 'center', padding: '6px 0' }}>
                          {t('LOADING')}
                        </div>
                      ) : sessionsList.length === 0 ? (
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', textAlign: 'center', padding: '6px 0' }}>
                          {t('ADMIN_CHART_NO_ACTIVE')}
                        </div>
                      ) : (
                        sessionsList.map((item) => {
                          const canOpenProfile = Boolean(item.username && onOpenProfile);
                          return (
                            <div
                              key={`${seg.key}-${item.id}`}
                              onClick={() => canOpenProfile && onOpenProfile(item.username)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                                padding: '6px 8px',
                                borderRadius: '8px',
                                backgroundColor: 'var(--bg-primary)',
                                cursor: canOpenProfile ? 'pointer' : 'default',
                              }}
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {item.title}
                                </div>
                                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {item.subtitle}
                                </div>
                              </div>
                              {item.startedAt > 0 && (
                                <span style={{ fontSize: '0.7rem', fontWeight: '600', color: 'var(--text-muted)', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                                  {formatStartedAgo(item.startedAt)}
                                </span>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </Card>
  );
}
