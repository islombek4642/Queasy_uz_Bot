// tgcloud/endpoints/send_quiz_html.js
import * as sdkModule from 'sdk';
import { EndpointError } from 'sdk';
import { isUserAdmin } from '../lib/services/admin_service.js';
import { getQuizById } from '../lib/services/quiz_service.js';
import { generateQuizHtml } from '../lib/templates/quiz_html_template.js';

const api = sdkModule.api || sdkModule.default?.api;
const InputFile = sdkModule.InputFile || sdkModule.default?.InputFile;

function escapeHtml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!callerId) {
    throw new EndpointError('Unauthorized', { code: 'UNAUTHORIZED' });
  }

  const quizId = parseInt(input?.quizId, 10);
  if (!quizId) {
    throw new EndpointError('Invalid quiz ID', { code: 'INVALID_ID' });
  }

  const quiz = await getQuizById(quizId);
  if (!quiz) {
    throw new EndpointError('Quiz not found', { code: 'NOT_FOUND' });
  }

  const isAdmin = isUserAdmin(callerId);
  const isPublic = Boolean(quiz.isPublic);
  const isOwner = Number(quiz.ownerId) === callerId;
  if (!isPublic && !isOwner && !isAdmin) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  const questions = Array.isArray(quiz.questions) ? quiz.questions : [];
  if (questions.length === 0) {
    throw new EndpointError('Quiz has no questions', { code: 'EMPTY_QUIZ' });
  }

  if (!api || typeof api.sendDocument !== 'function' || typeof InputFile !== 'function') {
    throw new EndpointError('Bot file delivery unavailable', { code: 'UNAVAILABLE' });
  }

  const html = generateQuizHtml({ quiz, questions });
  const safeBase =
    String(quiz.title || 'quiz')
      .replace(/[^a-zA-Z0-9а-яА-ЯёЁўқғҳЎҚҒҲ\s_-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 40) || 'quiz';
  const filename = `${safeBase}.html`;

  await api.sendDocument({
    chat_id: callerId,
    document: new InputFile(new TextEncoder().encode(html), filename, {
      type: 'text/html; charset=utf-8',
    }),
    caption: `📄 <b>${escapeHtml(quiz.title)}</b>\n\n🌐 <i>Oflayn yechish uchun Chrome yoki Safari brauzerida oching.</i>`,
    parse_mode: 'HTML',
  });

  return { sent: true, filename };
}

