// src/services/quizService.js
import { callEndpoint } from './api.js';
import {
  EP_GET_INITIAL_DATA,
  EP_GET_QUIZ_DETAIL,
  EP_START_SOLO_SESSION,
  EP_SUBMIT_SOLO_RESULT,
  EP_GET_LEADERBOARD,
  EP_GET_GROUP_SESSIONS,
  EP_SAVE_QUIZ,
  EP_DELETE_QUIZ,
  EP_UPDATE_QUIZ,
  EP_GET_USER_MISTAKES,
  EP_GET_KIUT_CATALOG,
  EP_CLONE_QUIZ,
  EP_CREATE_TOURNAMENT,
  EP_GET_TOURNAMENT_DETAILS,
  EP_SUBMIT_TOURNAMENT_RESULT,
  EP_CREATE_LIVE_ROOM,
  EP_GET_LIVE_ROOM_STATE,
  EP_START_LIVE_ROOM,
  EP_SUBMIT_LIVE_ROOM_RESULT,
  EP_FINISH_LIVE_ROOM,
  EP_TOGGLE_LIVE_READY,
  EP_GET_ADMIN_DASHBOARD,
  EP_GET_ADMIN_ENTITIES,
} from '../constants/endpoints.js';



export async function fetchInitialData() {
  return await callEndpoint(EP_GET_INITIAL_DATA);
}

export async function fetchQuizDetail(quizId) {
  return await callEndpoint(EP_GET_QUIZ_DETAIL, { quizId });
}

export async function startSoloSession(payload) {
  return await callEndpoint(EP_START_SOLO_SESSION, payload);
}

export async function submitSoloResult(payload) {
  return await callEndpoint(EP_SUBMIT_SOLO_RESULT, payload);
}

export async function fetchLeaderboard(timeframe = 'all') {
  return await callEndpoint(EP_GET_LEADERBOARD, { timeframe });
}

export async function fetchGroupSessions() {
  return await callEndpoint(EP_GET_GROUP_SESSIONS);
}

export async function saveCustomQuiz(quizData) {
  return await callEndpoint(EP_SAVE_QUIZ, quizData);
}

export async function deleteQuiz(quizId) {
  return await callEndpoint(EP_DELETE_QUIZ, { quizId });
}

export async function updateQuiz(payload) {
  return await callEndpoint(EP_UPDATE_QUIZ, payload);
}

export async function fetchUserMistakes() {
  return await callEndpoint(EP_GET_USER_MISTAKES);
}

export async function fetchKiutCatalog(categoryPath = '', search = '') {
  return await callEndpoint(EP_GET_KIUT_CATALOG, { categoryPath, search });
}

export async function cloneQuiz(quizId) {
  return await callEndpoint(EP_CLONE_QUIZ, { quizId });
}

export async function createTournament(quizId, modeConfig = null) {
  return await callEndpoint(EP_CREATE_TOURNAMENT, { quizId, modeConfig });
}

export async function fetchTournamentDetails(shareCode) {
  return await callEndpoint(EP_GET_TOURNAMENT_DETAILS, { shareCode });
}

export async function submitTournamentResult(payload) {
  return await callEndpoint(EP_SUBMIT_TOURNAMENT_RESULT, payload);
}

export async function createLiveRoom(quizId, modeConfig = null) {
  return await callEndpoint(EP_CREATE_LIVE_ROOM, { quizId, modeConfig });
}

export async function fetchLiveRoomState(roomCode, options = {}) {
  return await callEndpoint(EP_GET_LIVE_ROOM_STATE, { roomCode, ...(options?.light ? { light: true } : {}) });
}

export async function startLiveRoom(roomCode, modeConfig = null) {
  return await callEndpoint(EP_START_LIVE_ROOM, { roomCode, modeConfig });
}

export async function fetchLiveQuestion(roomCode, questionIndex) {
  return await callEndpoint('get_live_question', { roomCode, questionIndex });
}

export async function submitLiveAnswer(payload) {
  return await callEndpoint('submit_live_answer', payload);
}

export async function submitLiveRoomResult(payload) {
  return await callEndpoint(EP_SUBMIT_LIVE_ROOM_RESULT, payload);
}

export async function finishLiveRoom(roomCode, status = 'finished') {
  return await callEndpoint(EP_FINISH_LIVE_ROOM, { roomCode, status });
}

