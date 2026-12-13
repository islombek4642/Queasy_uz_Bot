// tgcloud/lib/templates/quiz_html_template.js
// Generates a 100% self-contained, standalone offline interactive HTML quiz file
import { KATEX_CSS, KATEX_JS } from './katex_bundle.js';

function escapeHtml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateQuizHtml({ quiz, questions = [] }) {
  const rawTitleStr = String(quiz?.title || 'Queasy Quiz');
  const safeTitle = escapeHtml(rawTitleStr);
  const titleFontSize =
    rawTitleStr.length > 60
      ? '0.78rem'
      : rawTitleStr.length > 40
      ? '0.84rem'
      : rawTitleStr.length > 24
      ? '0.92rem'
      : '1rem';
  const safeTimeLimit = Number(quiz?.timeLimit) > 0 ? Number(quiz.timeLimit) : 30;

  const rawQuizPayload = {
    title: quiz?.title || 'Queasy Quiz',
    timeLimit: safeTimeLimit,
    shuffleOptions: quiz?.shuffleOptions !== false,
    totalQuestions: questions.length,
    questions: questions.map((q, idx) => {
      const qText = q.questionText !== undefined && q.questionText !== null
        ? String(q.questionText)
        : (q.question !== undefined && q.question !== null ? String(q.question) : '');

      let correct = 0;
      if (typeof q.correct === 'number') {
        correct = q.correct;
      } else if (typeof q.correctOptionId === 'number') {
        correct = q.correctOptionId;
      }

      let options = [];
      if (Array.isArray(q.options)) {
        options = q.options.map((opt) => {
          if (typeof opt === 'object' && opt !== null) {
            return String(opt.text || opt.title || '');
          }
          return String(opt ?? '');
        });
      }

      let photoUrl = q.photoFileId || q.photo_file_id || q.imageUrl || q.photo || null;
      if (!photoUrl && qText) {
        const imgMatch = qText.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
        if (imgMatch) {
          photoUrl = imgMatch[1];
        }
      }

      return {
        id: q.id || idx + 1,
        originalIndex: idx + 1,
        question: qText,
        options,
        correct,
        explanation: q.explanation ? String(q.explanation) : '',
        photoFileId: photoUrl,
      };
    }),
  };

  // Safe JSON serialization preventing script tag breakout & unicode line-separator SyntaxError
  const rawQuizJson = JSON.stringify(rawQuizPayload)
    .replace(/<\/script/gi, '<\\/script')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <title>${safeTitle} — Queasy Quiz</title>
  <style>
${KATEX_CSS}
  </style>
  <script id="katex-lib">
${KATEX_JS}
  </script>
  <style>
    :root {
      --bg: #0b0f19;
      --card-bg: rgba(22, 29, 49, 0.8);
      --card-border: rgba(255, 255, 255, 0.08);
      --text: #f1f5f9;
      --text-muted: #94a3b8;
      --accent: #6366f1;
      --accent-hover: #4f46e5;
      --accent-glow: rgba(99, 102, 241, 0.25);
      --success: #10b981;
      --success-bg: rgba(16, 185, 129, 0.15);
      --danger: #ef4444;
      --danger-bg: rgba(239, 68, 68, 0.15);
      --warning: #f59e0b;
      --warning-bg: rgba(245, 158, 11, 0.15);
      --radius: 16px;
      --radius-sm: 10px;
      --font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    }

    [data-theme="light"] {
      --bg: #f8fafc;
      --card-bg: #ffffff;
      --card-border: rgba(0, 0, 0, 0.08);
      --text: #0f172a;
      --text-muted: #64748b;
      --accent: #4f46e5;
      --accent-hover: #4338ca;
      --accent-glow: rgba(79, 70, 229, 0.15);
      --success: #059669;
      --success-bg: rgba(5, 150, 105, 0.12);
      --danger: #dc2626;
      --danger-bg: rgba(220, 38, 38, 0.12);
      --warning: #d97706;
      --warning-bg: rgba(217, 119, 6, 0.12);
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      font-family: var(--font-family);
      -webkit-tap-highlight-color: transparent;
      overflow-wrap: break-word;
      word-break: break-word;
    }

    body {
      background-color: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 16px;
      transition: background-color 0.25s ease, color 0.25s ease;
    }

    .container {
      width: 100%;
      max-width: 680px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      margin: 0 auto;
    }

    .app-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 18px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: var(--radius);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
    }

    [data-theme="light"] .app-header,
    [data-theme="light"] .floating-bar {
      background: rgba(255, 255, 255, 0.78);
    }

    .icon-btn {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--card-border);
      color: var(--text);
      width: 36px;
      height: 36px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.2s ease;
    }

    .icon-btn:hover {
      background: var(--accent-glow);
      border-color: var(--accent);
    }

    .progress-track {
      width: 100%;
      height: 8px;
      background: rgba(255, 255, 255, 0.08);
      border-radius: 999px;
      overflow: hidden;
      position: relative;
    }

    .progress-fill {
      height: 100%;
      background: linear-gradient(90deg, #6366f1, #ec4899);
      border-radius: 999px;
      transition: width 0.3s ease;
    }

    .timer-badge {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid var(--card-border);
      font-weight: 700;
      font-size: 0.85rem;
    }

    .timer-warning {
      color: var(--danger);
      background: var(--danger-bg);
      border-color: var(--danger);
      animation: pulse 1s infinite;
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.6; }
    }

    .card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: var(--radius);
      padding: 24px;
      backdrop-filter: blur(16px);
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.15);
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .question-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .badge-pill {
      font-size: 0.75rem;
      font-weight: 700;
      color: var(--accent);
      background: var(--accent-glow);
      padding: 4px 10px;
      border-radius: 999px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .question-text {
      font-size: 1.15rem;
      font-weight: 700;
      line-height: 1.5;
      word-break: break-word;
      overflow-wrap: anywhere;
      max-width: 100%;
    }

    .katex {
      color: inherit;
      font-size: 1.05em;
    }

    .katex-display-wrapper {
      margin: 8px 0;
      padding: 4px 2px;
      text-align: center;
      max-width: 100%;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      -ms-overflow-style: none;
      -webkit-overflow-scrolling: touch;
    }

    .katex-display-wrapper::-webkit-scrollbar {
      display: none;
    }

    .katex-inline-wrapper {
      display: inline-block;
      vertical-align: middle;
      margin: 0 2px;
      max-width: 100%;
      overflow: visible;
    }

    .options-grid {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .option-item {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 14px 16px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--card-border);
      border-radius: var(--radius-sm);
      cursor: pointer;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      user-select: none;
      max-width: 100%;
      overflow: hidden;
    }

    .option-item:hover {
      background: rgba(255, 255, 255, 0.06);
      border-color: rgba(255, 255, 255, 0.18);
      transform: translateY(-1px);
    }

    .option-item.selected {
      background: var(--accent-glow);
      border-color: var(--accent);
      color: #fff;
    }

    .option-item.correct {
      background: var(--success-bg) !important;
      border-color: var(--success) !important;
      color: var(--success) !important;
    }

    .option-item.correct .option-letter {
      background: var(--success) !important;
      color: #fff !important;
    }

    .option-item.wrong {
      background: var(--danger-bg) !important;
      border-color: var(--danger) !important;
      color: var(--danger) !important;
    }

    .option-item.wrong .option-letter {
      background: var(--danger) !important;
      color: #fff !important;
    }

    .option-letter {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 0.85rem;
      flex-shrink: 0;
      margin-top: 1px;
    }

    .option-item.selected .option-letter {
      background: var(--accent);
      color: #fff;
    }

    .option-text {
      font-size: 0.95rem;
      line-height: 1.4;
      flex: 1;
      min-width: 0;
      max-width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    .explanation-box {
      margin-top: 10px;
      padding: 12px 16px;
      border-radius: var(--radius-sm);
      background: rgba(99, 102, 241, 0.08);
      border-left: 3px solid var(--accent);
      font-size: 0.86rem;
      line-height: 1.45;
      display: none;
    }
    .explanation-box.show {
      display: block;
      animation: fadeIn 0.3s ease;
    }

    .control-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .btn {
      padding: 12px 20px;
      border-radius: var(--radius-sm);
      font-weight: 700;
      font-size: 0.92rem;
      border: none;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: all 0.2s ease;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      user-select: none;
      -webkit-user-select: none;
    }

    .btn-primary {
      background: linear-gradient(135deg, #6366f1, #8b5cf6);
      color: #fff;
      box-shadow: 0 4px 14px rgba(99, 102, 241, 0.3);
    }
    .btn-primary:hover {
      box-shadow: 0 6px 18px rgba(99, 102, 241, 0.45);
      transform: translateY(-1px);
    }

    .btn-secondary {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid var(--card-border);
      color: var(--text);
    }
    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.1);
    }

    /* Quiz Viewport Shell (Floating Glass Header & Footer over Full-Height Scrollable Middle) */
    .quiz-view-shell {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      left: 0;
      inset: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      width: 100%;
      max-width: 680px;
      margin: 0 auto;
      box-sizing: border-box;
    }

    .app-header-fixed {
      position: absolute;
      top: max(12px, env(safe-area-inset-top, 12px));
      left: 12px;
      right: 12px;
      z-index: 20;
    }

    .floating-bar {
      position: absolute;
      bottom: max(12px, env(safe-area-inset-bottom, 12px));
      left: 12px;
      right: 12px;
      z-index: 20;
      padding: 10px 12px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: var(--radius);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
    }

    .quiz-scroll-area {
      height: 100%;
      width: 100%;
      overflow-y: auto;
      overflow-x: hidden;
      display: flex;
      flex-direction: column;
      -webkit-overflow-scrolling: touch;
      padding: calc(max(12px, env(safe-area-inset-top, 12px)) + 68px) 12px calc(max(12px, env(safe-area-inset-bottom, 12px)) + 78px) 12px;
      box-sizing: border-box;
    }

    .quiz-scroll-area .card {
      min-height: min-content;
    }

    .quiz-scroll-area::-webkit-scrollbar {
      width: 5px;
    }
    .quiz-scroll-area::-webkit-scrollbar-track {
      background: transparent;
    }
    .quiz-scroll-area::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.15);
      border-radius: 999px;
    }
    .quiz-scroll-area::-webkit-scrollbar-thumb:hover {
      background: var(--accent);
    }

    .answers-grid-scroll::-webkit-scrollbar {
      width: 5px;
    }
    .answers-grid-scroll::-webkit-scrollbar-track {
      background: transparent;
    }
    .answers-grid-scroll::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.18);
      border-radius: 999px;
    }
    .answers-grid-scroll::-webkit-scrollbar-thumb:hover {
      background: var(--accent);
    }

    /* MODAL WIZARD OVERLAY */
    .modal-overlay {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      left: 0;
      inset: 0;
      background: rgba(11, 15, 25, 0.85);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      padding-top: max(12px, env(safe-area-inset-top, 12px));
      padding-bottom: max(12px, env(safe-area-inset-bottom, 12px));
      box-sizing: border-box;
      animation: fadeIn 0.25s ease;
    }

    .modal-window {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: var(--radius);
      width: 100%;
      max-width: 540px;
      display: flex;
      flex-direction: column;
      box-shadow: 0 20px 48px rgba(0, 0, 0, 0.35);
      overflow: hidden;
      max-height: 100%;
      box-sizing: border-box;
    }

    .modal-header {
      flex-shrink: 0;
      padding: 14px 18px;
      border-bottom: 1px solid var(--card-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .modal-body {
      flex: 1 1 auto;
      min-height: 0;
      padding: 16px 18px;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .modal-footer {
      flex-shrink: 0;
      padding: 14px 18px;
      border-top: 1px solid var(--card-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: rgba(0, 0, 0, 0.25);
    }

    .info-summary-box {
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--card-border);
      border-radius: var(--radius-sm);
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-width: 100%;
      overflow: hidden;
    }

    .info-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      font-size: 0.88rem;
      min-width: 0;
      max-width: 100%;
    }

    .info-row > div {
      min-width: 0;
      flex: 1;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    #modalQuizTitle {
      font-weight: 800;
      color: var(--text);
      overflow-wrap: anywhere;
      word-break: break-word;
      line-height: 1.4;
    }

    .info-icon {
      font-size: 1.1rem;
      width: 24px;
      text-align: center;
    }

    .time-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
    }

    .time-btn {
      padding: 12px 10px;
      border-radius: var(--radius-sm);
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--card-border);
      color: var(--text);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      cursor: pointer;
      font-weight: 700;
      transition: all 0.2s ease;
    }

    .time-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      border-color: rgba(255, 255, 255, 0.2);
    }

    .time-btn.active {
      background: var(--accent-glow);
      border-color: var(--accent);
      color: #fff;
    }

    .time-sub {
      font-size: 0.7rem;
      color: var(--text-muted);
      font-weight: 500;
    }

    .time-btn.active .time-sub {
      color: #e0e7ff;
    }

    .input-box {
      width: 100%;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--card-border);
      border-radius: var(--radius-sm);
      padding: 11px 14px;
      color: var(--text);
      font-size: 16px;
      font-weight: 600;
      outline: none;
      transition: border-color 0.2s ease;
      box-sizing: border-box;
    }

    .input-box:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-glow);
    }

    .mode-card {
      border: 1px solid var(--card-border);
      border-radius: var(--radius-sm);
      padding: 14px 16px;
      background: rgba(255, 255, 255, 0.03);
      cursor: pointer;
      transition: all 0.2s ease;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .mode-card:hover {
      background: rgba(255, 255, 255, 0.06);
    }

    .mode-card.active {
      border-color: var(--accent);
      background: var(--accent-glow);
    }

    .mode-card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .mode-title {
      font-weight: 700;
      font-size: 0.96rem;
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .radio-circle {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: 2px solid var(--card-border);
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s ease;
    }

    .mode-card.active .radio-circle {
      border-color: var(--accent);
    }

    .radio-inner {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--accent);
      opacity: 0;
      transform: scale(0.5);
      transition: all 0.2s ease;
    }

    .mode-card.active .radio-inner {
      opacity: 1;
      transform: scale(1);
    }

    .sub-config-box {
      margin-top: 4px;
      padding-top: 10px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .pills-row {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .preset-pill {
      font-size: 0.75rem;
      font-weight: 700;
      padding: 5px 10px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid var(--card-border);
      color: var(--text);
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .preset-pill:hover {
      background: rgba(255, 255, 255, 0.12);
    }

    .preset-pill.active {
      background: var(--accent);
      color: #fff;
      border-color: var(--accent);
    }

    .results-view {
      display: none;
      animation: fadeIn 0.3s ease;
    }

    .results-view.active {
      display: flex;
    }

    .score-hero {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 12px;
      padding: 16px 0;
    }

    .score-circle {
      width: 120px;
      height: 120px;
      border-radius: 50%;
      background: conic-gradient(var(--accent) var(--score-angle, 0deg), rgba(255, 255, 255, 0.08) 0deg);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      position: relative;
      box-shadow: 0 0 30px var(--accent-glow);
    }

    .score-circle::after {
      content: "";
      position: absolute;
      inset: 8px;
      background: var(--card-bg);
      border-radius: 50%;
    }

    .score-value {
      position: relative;
      z-index: 2;
      font-size: 1.8rem;
      font-weight: 800;
      color: var(--text);
    }

    .stats-breakdown {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
      width: 100%;
      margin-top: 14px;
    }

    @media (min-width: 520px) {
      .stats-breakdown {
        grid-template-columns: repeat(4, 1fr);
      }
    }

    .stat-box {
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--card-border);
      border-radius: var(--radius-sm);
      padding: 12px;
      text-align: center;
    }

    .stat-box h4 {
      font-size: 1.25rem;
      font-weight: 800;
      margin-bottom: 2px;
    }

    .stat-box p {
      font-size: 0.75rem;
      color: var(--text-muted);
      text-transform: uppercase;
      font-weight: 600;
    }

    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .js-warning-banner {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(245, 158, 11, 0.14);
      border: 1px solid rgba(245, 158, 11, 0.45);
      color: #fbbf24;
      font-size: 0.78rem;
      line-height: 1.45;
    }
    .js-warning-banner .hint-ios { display: none; }
    .js-warning-banner .hint-android { display: block; }
    @supports (-webkit-touch-callout: none) {
      .js-warning-banner .hint-ios { display: block; }
      .js-warning-banner .hint-android { display: none; }
    }

    @media (max-width: 480px) {
      .modal-overlay { padding: 8px; }
      .modal-header { padding: 11px 14px; }
      .modal-body { padding: 12px 14px; gap: 10px; }
      .modal-footer { padding: 10px 14px; }
    }

    @media print {
      body {
        background: #fff !important;
        color: #000 !important;
      }
      .app-header, .control-bar, .modal-overlay, #quizView, #reconfigureBtn, #retryMistakesBtn, #printBtn {
        display: none !important;
      }
      #resultsView {
        display: block !important;
        border: none !important;
        box-shadow: none !important;
      }
    }
  </style>
</head>
<body data-theme="dark">

  <!-- MODAL WIZARD -->
  <div id="setupModal" class="modal-overlay">
    <div class="modal-window">
      <div class="modal-header">
        <div style="display: flex; align-items: center; gap: 8px;">
          <button type="button" id="wizardBackBtn" class="icon-btn" style="width: 30px; height: 30px; display: none; touch-action: manipulation; -webkit-tap-highlight-color: transparent;">
            <svg style="pointer-events: none;" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="m15 18-6-6 6-6"/>
            </svg>
          </button>
          <h3 id="wizardTitle" style="font-size: 1.05rem; font-weight: 800;">
            1-bosqich: Test Sozlamalari
          </h3>
        </div>
        <span id="wizardStepBadge" class="badge-pill">1 / 2 bosqich</span>
      </div>

      <div class="modal-body">
        <div id="jsWarningBanner" class="js-warning-banner">
          <strong>⚠️ Tugmalar ishlamayaptimi?</strong>
          <div class="hint-android">Bu ko‘ruvchida JavaScript o‘chiq bo‘lishi mumkin. Yuqoridagi <b>⋮</b> menyu orqali faylni <b>Chrome</b> yoki <b>Samsung Internet</b> brauzerida oching.</div>
          <div class="hint-ios">iPhone’da Telegram ko‘ruvchisi tugmalarni bloklaydi. Tepa o‘ngdagi <b>Ulashish (Share)</b> tugmasi orqali <b>Fayllarga saqlab</b>, <b>Safari</b> yoki <b>Chrome</b> brauzerida oching.</div>
        </div>
        <!-- STEP 1 -->
        <div id="step1Container" style="display: flex; flex-direction: column; gap: 16px;">
          <div id="resumeProgressBox" style="display: none; background: var(--accent-glow); border: 1.5px solid var(--accent); border-radius: var(--radius-sm); padding: 14px; flex-direction: column; gap: 8px;">
            <div style="font-weight: 800; font-size: 0.95rem; color: var(--accent); display: flex; align-items: center; gap: 6px;">
              <span>⚡</span> <span>Davom ettirish mumkin!</span>
            </div>
            <div style="font-size: 0.84rem; color: var(--text); line-height: 1.4;">
              Siz ushbu testni oldin boshlagansiz: <b id="resumeQuestionNum">#1</b>-savolgacha (<span id="resumeAnsweredCount">0</span> ta javob belgilangan).
            </div>
            <div style="display: flex; gap: 8px; margin-top: 4px;">
              <button type="button" id="resumeQuizBtn" class="btn btn-primary" style="flex: 1; padding: 10px; font-size: 0.85rem;">
                ▶️ Kelgan joydan davom etish
              </button>
              <button type="button" id="discardResumeBtn" class="btn btn-secondary" style="padding: 10px; font-size: 0.85rem;">
                🔄 Yangidan boshlash
              </button>
            </div>
          </div>

          <div class="info-summary-box">
            <div class="info-row">
              <span class="info-icon">📌</span>
              <div style="min-width: 0; flex: 1;">
                <div style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Nomi</div>
                <div id="modalQuizTitle" style="font-size: ${titleFontSize}; font-weight: 800; color: var(--text); overflow-wrap: anywhere; word-break: break-word; line-height: 1.35;">
                  ${safeTitle}
                </div>
              </div>
            </div>

            <div class="info-row">
              <span class="info-icon">📊</span>
              <div>
                <div style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Savollar soni</div>
                <div id="modalQuizCount" style="font-weight: 800; color: var(--accent);">
                  ${questions.length} ta savol
                </div>
              </div>
            </div>

            <div class="info-row">
              <span class="info-icon">⏱️</span>
              <div>
                <div style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Standart vaqt</div>
                <div id="modalQuizTime" style="font-weight: 800; color: var(--text);">
                  ${safeTimeLimit} soniya
                </div>
              </div>
            </div>
          </div>

          <div>
            <label style="font-size: 0.82rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; margin-bottom: 8px; display: block;">
              ⏱️ Savol vaqtini tanlang (yoki qo'lda kiriting)
            </label>
            <div class="time-grid" id="timePresetsGrid">
              <button class="time-btn" data-time="10"><span>10s</span><span class="time-sub">Tezkor</span></button>
              <button class="time-btn" data-time="15"><span>15s</span><span class="time-sub">Tez</span></button>
              <button class="time-btn active" data-time="${safeTimeLimit}"><span>${safeTimeLimit}s</span><span class="time-sub">Standart</span></button>
              <button class="time-btn" data-time="45"><span>45s</span><span class="time-sub">Qulay</span></button>
              <button class="time-btn" data-time="60"><span>1 daq</span><span class="time-sub">Keng</span></button>
              <button class="time-btn" data-time="120"><span>2 daq</span><span class="time-sub">Batafsil</span></button>
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: 6px;">
            <label style="font-size: 0.78rem; font-weight: 700; color: var(--text-muted);">
              Qo'shimcha qo'lda vaqt kiritish (soniya, min: 10, max: 600):
            </label>
            <div style="display: flex; align-items: center; gap: 8px;">
              <input type="number" id="customTimeInput" class="input-box" style="min-width: 0; flex: 1;" placeholder="Masalan: 30" min="10" max="600" value="${safeTimeLimit}">
              <span style="font-size: 0.85rem; font-weight: 700; color: var(--text-muted); white-space: nowrap; flex-shrink: 0;">sekund</span>
            </div>
          </div>
        </div>

        <!-- STEP 2 -->
        <div id="step2Container" style="display: none; flex-direction: column; gap: 14px;">
          <div class="mode-card active" data-mode="full" id="modeCardFull">
            <div class="mode-card-header">
              <div class="mode-title">
                <span>📚</span>
                <span>To'liq test (Barcha savollar)</span>
              </div>
              <div class="radio-circle"><div class="radio-inner"></div></div>
            </div>
            <p style="font-size: 0.8rem; color: var(--text-muted); margin-left: 28px;">
              Barcha <b id="fullCountLabel">${questions.length} ta</b> savol tartib bilan taqdim etiladi.
            </p>
          </div>

          <div class="mode-card" data-mode="range" id="modeCardRange">
            <div class="mode-card-header">
              <div class="mode-title">
                <span>📑</span>
                <span>Oraliq test (Range)</span>
              </div>
              <div class="radio-circle"><div class="radio-inner"></div></div>
            </div>
            <p style="font-size: 0.8rem; color: var(--text-muted); margin-left: 28px;">
              Savollar oralig'ini tanlang (masalan, 1 dan 25 gacha).
            </p>

            <div class="sub-config-box" id="rangeSubConfig" style="display: none;">
              <div class="pills-row" id="rangePillsContainer"></div>
              <div style="display: flex; gap: 10px; align-items: center; margin-top: 4px;">
                <div style="flex: 1;">
                  <span style="font-size: 0.72rem; color: var(--text-muted);">Boshlanish</span>
                  <input type="number" id="rangeStartInput" class="input-box" value="1" min="1">
                </div>
                <span style="margin-top: 14px; font-weight: 800; color: var(--text-muted);">-</span>
                <div style="flex: 1;">
                  <span style="font-size: 0.72rem; color: var(--text-muted);">Tugash</span>
                  <input type="number" id="rangeEndInput" class="input-box" value="${Math.min(25, questions.length || 1)}" min="1">
                </div>
              </div>
              <div id="rangeErrorMsg" style="display: none; color: var(--danger); font-size: 0.78rem; margin-top: 8px; font-weight: 600;"></div>
            </div>
          </div>

          <div class="mode-card" data-mode="random" id="modeCardRandom">
            <div class="mode-card-header">
              <div class="mode-title">
                <span>🔀</span>
                <span>Tasodifiy savollar (Random)</span>
              </div>
              <div class="radio-circle"><div class="radio-inner"></div></div>
            </div>
            <p style="font-size: 0.8rem; color: var(--text-muted); margin-left: 28px;">
              Umumiy bazadan tasodifiy saralab olingan savollar.
            </p>

            <div class="sub-config-box" id="randomSubConfig" style="display: none;">
              <div class="pills-row" id="randomPillsContainer">
                <button type="button" class="preset-pill" data-rand="5">5 ta</button>
                <button type="button" class="preset-pill" data-rand="10">10 ta</button>
                <button type="button" class="preset-pill" data-rand="15">15 ta</button>
                <button type="button" class="preset-pill active" data-rand="20">20 ta</button>
                <button type="button" class="preset-pill" data-rand="30">30 ta</button>
                <button type="button" class="preset-pill" data-rand="50">50 ta</button>
              </div>
              <div style="margin-top: 4px;">
                <span style="font-size: 0.72rem; color: var(--text-muted);">Savollar soni</span>
                <input type="number" id="randomCountInput" class="input-box" value="${Math.min(20, questions.length || 1)}" min="1">
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" id="wizardNextBtn" class="btn btn-primary" style="flex: 1; padding: 14px; touch-action: manipulation; -webkit-tap-highlight-color: transparent;">
          <span style="pointer-events: none;">Keyingisi</span>
          <svg style="pointer-events: none;" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="m9 18 6-6-6-6"/>
          </svg>
        </button>
      </div>
    </div>
  </div>

  <!-- MAIN QUIZ INTERFACE -->
  <div class="container" id="mainAppContainer">
    <div id="quizView" class="quiz-view-shell">
      <header class="app-header app-header-fixed" id="quizHeader" style="padding: 10px 16px; gap: 14px;">
        <div style="display: flex; align-items: baseline; gap: 4px; flex-shrink: 0;">
          <span style="font-size: 0.78rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase;">Savol:</span>
          <span id="progressText" style="font-size: 0.95rem; font-weight: 800; color: var(--text); white-space: nowrap;">1 / ${questions.length}</span>
        </div>

        <div class="progress-track" style="flex: 1; height: 8px;">
          <div id="progressBar" class="progress-fill" style="width: 1%;"></div>
        </div>

        <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
          <div id="timerBadge" class="timer-badge">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
            <span id="timerText">00:${String(safeTimeLimit).padStart(2, '0')}</span>
          </div>

          <button id="themeToggle" class="icon-btn" title="Temani almashtirish" style="width: 32px; height: 32px;">
            <svg id="themeIcon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="5"></circle>
              <path d="M12 1v2m0 18v2M4.22 4.22l1.42 1.42m12.72 12.72 1.42 1.42M1 12h2m18 0h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"></path>
            </svg>
          </button>
        </div>
      </header>

      <div class="quiz-scroll-area" id="quizScrollArea">
        <main class="card">
          <div class="question-meta">
            <span class="badge-pill" id="questionCategory">Test Savoli</span>
            <span style="font-size: 0.78rem; color: var(--text-muted); font-weight: 700;" id="qIndexBadge">#1</span>
          </div>

          <h2 class="question-text" id="questionTitle">
            Yuklanmoqda...
          </h2>

          <div id="questionMediaBox" class="quiz-media-box" style="display: none; margin: 12px 0; text-align: center;">
            <img id="questionMediaImg" class="quiz-media-img" alt="Savol rasmi" style="max-width: 100%; max-height: 320px; border-radius: 12px; object-fit: contain; box-shadow: 0 4px 16px rgba(0,0,0,0.15);" />
          </div>

          <div class="options-grid" id="optionsContainer"></div>

          <div id="explanationBox" class="explanation-box">
            <strong style="color: var(--accent);">💡 Tushuntirish:</strong>
            <span id="explanationText"></span>
          </div>
        </main>
      </div>

      <footer class="control-bar floating-bar">
        <button id="prevBtn" class="btn btn-secondary" title="Oldingi savol" style="width: 44px; height: 44px; min-width: 44px; padding: 0;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="m15 18-6-6 6-6"/>
          </svg>
        </button>

        <button id="finishBtn" class="btn btn-secondary" style="border-color: rgba(239, 68, 68, 0.4); color: var(--danger); font-size: 0.82rem; padding: 10px 14px;">
          Yakunlash
        </button>

        <button type="button" id="nextBtn" class="btn btn-primary" style="flex: 1; max-width: 140px; height: 44px; padding: 0 16px; gap: 6px; touch-action: manipulation; -webkit-tap-highlight-color: transparent;" title="Keyingi savol">
          <span id="nextBtnText" style="display: none; font-size: 0.84rem;">Yakunlash</span>
          <svg id="nextBtnIcon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="m9 18 6-6-6-6"/>
          </svg>
        </button>
      </footer>
    </div>

    <!-- Results Screen -->
    <div id="resultsView" class="card results-view">
      <!-- 1. Yuqorida doira ichida umumiy foiz -->
      <div class="score-hero" style="margin-bottom: 14px; padding: 12px 0 6px;">
        <div class="score-circle" id="scoreCircle">
          <span class="score-value" id="finalPercent">0%</span>
          <span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 700; position: relative; z-index: 2;">ANIQLIK</span>
        </div>
        <h2 style="font-size: 1.3rem; font-weight: 800; margin-top: 4px;" id="resultTitle">Natija</h2>
      </div>

      <!-- 2. Pastida to'g'ri, noto'g'ri, belgilanmagan, jami sonlari -->
      <div class="stats-breakdown" style="margin-bottom: 14px;">
        <div class="stat-box" style="border-color: rgba(16, 185, 129, 0.3);">
          <h4 style="color: var(--success);" id="statCorrect">0</h4>
          <p>To'g'ri</p>
        </div>
        <div class="stat-box" style="border-color: rgba(239, 68, 68, 0.3);">
          <h4 style="color: var(--danger);" id="statWrong">0</h4>
          <p>Noto'g'ri</p>
        </div>
        <div class="stat-box" style="border-color: rgba(245, 158, 11, 0.35);">
          <h4 style="color: var(--warning);" id="statSkipped">0</h4>
          <p>Belgilanmagan</p>
        </div>
        <div class="stat-box" style="border-color: rgba(99, 102, 241, 0.3);">
          <h4 style="color: var(--accent);" id="statTotal">0</h4>
          <p>Jami savol</p>
        </div>
      </div>

      <!-- 3. Uning pastida progress ko'rsatkichi -->
      <div style="background: rgba(255, 255, 255, 0.03); border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px; margin-bottom: 16px;">
        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px;">
          <span style="font-size: 0.92rem; font-weight: 600; color: var(--text);">To'g'ri javoblar</span>
          <span id="resultRatioText" style="font-size: 1.15rem; font-weight: 800; color: var(--text);">0 / 0</span>
        </div>

        <div style="width: 100%; height: 10px; background: rgba(255, 255, 255, 0.08); border-radius: 9999px; overflow: hidden; display: flex;">
          <div id="resultBarCorrect" style="height: 100%; background: var(--success); width: 0%; transition: width 0.4s ease;"></div>
          <div id="resultBarWrong" style="height: 100%; background: var(--danger); width: 0%; transition: width 0.4s ease;"></div>
          <div id="resultBarSkipped" style="height: 100%; background: var(--warning); width: 0%; transition: width 0.4s ease;"></div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px 12px; margin-top: 8px; font-size: 0.84rem; font-weight: 700;">
          <span id="resultPercentCorrectText" style="color: var(--success);">0% to'g'ri</span>
          <span id="resultPercentWrongText" style="color: var(--danger);">0% xato</span>
          <span id="resultPercentSkippedText" style="color: var(--warning); display: none;">0% belgilanmagan</span>
        </div>
      </div>

      <!-- Answers Grid from user image -->
      <div id="answersGridSection" style="margin-bottom: 16px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
          <h3 style="font-size: 0.95rem; font-weight: 800; color: var(--text);">Javoblar tahlili</h3>
          <span style="font-size: 0.74rem; color: var(--text-muted);">(savolni ko'rish uchun bosing)</span>
        </div>
        <div id="answersGrid" class="answers-grid-scroll" style="display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; max-height: 220px; overflow-y: auto; padding-right: 4px; -webkit-overflow-scrolling: touch; scrollbar-width: thin;"></div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <button type="button" id="retryQuizBtn" class="btn btn-primary" style="justify-content: center; padding: 13px;">
          🔄 Qayta ishlash
        </button>
        <button type="button" id="retryMistakesBtn" class="btn btn-secondary" style="border-color: var(--danger); color: var(--danger); justify-content: center; padding: 13px; flex-wrap: wrap;">
          <span>❌</span>
          <span>Xatolar ustida ishlash (<strong id="mistakesCountLabel" style="word-break: normal;">0</strong> ta xato)</span>
        </button>
        <button type="button" id="toggleReviewBtn" class="btn btn-secondary" style="justify-content: center; margin-top: 4px; padding: 11px;">
          <span id="toggleReviewText">📋 Javoblarni batafsil ko'rish</span>
        </button>
      </div>

      <div id="reviewSection" style="margin-top: 14px; display: none; flex-direction: column; gap: 12px;">
        <h3 style="font-size: 1rem; font-weight: 800;">Batafsil savollar tahlili</h3>
        <div id="reviewContainer" style="display: flex; flex-direction: column; gap: 10px;"></div>
      </div>
    </div>
  </div>

  <script>
    const RAW_QUIZ = ${rawQuizJson};

    function escapeHtml(str = '') {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function formatMathText(text) {
      if (!text || typeof text !== 'string') return '';

      const cleanText = text
        .replace(/&lt;img[\\s\\S]*?&gt;/gi, '')
        .replace(/<img[\\s\\S]*?>/gi, '')
        .replaceAll('&apos;', "'")
        .replaceAll('&#39;', "'")
        .replaceAll('&quot;', '"')
        .replaceAll('&#34;', '"')
        .replaceAll('&nbsp;', ' ')
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&laquo;', '«')
        .replaceAll('&raquo;', '»')
        .replaceAll('&ndash;', '-')
        .replaceAll('&mdash;', '-')
        .trim();

      const hasKatex = typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function';

      // Auto-wrap raw LaTeX commands if not wrapped in $ (e.g. \frac{1}{2}, \sqrt{x}, \alpha...)
      // CAUTION: Do NOT wrap whole prose sentences in $, which turns all words into KaTeX italic math font!
      let preparedText = cleanText;
      if (!preparedText.includes('$')) {
        const mathCmdRegex = /\\\\(frac|sqrt|int|sum|prod|alpha|beta|gamma|partial|infty|pm|times|div|vec|sin|cos|tan|cot|ln|log|lim|approx|neq|le|ge|cdot)/;
        if (mathCmdRegex.test(preparedText)) {
          const textWithoutCmds = preparedText.replace(/\\\\w+(?:\\{[^{}]*\\}|\\[[^\\[\\]]*\\])*/g, ' ');
          const hasProseWords = /[a-zA-Zа-яА-ЯёЁўқғҳЎҚҒҲ]{3,}\\s+[a-zA-Zа-яА-ЯёЁўқғҳЎҚҒҲ]{3,}/i.test(textWithoutCmds);
          if (!hasProseWords) {
            // Pure formula: wrap the entire formula
            preparedText = '$' + preparedText.trim() + '$';
          } else {
            // Mixed sentence: wrap only the LaTeX command expressions
            preparedText = preparedText.replace(/(\\\\[a-zA-Z]+(?:\\{[^{}]*\\}|\\[[^\\[\\]]*\\])*(?:[\\^_]\\{?[^{}]*\\}?)*)/g, function(match) {
              const trimmed = match.trim();
              return trimmed ? '$' + trimmed + '$' : match;
            });
          }
        }
      }

      const parts = preparedText.split(/(\\$\\$[\\s\\S]+?\\$\\$|\\$[^\\$]+?\\$)/g);

      return parts.map(function(part) {
        const isDisplay = part.startsWith('$$') && part.endsWith('$$');
        const isInline = part.startsWith('$') && part.endsWith('$');

        if (isDisplay || isInline) {
          const math = isDisplay ? part.slice(2, -2).trim() : part.slice(1, -1).trim();
          if (hasKatex) {
            try {
              const rendered = window.katex.renderToString(math, {
                displayMode: isDisplay,
                throwOnError: false
              });
              return isDisplay
                ? '<div class="katex-display-wrapper">' + rendered + '</div>'
                : '<span class="katex-inline-wrapper">' + rendered + '</span>';
            } catch (e) {
              return '<span>' + escapeHtml(part) + '</span>';
            }
          }
        }
        return escapeHtml(part);
      }).join('');
    }

    const safeStorageId = (RAW_QUIZ.id ? String(RAW_QUIZ.id) : (RAW_QUIZ.title || 'quiz')).replace(/[^a-zA-Z0-9_-]/g, '_');
    const STORAGE_KEY = 'queasy_prog_' + safeStorageId;

    function saveProgress() {
      try {
        const data = {
          currentIndex: currentIndex,
          userAnswers: userAnswers,
          selectedTimeLimit: selectedTimeLimit,
          selectedQuizMode: selectedQuizMode,
          rangeConfig: rangeConfig,
          configuredQuestions: configuredQuestions,
          startTime: startTime,
          timestamp: Date.now()
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch (e) {}
    }

    function clearProgress() {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (e) {}
    }

    function loadProgress() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
      } catch (e) {
        return null;
      }
    }

    let configuredQuestions = [];
    let selectedTimeLimit = RAW_QUIZ.timeLimit || 30;
    let selectedQuizMode = 'full';
    let rangeConfig = [1, Math.min(25, RAW_QUIZ.totalQuestions || 1)];
    let randomCountConfig = Math.min(20, RAW_QUIZ.totalQuestions || 1);

    let wizardStep = 1;
    let currentIndex = 0;
    let userAnswers = {};
    let timer = selectedTimeLimit;
    let timerInterval = null;
    let autoAdvanceTimeout = null;
    let startTime = Date.now();

    const setupModal = document.getElementById('setupModal');
    const wizardTitle = document.getElementById('wizardTitle');
    const wizardStepBadge = document.getElementById('wizardStepBadge');
    const wizardBackBtn = document.getElementById('wizardBackBtn');
    const wizardNextBtn = document.getElementById('wizardNextBtn');
    const step1Container = document.getElementById('step1Container');
    const step2Container = document.getElementById('step2Container');

    const modalQuizTitle = document.getElementById('modalQuizTitle');
    const modalQuizCount = document.getElementById('modalQuizCount');
    const modalQuizTime = document.getElementById('modalQuizTime');
    const timePresetsGrid = document.getElementById('timePresetsGrid');
    const customTimeInput = document.getElementById('customTimeInput');

    const modeCardFull = document.getElementById('modeCardFull');
    const modeCardRange = document.getElementById('modeCardRange');
    const modeCardRandom = document.getElementById('modeCardRandom');
    const fullCountLabel = document.getElementById('fullCountLabel');
    const rangeSubConfig = document.getElementById('rangeSubConfig');
    const rangePillsContainer = document.getElementById('rangePillsContainer');
    const rangeStartInput = document.getElementById('rangeStartInput');
    const rangeEndInput = document.getElementById('rangeEndInput');
    const rangeErrorMsg = document.getElementById('rangeErrorMsg');
    const randomSubConfig = document.getElementById('randomSubConfig');
    const randomPillsContainer = document.getElementById('randomPillsContainer');
    const randomCountInput = document.getElementById('randomCountInput');

    const quizView = document.getElementById('quizView');
    const resultsView = document.getElementById('resultsView');
    const questionTitle = document.getElementById('questionTitle');
    const optionsContainer = document.getElementById('optionsContainer');
    const progressText = document.getElementById('progressText');
    const progressBar = document.getElementById('progressBar');
    const timerText = document.getElementById('timerText');
    const timerBadge = document.getElementById('timerBadge');
    const qIndexBadge = document.getElementById('qIndexBadge');
    const explanationBox = document.getElementById('explanationBox');
    const explanationText = document.getElementById('explanationText');

    const prevBtn = document.getElementById('prevBtn');
    const nextBtn = document.getElementById('nextBtn');
    const finishBtn = document.getElementById('finishBtn');
    const themeToggle = document.getElementById('themeToggle');

    function selectMode(mode) {
      selectedQuizMode = mode;
      if (modeCardFull) modeCardFull.classList.toggle('active', mode === 'full');
      if (modeCardRange) modeCardRange.classList.toggle('active', mode === 'range');
      if (modeCardRandom) modeCardRandom.classList.toggle('active', mode === 'random');
      if (rangeSubConfig) rangeSubConfig.style.display = mode === 'range' ? 'flex' : 'none';
      if (randomSubConfig) randomSubConfig.style.display = mode === 'random' ? 'flex' : 'none';
    }

    function initWizard() {
      const resumeProgressBox = document.getElementById('resumeProgressBox');
      const resumeQuestionNum = document.getElementById('resumeQuestionNum');
      const resumeAnsweredCount = document.getElementById('resumeAnsweredCount');
      const resumeQuizBtn = document.getElementById('resumeQuizBtn');
      const discardResumeBtn = document.getElementById('discardResumeBtn');

      const saved = loadProgress();
      if (saved && typeof saved.currentIndex === 'number' && saved.configuredQuestions && saved.configuredQuestions.length > 0 && Object.keys(saved.userAnswers || {}).length > 0) {
        if (resumeProgressBox) {
          resumeProgressBox.style.display = 'flex';
          if (resumeQuestionNum) resumeQuestionNum.textContent = '#' + (saved.currentIndex + 1);
          if (resumeAnsweredCount) resumeAnsweredCount.textContent = Object.keys(saved.userAnswers).length;
        }
      }

      if (resumeQuizBtn) {
        resumeQuizBtn.addEventListener('click', () => {
          const savedData = loadProgress();
          if (savedData && savedData.configuredQuestions && savedData.configuredQuestions.length > 0) {
            configuredQuestions = savedData.configuredQuestions;
            currentIndex = savedData.currentIndex || 0;
            userAnswers = savedData.userAnswers || {};
            selectedTimeLimit = savedData.selectedTimeLimit || selectedTimeLimit;
            selectedQuizMode = savedData.selectedQuizMode || 'full';
            rangeConfig = savedData.rangeConfig || rangeConfig;
            startTime = savedData.startTime || Date.now();

            setupModal.style.display = 'none';
            resultsView.classList.remove('active');
            quizView.style.display = 'flex';
            renderQuestion();
          }
        });
      }

      if (discardResumeBtn) {
        discardResumeBtn.addEventListener('click', () => {
          clearProgress();
          if (resumeProgressBox) resumeProgressBox.style.display = 'none';
        });
      }

      modalQuizTitle.textContent = RAW_QUIZ.title;
      modalQuizCount.textContent = \`\${RAW_QUIZ.totalQuestions} ta savol\`;
      modalQuizTime.textContent = \`\${RAW_QUIZ.timeLimit} soniya\`;
      fullCountLabel.textContent = \`\${RAW_QUIZ.totalQuestions} ta\`;
      rangeEndInput.max = RAW_QUIZ.totalQuestions;
      rangeEndInput.value = Math.min(25, RAW_QUIZ.totalQuestions);
      randomCountInput.max = RAW_QUIZ.totalQuestions;

      timePresetsGrid.querySelectorAll('.time-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          timePresetsGrid.querySelectorAll('.time-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          const tVal = Number(btn.dataset.time);
          selectedTimeLimit = tVal;
          customTimeInput.value = tVal;
        });
      });

      customTimeInput.addEventListener('input', (e) => {
        let val = Number(e.target.value);
        if (val > 600) val = 600;
        selectedTimeLimit = Math.max(10, val || 30);
        timePresetsGrid.querySelectorAll('.time-btn').forEach(b => {
          b.classList.toggle('active', Number(b.dataset.time) === selectedTimeLimit);
        });
      });

      const totalQ = RAW_QUIZ.totalQuestions;
      const chunkSize = 25;
      rangePillsContainer.innerHTML = '';
      for (let i = 0; i < totalQ; i += chunkSize) {
        const start = i + 1;
        const end = Math.min(i + chunkSize, totalQ);
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'preset-pill' + (i === 0 ? ' active' : '');
        pill.textContent = \`\${start}-\${end}\`;
        pill.dataset.start = start;
        pill.dataset.end = end;
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          rangePillsContainer.querySelectorAll('.preset-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          rangeStartInput.value = start;
          rangeEndInput.value = end;
          rangeConfig = [start, end];
          if (rangeErrorMsg) rangeErrorMsg.style.display = 'none';
          rangeEndInput.style.borderColor = '';
          selectMode('range');
        });
        rangePillsContainer.appendChild(pill);
      }

      rangeStartInput.addEventListener('click', (e) => e.stopPropagation());
      rangeEndInput.addEventListener('click', (e) => e.stopPropagation());

      rangeStartInput.addEventListener('input', () => {
        rangeConfig[0] = Math.max(1, Number(rangeStartInput.value) || 1);
        rangePillsContainer.querySelectorAll('.preset-pill').forEach(p => p.classList.remove('active'));
        if (rangeErrorMsg) rangeErrorMsg.style.display = 'none';
        rangeEndInput.style.borderColor = '';
        selectMode('range');
      });
      rangeEndInput.addEventListener('input', () => {
        rangeConfig[1] = Math.min(totalQ, Math.max(1, Number(rangeEndInput.value) || totalQ));
        rangePillsContainer.querySelectorAll('.preset-pill').forEach(p => p.classList.remove('active'));
        if (rangeErrorMsg) rangeErrorMsg.style.display = 'none';
        rangeEndInput.style.borderColor = '';
        selectMode('range');
      });

      randomCountInput.addEventListener('click', (e) => e.stopPropagation());

      randomPillsContainer.querySelectorAll('.preset-pill').forEach(p => {
        p.addEventListener('click', (e) => {
          e.stopPropagation();
          randomPillsContainer.querySelectorAll('.preset-pill').forEach(btn => btn.classList.remove('active'));
          p.classList.add('active');
          const count = Math.min(totalQ, Number(p.dataset.rand));
          randomCountInput.value = count;
          randomCountConfig = count;
          selectMode('random');
        });
      });

      randomCountInput.addEventListener('input', (e) => {
        let val = Number(e.target.value) || 1;
        randomCountConfig = Math.min(totalQ, Math.max(1, val));
        randomPillsContainer.querySelectorAll('.preset-pill').forEach(p => {
          p.classList.toggle('active', Number(p.dataset.rand) === randomCountConfig);
        });
        selectMode('random');
      });

      modeCardFull.addEventListener('click', () => selectMode('full'));
      modeCardRange.addEventListener('click', () => selectMode('range'));
      modeCardRandom.addEventListener('click', () => selectMode('random'));

      function handleWizardNext(e) {
        if (e) {
          e.preventDefault();
        }
        if (document.activeElement && typeof document.activeElement.blur === 'function') {
          document.activeElement.blur();
        }
        if (wizardStep === 1) {
          const customVal = Number(customTimeInput ? customTimeInput.value : 0);
          if (customVal && customVal >= 10 && customVal <= 600) {
            selectedTimeLimit = customVal;
          }
          wizardStep = 2;
          wizardTitle.textContent = "2-bosqich: Test Rejimi";
          wizardStepBadge.textContent = "2 / 2 bosqich";
          step1Container.style.display = 'none';
          step2Container.style.display = 'flex';
          wizardBackBtn.style.display = 'flex';
          const btnSpan = wizardNextBtn.querySelector('span');
          if (btnSpan) btnSpan.textContent = "🚀 Testni boshlash";
          const modalBody = document.querySelector('.modal-body');
          if (modalBody) modalBody.scrollTop = 0;
        } else if (wizardStep === 2) {
          startConfiguredQuiz();
        }
      }

      wizardNextBtn.addEventListener('click', handleWizardNext);

      wizardBackBtn.addEventListener('click', (e) => {
        if (e) e.preventDefault();
        wizardStep = 1;
        wizardTitle.textContent = "1-bosqich: Test Sozlamalari";
        wizardStepBadge.textContent = "1 / 2 bosqich";
        step1Container.style.display = 'flex';
        step2Container.style.display = 'none';
        wizardBackBtn.style.display = 'none';
        const btnSpan = wizardNextBtn.querySelector('span');
        if (btnSpan) btnSpan.textContent = "Keyingisi";
        const modalBody = document.querySelector('.modal-body');
        if (modalBody) modalBody.scrollTop = 0;
      });
    }

    function shuffleQuestionOptions(options, correctIndex) {
      if (!Array.isArray(options) || options.length < 2) {
        return { options: options ? [...options] : [], correct: correctIndex || 0 };
      }
      const items = options.map((opt, i) => ({ opt, isCorrect: i === correctIndex }));
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const temp = items[i];
        items[i] = items[j];
        items[j] = temp;
      }
      const newOptions = items.map(item => item.opt);
      const newCorrect = items.findIndex(item => item.isCorrect);
      return {
        options: newOptions,
        correct: newCorrect >= 0 ? newCorrect : 0
      };
    }

    function startConfiguredQuiz() {
      // Synchronize selectedQuizMode with the active card in the DOM
      if (modeCardRandom && modeCardRandom.classList.contains('active')) {
        selectedQuizMode = 'random';
      } else if (modeCardRange && modeCardRange.classList.contains('active')) {
        selectedQuizMode = 'range';
      } else if (modeCardFull && modeCardFull.classList.contains('active')) {
        selectedQuizMode = 'full';
      }

      let pool = [...RAW_QUIZ.questions];

      if (selectedQuizMode === 'range') {
        const rawStart = Number(rangeStartInput ? rangeStartInput.value : rangeConfig[0]);
        const rawEnd = Number(rangeEndInput ? rangeEndInput.value : rangeConfig[1]);
        const start = Math.max(1, Math.min(pool.length, rawStart || 1));
        const end = Math.max(1, Math.min(pool.length, rawEnd || pool.length));
        if (!rawEnd || start > end) {
          if (rangeErrorMsg) {
            rangeErrorMsg.textContent = "⚠️ Tugash raqami boshlanish raqamidan (" + start + ") katta yoki teng bo'lishi kerak (masalan, " + start + " - " + pool.length + ").";
            rangeErrorMsg.style.display = 'block';
          }
          if (rangeEndInput) {
            rangeEndInput.style.borderColor = 'var(--danger)';
            rangeEndInput.focus();
          }
          return;
        }
        if (rangeErrorMsg) rangeErrorMsg.style.display = 'none';
        if (rangeEndInput) rangeEndInput.style.borderColor = '';
        rangeConfig = [start, end];
        configuredQuestions = pool.slice(start - 1, end);
      } else if (selectedQuizMode === 'random') {
        let count = 20;
        if (randomCountInput && randomCountInput.value) {
          count = Number(randomCountInput.value) || randomCountConfig || 20;
        } else {
          count = randomCountConfig || 20;
        }
        count = Math.max(1, Math.min(pool.length, count));
        randomCountConfig = count;
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        configuredQuestions = pool.slice(0, count);
      } else {
        configuredQuestions = pool;
      }

      if (configuredQuestions.length === 0) {
        configuredQuestions = pool;
      }

      // Shuffle options for all questions if enabled (default: true)
      if (RAW_QUIZ.shuffleOptions !== false) {
        configuredQuestions = configuredQuestions.map((q) => {
          const shuf = shuffleQuestionOptions(q.options, q.correct);
          return {
            ...q,
            options: shuf.options,
            correct: shuf.correct,
          };
        });
      }

      currentIndex = 0;
      userAnswers = {};
      timer = selectedTimeLimit;
      startTime = Date.now();
      clearProgress();
      saveProgress();

      setupModal.style.display = 'none';
      resultsView.classList.remove('active');
      quizView.style.display = 'flex';

      renderQuestion();
    }

    function startTimer() {
      clearInterval(timerInterval);
      timer = selectedTimeLimit;
      updateTimerDisplay();

      timerInterval = setInterval(() => {
        timer--;
        updateTimerDisplay();
        if (timer <= 0) {
          clearInterval(timerInterval);
          if (autoAdvanceTimeout) {
            clearTimeout(autoAdvanceTimeout);
            autoAdvanceTimeout = null;
          }
          nextQuestion();
        }
      }, 1000);
    }

    function updateTimerDisplay() {
      const mins = Math.floor(timer / 60).toString().padStart(2, '0');
      const secs = (timer % 60).toString().padStart(2, '0');
      timerText.textContent = \`\${mins}:\${secs}\`;
      if (timer <= 5) {
        timerBadge.classList.add('timer-warning');
      } else {
        timerBadge.classList.remove('timer-warning');
      }
    }

    function renderQuestion() {
      const scrollArea = document.getElementById('quizScrollArea');
      if (scrollArea) scrollArea.scrollTop = 0;

      const q = configuredQuestions[currentIndex];
      questionTitle.innerHTML = formatMathText(q.question);

      const mediaBox = document.getElementById('questionMediaBox');
      const mediaImg = document.getElementById('questionMediaImg');
      if (mediaBox && mediaImg) {
        const photoSrc = q.photoFileId || q.imageUrl || null;
        if (photoSrc && (photoSrc.startsWith('http') || photoSrc.startsWith('data:image/'))) {
          mediaImg.src = photoSrc;
          mediaBox.style.display = 'block';
        } else {
          mediaImg.src = '';
          mediaBox.style.display = 'none';
        }
      }

      const questionCategory = document.getElementById('questionCategory');
      if (selectedQuizMode === 'range') {
        if (questionCategory) questionCategory.textContent = \`Oraliq: \${rangeConfig[0]}-\${rangeConfig[1]}\`;
        qIndexBadge.textContent = \`Asl savol: #\${q.originalIndex || (currentIndex + 1)}\`;
      } else if (selectedQuizMode === 'random') {
        if (questionCategory) questionCategory.textContent = \`Tasodifiy (\${configuredQuestions.length} ta)\`;
        qIndexBadge.textContent = \`Asl savol: #\${q.originalIndex || (currentIndex + 1)}\`;
      } else if (selectedQuizMode === 'mistakes') {
        if (questionCategory) questionCategory.textContent = \`Xatolar ustida ishlash\`;
        qIndexBadge.textContent = \`Asl savol: #\${q.originalIndex || (currentIndex + 1)}\`;
      } else {
        if (questionCategory) questionCategory.textContent = \`To'liq test\`;
        qIndexBadge.textContent = \`#\${currentIndex + 1}\`;
      }

      progressText.textContent = \`\${currentIndex + 1} / \${configuredQuestions.length}\`;
      progressBar.style.width = \`\${((currentIndex + 1) / configuredQuestions.length) * 100}%\`;

      prevBtn.style.visibility = currentIndex === 0 ? 'hidden' : 'visible';

      const isLast = currentIndex === configuredQuestions.length - 1;
      const nextBtnText = document.getElementById('nextBtnText');
      const nextBtnIcon = document.getElementById('nextBtnIcon');
      if (isLast) {
        if (finishBtn) finishBtn.style.display = 'none';
        if (nextBtnText) {
          nextBtnText.textContent = "Yakunlash";
          nextBtnText.style.display = "inline";
        }
        if (nextBtnIcon) {
          nextBtnIcon.innerHTML = '<polyline points="20 6 9 17 4 12"/>';
        }
      } else {
        if (finishBtn) finishBtn.style.display = 'inline-flex';
        if (nextBtnText) {
          nextBtnText.style.display = "none";
        }
        if (nextBtnIcon) {
          nextBtnIcon.innerHTML = '<path d="m9 18 6-6-6-6"/>';
        }
      }

      optionsContainer.innerHTML = '';
      const selectedAns = userAnswers[currentIndex];
      const hasAnswered = selectedAns !== undefined;

      q.options.forEach((opt, idx) => {
        const item = document.createElement('div');
        item.className = 'option-item';
        const letter = String.fromCharCode(65 + idx);

        if (selectedAns === idx) {
          item.classList.add('selected');
        }

        if (hasAnswered) {
          if (idx === q.correct) {
            item.classList.add('correct');
          } else if (selectedAns === idx) {
            item.classList.add('wrong');
          }
        }

        const optHtml = formatMathText(opt);

        item.innerHTML = \`
          <div class="option-letter">\${letter}</div>
          <div class="option-text">\${optHtml}</div>
        \`;

        item.addEventListener('click', () => {
          if (userAnswers[currentIndex] !== undefined) return;
          userAnswers[currentIndex] = idx;
          saveProgress();

          // Immediately highlight choices with correct / wrong styling
          const allItems = optionsContainer.querySelectorAll('.option-item');
          allItems.forEach((el, oIdx) => {
            if (oIdx === idx) el.classList.add('selected');
            if (oIdx === q.correct) {
              el.classList.add('correct');
            } else if (oIdx === idx) {
              el.classList.add('wrong');
            }
          });

          // Show explanation if exists
          if (q.explanation) {
            explanationText.innerHTML = formatMathText(q.explanation);
            explanationBox.classList.add('show');
          }

          // Timer continues running down without pausing!
          // Auto-advance to next question after 1.2s
          if (autoAdvanceTimeout) clearTimeout(autoAdvanceTimeout);
          autoAdvanceTimeout = setTimeout(() => {
            nextQuestion();
          }, 1200);
        });

        optionsContainer.appendChild(item);
      });

      if (hasAnswered && q.explanation) {
        explanationText.innerHTML = formatMathText(q.explanation);
        explanationBox.classList.add('show');
      } else {
        explanationBox.classList.remove('show');
      }

      if (!hasAnswered) {
        startTimer();
      } else {
        clearInterval(timerInterval);
      }
    }

    function nextQuestion() {
      if (autoAdvanceTimeout) {
        clearTimeout(autoAdvanceTimeout);
        autoAdvanceTimeout = null;
      }
      if (currentIndex < configuredQuestions.length - 1) {
        currentIndex++;
        saveProgress();
        renderQuestion();
      } else {
        finishQuiz();
      }
    }

    prevBtn.addEventListener('click', () => {
      if (autoAdvanceTimeout) {
        clearTimeout(autoAdvanceTimeout);
        autoAdvanceTimeout = null;
      }
      if (currentIndex > 0) {
        currentIndex--;
        saveProgress();
        renderQuestion();
      }
    });

    nextBtn.addEventListener('click', () => {
      if (autoAdvanceTimeout) {
        clearTimeout(autoAdvanceTimeout);
        autoAdvanceTimeout = null;
      }
      nextQuestion();
    });

    finishBtn.addEventListener('click', () => {
      if (autoAdvanceTimeout) {
        clearTimeout(autoAdvanceTimeout);
        autoAdvanceTimeout = null;
      }
      if (confirm("Haqiqatan ham testni yakunlamoqchimisiz?")) {
        finishQuiz();
      }
    });

    function finishQuiz() {
      if (autoAdvanceTimeout) {
        clearTimeout(autoAdvanceTimeout);
        autoAdvanceTimeout = null;
      }
      clearInterval(timerInterval);
      clearProgress();
      quizView.style.display = 'none';
      resultsView.classList.add('active');

      const total = configuredQuestions.length;
      let correct = 0;
      let wrong = 0;
      let skipped = 0;
      configuredQuestions.forEach((q, idx) => {
        if (userAnswers[idx] === undefined) {
          skipped++;
        } else if (userAnswers[idx] === q.correct) {
          correct++;
        } else {
          wrong++;
        }
      });
      const unmastered = wrong + skipped;
      const correctPercent = total > 0 ? Math.round((correct / total) * 100) : 0;
      const wrongPercent = total > 0 ? Math.round((wrong / total) * 100) : 0;
      const skippedPercent = total > 0 ? Math.max(0, 100 - correctPercent - wrongPercent) : 0;

      // Update ratio & tri-color progress bar
      const resultRatioText = document.getElementById('resultRatioText');
      if (resultRatioText) resultRatioText.textContent = \`\${correct} / \${total}\`;

      const resultBarCorrect = document.getElementById('resultBarCorrect');
      if (resultBarCorrect) resultBarCorrect.style.width = \`\${correctPercent}%\`;

      const resultBarWrong = document.getElementById('resultBarWrong');
      if (resultBarWrong) resultBarWrong.style.width = \`\${wrongPercent}%\`;

      const resultBarSkipped = document.getElementById('resultBarSkipped');
      if (resultBarSkipped) resultBarSkipped.style.width = \`\${skippedPercent}%\`;

      const resultPercentCorrectText = document.getElementById('resultPercentCorrectText');
      if (resultPercentCorrectText) resultPercentCorrectText.textContent = \`\${correctPercent}% to'g'ri\`;

      const resultPercentWrongText = document.getElementById('resultPercentWrongText');
      if (resultPercentWrongText) resultPercentWrongText.textContent = \`\${wrongPercent}% xato\`;

      const resultPercentSkippedText = document.getElementById('resultPercentSkippedText');
      if (resultPercentSkippedText) {
        if (skipped > 0) {
          resultPercentSkippedText.style.display = 'inline';
          resultPercentSkippedText.textContent = \`\${skippedPercent}% belgilanmagan\`;
        } else {
          resultPercentSkippedText.style.display = 'none';
        }
      }

      const statCorrect = document.getElementById('statCorrect');
      if (statCorrect) statCorrect.textContent = correct;

      const statWrong = document.getElementById('statWrong');
      if (statWrong) statWrong.textContent = wrong;

      const statSkipped = document.getElementById('statSkipped');
      if (statSkipped) statSkipped.textContent = skipped;

      const statTotal = document.getElementById('statTotal');
      if (statTotal) statTotal.textContent = total;

      const finalPercent = document.getElementById('finalPercent');
      if (finalPercent) finalPercent.textContent = \`\${correctPercent}%\`;

      const scoreCircle = document.getElementById('scoreCircle');
      if (scoreCircle) {
        const angle = Math.round((correctPercent / 100) * 360);
        scoreCircle.style.setProperty('--score-angle', \`\${angle}deg\`);
      }

      const retryMistakesBtn = document.getElementById('retryMistakesBtn');
      const mistakesCountLabel = document.getElementById('mistakesCountLabel');
      if (retryMistakesBtn) {
        if (wrong > 0) {
          retryMistakesBtn.style.display = 'flex';
          if (mistakesCountLabel) mistakesCountLabel.textContent = wrong;
        } else {
          retryMistakesBtn.style.display = 'none';
        }
      }

      const reviewSection = document.getElementById('reviewSection');
      if (reviewSection) reviewSection.style.display = 'none';
      const toggleReviewText = document.getElementById('toggleReviewText');
      if (toggleReviewText) toggleReviewText.textContent = "📋 Javoblarni batafsil ko'rish";

      // Populate Answers Grid (1, 2, 3...)
      const answersGrid = document.getElementById('answersGrid');
      if (answersGrid) {
        answersGrid.innerHTML = '';
        configuredQuestions.forEach((q, idx) => {
          const isSkipped = userAnswers[idx] === undefined;
          const isRight = !isSkipped && userAnswers[idx] === q.correct;
          const tileBorder = isRight ? 'rgba(16, 185, 129, 0.4)' : (isSkipped ? 'rgba(245, 158, 11, 0.45)' : 'rgba(239, 68, 68, 0.4)');
          const tileBg = isRight ? 'rgba(16, 185, 129, 0.12)' : (isSkipped ? 'var(--warning-bg)' : 'rgba(239, 68, 68, 0.12)');
          const tileColor = isRight ? 'var(--success)' : (isSkipped ? 'var(--warning)' : 'var(--danger)');
          const tile = document.createElement('button');
          tile.type = 'button';
          tile.textContent = idx + 1;
          tile.style.cssText = \`
            padding: 10px 4px;
            border-radius: 8px;
            font-weight: 700;
            font-size: 0.95rem;
            border: 1px solid \${tileBorder};
            background: \${tileBg};
            color: \${tileColor};
            cursor: pointer;
            transition: all 0.2s ease;
          \`;
          tile.addEventListener('click', () => {
            if (reviewSection) reviewSection.style.display = 'flex';
            if (toggleReviewText) toggleReviewText.textContent = "▲ Tahlilni yopish";
            const itemEl = document.getElementById('review-item-' + idx);
            if (itemEl) {
              itemEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
              itemEl.style.boxShadow = '0 0 0 2px var(--accent)';
              setTimeout(() => { itemEl.style.boxShadow = 'none'; }, 1500);
            }
          });
          answersGrid.appendChild(tile);
        });
      }

      const reviewContainer = document.getElementById('reviewContainer');
      if (reviewContainer) {
        reviewContainer.innerHTML = '';
        configuredQuestions.forEach((q, idx) => {
          const isSkipped = userAnswers[idx] === undefined;
          const isRight = !isSkipped && userAnswers[idx] === q.correct;
          const itemColor = isRight ? 'var(--success)' : (isSkipped ? 'var(--warning)' : 'var(--danger)');
          const div = document.createElement('div');
          div.id = 'review-item-' + idx;
          div.style.cssText = \`padding: 12px; border-radius: 10px; background: rgba(255,255,255,0.03); border: 1px solid \${itemColor}; transition: box-shadow 0.3s ease;\`;
          const origLabel = q.originalIndex ? \` <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">(Asl #\${q.originalIndex})</span>\` : '';
          const reviewPhotoSrc = q.photoFileId || q.imageUrl || null;
          const reviewPhotoHtml = (reviewPhotoSrc && (reviewPhotoSrc.startsWith('http') || reviewPhotoSrc.startsWith('data:image/')))
            ? \`<div style="margin: 8px 0; text-align: center;"><img src="\${escapeHtml(reviewPhotoSrc)}" style="max-width: 100%; max-height: 200px; border-radius: 8px; object-fit: contain;" /></div>\`
            : '';
          div.innerHTML = \`
            <div style="font-weight: 700; font-size: 0.9rem; margin-bottom: 6px;">\${idx + 1}. \${formatMathText(q.question)}\${origLabel}</div>
            \${reviewPhotoHtml}
            <div style="font-size: 0.82rem; color: \${itemColor};">
              Sizning javobingiz: \${!isSkipped ? formatMathText(q.options[userAnswers[idx]]) : "Belgilanmagan"}
            </div>
            \${!isRight ? \`<div style="font-size: 0.82rem; color: var(--success); margin-top: 2px;">To'g'ri javob: \${formatMathText(q.options[q.correct])}</div>\` : ''}
          \`;
          reviewContainer.appendChild(div);
        });
      }
    }

    const retryQuizBtn = document.getElementById('retryQuizBtn');
    if (retryQuizBtn) {
      retryQuizBtn.addEventListener('click', () => {
        wizardStep = 1;
        wizardTitle.textContent = "1-bosqich: Test Sozlamalari";
        wizardStepBadge.textContent = "1 / 2 bosqich";
        step1Container.style.display = 'flex';
        step2Container.style.display = 'none';
        wizardBackBtn.style.display = 'none';
        const btnSpan = wizardNextBtn.querySelector('span');
        if (btnSpan) btnSpan.textContent = "Keyingisi";
        const modalBody = document.querySelector('.modal-body');
        if (modalBody) modalBody.scrollTop = 0;
        selectMode(selectedQuizMode === 'mistakes' ? 'full' : selectedQuizMode);
        resultsView.classList.remove('active');
        setupModal.style.display = 'flex';
      });
    }

    const retryMistakesBtn = document.getElementById('retryMistakesBtn');
    if (retryMistakesBtn) {
      retryMistakesBtn.addEventListener('click', () => {
        const mistakes = configuredQuestions.filter((q, idx) => userAnswers[idx] !== undefined && userAnswers[idx] !== q.correct);
        if (mistakes.length === 0) {
          alert("Tabriklaymiz! Sizda birorta ham xato yo'q!");
          return;
        }
        configuredQuestions = mistakes.map((q) => {
          if (RAW_QUIZ.shuffleOptions !== false) {
            const shuf = shuffleQuestionOptions(q.options, q.correct);
            return {
              ...q,
              options: shuf.options,
              correct: shuf.correct,
            };
          }
          return { ...q };
        });
        currentIndex = 0;
        userAnswers = {};
        clearProgress();
        selectedQuizMode = 'mistakes';
        startTime = Date.now();
        resultsView.classList.remove('active');
        quizView.style.display = 'flex';
        renderQuestion();
      });
    }

    const toggleReviewBtn = document.getElementById('toggleReviewBtn');
    if (toggleReviewBtn) {
      toggleReviewBtn.addEventListener('click', () => {
        const reviewSection = document.getElementById('reviewSection');
        const toggleReviewText = document.getElementById('toggleReviewText');
        if (!reviewSection) return;
        const isHidden = reviewSection.style.display === 'none' || getComputedStyle(reviewSection).display === 'none';
        if (isHidden) {
          reviewSection.style.display = 'flex';
          if (toggleReviewText) toggleReviewText.textContent = "▲ Tahlilni yopish";
        } else {
          reviewSection.style.display = 'none';
          if (toggleReviewText) toggleReviewText.textContent = "📋 Javoblarni batafsil ko'rish";
        }
      });
    }

    themeToggle.addEventListener('click', () => {
      const currentTheme = document.body.getAttribute('data-theme');
      const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
      document.body.setAttribute('data-theme', newTheme);
    });

    const jsWarn = document.getElementById('jsWarningBanner');
    if (jsWarn) jsWarn.style.display = 'none';

    initWizard();
  </script>
</body>
</html>`;
}

