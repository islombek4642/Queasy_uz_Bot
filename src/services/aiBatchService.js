// src/services/aiBatchService.js
// Admin-only API client for Claude Opus 5.5 Message Batches resolution
import { callEndpoint } from './api.js';

export async function listAiBatches(limit = 20, page = 0) {
  return callEndpoint('ai_batch', { action: 'list', limit, page });
}

export async function listMyAiBatches(limit = 10) {
  return callEndpoint('ai_batch', { action: 'list', mineOnly: true, limit });
}

export async function getAiBatch(jobId) {
  return callEndpoint('ai_batch', { action: 'get', jobId });
}

export async function startAiBatch(jobId) {
  return callEndpoint('ai_batch', { action: 'start', jobId });
}

export async function syncAiBatch(jobId, lang) {
  const payload = { action: 'sync', jobId };
  if (lang) payload.lang = lang;
  return callEndpoint('ai_batch', payload);
}

export async function exportAiBatchTxt(jobId, sendToChat = true) {
  return callEndpoint('ai_batch', { action: 'export_txt', jobId, sendToChat });
}

export async function deleteAiBatch(jobId) {
  return callEndpoint('ai_batch', { action: 'delete', jobId });
}