export async function toggleLiveReady(roomCode, isReady, userId = null) {
  return await callEndpoint(EP_TOGGLE_LIVE_READY, { roomCode, isReady, userId });
}

export async function fetchAdminDashboard() {
  return await callEndpoint(EP_GET_ADMIN_DASHBOARD);
}

export async function fetchAdminEntities({ type = 'users', page = 0, pageSize = 20, search = '', sortBy = 'recent', userId = null, category = null } = {}) {
  const payload = { type, page, pageSize, search, sortBy };
  if (userId !== null && userId !== undefined) payload.userId = userId;
  if (category) payload.category = category;
  return await callEndpoint(EP_GET_ADMIN_ENTITIES, payload);
}

export async function sendQuizHtmlToChat(quizId) {
  return await callEndpoint('send_quiz_html', { quizId });
}

export async function fetchFlashcardDecks() {
  return await callEndpoint('flashcards', { action: 'list' });
}

export async function fetchFlashcardDeck(deckId) {
  return await callEndpoint('flashcards', { action: 'get', deckId });
}

export async function parseFlashcardFile(fileName, base64) {
  return await callEndpoint('flashcards', { action: 'parse_file', fileName, base64 });
}

export async function parseFlashcardText(text) {
  return await callEndpoint('flashcards', { action: 'parse_text', text });
}

export async function saveFlashcardDeck({ title, cards, flipDefault = false }) {
  return await callEndpoint('flashcards', { action: 'save', title, cards, flipDefault });
}

export async function updateFlashcardProgress(deckId, masteredIds, flipDefault) {
  return await callEndpoint('flashcards', { action: 'progress', deckId, masteredIds, flipDefault });
}

export async function deleteFlashcardDeck(deckId) {
  return await callEndpoint('flashcards', { action: 'delete', deckId });
}

export async function fetchSubscriptionStatus() {
  return await callEndpoint('subscription', { action: 'status' });
}

export async function createSubscriptionBill(tierDays, returnUrl = '') {
  return await callEndpoint('subscription', { action: 'create_bill', tierDays, returnUrl });
}

export async function checkSubscriptionBill(billId) {
  return await callEndpoint('subscription', { action: 'check_bill', billId });
}

export async function redeemSubscriptionPromo(code) {
  return await callEndpoint('subscription', { action: 'redeem_promo', code });
}

export async function adminFetchSubConfig() {
  return await callEndpoint('subscription', { action: 'admin_get_config' });
}

export async function adminSetSubRollout(mode) {
  return await callEndpoint('subscription', { action: 'admin_set_rollout', mode });
}

export async function adminSetTezCheckKey(apiKey) {
  return await callEndpoint('subscription', { action: 'admin_set_tezcheck_key', apiKey });
}

export async function adminTestTezCheck() {
  return await callEndpoint('subscription', { action: 'admin_test_tezcheck' });
}

export async function adminListPromos() {
  return await callEndpoint('subscription', { action: 'admin_list_promos' });
}

export async function adminCreatePromo(payload) {
  return await callEndpoint('subscription', { action: 'admin_create_promo', ...payload });
}

export async function adminDeactivatePromo(code) {
  return await callEndpoint('subscription', { action: 'admin_deactivate_promo', code });
}

export async function adminTogglePromo(code, isActive) {
  return await callEndpoint('subscription', { action: 'admin_toggle_promo', code, isActive });
}

export async function adminDeletePromo(code) {
  return await callEndpoint('subscription', { action: 'admin_delete_promo', code });
}

export async function adminUpdatePromo(payload) {
  return await callEndpoint('subscription', { action: 'admin_update_promo', ...payload });
}

export async function adminFetchSubOverview(params = {}) {
  return await callEndpoint('subscription', { action: 'admin_overview', ...params });
}

export async function adminLookupSubUser(query) {
  return await callEndpoint('subscription', { action: 'admin_lookup_user', query });
}

export async function adminGrantSub({ telegramId, days, aiQuota }) {
  return await callEndpoint('subscription', { action: 'admin_grant_sub', telegramId, days, aiQuota });
}

export async function adminRevokeSub(telegramId) {
  return await callEndpoint('subscription', { action: 'admin_revoke_sub', telegramId });
}



