// ==========================================================
// NexaMatch — app principal (Firebase + tempo real)
//
// Tudo que aparece na tela vem do Firestore e se atualiza sozinho
// (onSnapshot): novos perfis, curtidas, matches, mensagens e avisos
// chegam sem precisar apertar F5.
//
//   users/{uid}                perfil público
//   accounts/{uid}             dados privados (filtro, último aviso lido)
//   likes/{de}_{para}          curtidas
//   matches/{uidA}_{uidB}      matches (+ subcoleção messages) — conversa grátis
//   chats/{uidA}_{uidB}        conversa sem match, homem ↔ mulher (+ messages)
//   wallets/{uid}              saldo do homem para mensagens pagas
// ==========================================================
import { Auth } from './auth.js';
import {
    auth, db,
    doc, collection, query, where, orderBy, limitToLast,
    getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot,
    writeBatch, runTransaction, serverTimestamp, increment, deleteUser, callFunction
} from './firebase.js';
import { DEFAULT_COUNTRY, COUNTRIES, cleanCountry, countryName, flagHtml, countryOptionsHtml } from './countries.js';
import { createCityPicker, isBrazilianPlace } from './places.js';

// País: se o perfil ainda não tem país salvo mas o local é "Cidade, UF" (estado brasileiro), conta como Brasil
const BR_UFS = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
function inferCountry(data) {
    const saved = cleanCountry(data && data.country);
    if (saved) return saved;
    const match = String((data && data.location) || '').match(/(?:,|\/|\s-\s|-)\s*([A-Za-z]{2})\s*$/);
    return match && BR_UFS.has(match[1].toUpperCase()) ? 'BR' : '';
}

// Gêneros disponíveis (para o filtro do Descobrir)
const GENDERS = [
    { id: 'mulher', label: 'Mulheres' },
    { id: 'homem', label: 'Homens' },
    { id: 'outro', label: 'Não-binário e outros' }
];
const ALL_GENDER_IDS = GENDERS.map(g => g.id);

// ---------- Mensagem paga ----------
// Homem → mulher que ainda NÃO o curtiu: ele paga por mensagem (texto ou foto) e o valor vai para ela.
// Se ela curtiu ele, ou se houve match, a conversa é grátis.
const MESSAGE_PRICE_CENTS = 200;          // R$ 2,00 por mensagem (mude aqui)
const TOPUP_OPTIONS = [1000, 2000, 5000]; // valores de recarga
const PAYMENTS_TEST_MODE = true;          // true = saldo de mentira, sem dinheiro real
const formatMoney = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// ---------- Quem está logado ----------
// Sem login, vai para a tela de entrada e o resto do arquivo nem chega a rodar
// Rota do navegador: se a pessoa abrir /perfil, /matches... sem estar logada, o login devolve para lá
try {
    if (['/perfil', '/matches', '/mensagens', '/avisos'].includes(location.pathname.replace(/\/+$/, ''))) {
        sessionStorage.setItem('nx_after_login', location.pathname.replace(/\/+$/, ''));
    }
} catch (error) { /* sem sessionStorage: só não volta sozinho depois do login */ }

const currentUser = await Auth.requireAuth('login.html');
const myId = currentUser.uid;
const userRef = doc(db, 'users', myId);
const accountRef = doc(db, 'accounts', myId);

// Escapa texto para que o que as pessoas digitam nunca vire HTML
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Timestamp do Firestore (ou número) em milissegundos
function toMillis(value) {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    return typeof value.toMillis === 'function' ? value.toMillis() : 0;
}

function normalizeInterestedIn(list) {
    const valid = Array.isArray(list) ? list.filter(g => ALL_GENDER_IDS.includes(g)) : [];
    // sem escolha salva: mostra todos os gêneros
    return valid.length ? valid : [...ALL_GENDER_IDS];
}

// ---------- Meu perfil (carregado do Firestore) ----------
let myGender = 'outro';
let notifSeenAt = 0; // até quando os avisos já foram vistos
let matchesSeenAt = 0; // até quando os matches já foram vistos (zera o contador do menu)
let hiddenLikes = {};  // id da pessoa -> quando você desfez o match (esconde o aviso "curtiu você" antigo)

const readHiddenLikes = raw => {
    const out = {};
    if (raw && typeof raw === 'object') {
        Object.entries(raw).forEach(([id, value]) => {
            const time = Number(value);
            if (time > 0) out[id] = time;
        });
    }
    return out;
};
// ---------- Constantes usadas já no carregamento do perfil ----------
// (precisam ficar ANTES dele: const só existe depois da linha em que é declarada)
const MAX_EXTRA_PHOTOS = 5; // fotos extras do perfil (galeria)
const isOwnPhoto = url => /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url) && url.length <= 330000;
const USERNAME_RE = /^[a-z0-9][a-z0-9._]{1,18}[a-z0-9]$/;      // 3 a 20: letras minúsculas, números, ponto e _
const RESERVED_USERNAMES = ['admin', 'nexamatch', 'suporte', 'support', 'ajuda', 'perfil', 'login', 'u'];

let profileLoaded = false; // só deixa salvar se o perfil foi lido do Firebase (evita apagar dados por erro de rede/regras)
let myProfile = { username: '', name: '', age: '', location: '', country: '', locationVerified: false, bio: '', interests: [], photo: '', photos: [], interestedIn: [...ALL_GENDER_IDS] };

async function loadMyProfile() {
  try {
    const [userSnap, accountSnap] = await Promise.all([getDoc(userRef), getDoc(accountRef)]);
    const publicData = userSnap.exists() ? userSnap.data() : {};
    const privateData = accountSnap.exists() ? accountSnap.data() : {};

    myGender = ALL_GENDER_IDS.includes(publicData.gender) ? publicData.gender : 'outro';
    notifSeenAt = toMillis(privateData.notifSeenAt);
    matchesSeenAt = toMillis(privateData.matchesSeenAt);
    hiddenLikes = readHiddenLikes(privateData.hiddenLikes);
    clearedChats = { ...(privateData.clearedChats || {}) };
    myProfile = {
        username: cleanUsername(publicData.username),
        name: String(publicData.name || currentUser.name || '').slice(0, 40),
        age: publicData.age ? Number(publicData.age) : '',
        location: String(publicData.location || ''),
        country: cleanCountry(publicData.country),
        locationVerified: publicData.locationVerified === true,
        bio: String(publicData.bio || ''),
        interests: Array.isArray(publicData.interests) ? publicData.interests.map(String).slice(0, 8) : [],
        photo: String(publicData.photo || ''),
        photos: Array.isArray(publicData.photos) ? publicData.photos.map(String).filter(isOwnPhoto).slice(0, MAX_EXTRA_PHOTOS) : [],
        interestedIn: normalizeInterestedIn(privateData.interestedIn)
    };

    // Idade vem da data de nascimento informada no cadastro
    if (!myProfile.age && privateData.birthDate) {
        const accountAge = Auth.ageFromBirthDate(privateData.birthDate);
        if (accountAge >= 18 && accountAge <= 99) myProfile.age = accountAge;
    }
    profileLoaded = true;
} catch (error) {
    console.error('Não consegui carregar seu perfil:', error);
    myProfile.name = String(currentUser.name || '').slice(0, 40);
}
}
await loadMyProfile();

// Se o perfil não tinha carregado (rede/Firebase), tenta de novo. Se conseguir, a tela é refeita com os
// dados salvos e a gravação atual é cancelada, para nunca gravar campos em branco por cima do perfil.
async function ensureProfileLoaded(say) {
    if (profileLoaded) return true;
    await loadMyProfile();
    if (!profileLoaded) {
        say('Sem conexão com o Firebase agora. Tente de novo em instantes.');
        return false;
    }
    draftInterests = [...myProfile.interests];
    draftPhoto = myProfile.photo;
    draftPhotos = [...myProfile.photos];
    renderMyProfile();
    updateUsernameHint();
    say('Seu perfil foi carregado. Confira os dados e salve de novo.');
    return false;
}

let draftInterests = [...myProfile.interests]; // interesses em edição
let draftPhoto = myProfile.photo;              // foto em edição
let draftPhotos = [...myProfile.photos];       // fotos extras em edição

// ---------- Estado em tempo real ----------
let profiles = [];                  // outras pessoas cadastradas (sem quem EU bloqueei; quem me bloqueou fica só nas conversas antigas)
let rawProfiles = [];               // todas as pessoas, inclusive bloqueadas (usado na lista de bloqueados)
const blockedByMe = new Map();      // quem eu bloqueei -> quando
const blockedMe = new Set();        // quem me bloqueou: some do Descobrir/Matches/Avisos, e a conversa antiga fica travada
const likedProfiles = new Set();    // quem você curtiu
const incomingLikes = new Map();    // quem curtiu você -> quando
let matchByUser = new Map();        // id da pessoa -> { id, createdAt, lastMessage, unread }
let chatByUser = new Map();         // conversas sem match (chats/): mesmo formato
let walletCents = 0;                // meu saldo (homem)
let earnedCents = 0;                // quanto ganhei com mensagens pagas (mulher)
let paidMessages = 0;               // quantas mensagens pagas recebi
let currentThread = [];             // mensagens da conversa aberta
let threadUnsub = null;
let notifBaseline = null;           // destaca o que é novo enquanto a tela de avisos está aberta
const unsubscribers = [];
const loaded = { users: false, likes: false, incoming: false, matches: false, chats: false, wallet: false, blocks: false, blocksMe: false };

const grid = document.getElementById('profiles-grid');
const detail = document.getElementById('profile-detail');
const matchesContent = document.getElementById('matches-content');
const matchesBadge = document.getElementById('matches-badge');
const messagesContent = document.getElementById('messages-content');
const messagesBadge = document.getElementById('messages-badge');
const notificationsContent = document.getElementById('notifications-content');
const notificationsBadge = document.getElementById('notifications-badge');
const toast = document.getElementById('toast');
let currentProfileId = null; // perfil aberto na página de detalhe
let previousPage = 'descobrir'; // de onde a pessoa veio (para o botão Voltar)
let toastTimer = null;
let currentChatId = null; // conversa aberta em Mensagens

const findProfile = id => profiles.find(p => p.id === id);
// Bloqueio vale nos dois sentidos: quem bloqueia e quem foi bloqueado deixam de se ver
const isBlocked = id => blockedByMe.has(id) || blockedMe.has(id);
function rebuildProfiles() {
    profiles = rawProfiles.slice();
}
// Pessoas que aparecem em Descobrir, contagens etc. (quem me bloqueou fica de fora)
const publicProfiles = () => profiles.filter(p => !isBlocked(p.id));
const hasConversation = id => matchByUser.has(id) || chatByUser.has(id);
// A pessoa curte você
const likesYouNow = profile => Boolean(profile && incomingLikes.has(profile.id));
// Match = as duas curtidas existem e o documento do match já foi criado
const isMatch = id => likedProfiles.has(id) && incomingLikes.has(id) && matchByUser.has(id);
const getMatches = () => [...matchByUser.keys()].filter(id => isMatch(id) && !isBlocked(id)).map(findProfile).filter(Boolean);
const getPending = () => [...likedProfiles].filter(id => !incomingLikes.has(id)).map(findProfile).filter(Boolean);

// ---------- Quem pode conversar e quem paga ----------
// Só existe regra de pagamento entre um homem e uma mulher
function chatPair(otherId) {
    const other = findProfile(otherId);
    if (!other) return null;
    if (myGender === 'homem' && other.gender === 'mulher') return { manId: myId, womanId: otherId };
    if (myGender === 'mulher' && other.gender === 'homem') return { manId: otherId, womanId: myId };
    return null;
}

// O homem paga quando NÃO há match e a mulher ainda não o curtiu
function manPays(otherId) {
    if (!chatPair(otherId) || isMatch(otherId)) return false;
    return myGender === 'homem' ? !incomingLikes.has(otherId) : !likedProfiles.has(otherId);
}

// Quanto eu pago para falar com essa pessoa agora (só o homem paga)
const priceFor = otherId => (myGender === 'homem' && manPays(otherId) ? MESSAGE_PRICE_CENTS : 0);

// Onde a conversa está: matches/ (grátis) ou chats/
function conversationFor(otherId) {
    if (isMatch(otherId)) return { ...matchByUser.get(otherId), col: 'matches' };
    const chat = chatByUser.get(otherId);
    return chat ? { ...chat, col: 'chats' } : null;
}

function canChat(otherId) {
    // bloqueio (de qualquer lado): a conversa antiga continua na lista, só que travada (ver chatLocked)
    if (isBlocked(otherId)) return hasConversation(otherId);
    if (isMatch(otherId)) return true;
    if (!chatPair(otherId)) return false;
    if (chatByUser.has(otherId)) return true;
    // homem pode puxar conversa (paga ou grátis); mulher só com quem ela curtiu
    return myGender === 'homem' || likedProfiles.has(otherId);
}

// Conversas da lista: matches + conversas sem match (+ a que está aberta e ainda não tem mensagem)
function getConversations() {
    const ids = new Set(getMatches().map(profile => profile.id));
    matchByUser.forEach((m, id) => { if (isBlocked(id) && findProfile(id)) ids.add(id); });
    chatByUser.forEach((chat, id) => { if (findProfile(id) && canChat(id)) ids.add(id); });
    if (currentChatId && findProfile(currentChatId) && canChat(currentChatId)) ids.add(currentChatId);
    return [...ids].map(findProfile).filter(Boolean);
}

// ---------- Perfis das outras pessoas ----------
// Foto: só aceita imagem embutida ou link https
const safePhoto = url =>
    /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url) || /^https:\/\/[^\s"'<>]+$/.test(url)
        ? url
        : '';


// Sem foto: fundo vinho com a inicial (mesmo visual do perfil)
function placeholderPhoto(name) {
    const initial = escapeHtml((String(name).trim()[0] || '?').toUpperCase());
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">'
        + '<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#d46d8a"/><stop offset="0.55" stop-color="#7a1f45"/><stop offset="1" stop-color="#35071c"/></linearGradient></defs>'
        + '<rect width="400" height="400" fill="url(#g)"/>'
        + `<text x="200" y="245" font-size="132" font-family="Georgia, serif" fill="#ffffff" text-anchor="middle">${initial}</text>`
        + '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// Tudo que vem de outras pessoas é escapado aqui, uma vez só,
// para poder entrar com segurança nos modelos de HTML da tela.
// ---------- Username (o link do perfil: seusite/@username) ----------
function cleanUsername(value) {
    const name = String(value || '').trim().toLowerCase().replace(/^@/, '');
    return USERNAME_RE.test(name) ? name : '';
}
// username da pessoa (vazio se ela ainda não escolheu): o link dela é seusite/@username
function profileKeyOf(id) {
    const p = findProfile(id);
    return (p && p.username) || '';
}
// transforma o que veio no link em uma pessoa: { me: true } | { id } | null
function resolveProfileKey(key) {
    const k = String(key || '').trim().toLowerCase().replace(/^@/, '');
    if (!k) return null;
    if (myProfile.username && k === myProfile.username) return { me: true };
    const p = profiles.find(x => x.username === k);
    return p ? { id: p.id } : null;
}
function myProfileLink() {
    return myProfile.username ? location.origin + '/@' + myProfile.username : '';
}
async function copyMyLink() {
    const url = myProfileLink();
    if (!url) { showToast('Escolha e salve um username para ter seu link.'); return; }
    try { await navigator.clipboard.writeText(url); }
    catch (e) {
        const t = document.createElement('textarea');
        t.value = url; document.body.appendChild(t); t.select();
        try { document.execCommand('copy'); } catch (e2) {}
        t.remove();
    }
    showToast('Seu link foi copiado!');
}
function updateUsernameHint() {
    const input = document.getElementById('me-username-input');
    const hint = document.getElementById('me-username-hint');
    if (!input || !hint) return;
    const raw = input.value.trim().toLowerCase().replace(/^@/, '');
    const ok = !raw || (USERNAME_RE.test(raw) && !RESERVED_USERNAMES.includes(raw));
    hint.classList.toggle('bad', !ok);
    hint.textContent = !raw
        ? 'Escolha um username para ter seu link: ' + location.host + '/@seu.username'
        : ok ? 'Seu link: ' + location.host + '/@' + raw
             : 'Use 3 a 20 letras minúsculas, números, ponto ou _ (sem começar ou terminar com ponto/_).';
}

function normalizeProfile(id, data) {
    const name = String(data.name || 'Sem nome').slice(0, 40);
    return {
        id,
        gender: ALL_GENDER_IDS.includes(data.gender) ? data.gender : 'outro',
        username: cleanUsername(data.username),
        name: escapeHtml(name),
        age: Number(data.age) || '',
        location: escapeHtml(String(data.location || '').slice(0, 60) || 'Local não informado'),
        country: inferCountry(data),
        verified: data.locationVerified === true,
        bio: escapeHtml(String(data.bio || '').slice(0, 200) || 'Ainda sem bio.'),
        interests: Array.isArray(data.interests)
            ? data.interests.slice(0, 8).map(item => escapeHtml(String(item).slice(0, 20)))
            : [],
        photo: escapeHtml(safePhoto(String(data.photo || '')) || placeholderPhoto(name)),
        photos: Array.isArray(data.photos)
            ? data.photos.slice(0, MAX_EXTRA_PHOTOS).map(String).filter(isOwnPhoto)
            : []
    };
}

// Selinho de "localização confirmada pelo servidor"
const verifiedBadgeHtml = () => '<span class="loc-verified" title="Localização confirmada" aria-label="Localização confirmada">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path class="seal" d="M5 7.2A2.2 2.2 0 0 1 7.2 5h1a2.2 2.2 0 0 0 1.55-.64l.7-.7a2.2 2.2 0 0 1 3.12 0l.7.7c.41.41.97.64 1.55.64h1A2.2 2.2 0 0 1 19 7.2v1c0 .58.23 1.14.64 1.55l.7.7a2.2 2.2 0 0 1 0 3.12l-.7.7a2.2 2.2 0 0 0-.64 1.55v1a2.2 2.2 0 0 1-2.2 2.2h-1a2.2 2.2 0 0 0-1.55.64l-.7.7a2.2 2.2 0 0 1-3.12 0l-.7-.7a2.2 2.2 0 0 0-1.55-.64h-1A2.2 2.2 0 0 1 5 16.8v-1a2.2 2.2 0 0 0-.64-1.55l-.7-.7a2.2 2.2 0 0 1 0-3.12l.7-.7C4.77 9.37 5 8.81 5 8.23z"/>'
    + '<path d="m9 12 2 2 4-4"/></svg></span>';

// Local com bandeira: [bandeira] Cidade, UF · País (location já vem escapado em normalizeProfile)
function placeHtml(profile) {
    const country = profile && profile.country;
    const text = `<span class="place-text">${profile.location}${country ? `<span class="place-country"> · ${escapeHtml(countryName(country))}</span>` : ''}</span>`;
    return flagHtml(country) + text + (profile && profile.verified ? verifiedBadgeHtml() : '');
}

// Meu país para exibição: o salvo ou, se faltar, o inferido pelo estado
const myCountry = () => myProfile.country || inferCountry(myProfile);

// ==========================================================
// Tempo real — escuta o Firestore e atualiza a tela sozinha
// ==========================================================
let refreshQueued = false;

// Junta várias mudanças seguidas em uma única atualização da tela
function scheduleRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    setTimeout(() => {
        refreshQueued = false;
        refreshAll();
    }, 30);
}

let listenErrorShown = false;

function onListenError(error) {
    console.error('Firebase:', error);
    if (listenErrorShown) return;
    listenErrorShown = true;
    showToast(error && error.code === 'permission-denied'
        ? 'O Firebase recusou a leitura. Publique as regras do arquivo firestore.rules.'
        : 'Perdi a conexão com o Firebase. Confira a internet.');
}

const pairId = (a, b) => [a, b].sort().join('_');
const creatingMatch = new Set();

// Quando as duas pessoas se curtiram, cria o documento do match (uma vez só, mesmo
// que os dois aparelhos tentem ao mesmo tempo)
async function createMatch(otherId) {
    if (creatingMatch.has(otherId)) return;
    creatingMatch.add(otherId);

    const matchRef = doc(db, 'matches', pairId(myId, otherId));
    try {
        await runTransaction(db, async transaction => {
            const snapshot = await transaction.get(matchRef);
            if (snapshot.exists()) return;
            transaction.set(matchRef, {
                users: [myId, otherId].sort(),
                createdAt: serverTimestamp(),
                lastMessage: null,
                unread: { [myId]: 0, [otherId]: 0 }
            });
        });
    } catch (error) {
        console.warn('Não consegui criar o match agora:', error && error.code);
    } finally {
        creatingMatch.delete(otherId);
    }
}

function ensureMatches() {
    if (!loaded.likes || !loaded.incoming || !loaded.matches) return;
    likedProfiles.forEach(id => {
        if (incomingLikes.has(id) && !matchByUser.has(id) && !isBlocked(id)) createMatch(id);
    });
}

// ---------- Som das mensagens ----------
// Envio usa send.mp3; recebimento é gerado pelo navegador. A escolha fica salva no aparelho.
const SOUND_KEY = 'nexamatch:som';
let soundOn = true;
try { soundOn = localStorage.getItem(SOUND_KEY) !== 'off'; } catch (error) { /* sem armazenamento: fica ligado */ }
let audioCtx = null;
let audioOut = null;      // saída geral: filtro que deixa o som macio + volume
const lastSoundAt = {};   // evita sons empilhados se várias mensagens chegarem juntas

function getAudio() {
    if (audioCtx) return audioCtx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
        audioCtx = new AudioCtx();
        const lowpass = audioCtx.createBiquadFilter(); // corta os agudos "chiados"
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 3200;
        audioOut = audioCtx.createGain();
        audioOut.gain.value = 0.9;
        audioOut.connect(lowpass);
        lowpass.connect(audioCtx.destination);
    } catch (error) {
        audioCtx = null;
        audioOut = null;
        return null;
    }
    return audioCtx;
}

// Os navegadores só liberam o som depois de um toque ou clique na página
function unlockAudio() {
    const ctx = getAudio();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (ctx) { loadSendSound(ctx); loadReceiveSound(ctx); loadTypingSound(ctx); }
}
['pointerdown', 'keydown', 'touchstart'].forEach(name => document.addEventListener(name, unlockAudio, { passive: true }));

// partials = harmônicos: dão o timbre de "sininho" macio (mult = múltiplo da frequência, level = força)
const SOFT_PARTIALS = [{ mult: 1, level: 1 }];
const BELL_PARTIALS = [{ mult: 1, level: 1 }, { mult: 2, level: 0.28 }, { mult: 3, level: 0.07 }];

function playTone(ctx, { freq, start = 0, duration = 0.18, type = 'sine', volume = 0.12, glideTo = null, partials = SOFT_PARTIALS }) {
    const t0 = ctx.currentTime + start;

    partials.forEach(({ mult, level }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq * mult, t0);
        if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo * mult, t0 + duration);

        // sobe rápido e some suave (sem estalo)
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * level), t0 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

        osc.connect(gain);
        gain.connect(audioOut || ctx.destination);
        osc.start(t0);
        osc.stop(t0 + duration + 0.05);
    });
}

// Som de envio em arquivo (send.mp3). Toca pelo mesmo AudioContext, já liberado no toque.
let sendBuffer = null;
let sendBufferLoading = false;

function loadSendSound(ctx) {
    if (sendBuffer || sendBufferLoading) return;
    sendBufferLoading = true;
    fetch(new URL('send.mp3', import.meta.url))
        .then(response => {
            if (!response.ok) throw new Error('send.mp3 ' + response.status);
            return response.arrayBuffer();
        })
        .then(data => new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)))
        .then(buffer => { sendBuffer = buffer; })
        .catch(error => console.warn('Som de envio não carregou:', error))
        .finally(() => { sendBufferLoading = false; });
}

// Som de recebimento em arquivo (receive.mp3)
let receiveBuffer = null;
let receiveBufferLoading = false;

function loadReceiveSound(ctx) {
    if (receiveBuffer || receiveBufferLoading) return;
    receiveBufferLoading = true;
    fetch(new URL('receive.mp3', import.meta.url))
        .then(response => {
            if (!response.ok) throw new Error('receive.mp3 ' + response.status);
            return response.arrayBuffer();
        })
        .then(data => new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)))
        .then(buffer => { receiveBuffer = buffer; })
        .catch(error => console.warn('Som de recebimento não carregou:', error))
        .finally(() => { receiveBufferLoading = false; });
}

// Som de "digitando" (typing.mp3): repete enquanto os três pontinhos estão na tela
let typingBuffer = null;
let typingBufferLoading = false;
let typingSource = null;
let typingWatch = null;

function loadTypingSound(ctx) {
    if (typingBuffer || typingBufferLoading) return;
    typingBufferLoading = true;
    fetch(new URL('typing.mp3', import.meta.url))
        .then(response => {
            if (!response.ok) throw new Error('typing.mp3 ' + response.status);
            return response.arrayBuffer();
        })
        .then(data => new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)))
        .then(buffer => { typingBuffer = buffer; })
        .catch(error => console.warn('Som de digitação não carregou:', error))
        .finally(() => { typingBufferLoading = false; });
}

function typingBubbleVisible() {
    const bubble = document.getElementById('typing-bubble');
    return Boolean(bubble && !document.hidden && bubble.getClientRects().length);
}

function stopTypingSound() {
    clearInterval(typingWatch);
    typingWatch = null;
    if (typingSource) typingSource.stop();
    typingSource = null;
}

function startTypingSound() {
    if (typingSource || !soundOn || !typingBuffer || !typingBubbleVisible()) return;
    const ctx = getAudio();
    if (!ctx || ctx.state !== 'running') return;
    typingSource = ctx.createBufferSource();
    typingSource.buffer = typingBuffer;
    typingSource.loop = true;
    typingSource.connect(ctx.destination);
    typingSource.start();
    // para sozinho se os pontinhos sumirem, a conversa fechar ou o som for desligado
    typingWatch = setInterval(() => {
        if (!soundOn || !typingBubbleVisible()) stopTypingSound();
    }, 150);
}

// kind: 'send' (mensagem enviada) ou 'receive' (mensagem recebida)
function playSound(kind) {
    if (!soundOn) return;
    const ctx = getAudio();
    if (!ctx) return;
    if (ctx.state !== 'running') { // ainda sem toque na página: tenta liberar e não toca agora
        ctx.resume().catch(() => {});
        return;
    }

    const now = performance.now();
    if (lastSoundAt[kind] && now - lastSoundAt[kind] < 80) return;
    lastSoundAt[kind] = now;

    if (kind === 'send') {
        if (sendBuffer) {
            const source = ctx.createBufferSource();
            source.buffer = sendBuffer;
            source.connect(ctx.destination);
            source.start();
            return;
        }
        // reserva enquanto o arquivo não carrega:
        // "pop" curto e leve, sobe um pouquinho
        playTone(ctx, { freq: 480, glideTo: 720, duration: 0.11, volume: 0.1, partials: [{ mult: 1, level: 1 }, { mult: 2, level: 0.18 }] });
    } else {
        if (receiveBuffer) {
            const source = ctx.createBufferSource();
            source.buffer = receiveBuffer;
            source.connect(ctx.destination);
            source.start();
            return;
        }
        // reserva enquanto o arquivo não carrega:
        // duas notas suaves (mi -> lá), timbre de sininho
        playTone(ctx, { freq: 659.25, duration: 0.22, volume: 0.11, partials: BELL_PARTIALS });
        playTone(ctx, { freq: 880, start: 0.11, duration: 0.4, volume: 0.11, partials: BELL_PARTIALS });
    }
}

function soundIcon(on) {
    const wave = on
        ? '<path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>'
        : '<path d="M16 9l6 6"/><path d="M22 9l-6 6"/>';
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/>${wave}</svg>`;
}

function toggleSound() {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch (error) { /* ignora */ }
    unlockAudio();
    if (soundOn) playSound('receive'); // mostra como é o som
    if (document.getElementById('chat-shell')) renderChatList();
    syncDrawer();
}

// Avisos rápidos para o que aconteceu enquanto você usava o app
function announceMatchChanges(previous, next) {
    next.forEach((match, otherId) => {
        const profile = findProfile(otherId);
        if (!profile) return;

        if (!previous.has(otherId)) {
            showMatchPopup({ name: profile.name, theirPhoto: profile.photo, myPhoto: myProfile.photo, myName: myProfile.name, onSend: () => goToMessages(otherId) });
            return;
        }

        const before = previous.get(otherId).lastMessage;
        const last = match.lastMessage;
        const isNew = last && last.from === 'them' && (!before || before.time !== last.time);
        if (isNew) playSound('receive');
        if (isNew && !isChatOnScreen(otherId)) {
            showToast(`${profile.name} enviou uma mensagem.`, 'Ver conversa', () => goToMessages(otherId));
        }
    });
}

// Mesmo aviso para as conversas sem match
function announceChatChanges(previous, next) {
    next.forEach((chat, otherId) => {
        const profile = findProfile(otherId);
        if (!profile || isMatch(otherId)) return;

        const before = previous.has(otherId) ? previous.get(otherId).lastMessage : null;
        const last = chat.lastMessage;
        const isNew = last && last.from === 'them' && (!before || before.time !== last.time);
        if (isNew) playSound('receive');
        if (isNew && !isChatOnScreen(otherId)) {
            showToast(`${profile.name} enviou uma mensagem.`, 'Ver conversa', () => goToMessages(otherId));
        }
    });
}

let chatReadBlocked = false;

// Conversa aberta na tela: tudo que chega já conta como lido
function markCurrentChatRead() {
    if (chatReadBlocked || !currentChatId || !isChatOnScreen(currentChatId)) return;
    const conv = conversationFor(currentChatId);
    if (!conv || !conv.unread) return;

    updateDoc(doc(db, conv.col, conv.id), { [`unread.${myId}`]: 0 }).catch(error => {
        chatReadBlocked = true; // evita insistir em loop se o Firebase recusar
        console.warn('Não consegui marcar como lida:', error && error.code);
    });
}

// ---------- Presença (online / offline) ----------
// Cada pessoa avisa em presence/{id} que está com o app aberto. Quem conversa com ela
// escuta esse documento. Sem sinal por ~100 s = offline.
const PRESENCE_BEAT_MS = 45 * 1000;
const PRESENCE_WINDOW_MS = 100 * 1000;
const presenceByUser = new Map();   // id -> { online, lastSeen }
const presenceUnsubs = new Map();   // id -> função que para de escutar
let presenceStopped = false;        // saiu da conta / apagou tudo: não publica mais
let presenceBlocked = false;        // o Firebase recusou escrever a minha presença
let presenceReadBlocked = false;    // o Firebase recusou ler a presença dos outros
let presenceTimers = [];
let presenceSignature = '';

// "digitando": vai junto da minha presença (campo typingTo = id de quem está na conversa comigo)
const TYPING_TTL_MS = 5000;         // sem novo sinal por esse tempo = parou de digitar
const typingTimers = new Map();     // id -> timer que apaga o "digitando" dessa pessoa
let typingTarget = null;            // com quem estou digitando agora
let typingLastSent = 0;
let typingIdleTimer = null;
let typingSupported = true;         // false se as regras do Firebase ainda não aceitam o campo

function announcePresence(online) {
    if (presenceStopped || presenceBlocked || !myId) return;

    const ref = doc(db, 'presence', myId);
    const base = { online, lastSeen: serverTimestamp() };
    const payload = typingSupported ? { ...base, typingTo: online ? typingTarget : null } : base;

    const giveUp = error => {
        presenceBlocked = true; // não insiste em loop se as regras não permitirem
        console.warn('Não consegui publicar minha presença:', error && error.code);
    };

    setDoc(ref, payload, { merge: true }).catch(error => {
        if (!typingSupported) return giveUp(error);
        // regras antigas sem o campo "typingTo": tenta de novo só com online/offline
        typingSupported = false;
        console.warn('Publique as regras novas do firestore.rules para ativar o "digitando".');
        setDoc(ref, base, { merge: true }).catch(giveUp);
    });
}

// Eu estou digitando para otherId (ou null = parei). Reenvia no máximo a cada 2,5 s.
function setTyping(otherId) {
    if (otherId === null && typingTarget === null) return;
    const now = Date.now();
    if (otherId !== null && otherId === typingTarget && now - typingLastSent < 2500) return;
    typingTarget = otherId;
    typingLastSent = now;
    if (typingSupported) announcePresence(!document.hidden);
}

function handleTypingInput(input) {
    clearTimeout(typingIdleTimer);
    if (!input.value.trim() || !currentChatId) {
        setTyping(null);
        return;
    }
    setTyping(currentChatId);
    typingIdleTimer = setTimeout(() => setTyping(null), 3000); // parou de digitar por 3 s
}

// null = não sei (ainda carregando ou sem permissão): a tela não mostra nada
function presenceOf(id) {
    if (presenceReadBlocked) return null;
    const entry = presenceByUser.get(id);
    if (!entry) return null;
    const online = entry.online && Date.now() - entry.lastSeen < PRESENCE_WINDOW_MS;
    return {
        online,
        lastSeen: entry.lastSeen,
        typing: online && entry.typingUntil > Date.now()
    };
}

function formatLastSeen(timestamp) {
    const now = Date.now();
    if (sameDay(timestamp, now)) return `hoje às ${formatTime(timestamp)}`;
    if (sameDay(timestamp, now - 24 * 60 * 60 * 1000)) return `ontem às ${formatTime(timestamp)}`;
    return new Date(timestamp).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
}

// Escuta a presença de quem está na lista de conversas (e para de escutar quem saiu dela)
function syncPresenceListeners(ids) {
    if (presenceStopped) return;
    const wanted = new Set(ids);

    presenceUnsubs.forEach((unsubscribe, id) => {
        if (wanted.has(id)) return;
        unsubscribe();
        presenceUnsubs.delete(id);
        presenceByUser.delete(id);
        clearTimeout(typingTimers.get(id));
        typingTimers.delete(id);
    });

    wanted.forEach(id => {
        if (presenceUnsubs.has(id) || presenceReadBlocked) return;
        presenceUnsubs.set(id, onSnapshot(doc(db, 'presence', id), snapshot => {
            const hadEntry = presenceByUser.has(id);
            const before = hadEntry ? (presenceOf(id) || {}) : {};
            const data = snapshot.exists() ? snapshot.data({ serverTimestamps: 'estimate' }) : null;

            presenceByUser.set(id, {
                online: Boolean(data && data.online),
                lastSeen: data ? toMillis(data.lastSeen) : 0,
                // "digitando" só vale se for para mim e não na primeira leitura (evita sobra de sessão antiga)
                typingUntil: hadEntry && data && data.typingTo === myId ? Date.now() + TYPING_TTL_MS : 0
            });

            // se o sinal parar de chegar, o "digitando" some sozinho
            clearTimeout(typingTimers.get(id));
            if (presenceByUser.get(id).typingUntil) {
                typingTimers.set(id, setTimeout(refreshPresenceUi, TYPING_TTL_MS + 150));
            }

            // o sinal chega a cada ~45 s: só redesenha quando algo muda de verdade
            const after = presenceOf(id) || {};
            if (!hadEntry || Boolean(before.online) !== Boolean(after.online) || Boolean(before.typing) !== Boolean(after.typing)) {
                refreshPresenceUi();
            }
        }, error => {
            presenceReadBlocked = true;
            console.warn('Não consegui ler a presença:', error && error.code);
            refreshPresenceUi();
        }));
    });
}

function refreshPresenceUi() {
    if (document.getElementById('chat-shell')) renderChatList();
    updateChatPresence();
    updateTypingBubble();
}

// Bolinhas "digitando" no fim da conversa aberta
function updateTypingBubble() {
    const thread = document.getElementById('chat-thread');
    if (!thread || !currentChatId) return;

    const state = presenceOf(currentChatId);
    const typing = Boolean(state && state.typing);
    const bubble = document.getElementById('typing-bubble');

    if (typing && !bubble) {
        const nearEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
        thread.insertAdjacentHTML('beforeend',
            '<div class="bubble them typing" id="typing-bubble" role="status" aria-label="digitando"><i></i><i></i><i></i></div>');
        if (nearEnd) thread.scrollTop = thread.scrollHeight;
    } else if (!typing && bubble) {
        bubble.remove();
    }
    if (typing) startTypingSound();
    else stopTypingSound();
}

// Cabeçalho da conversa: o selo acompanha a última palavra do nome (não quebra sozinho)
function chatNameHtml(profile) {
    if (!profile.verified) return profile.name;
    const words = String(profile.name).trim().split(' ');
    const last = words.pop();
    const seal = '<span class="chat-name-seal" role="img" aria-label="Localização confirmada" title="Localização confirmada"></span>';
    return `${words.join(' ')} <span class="chat-name-end">${last}${seal}</span>`;
}

const cityLabelHtml = profile => profile.location ? `<b class="cs-city">${placeHtml(profile)}</b>` : '';

// Cabeçalho da conversa: selo Online/Offline, bolinha na foto e "visto por último"
function updateChatPresence() {
    const pill = document.getElementById('chat-presence');
    const dot = document.getElementById('chat-avatar-dot');
    const sub = document.getElementById('chat-sub');
    if (!pill || !currentChatId) return;

    const profile = findProfile(currentChatId);
    const state = presenceOf(currentChatId);

    if (!state) {
        pill.hidden = true;
        if (dot) dot.className = 'presence-dot';
        if (sub && profile) sub.innerHTML = cityLabelHtml(profile);
        return;
    }

    pill.hidden = false;
    // estilo WhatsApp: online / digitando… / visto por último (nunca "offline")
    pill.className = `cs-state ${state.typing ? 'typing' : state.online ? 'on' : 'off'}`;
    if (state.typing) pill.textContent = 'digitando…';
    else if (state.online) { pill.textContent = ''; pill.hidden = true; }   // online: só a bolinha verde na foto
    else if (state.lastSeen) pill.textContent = formatLastSeen(state.lastSeen);
    else pill.hidden = true;
    if (dot) dot.className = `presence-dot ${state.online ? 'on' : 'off'}`;
    if (sub && profile) {
        sub.innerHTML = cityLabelHtml(profile);
    }
}

function startPresence() {
    announcePresence(!document.hidden);

    presenceTimers.push(setInterval(() => { if (!document.hidden) announcePresence(true); }, PRESENCE_BEAT_MS));

    // quem parou de dar sinal passa a aparecer offline, mesmo sem chegar nada novo
    presenceTimers.push(setInterval(() => {
        const signature = [...presenceUnsubs.keys()].map(id => `${id}:${presenceOf(id) && presenceOf(id).online ? 1 : 0}`).join(',');
        if (signature !== presenceSignature) {
            presenceSignature = signature;
            refreshPresenceUi();
        }
    }, 20 * 1000));

    document.addEventListener('visibilitychange', () => announcePresence(!document.hidden));
    window.addEventListener('pagehide', () => announcePresence(false));
}

function stopPresence() {
    typingTarget = null;
    typingTimers.forEach(timer => clearTimeout(timer));
    typingTimers.clear();
    announcePresence(false);
    presenceStopped = true;
    presenceTimers.forEach(timer => clearInterval(timer));
    presenceTimers = [];
    presenceUnsubs.forEach(unsubscribe => unsubscribe());
    presenceUnsubs.clear();
}

// Visto: um traço = enviada; dois traços = a pessoa já viu
function tickIcon(seen, pop = false) {
    const paths = seen
        ? '<path d="M2 12.5l4.5 4.5L15.5 7"/><path d="M11 15.2l1.8 1.8L22 7"/>'
        : '<path d="M5 12.5l4.5 4.5L19 7"/>';
    const label = seen ? 'Visto' : 'Enviado';
    return `<svg class="tick ${seen ? 'seen' : 'sent'} ${pop ? 'pop' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}"><title>${label}</title>${paths}</svg>`;
}

// Depois que a lista de bloqueios muda: some com a pessoa de todas as telas
function applyBlockChanges() {
    rebuildProfiles();
    // conversa aberta: continua aberta (travada ou destravada); só fecha se nem existir mais
    if (currentChatId && isBlocked(currentChatId) && !hasConversation(currentChatId)) {
        stopThread();
        currentChatId = null;
    }
    // perfil aberto: quem me bloqueou some; quem eu bloqueei continua (com o botão Desbloquear)
    if (currentProfileId && blockedMe.has(currentProfileId)) {
        currentProfileId = null;
        if (isPageVisible('perfil-pessoa')) backToDiscover();
    }
    renderBlockedList();
    scheduleRefresh();
}

function startRealtime() {
    // 1) Pessoas cadastradas (mural Descobrir)
    unsubscribers.push(onSnapshot(collection(db, 'users'), snapshot => {
        rawProfiles = snapshot.docs
            .filter(d => d.id !== myId)
            .map(d => normalizeProfile(d.id, d.data({ serverTimestamps: 'estimate' })));
        rebuildProfiles();
        loaded.users = true;
        scheduleRefresh();
    }, onListenError));

    // 1b) Bloqueios: quem eu bloqueei e quem me bloqueou
    unsubscribers.push(onSnapshot(query(collection(db, 'blocks'), where('blocker', '==', myId)), snapshot => {
        blockedByMe.clear();
        snapshot.docs.forEach(d => {
            const data = d.data({ serverTimestamps: 'estimate' });
            if (data.blocked) blockedByMe.set(String(data.blocked), toMillis(data.createdAt) || Date.now());
        });
        loaded.blocks = true;
        applyBlockChanges();
    }, error => { loaded.blocks = true; onListenError(error); scheduleRefresh(); }));

    unsubscribers.push(onSnapshot(query(collection(db, 'blocks'), where('blocked', '==', myId)), snapshot => {
        blockedMe.clear();
        snapshot.docs.forEach(d => { if (d.data().blocker) blockedMe.add(String(d.data().blocker)); });
        loaded.blocksMe = true;
        applyBlockChanges();
    }, error => { loaded.blocksMe = true; onListenError(error); scheduleRefresh(); }));

    // 2) Curtidas que eu enviei
    unsubscribers.push(onSnapshot(query(collection(db, 'likes'), where('from', '==', myId)), snapshot => {
        likedProfiles.clear();
        snapshot.docs.forEach(d => likedProfiles.add(d.data().to));
        loaded.likes = true;
        ensureMatches();
        scheduleRefresh();
    }, onListenError));

    // 3) Curtidas que eu recebi
    unsubscribers.push(onSnapshot(query(collection(db, 'likes'), where('to', '==', myId)), snapshot => {
        const next = new Map();
        snapshot.docs.forEach(d => {
            const data = d.data({ serverTimestamps: 'estimate' });
            next.set(data.from, toMillis(data.createdAt) || Date.now());
        });

        if (loaded.incoming) {
            next.forEach((time, id) => {
                if (incomingLikes.has(id) || likedProfiles.has(id)) return;
                const profile = findProfile(id);
                if (profile) showToast(`${profile.name} curtiu você.`, 'Ver aviso', goToNotifications);
            });
        }

        incomingLikes.clear();
        next.forEach((time, id) => incomingLikes.set(id, time));
        loaded.incoming = true;
        ensureMatches();
        scheduleRefresh();
    }, onListenError));

    // 4) Meus matches (com última mensagem e não lidas)
    unsubscribers.push(onSnapshot(query(collection(db, 'matches'), where('users', 'array-contains', myId)), snapshot => {
        const next = new Map();
        snapshot.docs.forEach(d => {
            const data = d.data({ serverTimestamps: 'estimate' });
            const otherId = (data.users || []).find(uid => uid !== myId);
            if (!otherId) return;

            const last = data.lastMessage;
            next.set(otherId, {
                id: d.id,
                createdAt: toMillis(data.createdAt) || Date.now(),
                lastMessage: last
                    ? { from: last.from === myId ? 'me' : 'them', text: String(last.text || ''), image: Boolean(last.image), time: toMillis(last.time) || Date.now() }
                    : null,
                unread: Number(data.unread && data.unread[myId]) || 0,
                otherUnread: Number(data.unread && data.unread[otherId]) || 0 // minhas mensagens que ela ainda não viu
            });
        });

        if (loaded.matches) announceMatchChanges(matchByUser, next);
        matchByUser = next;
        loaded.matches = true;
        ensureMatches();
        markCurrentChatRead();
        scheduleRefresh();
    }, onListenError));

    // 4b) Conversas sem match (homem ↔ mulher) e ganhos com mensagens pagas
    unsubscribers.push(onSnapshot(query(collection(db, 'chats'), where('users', 'array-contains', myId)), snapshot => {
        const next = new Map();
        let earned = 0;
        let paid = 0;

        snapshot.docs.forEach(d => {
            const data = d.data({ serverTimestamps: 'estimate' });
            const otherId = (data.users || []).find(uid => uid !== myId);
            if (!otherId) return;

            if (data.womanId === myId) {
                earned += Number(data.earnedCents) || 0;
                paid += Number(data.paidCount) || 0;
            }

            const last = data.lastMessage;
            next.set(otherId, {
                id: d.id,
                createdAt: toMillis(data.createdAt) || Date.now(),
                lastMessage: last
                    ? { from: last.from === myId ? 'me' : 'them', text: String(last.text || ''), image: Boolean(last.image), time: toMillis(last.time) || Date.now() }
                    : null,
                unread: Number(data.unread && data.unread[myId]) || 0,
                otherUnread: Number(data.unread && data.unread[otherId]) || 0 // minhas mensagens que ela ainda não viu
            });
        });

        if (loaded.chats) announceChatChanges(chatByUser, next);
        chatByUser = next;
        earnedCents = earned;
        paidMessages = paid;
        syncWallet();
        loaded.chats = true;
        markCurrentChatRead();
        scheduleRefresh();
    }, onListenError));

    // 4c) Meu saldo
    unsubscribers.push(onSnapshot(doc(db, 'wallets', myId), snapshot => {
        walletCents = snapshot.exists() ? Math.max(0, Number(snapshot.data().balanceCents) || 0) : 0;
        loaded.wallet = true;
        syncWallet();
        scheduleRefresh();
    }, onListenError));

    // 5) Dados privados (filtro de gênero e avisos já vistos, também entre aparelhos)
    unsubscribers.push(onSnapshot(accountRef, snapshot => {
        if (!snapshot.exists()) return;
        const data = snapshot.data({ serverTimestamps: 'estimate' });
        notifSeenAt = Math.max(notifSeenAt, toMillis(data.notifSeenAt));
        matchesSeenAt = Math.max(matchesSeenAt, toMillis(data.matchesSeenAt));
        Object.entries(readHiddenLikes(data.hiddenLikes)).forEach(([id, time]) => {
            hiddenLikes[id] = Math.max(hiddenLikes[id] || 0, time);
        });
        Object.entries(data.clearedChats || {}).forEach(([id, time]) => {
            clearedChats[id] = Math.max(clearedChats[id] || 0, Number(time) || 0);
        });
        myProfile.interestedIn = normalizeInterestedIn(data.interestedIn);
        scheduleRefresh();
    }, onListenError));
}


// ---------- Mural (Descobrir) ----------
// Só aparecem os gêneros marcados em "Tenho interesse em" (Meu Perfil)
// Filtro de localização (estado e cidade). Vale só nesta sessão.
const UF_NAMES = {
    AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará',
    DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão',
    MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará',
    PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro',
    RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima',
    SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins'
};
let countryFilter = 'all';   // 'all' ou o código do país (ex.: BR)
let countryCounts = new Map();   // código do país -> quantas pessoas
let countryFilterReady = false;
const GLOBE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
let stateFilter = 'all';
let cityFilter = 'all';

const normalizeText = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// Aceita "Porto Velho, RO", "Porto Velho - RO", "Porto Velho/RO" e "Porto Velho, Rondônia"
function parseLocation(raw) {
    const text = String(raw || '').trim();
    // separadores: vírgula, barra ou hífen com espaços (o hífen de "Ji-Paraná" não separa)
    let parts = text.split(/\s*,\s*|\s*\/\s*|\s+-\s+/).filter(Boolean);
    const glued = text.match(/^(.*\S)-([A-Za-z]{2})$/); // "Porto Velho-RO"
    if (parts.length < 2 && glued && UF_NAMES[glued[2].toUpperCase()]) parts = [glued[1], glued[2]];
    if (parts.length < 2) return { city: text, uf: '' };

    const last = parts[parts.length - 1];
    let uf = last.toUpperCase();
    if (!UF_NAMES[uf]) {
        uf = Object.keys(UF_NAMES).find(code => normalizeText(UF_NAMES[code]) === normalizeText(last)) || '';
    }
    return uf ? { city: parts.slice(0, -1).join(' '), uf } : { city: text, uf: '' };
}

function matchesLocation(profile) {
    if (countryFilter !== 'all' && inferCountry(profile) !== countryFilter) return false;
    if (stateFilter === 'all') return true;
    const place = parseLocation(profile.location);
    if (place.uf !== stateFilter) return false;
    return cityFilter === 'all' || normalizeText(place.city) === cityFilter;
}

const visibleProfiles = () => publicProfiles().filter(profile =>
    myProfile.interestedIn.includes(profile.gender) && matchesLocation(profile));

// Monta os seletores só com estados e cidades que têm gente cadastrada
function updateLocationFilter() {
    const stateSelect = document.getElementById('state-filter');
    const citySelect = document.getElementById('city-filter');
    if (!stateSelect || !citySelect) return;

    // países com gente cadastrada (alimenta o seletor de países com bandeira)
    countryCounts = new Map();
    publicProfiles().forEach(profile => {
        const code = inferCountry(profile);
        if (code) countryCounts.set(code, (countryCounts.get(code) || 0) + 1);
    });
    renderCountryFilter();

    // estados e cidades só existem para o Brasil
    const brazilScope = countryFilter === 'all' || countryFilter === 'BR';
    const places = publicProfiles()
        .filter(profile => countryFilter === 'all' || inferCountry(profile) === countryFilter)
        .map(profile => parseLocation(profile.location)).filter(place => place.uf);

    const states = [...new Set(places.map(place => place.uf))]
        .sort((a, b) => UF_NAMES[a].localeCompare(UF_NAMES[b], 'pt-BR'));
    if (stateFilter !== 'all' && !states.includes(stateFilter)) states.push(stateFilter);

    stateSelect.innerHTML = '<option value="all">Todos os estados</option>' + states
        .map(uf => `<option value="${uf}">${UF_NAMES[uf]} (${uf})</option>`).join('');
    stateSelect.value = stateFilter;
    stateSelect.disabled = !brazilScope;

    const cities = new Map(); // chave normalizada -> nome para exibir
    places.filter(place => place.uf === stateFilter).forEach(place => {
        const key = normalizeText(place.city);
        if (key && !cities.has(key)) cities.set(key, place.city);
    });
    if (cityFilter !== 'all' && !cities.has(cityFilter)) cityFilter = 'all';

    citySelect.innerHTML = '<option value="all">Todas as cidades</option>' + [...cities]
        .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
        .map(([key, name]) => `<option value="${escapeHtml(key)}">${escapeHtml(name)}</option>`).join('');
    citySelect.value = cityFilter;
    citySelect.disabled = !brazilScope || stateFilter === 'all';
}

// ----- Seletor de países (com bandeira) -----

function renderCountryList() {
    const list = document.querySelector('#country-filter .cf-list');
    if (!list) return;
    const searchEl = document.querySelector('#country-filter .cf-search');
    const q = normalizeText(searchEl ? searchEl.value : '');
    const byName = (a, b) => a[1].localeCompare(b[1], 'pt-BR');
    const withPeople = COUNTRIES.filter(c => countryCounts.has(c[0]))
        .sort((a, b) => countryCounts.get(b[0]) - countryCounts.get(a[0]) || byName(a, b))
        .filter(c => !q || normalizeText(c[1]).includes(q));
    const others = COUNTRIES.filter(c => !countryCounts.has(c[0]))
        .sort(byName)
        .filter(c => !q || normalizeText(c[1]).includes(q));

    const item = ([code, name]) => {
        const n = countryCounts.get(code) || 0;
        const on = countryFilter === code;
        return `<li role="presentation"><button type="button" class="cf-opt${on ? ' is-on' : ''}${n ? '' : ' is-empty'}" role="option" aria-selected="${on}" data-country="${code}">`
            + `${flagHtml(code)}<span class="cf-name">${escapeHtml(name)}</span>${n ? `<small class="cf-count">${n}</small>` : ''}</button></li>`;
    };

    const parts = [];
    if (!q || normalizeText('Todos os países').includes(q)) {
        const on = countryFilter === 'all';
        parts.push(`<li role="presentation"><button type="button" class="cf-opt cf-all${on ? ' is-on' : ''}" role="option" aria-selected="${on}" data-country="all">${GLOBE_ICON}<span class="cf-name">Todos os países</span></button></li>`);
    }
    if (withPeople.length) parts.push('<li class="cf-group" role="presentation">Com pessoas</li>', ...withPeople.map(item));
    if (others.length) parts.push('<li class="cf-group" role="presentation">Outros países</li>', ...others.map(item));
    if (!withPeople.length && !others.length && parts.length === 0) parts.push('<li class="cf-none" role="presentation">Nenhum país encontrado</li>');
    list.innerHTML = parts.join('');
}

function renderCountryFilter() {
    const root = document.getElementById('country-filter');
    if (!root) return;
    initCountryFilter();
    const cur = root.querySelector('.cf-cur');
    if (cur) {
        cur.innerHTML = countryFilter === 'all'
            ? `${GLOBE_ICON}<span class="cf-name">Todos os países</span>`
            : `${flagHtml(countryFilter)}<span class="cf-name">${escapeHtml(countryName(countryFilter))}</span>`;
    }
    root.classList.toggle('is-active', countryFilter !== 'all');
    const pop = root.querySelector('.cf-pop');
    if (pop && !pop.hidden) renderCountryList();
}

function initCountryFilter() {
    if (countryFilterReady) return;
    const root = document.getElementById('country-filter');
    if (!root) return;
    countryFilterReady = true;
    const btn = root.querySelector('.cf-btn');
    const pop = root.querySelector('.cf-pop');
    const search = root.querySelector('.cf-search');
    const list = root.querySelector('.cf-list');

    const closePop = focusButton => {
        pop.hidden = true;
        root.classList.remove('is-open');
        btn.setAttribute('aria-expanded', 'false');
        if (focusButton) btn.focus();
    };
    const openPop = () => {
        pop.hidden = false;
        root.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');
        search.value = '';
        renderCountryList();
        search.focus({ preventScroll: true });
    };

    btn.addEventListener('click', () => (pop.hidden ? openPop() : closePop(false)));
    search.addEventListener('input', renderCountryList);
    list.addEventListener('click', event => {
        const option = event.target.closest('[data-country]');
        if (!option) return;
        setCountryFilter(option.getAttribute('data-country'));
        closePop(true);
    });
    document.addEventListener('click', event => {
        if (!pop.hidden && !root.contains(event.target)) closePop(false);
    });
    root.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !pop.hidden) { event.stopPropagation(); closePop(true); }
    });
}

function setCountryFilter(code) {
    countryFilter = code === 'all' ? 'all' : (cleanCountry(code) || 'all');
    stateFilter = 'all';
    cityFilter = 'all';
    renderProfiles();
}

function setStateFilter(uf) {
    stateFilter = uf;
    cityFilter = 'all';
    renderProfiles();
}

function setCityFilter(cityKey) {
    cityFilter = cityKey;
    renderProfiles();
}

function clearLocationFilter() {
    countryFilter = 'all';
    stateFilter = 'all';
    cityFilter = 'all';
    renderProfiles();
}

function updateDiscoverFilter() {
    const box = document.getElementById('discover-filter');
    if (!box) return;

    const all = myProfile.interestedIn.length === GENDERS.length;
    const icons = {
        Todos: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-4 3-6 7-6s7 2 7 6M16 5a3.5 3.5 0 0 1 0 7M18 15c3 .5 4 2.500 4 5"/>',
        Mulheres: '<circle cx="12" cy="9" r="6"/><path d="M12 15v7M9 19h6"/>',
        Homens: '<circle cx="10" cy="14" r="6"/><path d="M14.5 9.500L20 4M15 4h5v5"/>',
        'Não-binário e outros': '<circle cx="12" cy="15" r="6"/><path d="M12 9V2M9 3.500l6 4M15 3.500l-6 4"/>'
    };
    const chip = (label, on, action) =>
        `<button type="button" class="gender-chip ${on ? 'on' : ''}" aria-pressed="${on}" onclick="${action}"><svg class="gc-ico" viewBox="0 0 24 24" aria-hidden="true">${icons[label] || ''}</svg><span>${label}</span></button>`;

    box.innerHTML = chip('Todos', all, 'selectAllGenders()') + GENDERS
        .map(g => chip(g.label, !all && myProfile.interestedIn.includes(g.id), `toggleDiscoverGender('${g.id}')`))
        .join('');
}

// Com "Todos" ativo, tocar em um gênero mostra só ele; depois dá para combinar
function toggleDiscoverGender(id) {
    const current = myProfile.interestedIn;
    let next;

    if (current.length === GENDERS.length) next = [id];
    else if (current.includes(id)) next = current.filter(g => g !== id);
    else next = [...current, id];

    setGenderFilter(next.length ? next : [...ALL_GENDER_IDS]);
}

function selectAllGenders() {
    setGenderFilter([...ALL_GENDER_IDS]);
}

function setGenderFilter(list) {
    myProfile.interestedIn = list;
    renderProfiles();
    // o filtro é privado e vale em todos os seus aparelhos
    setDoc(accountRef, { interestedIn: list }, { merge: true }).catch(error => console.error(error));
}

function renderProfiles() {
    if (!grid) return;
    grid.innerHTML = '';
    updateDiscoverFilter();
    updateLocationFilter();

    if (!loaded.users || !loaded.blocks || !loaded.blocksMe) {
        grid.innerHTML = `
            <div class="empty-state">
                <h2>Carregando...</h2>
                <p>Buscando pessoas para você.</p>
            </div>
        `;
        return;
    }

    if (!publicProfiles().length) {
        grid.innerHTML = `
            <div class="empty-state">
                <div class="empty-ico">${meIcon('user')}</div>
                <h2>Ainda não tem mais ninguém por aqui</h2>
                <p>Quando outras pessoas criarem conta, elas aparecem aqui sozinhas, sem precisar atualizar a página.</p>
            </div>
        `;
        return;
    }

    const visible = visibleProfiles();

    if (!visible.length) {
        grid.innerHTML = `
            <div class="empty-state">
                <div class="empty-ico">${meIcon('compass')}</div>
                <h2>Nenhum perfil para esse filtro</h2>
                <p>Ainda não há ninguém disponível para esse filtro.</p>
                <button class="btn-primary" onclick="selectAllGenders(); clearLocationFilter()">Mostrar todos</button>
            </div>
        `;
        return;
    }

    visible.forEach(profile => {
        const isLiked = likedProfiles.has(profile.id);

        const card = document.createElement('div');
        card.className = 'card dc';
        const hasBio = profile.bio && profile.bio !== 'Ainda sem bio.';
        // até 3 interesses em chips, e "+N" quando houver mais (os textos já vêm escapados)
        const shownInterests = profile.interests.slice(0, 3);
        const extraInterests = profile.interests.length - shownInterests.length;
        const interestChips = shownInterests.length
            ? `<div class="dc-chips">${shownInterests.map(item => `<span class="dc-chip">${item}</span>`).join('')}${extraInterests > 0 ? `<span class="dc-chip more">+${extraInterests}</span>` : ''}</div>`
            : '';

        // O swipe.js lê o id pelo botão .btn-view e a curtida pelo .btn-like.liked: mantenha os dois.
        card.innerHTML = `
            <div class="dc-photo" onclick="viewProfile('${profile.id}')">
                ${fitImg(profile.photo, `Foto de ${profile.name}`, 'draggable="false"')}
                <div class="dc-over">
                    <h2 class="dc-name"><span class="dc-nm">${profile.name}</span>${profile.age ? `<span class="dc-age">, ${profile.age}</span>` : ''}</h2>
                    <div class="dc-place">${placeHtml(profile)}</div>
                    ${interestChips || (hasBio ? `<p class="dc-bio">${profile.bio}</p>` : '')}
                    ${hasBio ? `<template class="dc-bio-src">${profile.bio}</template>` : ''}
                </div>
            </div>
            ${isMatch(profile.id) ? '<div class="dc-match">Match</div>' : ''}
            <button type="button" class="btn-view dc-more" onclick="viewProfile('${profile.id}')">Ver perfil</button>
            <button type="button" class="btn-like ${isLiked ? 'liked' : ''}" onclick="handleLike('${profile.id}')" aria-label="Curtir ${profile.name}" hidden>${isLiked ? '✔' : '❤'}</button>
        `;

        grid.appendChild(card);
    });
}

// ---------- Meus Matches ----------
function renderMatches() {
    if (!matchesContent) return;

    const matches = getMatches();
    const pending = getPending();

    // Nada ainda: convite para curtir
    if (!matches.length && !pending.length) {
        matchesContent.innerHTML = `
            <div class="empty-state">
                <div class="empty-ico">${meIcon('heart')}</div>
                <h2>Nenhum match por enquanto</h2>
                <p>Curte perfis no Descobrir. Quando a pessoa também curtir você, o match aparece aqui.</p>
                <button class="btn-primary" onclick="backToDiscover()">Descobrir pessoas</button>
            </div>
        `;
        return;
    }

    const svg = (d, fill = 'none') => `<svg viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const HEART = 'M12 21C5 16 2 13 2 8.8A5.2 5.2 0 0 1 12 7a5.2 5.2 0 0 1 10 1.8C22 13 19 16 12 21Z';
    const heart = svg(`<path d="${HEART}"/>`, 'currentColor');
    const badge = `<svg class="pfi-mr pfi-badge" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="currentColor" transform="translate(4.3 4.6) scale(.64)"/><path d="M19.800 1.500v3M18.300 3h3" fill="none" stroke="currentColor" stroke-width="1.2" /></g></svg>`;
    const chat = `<svg class="pfi-mr pfi-chat" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3L10 13.5l2.6 6.8c.2.6 1 .6 1.2 0z" fill="currentColor" opacity=".3" /><path d="M21 3L3.5 10.2c-.6.3-.6 1 0 1.2L10 13.5l2.6 6.8c.2.6 1 .6 1.2 0z" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M10 13.5L21 3" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="currentColor" transform="translate(1.5 15.5) scale(.3)"/></g></svg>`;
    const user = `<svg class="pfi-mr pfi-user" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20.5c.4-4.3 3.3-6.5 7-6.5s6 2 7 6.500z" fill="currentColor" opacity=".3" /><circle cx="10" cy="7.800" r="4.1" stroke="currentColor" stroke-width="1.7"/><path d="M3 20.500c.4-4.300 3.3-6.500 7-6.500 1.300 0 2.500.3 3.500.8" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="currentColor" transform="translate(12.500 11) scale(.48)"/></g></svg>`;
    const go = svg('<path d="m9 5 7 7-7 7"/>');
    const broken = `<svg class="pfi-mr pfi-undo" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="df" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffa9c6"/><stop offset="1" stop-color="#e8366f"/></linearGradient></defs><path d="M10.600 5.800C9.700 4.600 8.400 3.900 6.900 3.900 4.200 3.900 2 6.100 2 9.100c0 4.800 4.800 8.600 8.200 11l-1.700-4.6 3-3.300-3.200-2.900z" fill="url(#df)" transform="rotate(-6 8 18)"/><path d="M13.400 5.800c.9-1.200 2.2-1.9 3.700-1.9 2.7 0 4.9 2.200 4.9 5.200 0 4.800-4.800 8.600-8.200 11l-1.2-4.500 3.2-3.400-3.200-3z" fill="url(#df)" transform="rotate(6 16 18)"/><path d="M4.800 9c.1-1.300 1-2.200 2.200-2.300" stroke="#fff" stroke-width="1.300"/><path d="M12 1.200v2M8.600 2l1 1.500M15.400 2l-1 1.500" stroke="#ffd0df" stroke-width="1.200"/></g></svg>`;
    // coração lapidado, versão simples para o selo pequeno (o clip-path é igual em todos os cartões)
    const gemPath = 'M50 88C38 82 7 60 7 33C7 18 17 9 30 9C39 9 46 14 50 22C54 14 61 9 70 9C83 9 93 18 93 33C93 60 62 82 50 88Z';
    const gemSmall = `<svg viewBox="2 4 96 90" aria-hidden="true"><defs><clipPath id="mr-gem-clip"><path d="${gemPath}"/></clipPath></defs><g clip-path="url(#mr-gem-clip)"><path fill="#d3155c" d="M0 0H100V100H0Z"/><path fill="#ffb6cc" d="M0 0H50V22L26 47L0 40Z"/><path fill="#ff7aa3" d="M50 0H100V40L74 47L50 22Z"/><path fill="#ff9dbb" d="M26 47L50 22L74 47L50 56Z"/><path fill="#f4447f" d="M26 47L50 56V95Z"/><path fill="#9d0640" d="M74 47L100 40V100L50 95Z"/></g><path d="${gemPath}" fill="none" stroke="#c4124f" stroke-width="4" stroke-linejoin="round"/></svg>`;
    const icons = {
        match: svg('<path fill="currentColor" fill-opacity=".25" d="M9.5 19C4 15.5 2 12.5 2 9a4.3 4.3 0 0 1 7.5-2.8A4.3 4.3 0 0 1 17 9c0 3.5-2 6.5-7.5 10Z"/><path fill="currentColor" d="M16 21c-4-2.6-5.5-4.8-5.5-7.3a3 3 0 0 1 5.5-1.7 3 3 0 0 1 5.5 1.7c0 2.5-1.5 4.7-5.5 7.3Z"/>'),
        wait: svg('<circle cx="12" cy="12" r="9.5" fill="currentColor" fill-opacity=".2"/><path d="M12 6.5V12l3.5 2.5"/>'),
        sent: svg('<path fill="currentColor" fill-opacity=".25" d="M21.5 2.5 2.5 10l7.5 3.5 3.5 8Z"/><path d="M10 13.5 21.5 2.5"/>')
    };
    const stat = (kind, total, label, text) => `<div class="mr-stat mr-${kind}">
        <div class="mr-top"><span class="mr-ico">${icons[kind]}</span><b>${total}</b></div>
        <strong>${label}</strong><small>${text}</small></div>`;
    const since = time => {
        if (!time) return '';
        const days = Math.floor((Date.now() - time) / 86400000);
        return days < 1 ? 'Hoje' : days === 1 ? 'Há 1 dia' : `Há ${days} dias`;
    };
    // Selos do card de match: local e "Hoje" (ícones Phosphor, licença MIT)
    const seloIco = d => `<i class="mr-selo-ico"><svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${d}</svg></i>`;
    const seloPin = seloIco('<path d="M124,175a8,8,0,0,0,7.94,0c2.45-1.41,60-35,60-94.95A64,64,0,0,0,64,80C64,140,121.58,173.54,124,175ZM128,56a24,24,0,1,1-24,24A24,24,0,0,1,128,56ZM240,184c0,31.18-57.71,48-112,48S16,215.18,16,184c0-14.59,13.22-27.51,37.23-36.37a8,8,0,0,1,5.54,15C42.26,168.74,32,176.92,32,184c0,13.36,36.52,32,96,32s96-18.64,96-32c0-7.08-10.26-15.26-26.77-21.36a8,8,0,0,1,5.54-15C226.78,156.49,240,169.41,240,184Z"/>');
    const seloNovo = seloIco('<path d="M208,144a15.78,15.78,0,0,1-10.42,14.94L146,178l-19,51.62a15.92,15.92,0,0,1-29.88,0L78,178l-51.62-19a15.92,15.92,0,0,1,0-29.88L78,110l19-51.62a15.92,15.92,0,0,1,29.88,0L146,110l51.62,19A15.78,15.78,0,0,1,208,144ZM152,48h16V64a8,8,0,0,0,16,0V48h16a8,8,0,0,0,0-16H184V16a8,8,0,0,0-16,0V32H152a8,8,0,0,0,0,16Zm88,32h-8V72a8,8,0,0,0-16,0v8h-8a8,8,0,0,0,0,16h8v8a8,8,0,0,0,16,0V96h8a8,8,0,0,0,0-16Z"/>');
    // Selo de local: no Brasil mostra a bandeira do estado e só a sigla; fora, o local completo
    const seloLocal = profile => {
        const local = String(profile.location || '').trim();
        const sigla = local.toUpperCase();
        const uf = UF_NAMES[sigla] ? sigla : parseLocation(local).uf;
        if (inferCountry(profile) !== 'BR' || !UF_NAMES[uf]) return `<span>${escapeHtml(local)}</span>`;
        return `<img class="mr-flag" src="https://cdn.jsdelivr.net/gh/akagabi/bandeira-dos-estados-do-brasil@93624a385c870dc11a2ca686a89d3ab73b43538e/${uf.toLowerCase()}.svg" alt="Bandeira: ${UF_NAMES[uf]}" title="${UF_NAMES[uf]}" width="24" height="17" onerror="this.remove()"><span>${uf}</span>`;
    };
    const sent = likedProfiles.size;

    const cards = matches.map(profile => `
        <article class="mr-card">
            <div class="mr-hero"><span>${heart}</span>Deu match!<span>${heart}</span></div>
            <div class="mr-avatars">
                <span class="mr-ring">${safePhoto(myProfile.photo)
                    ? `<img class="mr-av mr-you" src="${safePhoto(myProfile.photo)}" alt="Sua foto" draggable="false" onerror="this.outerHTML='<span class=&quot;mr-av mr-you&quot;>Você</span>'">`
                    : '<span class="mr-av mr-you">Você</span>'}<svg class="mr-drop" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="#f4bda8" stroke="#8d4a45" stroke-width="2"/><path d="M17 6l9 11-9 11-9-11z" fill="#ff6a98"/><path d="M17 6l9 11h-9z" fill="#ffc2d4"/></svg><i class="mr-star" aria-hidden="true"></i><i class="mr-star small" aria-hidden="true"></i></span>
                <span class="mr-ring"><img class="mr-av" src="${profile.photo}" alt="Foto de ${profile.name}" draggable="false"><svg class="mr-drop" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="#f4bda8" stroke="#8d4a45" stroke-width="2"/><path d="M17 6l9 11-9 11-9-11z" fill="#ff6a98"/><path d="M17 6l9 11h-9z" fill="#ffc2d4"/></svg><i class="mr-star" aria-hidden="true"></i><i class="mr-star small" aria-hidden="true"></i></span>
                <span class="mr-badge mr-gem">${gemSmall}</span>
            </div>
            <h3>${profile.name}${profile.age ? `, ${profile.age}` : ''}</h3>
            <p>Vocês se curtiram. Que tal dizer oi?</p>
            <div class="mr-chips">
                <span class="mr-selo">${seloPin}${seloLocal(profile)}</span>
                ${matchTime(profile) ? `<span class="mr-selo">${seloNovo}<span>${since(matchTime(profile))}</span></span>` : ''}
            </div>
            <button type="button" class="mr-btn mr-primary" onclick="goToMessages('${profile.id}')"><i>${chat}</i><span>Enviar mensagem</span>${go}</button>
            <button type="button" class="mr-btn" onclick="viewProfile('${profile.id}')"><i>${user}</i><span>Ver perfil</span>${go}</button>
            <button type="button" class="mr-undo" onclick="removeLike('${profile.id}')"><i>${broken}</i>Desfazer match</button>
        </article>`).join('');

    const waiting = pending.map(profile => `
        <article class="mr-quase">
            <div class="mr-duo">
                <figure>
                    <span class="mr-face">${myProfile.photo ? `<img src="${myProfile.photo}" alt="Sua foto" draggable="false">` : 'Você'}<i class="ok" aria-hidden="true">✓</i></span>
                    <figcaption>Curtiu</figcaption>
                </figure>
                <span class="mr-beat" aria-hidden="true"><svg viewBox="0 0 24 24"><defs><radialGradient id="mrh-${profile.id}" cx=".32" cy=".28" r=".85"><stop offset="0" stop-color="#ffa3bf"/><stop offset=".45" stop-color="#f4356f"/><stop offset="1" stop-color="#99063f"/></radialGradient></defs><path fill="url(#mrh-${profile.id})" d="M12 21C7 17.500 2.500 13.800 2.500 9.200 2.500 6.200 4.800 4 7.600 4c1.900 0 3.500 1 4.400 2.600C12.900 5 14.500 4 16.400 4c2.800 0 5.100 2.200 5.100 5.200 0 4.600-4.500 8.300-9.500 11.800z"/><ellipse cx="7.2" cy="7.6" rx="2.3" ry="1.4" transform="rotate(-35 7.2 7.6)" fill="#fff" opacity=".8"/></svg></span>
                <figure>
                    <span class="mr-face"><img src="${profile.photo}" alt="Foto de ${profile.name}" onclick="viewProfile('${profile.id}')" draggable="false"><i class="wait" aria-hidden="true">…</i></span>
                    <figcaption>Aguardando</figcaption>
                </figure>
            </div>
            <h3>Quase um <em>match!</em></h3>
            <p>Sua curtida chegou para <b>${profile.name}${profile.age ? `, ${profile.age}` : ''}</b>.<br>Se for recíproco, a conversa abre.</p>
            <button type="button" class="mr-see" onclick="viewProfile('${profile.id}')">Ver perfil de ${profile.name} →</button>
            <button type="button" class="mr-cancel" onclick="removeLike('${profile.id}')"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20S4 15 4 9a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z"/><path d="M12 6.5 10 10.5l4 3-2 4"/></svg>Cancelar curtida</button>
        </article>`).join('');

    matchesContent.innerHTML = `<div class="mr">
        <div class="mr-stats">
            ${stat('match', matches.length, matches.length === 1 ? 'Match' : 'Matches', matches.length ? 'Vocês se curtiram' : 'Ninguém por enquanto')}
            ${stat('wait', pending.length, 'Aguardando', pending.length ? 'Esperando resposta' : 'Ninguém por enquanto')}
            ${stat('sent', sent, sent === 1 ? 'Curtida enviada' : 'Curtidas enviadas', `Você curtiu ${sent} ${sent === 1 ? 'pessoa' : 'pessoas'}`)}
        </div>
        ${cards ? `<h2 class="mr-title">Para conversar</h2><div class="mr-grid">${cards}</div>` : ''}
        ${waiting ? `<h2 class="mr-title">Aguardando resposta</h2><div class="mr-grid">${waiting}</div>` : ''}
    </div>`;
}

// Matches que você ainda não viu (chegaram depois da última visita à aba Matches)
const matchTime = profile => (matchByUser.get(profile.id) || {}).createdAt || 0;
const unseenMatches = () => getMatches().filter(profile => matchTime(profile) > matchesSeenAt);

// Contador no menu: só mostra o que é novo, e some ao abrir a aba Matches
function updateBadge() {
    if (!matchesBadge) return;
    const total = unseenMatches().length;
    matchesBadge.textContent = total > 0 ? total : '';
}

// Marca todos os matches atuais como vistos (também entre aparelhos)
function markMatchesSeen() {
    const unseen = unseenMatches();
    if (!unseen.length) return;

    matchesSeenAt = Math.max(matchesSeenAt, ...unseen.map(matchTime));
    setDoc(accountRef, { matchesSeenAt }, { merge: true }).catch(error => console.warn(error));
    updateBadge();
}

// Atualiza tudo que depende das curtidas
function refreshAll() {
    renderProfiles();
    renderMatches();
    renderMessages();
    renderNotifications();
    updateBadge();
    updateNotificationsBadge();
    updateProfileStats();
    if (currentProfileId) renderProfileDetail(currentProfileId);
    if (isPageVisible('notificacoes')) markAllNotificationsRead();
    if (isPageVisible('matches')) markMatchesSeen();
}

// ---------- Aviso rápido ----------
// Ícones dos avisos (traço simples, 24x24)
const TOAST_ICONS = {
    info: '<g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z"/><path fill="none" stroke="#a8154c" stroke-width="2.6" d="M12 11v5.5M12 7.5h.01"/></g>',
    message: '<path fill="#ffb3c9" stroke="none" d="M16 5c4 0 7 2.600 7 6 0 1.700-.7 3.100-1.900 4.200l.6 2.800-3.100-1.500c-.8.300-1.700.4-2.600.4z"/><g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M12 2C6.2 2 1.8 6 1.8 11c0 2.5 1.100 4.8 3 6.4L3.8 21.7c-.1.4.3.7.7.5l4.8-2.3c.9.2 1.8.3 2.7.3 5.8 0 10.2-4 10.2-9.2S17.8 2 12 2z"/><path fill="currentColor" stroke="none" style="fill:#a8154c" d="M12 15.6s-4.6-2.7-4.6-6a2.5 2.5 0 0 1 4.6-1.4 2.5 2.5 0 0 1 4.6 1.4c0 3.3-4.6 6-4.6 6z"/></g>',
    heart: '<path fill="#ffb3c9" stroke="none" d="M16.500 2c3.3 0 5.500 2.300 5.5 5.300 0 3.700-4 7-5.500 8.200-1.500-1.200-5.5-4.5-5.5-8.200C11 4.300 13.200 2 16.500 2z"/><g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M12 21.5S2 15.600 2 8.600A5.4 5.4 0 0 1 12 5.800a5.400 5.4 0 0 1 10 2.800c0 7-10 12.900-10 12.900z"/><path fill="none" stroke="#a8154c" stroke-width="1.8" d="M6.200 8.800a2.800 2.800 0 0 1 2.600-2.600"/></g>',
    ok: '<g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z"/><path fill="none" stroke="#a8154c" stroke-width="2.6" d="M7.500 12.300l3.100 3.100 5.9-6.200"/></g><path fill="#ffb3c9" stroke="none" d="M20.5 0.6000000000000001Q20.5 4 23.9 4Q20.5 4 20.5 7.4Q20.5 4 17.1 4Q20.5 4 20.5 0.6000000000000001z"/>',
    pin: '<g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M12 1.5a8.5 8.5 0 0 0-8.5 8.5c0 5.800 8.5 12.5 8.5 12.5s8.5-6.7 8.5-12.5A8.5 8.5 0 0 0 12 1.500z"/><path fill="currentColor" stroke="none" style="fill:#a8154c" d="M12 14.2s-4-2.4-4-5.2a2.2 2.2 0 0 1 4-1.3 2.2 2.2 0 0 1 4 1.300c0 2.800-4 5.2-4 5.200z"/></g><path fill="#ffb3c9" stroke="none" d="M20.5 0.6000000000000001Q20.5 4 23.9 4Q20.5 4 20.5 7.4Q20.5 4 17.1 4Q20.5 4 20.5 0.6000000000000001z"/>',
    lock: '<g transform="translate(0 2.88) scale(0.88)"><path d="M7.5 11V7.5a4.5 4.5 0 0 1 9 0V11" stroke-width="2.6"/><rect x="3.5" y="10" width="17" height="12.5" rx="4.5" fill="currentColor" stroke="none"/><path fill="none" stroke="#a8154c" stroke-width="2.8" d="M12 15v3"/></g><path fill="#ffb3c9" stroke="none" d="M20.5 0.6000000000000001Q20.5 4 23.9 4Q20.5 4 20.5 7.4Q20.5 4 17.1 4Q20.5 4 20.5 0.6000000000000001z"/>',
    wallet: '<g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M5 4h12a2 2 0 0 1 2 2v1H5a1 1 0 0 1 0-2z"/><rect x="2.5" y="6" width="19" height="15" rx="3.5" fill="currentColor" stroke="none"/><path fill="none" stroke="#a8154c" stroke-width="3.4" d="M16.500 13.500h.01"/></g><path fill="#ffb3c9" stroke="none" d="M20.5 0.6000000000000001Q20.5 4 23.9 4Q20.5 4 20.5 7.4Q20.5 4 17.1 4Q20.5 4 20.5 0.6000000000000001z"/>',
    photo: '<g transform="translate(0 2.88) scale(0.88)"><rect x="2" y="3.500" width="20" height="17" rx="4.5" fill="currentColor" stroke="none"/><path fill="none" stroke="#a8154c" stroke-width="2.2" d="M5 17l4.5-5 3.5 3.5 2.500-2.500 3.5 3.5M16 8.500h.01"/></g><path fill="#ffb3c9" stroke="none" d="M20.5 0.6000000000000001Q20.5 4 23.9 4Q20.5 4 20.5 7.4Q20.5 4 17.1 4Q20.5 4 20.5 0.6000000000000001z"/>',
    alert: '<g transform="translate(0 2.88) scale(0.88)"><path fill="currentColor" stroke="none" d="M10.300 3.500a2 2 0 0 1 3.4 0l8.5 14.5a2 2 0 0 1-1.7 3h-17a2 2 0 0 1-1.7-3z"/><path fill="none" stroke="#a8154c" stroke-width="2.5" d="M12 9v4.5M12 17h.01"/></g>'
};

// Deixa cada aviso com ícone, título e explicação. O que não casar aparece como veio.
const TOAST_RULES = [
    [/^(.+) enviou uma mensagem\.$/, 'message', '$1', 'Nova mensagem para você'],
    [/^(.+) curtiu você\.$/, 'heart', '$1 curtiu você', 'Que tal ver o perfil?'],
    [/^Você curtiu (.+)\. Agora/, 'heart', 'Curtida enviada', 'Avisamos se $1 curtir de volta'],
    [/^Curtida (.*)desfeita\.$/, 'ok', 'Curtida desfeita', ''],
    [/^Localização confirmada!$/, 'pin', 'Localização confirmada', 'Selo ativado no seu perfil'],
    [/^Seu link foi copiado!$/, 'ok', 'Link copiado', 'Pronto para colar e compartilhar'],
    [/só pode enviar mensagem depois do match/, 'lock', 'Mensagem bloqueada', 'Vocês precisam dar match primeiro'],
    [/^Não é possível enviar mensagens/, 'lock', 'Conversa indisponível', 'Não dá para enviar mensagens a esta pessoa'],
    [/^Saldo insuficiente\. Cada mensagem custa (.+)\.$/, 'wallet', 'Saldo insuficiente', 'Cada mensagem custa $1'],
    [/^Mensagem não enviada/, 'alert', 'Mensagem não enviada', 'Confira a internet e tente de novo'],
    [/^(.+) foi bloquead[ao]\.$/, 'lock', 'Perfil bloqueado', 'Você bloqueou $1'],
    [/^(.+) foi desbloquead[ao]\.$/, 'ok', 'Desbloqueio feito', 'Você desbloqueou $1'],
    [/imagem|foto/i, 'photo', '', ''],
    [/^(Não |O Firebase|Algumas|Essa |Esse |Por segurança)/, 'alert', '', '']
];

function showToast(message, actionLabel, action) {
    if (!toast) return;
    let kind = 'info', title = message, text = '';
    for (const [pattern, ruleKind, ruleTitle, ruleText] of TOAST_RULES) {
        const found = String(message).match(pattern);
        if (!found) continue;
        const fill = model => model.replace(/\$1/g, () => found[1] || '');
        kind = ruleKind;
        title = ruleTitle ? fill(ruleTitle) : message;
        text = fill(ruleText);
        break;
    }

    toast.innerHTML = `
        <i class="toast-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOAST_ICONS[kind]}</svg></i>
        <span class="toast-body"><strong>${title}</strong>${text ? `<small>${text}</small>` : ''}</span>`;

    const button = document.createElement('button');
    button.type = 'button';
    if (actionLabel && action) {
        button.className = 'toast-action';
        button.textContent = actionLabel === 'Ver conversa' ? 'Responder' : actionLabel;
        button.onclick = () => { hideToast(); action(); };
    } else {
        button.className = 'toast-close';
        button.setAttribute('aria-label', 'Fechar aviso');
        button.textContent = '✕';
        button.onclick = hideToast;
    }
    toast.appendChild(button);

    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 4500);
}

function hideToast() {
    if (toast) toast.classList.remove('show');
}

// ---------- Curtir / desfazer ----------
const likingNow = new Set();

async function handleLike(id) {
    if (likedProfiles.has(id) || likingNow.has(id) || isBlocked(id)) return;

    const profile = findProfile(id);
    if (!profile) return;

    likingNow.add(id);
    try {
        await setDoc(doc(db, 'likes', `${myId}_${id}`), { from: myId, to: id, createdAt: serverTimestamp() });
    } catch (error) {
        console.error(error);
        showToast('Não consegui curtir agora. Tente de novo.');
        return;
    } finally {
        likingNow.delete(id);
    }

    // Se a pessoa já curtia você, o match nasce sozinho (ensureMatches) e o aviso aparece junto.
    if (!incomingLikes.has(id)) {
        showToast(`Você curtiu ${profile.name}. Agora é esperar a resposta.`);
    }
}

// Apaga as mensagens e depois a própria conversa (match ou conversa paga)
async function deleteConversationData(col, id) {
    const messages = await getDocs(collection(db, col, id, 'messages'));

    for (let i = 0; i < messages.docs.length; i += 400) {
        const batch = writeBatch(db);
        messages.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
        await batch.commit();
    }

    await deleteDoc(doc(db, col, id));
}

const deleteMatchData = matchId => deleteConversationData('matches', matchId);

// Nomes já vêm escapados para HTML; a janela de confirmação escapa de novo, então desfaz aqui
const decodeHtml = html => {
    const box = document.createElement('textarea');
    box.innerHTML = html;
    return box.value;
};

// Depois de desfazer o match, a curtida antiga da pessoa não volta como aviso
function hideIncomingLike(id) {
    hiddenLikes[id] = Date.now();
    setDoc(accountRef, { hiddenLikes: { [id]: hiddenLikes[id] } }, { merge: true }).catch(error => console.warn(error));
    scheduleRefresh();
}

const removingNow = new Set();

async function removeLike(id) {
    if (!likedProfiles.has(id) || removingNow.has(id)) return;

    const profile = findProfile(id);

    // Desfazer um match apaga a conversa dos dois lados, então pede confirmação antes
    if (matchByUser.has(id)) {
        const name = profile ? decodeHtml(profile.name) : 'essa pessoa';
        const ok = await askConfirm({
            title: `Quer mesmo se despedir de ${name}?`,
            message: 'Se você desfizer o match, as mensagens e fotos da conversa somem para vocês dois.',
            warning: 'Essa ação não pode ser desfeita',
            confirmText: 'Desfazer match',
            cancelText: 'Continuar com o match',
            danger: true,
            variant: 'unmatch'
        });
        if (!ok) return;
    }

    // enquanto a janela estava aberta, algo pode ter mudado
    if (!likedProfiles.has(id) || removingNow.has(id)) return;

    const match = matchByUser.get(id);
    const hadIncomingLike = incomingLikes.has(id);

    // Sem match, sem conversa
    if (currentChatId === id) {
        stopThread();
        currentChatId = null;
    }

    removingNow.add(id);
    try {
        // Primeiro a curtida (assim o match não pode ser recriado), depois a conversa
        await deleteDoc(doc(db, 'likes', `${myId}_${id}`));
        if (match) await deleteMatchData(match.id);
    } catch (error) {
        console.error(error);
        showToast('Não consegui desfazer agora. Tente de novo.');
        return;
    } finally {
        removingNow.delete(id);
    }

    if (hadIncomingLike) hideIncomingLike(id);

    const who = profile ? profile.name : '';
    if (match) showUnmatchPopup({ name: who, theirPhoto: profile ? profile.photo : '' });
    else showToast(who ? `Curtida em ${who} desfeita.` : 'Curtida desfeita.');
}


// ---------- Páginas ----------
function showPage(pageId) {
    if (pageId !== 'notificacoes') notifBaseline = null;
    document.querySelectorAll('.page-content').forEach(page => {
        page.style.display = 'none';
    });
    document.getElementById('page-' + pageId).style.display = 'block';
}

function setActiveNav(index) {
    document.querySelectorAll('nav a').forEach((link, i) => {
        link.classList.toggle('active', i === index);
    });
}

// Monta a página de perfil da pessoa
function renderProfileDetail(id) {
    const profile = findProfile(id);
    if (!profile || !detail) return;

    const isLiked = likedProfiles.has(id);
    const interests = profile.interests
        .map(item => `<span class="chip">${item}</span>`)
        .join('');

    const ico = {
        back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
        heart: '<svg class="pfi-ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="#ffc2d6" transform="translate(-1 4) scale(.82) rotate(-8 12 12)"/><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="#fff" stroke="#cf2a66" stroke-width="1.2" transform="translate(6 1) scale(.78) rotate(10 12 12)"/></g></svg>',
        chat: '<svg class="pfi-ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="nxMailG" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f2588f"/><stop offset="1" stop-color="#a8154f"/></linearGradient></defs><path d="M2 10.5L12 3.5l10 7V20a2 2 0 01-2 2H4a2 2 0 01-2-2z" fill="#b8205a"/><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="url(#nxMailG)" stroke="#fff" stroke-width="1.6" transform="translate(4.2 2.4) scale(.65)"/><path d="M2 10.5l10 6.8 10-6.8V20a2 2 0 01-2 2H4a2 2 0 01-2-2z" fill="url(#nxMailG)"/><path d="M2.6 11l9.4 6.4L21.4 11M3.4 21.2l6.4-5.3M20.6 21.2l-6.4-5.3" stroke="#ffd0df" stroke-width=".9"/></g></svg>',
        lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
        photos: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/></svg>',
        check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
        liked: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg><span class="pf-liked-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></span>'
    };
    const photoCount = profile.photos && profile.photos.length ? profile.photos.length + 1 : 0;
    const interestChips = profile.interests.map(item => `<span class="pf-chip">${item}</span>`).join('');
    const msgPrice = priceFor(id) ? ` · ${formatMoney(priceFor(id))}` : (chatPair(id) && !isMatch(id) ? ' · grátis' : '');
    const blocked = blockedByMe.has(id);

    detail.innerHTML = `
        <div class="pf">
            <div class="pf-grid">
                <div class="pf-side">
                    <div class="pf-photo ${String(profile.photo).startsWith('data:image/svg') ? 'pf-letter' : ''}">
                        ${fitImg(profile.photo, `Foto de ${profile.name}`, `onclick="openGallery('${profile.id}', 0)"`)}
                        <div class="pf-top">
                            <button type="button" class="pf-tool pf-back" onclick="goBack()" aria-label="Voltar">${ico.back}</button>
                            <div class="pf-tools">
                                ${photoCount ? `<button type="button" class="pf-tool pf-count" onclick="openGallery('${profile.id}', 0)" aria-label="Ver as ${photoCount} fotos">${ico.photos}</button>` : ''}
                            </div>
                        </div>
                        ${photoCount ? `
                        <div class="pf-gallery">
                            ${[profile.photo, ...profile.photos].map((src, i) => `
                            <button type="button" class="pf-thumb" onclick="openGallery('${profile.id}', ${i})" aria-label="Ver foto ${i + 1}">
                                ${fitImg(src, `Foto ${i + 1} de ${profile.name}`, 'loading="lazy"')}
                            </button>`).join('')}
                        </div>` : ''}
                    </div>
                </div>

                <div class="pf-main">
                    ${blocked ? `
                    <div class="blocked-banner">
                        <i>${meIcon('ban')}</i>
                        <p><strong>Você bloqueou ${profile.name}</strong><span>Vocês não se veem nem trocam mensagens. Desbloqueie para voltar ao normal.</span></p>
                    </div>` : ''}
                    <div class="pf-head">
                        <h2 class="pf-name">${profile.name}${profile.age ? `<span class="pf-age">, ${profile.age}</span>` : ''}</h2>
                        <div class="pf-meta">
                            <span class="pf-place">${placeHtml(profile)}</span>
                            ${isMatch(id) ? `<span class="pf-match"><span class="pf-match-ico" aria-hidden="true"></span><span class="pf-match-text"><b>Deu <em>Match!</em></b><small>Vocês se curtiram</small></span></span>` : ''}
                        </div>
                    </div>

                    <div class="pf-box">
                        <h3 class="pf-label">Sobre</h3>
                        <p class="pf-bio">${profile.bio}</p>
                    </div>
                    ${interestChips ? `
                    <div class="pf-box">
                        <h3 class="pf-label">Interesses</h3>
                        <div class="pf-chips">${interestChips}</div>
                    </div>` : ''}

                    <div class="pf-actions">
                        ${blocked ? `
                        <div class="pf-act">
                            <button type="button" class="pf-round pf-like pf-unblock" onclick="unblockPerson('${profile.id}')" aria-label="Desbloquear ${profile.name}">${meIcon('shield')}</button>
                            <strong>Desbloquear</strong>
                        </div>` : `
                        <div class="pf-act pf-small">
                            <button type="button" class="pf-round pf-danger" onclick="blockPerson('${profile.id}')" aria-label="Bloquear ${profile.name}"><svg class="pfi-ico" viewBox="0 0 48 48" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="nxEyeG" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f2588f"/><stop offset="1" stop-color="#a8154f"/></linearGradient></defs><path d="M11 15L8 10.5M24 11V5.5M37 15l3-4.5" stroke="#e8447a" stroke-width="3.2"/><path d="M2.5 27C8 17.5 15.5 13.5 24 13.5S40 17.5 45.5 27C40 36.5 32.5 40.5 24 40.5S8 36.5 2.5 27z" fill="url(#nxEyeG)"/><circle cx="24" cy="27" r="10" fill="#fff"/><circle cx="24" cy="27" r="6" fill="#e8447a"/><circle cx="24" cy="27" r="3" fill="#4a0a24"/><circle cx="26.8" cy="24" r="2" fill="#fff"/><path d="M8 10l32 34" stroke="#fff" stroke-width="9.5"/><path d="M8 10l32 34" stroke="#7a0c36" stroke-width="4.5"/></g></svg></button>
                            <strong>Bloquear</strong><small>Não ver mais</small>
                        </div>
                        <div class="pf-act">
                            <button type="button" class="pf-round pf-like ${isLiked ? 'liked' : ''}" onclick="handleLike('${profile.id}')" aria-label="${isLiked ? 'Perfil curtido' : 'Curtir perfil'}">${ico.heart}</button>
                            <strong>${isLiked ? 'Curtida enviada' : 'Curtir'}</strong><small>${isMatch(id) ? 'Deu match' : (isLiked ? 'Aguardando resposta' : 'Mostre interesse')}</small>
                        </div>
                        <div class="pf-act pf-small">
                            ${canChat(id)
                                ? `<button type="button" class="pf-round pf-chat" onclick="goToMessages('${profile.id}')" aria-label="Enviar mensagem">${ico.chat}</button><strong>Mensagem</strong><small>Conversar${msgPrice}</small>`
                                : `<button type="button" class="pf-round pf-locked" onclick="showToast('Você só pode enviar mensagem depois do match.')" aria-label="Mensagem bloqueada">${ico.chat}<span class="pf-lock">${ico.lock}</span></button><strong>Mensagem</strong><small>Liberada se der match</small>`}
                        </div>`}
                    </div>

                    <button type="button" class="pf-more" onclick="goBack()">${ico.back}${backLabel()}</button>
                </div>
            </div>
        </div>
    `;
}

function viewProfile(id) {
    const profile = findProfile(id);
    if (!profile) return;
    if (blockedMe.has(id)) { showToast('Esse perfil não está disponível.'); return; }

    // descobre a página atual antes de abrir o perfil
    const open = [...document.querySelectorAll('.page-content')].find(p => p.style.display !== 'none' && p.id !== 'page-perfil-pessoa');
    if (open) previousPage = open.id.replace('page-', '');

    currentProfileId = id;
    renderProfileDetail(id);
    showPage('perfil-pessoa');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

const NAV_INDEX = { descobrir: 0, matches: 1, mensagens: 2, notificacoes: 3, perfil: 4 };

function backLabel() {
    if (previousPage === 'matches') return 'Voltar aos matches';
    if (previousPage === 'mensagens') return 'Voltar à conversa';
    if (previousPage === 'notificacoes') return 'Voltar aos avisos';
    return 'Ver outros perfis';
}

function goBack() {
    currentProfileId = null;
    showPage(previousPage);
    setActiveNav(NAV_INDEX[previousPage] ?? 0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Volta para o mural de conexões
function backToDiscover() {
    currentProfileId = null;
    previousPage = 'descobrir';
    showPage('descobrir');
    setActiveNav(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function goToMatches() {
    currentProfileId = null;
    showPage('matches');
    setActiveNav(1);
    markMatchesSeen();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function goToNotifications() {
    currentProfileId = null;
    showPage('notificacoes');
    setActiveNav(NAV_INDEX.notificacoes);
    renderNotifications();
    markAllNotificationsRead();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Controla a navegação entre as telas no Menu
// Trocar de aba com alterações do perfil não salvas: janela do próprio app (no lugar do aviso do navegador)
function changePage(pageId, element) {
    if (window.event && window.event.preventDefault) window.event.preventDefault(); // link do menu não navega sozinho
    const profilePage = document.getElementById('page-perfil');
    const leavingDirtyProfile = pageId !== 'perfil'
        && profilePage && profilePage.style.display === 'block'
        && document.getElementById('me-name-input') && isProfileDirty();
    if (!leavingDirtyProfile) { goToPage(pageId, element); return; }

    runWithUnsavedGuard({
        title: 'Salvar antes de sair?',
        message: 'Você mudou algo no seu perfil e ainda não salvou.',
        saveText: 'Salvar e continuar',
        discardText: 'Descartar alterações'
    }, () => goToPage(pageId, element));
}

function goToPage(pageId, element, fromHistory = false) {
    if (pageId !== 'perfil') closeSavedCard();
    currentProfileId = null;
    setTimeout(() => syncUnsavedBar(Boolean(document.getElementById('me-name-input')) && isProfileDirty()), 0);

    document.querySelectorAll('nav a').forEach(link => {
        link.classList.remove('active');
    });

    element.classList.add('active');
    showPage(pageId);
    lastMainPage = pageId;
    updateRoute(pageId, fromHistory);

    if (pageId === 'matches') markMatchesSeen();

    if (pageId === 'mensagens') {
        renderMessages();
        scrollThreadToEnd();
    }

    if (pageId === 'notificacoes') {
        // mostra o que é novo em destaque e só depois marca como lido
        renderNotifications();
        markAllNotificationsRead();
    }
}


// ==========================================================
// Notificações — quem curtiu você e quem deu match
// Montadas na hora a partir das curtidas e dos matches (sempre em tempo real).
// type: 'like'  = alguém curtiu você
//       'match' = deu match (você sabe exatamente quem foi)
// ==========================================================
function buildNotifications() {
    const items = [];

    incomingLikes.forEach((time, profileId) => {
        // some o aviso de "curtiu você" quando você já curtiu de volta
        // ou quando você desfez o match depois dessa curtida
        if (likedProfiles.has(profileId) || isBlocked(profileId)) return;
        if ((hiddenLikes[profileId] || 0) >= time) return;
        items.push({ type: 'like', profileId, time });
    });

    matchByUser.forEach((match, profileId) => {
        if (isMatch(profileId) && !isBlocked(profileId)) items.push({ type: 'match', profileId, time: match.createdAt });
    });

    return items;
}

// Com a tela de avisos aberta, o que chegou depois da última visita fica em destaque
function currentNotifications() {
    const seenAt = notifBaseline === null ? notifSeenAt : notifBaseline;
    return buildNotifications().map(n => ({ ...n, read: n.time <= seenAt }));
}

const unreadNotifications = () => buildNotifications().filter(n => n.time > notifSeenAt).length;

const isPageVisible = pageId => {
    const page = document.getElementById('page-' + pageId);
    return Boolean(page) && page.style.display === 'block';
};

// Marca tudo como visto (e guarda no Firebase, para valer em todos os aparelhos)
function markAllNotificationsRead() {
    if (!unreadNotifications()) return;
    if (notifBaseline === null) notifBaseline = notifSeenAt;

    notifSeenAt = Math.max(notifSeenAt, ...buildNotifications().map(n => n.time));
    setDoc(accountRef, { notifSeenAt }, { merge: true }).catch(error => console.warn(error));
    updateNotificationsBadge();
}

function updateNotificationsBadge() {
    if (!notificationsBadge) return;
    const total = unreadNotifications();
    notificationsBadge.textContent = total > 0 ? total : '';
}


// Tempo do aviso: hoje fica relativo ("há 15 min", "há 2 h"); dias anteriores mostram a hora (ex.: 21:40)
function formatNotificationTime(timestamp) {
    if (!sameDay(timestamp, Date.now())) return formatTime(timestamp);
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    if (minutes < 1) return 'agora';
    if (minutes < 60) return `há ${minutes} min`;
    return `há ${Math.floor(minutes / 60)} h`;
}

// Título do grupo: Hoje, Ontem ou a data (ex.: 10 de novembro)
function notificationDayLabel(timestamp) {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    if (date.toDateString() === today.toDateString()) return 'Hoje';
    if (date.toDateString() === yesterday.toDateString()) return 'Ontem';
    return date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
}

// Aba escolhida na tela de avisos: all | new | match | like
let notifFilter = 'all';

function setNotificationFilter(filter) {
    notifFilter = ['all', 'new', 'match', 'like'].includes(filter) ? filter : 'all';
    renderNotifications();
}

function renderNotifications() {
    if (!notificationsContent) return;

    // some o aviso de "curtiu você" quando você já curtiu de volta
    const all = currentNotifications()
        .map(n => ({ n, profile: findProfile(n.profileId) }))
        .filter(({ n, profile }) => profile && !(n.type === 'like' && likedProfiles.has(n.profileId)))
        .sort((a, b) => b.n.time - a.n.time);

    if (!all.length) {
        notificationsContent.innerHTML = `
            <div class="empty-state">
                <div class="empty-ico">${meIcon('bell')}</div>
                <h2>Nenhum aviso por enquanto</h2>
                <p>Quando alguém curtir você ou der match, o nome e a foto da pessoa aparecem aqui.</p>
                <button class="btn-primary" onclick="backToDiscover()">Descobrir pessoas</button>
            </div>
        `;
        return;
    }

    // contadores das abas
    const counts = {
        all: all.length,
        new: all.filter(({ n }) => !n.read).length,
        match: all.filter(({ n }) => n.type === 'match').length,
        like: all.filter(({ n }) => n.type === 'like').length
    };

    const tabs = [
        ['all', 'Todas'],
        ['new', 'Novas'],
        ['match', 'Matches'],
        ['like', 'Curtidas']
    ].map(([key, label]) => `
        <button type="button" class="nt-tab ${notifFilter === key ? 'is-active' : ''}" role="tab"
                aria-selected="${notifFilter === key}" onclick="setNotificationFilter('${key}')">
            <span class="nt-tab-label">${label}</span><span class="nt-tab-count">${counts[key]}</span>
        </button>
    `).join('');

    const items = all.filter(({ n }) => {
        if (notifFilter === 'new') return !n.read;
        if (notifFilter === 'match' || notifFilter === 'like') return n.type === notifFilter;
        return true;
    });

    // agrupa por dia (a lista já está do mais novo para o mais antigo)
    const groups = [];
    items.forEach(entry => {
        const label = notificationDayLabel(entry.n.time);
        const last = groups[groups.length - 1];
        if (last && last.label === label) last.entries.push(entry);
        else groups.push({ label, entries: [entry] });
    });

    const heartIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>';

    const renderItem = ({ n, profile }) => {
        const isMatchNote = n.type === 'match';
        const kind = isMatchNote ? 'Novo match' : 'Nova curtida';
        const text = isMatchNote
            ? `Você e <strong>${profile.name}</strong> combinaram`
            : `<strong>${profile.name}</strong> curtiu você`;
        const action = isMatchNote
            ? `<button type="button" class="nt-btn nt-primary" onclick="goToMessages('${profile.id}')">Mensagem</button>`
            : `<button type="button" class="nt-btn nt-primary" onclick="handleLike('${profile.id}')">Curtir de volta</button>`;
        const when = formatNotificationTime(n.time);

        return `
            <article class="nt-item ${isMatchNote ? 'is-match' : 'is-like'} ${n.read ? '' : 'is-unread'}">
                <time class="nt-when">${when}</time>
                <button type="button" class="nt-avatar" onclick="viewProfile('${profile.id}')" aria-label="Ver perfil de ${profile.name}">
                    <img src="${profile.photo}" alt="Foto de ${profile.name}" draggable="false">
                    <span class="nt-type">${heartIcon}</span>
                </button>
                <div class="nt-card">
                    <div class="nt-body">
                        <div class="nt-top">
                            <span class="nt-kind">${kind}</span>
                            <span class="nt-time">${when}</span>
                        </div>
                        <p class="nt-title">${text}</p>
                        <div class="nt-meta">
                            ${profile.age ? `<span class="nt-age">${profile.age} anos</span>` : ''}
                            <span class="nt-place">${placeHtml(profile)}</span>
                        </div>
                    </div>
                    <div class="nt-actions">
                        <button type="button" class="nt-btn nt-ghost" onclick="viewProfile('${profile.id}')">Ver perfil</button>
                        ${action}
                    </div>
                </div>
            </article>
        `;
    };

    const emptyTabText = {
        new: 'Você está em dia: nenhum aviso novo.',
        match: 'Nenhum match por aqui ainda.',
        like: 'Nenhuma curtida pendente no momento.'
    };

    notificationsContent.innerHTML = `
        <div class="nt-tabs" role="tablist" aria-label="Filtrar avisos">${tabs}</div>
        <div class="nt-timeline">
            ${!groups.length ? `<p class="nt-empty-tab">${emptyTabText[notifFilter] || 'Nenhum aviso.'}</p>` : ''}
            ${groups.map(group => `
                <section class="nt-group">
                    <div class="nt-day-row"><h3 class="nt-day">${group.label}</h3></div>
                    <div class="nt-list">${group.entries.map(renderItem).join('')}</div>
                </section>
            `).join('')}
        </div>
    `;
}


// ==========================================================
// Mensagens — match (grátis) e conversa paga homem → mulher
//
//   • Match (as duas curtidas): conversa grátis, em matches/.
//   • Sem match, entre um homem e uma mulher, a conversa fica em chats/:
//       - se ELA curtiu ELE: grátis;
//       - se ela NÃO curtiu: ele paga MESSAGE_PRICE_CENTS por mensagem
//         (texto ou foto) e o valor vai para ela. Ela responde de graça.
//   • Fotos podem ser enviadas em qualquer conversa.
// ==========================================================
let clearedChats = {}; // id da pessoa -> horário da última mensagem que você limpou (só para você)
const getLastMessage = id => {
    const conv = conversationFor(id);
    const last = conv ? conv.lastMessage : null;
    return last && toMillis(last.time) <= (clearedChats[id] || 0) ? null : last;
};
const unreadFor = id => { const conv = conversationFor(id); return conv ? conv.unread : 0; };
const totalUnread = () => getConversations().reduce((sum, profile) => sum + unreadFor(profile.id), 0);
const previewOf = last => (last ? (last.text || (last.image ? 'Foto' : '')) : '');

const isMessagesPageVisible = () => isPageVisible('mensagens');
const isChatOnScreen = id => isMessagesPageVisible() && currentChatId === id;

function formatTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// Mesmo dia do calendário (ignora a hora)
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// Data completa: "10 de novembro de 2026"
function formatFullDate(timestamp) {
    return new Date(timestamp).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Título do dia no chat: "Hoje, 10 de novembro de 2026"
function formatDayLabel(timestamp) {
    const full = formatFullDate(timestamp);
    const now = Date.now();
    if (sameDay(timestamp, now)) return `Hoje, ${full}`;
    if (sameDay(timestamp, now - 24 * 60 * 60 * 1000)) return `Ontem, ${full}`;
    return full;
}

// Lista de conversas: hora se for hoje, "Ontem", senão dia/mês/ano
function formatListTime(timestamp) {
    const now = Date.now();
    if (sameDay(timestamp, now)) return formatTime(timestamp);
    if (sameDay(timestamp, now - 24 * 60 * 60 * 1000)) return 'Ontem';
    return new Date(timestamp).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function updateMessagesBadge() {
    if (!messagesBadge) return;
    const total = totalUnread();
    messagesBadge.textContent = total > 0 ? total : '';
}

// Só aceita foto de conversa no formato que o próprio app gera
const safeChatImage = value =>
    typeof value === 'string' && /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';

let threadKey = null; // de onde a conversa aberta está sendo lida (matches/ID ou chats/ID)

// Escuta as mensagens da conversa aberta: chegam sozinhas, sem recarregar
function startThread(otherId) {
    stopThread();

    const conv = conversationFor(otherId);
    if (!conv) return;
    threadKey = `${conv.col}/${conv.id}`;

    threadUnsub = onSnapshot(
        query(collection(db, conv.col, conv.id, 'messages'), orderBy('createdAt', 'asc'), limitToLast(300)),
        snapshot => {
            if (currentChatId !== otherId) return;

            currentThread = snapshot.docs.map(d => {
                const data = d.data({ serverTimestamps: 'estimate' });
                return {
                    id: d.id,
                    edited: Boolean(data.editedAt),
                    from: data.from === myId ? 'me' : 'them',
                    text: String(data.text || ''),
                    image: safeChatImage(data.image),
                    price: Number(data.priceCents) || 0,
                    time: toMillis(data.createdAt) || Date.now()
                };
            }).filter(m => m.time > (clearedChats[otherId] || 0));

            updateThread();
            renderChatList();
        },
        // a conversa pode ter sido desfeita pela outra pessoa: não é um erro para mostrar
        error => console.warn('Conversa indisponível:', error && error.code)
    );
}

function stopThread() {
    clearTimeout(typingIdleTimer);
    setTyping(null);
    if (threadUnsub) threadUnsub();
    threadUnsub = null;
    threadKey = null;
    currentThread = [];
}

let renderedChatId = null; // conversa que está desenhada na janela de chat
let chatListEntered = false; // a lista já fez a animação de entrada?
let threadRenderedFor = null; // conversa cujas mensagens estão desenhadas
let threadRenderedCount = 0; // quantas mensagens já estavam desenhadas (só as novas animam)
let threadUnseenPrev = new Set(); // quais mensagens minhas ainda não tinham sido vistas (para animar o visto)
let threadOpenedAt = 0; // quando a conversa foi aberta (o carregamento inicial não anima)

// Carteira (homem) ou ganhos (mulher), no topo da lista de conversas
function walletBarHtml() {
    if (myGender === 'homem') {
        return `
            <div class="wallet-bar">
                <div><small>Seu saldo</small><strong>${formatMoney(walletCents)}</strong></div>
                <button type="button" onclick="openTopUp()">Adicionar saldo</button>
            </div>`;
    }
    if (myGender === 'mulher' && (earnedCents > 0 || paidMessages > 0)) {
        return `
            <div class="wallet-bar earn">
                <div><small>Ganhos com mensagens</small><strong>${formatMoney(earnedCents)}</strong></div>
                <span>${paidMessages} ${paidMessages === 1 ? 'mensagem paga' : 'mensagens pagas'}</span>
            </div>`;
    }
    return '';
}

// Monta a tela de mensagens
function renderMessages() {
    if (!messagesContent) return;
    updateMessagesBadge();

    const conversations = getConversations();
    syncPresenceListeners(conversations.map(profile => profile.id));

    // Nenhuma conversa possível ainda
    if (!conversations.length) {
        stopThread();
        currentChatId = null;
        const extra = myGender === 'homem'
            ? ` Você também pode mandar mensagem paga (${formatMoney(MESSAGE_PRICE_CENTS)} cada) para mulheres que ainda não curtiram você: abra o perfil dela e toque em Enviar mensagem.`
            : '';
        messagesContent.innerHTML = `
            <div class="empty-state">
                <div class="empty-ico">${meIcon('chat')}</div>
                <h2>Nenhuma conversa por aqui</h2>
                <p>Quando houver match, a conversa começa aqui.${extra}</p>
                <button class="btn-primary" onclick="backToDiscover()">Descobrir pessoas</button>
            </div>
        `;
        return;
    }

    // Se a conversa aberta deixou de ser permitida, fecha
    if (currentChatId && !canChat(currentChatId)) {
        stopThread();
        currentChatId = null;
    }

    // Cria a estrutura uma vez só
    let rebuilt = false;
    if (!document.getElementById('chat-shell')) {
        messagesContent.innerHTML = `
            <div class="chat-shell" id="chat-shell">
                <aside class="chat-list" id="chat-list"></aside>
                <section class="chat-window" id="chat-window"></section>
            </div>
        `;
        rebuilt = true;
        chatListEntered = false;
    }

    // A conversa passou de paga para match (ou nasceu agora): lê da coleção certa
    if (currentChatId) {
        const conv = conversationFor(currentChatId);
        const key = conv ? `${conv.col}/${conv.id}` : null;
        if (key !== threadKey) {
            if (key) startThread(currentChatId);
            else stopThread();
        }
    }

    renderChatList();

    // Atualização em tempo real: se a mesma conversa continua aberta, redesenha só as
    // mensagens (assim o campo de texto não perde o foco enquanto você digita)
    if (rebuilt || renderedChatId !== currentChatId || (currentChatId && renderedLockState !== lockStateOf(currentChatId))) renderChatWindow();
    else updateThread();
}

function renderChatList() {
    const list = document.getElementById('chat-list');
    const shell = document.getElementById('chat-shell');
    if (!list || !shell) return;

    shell.classList.toggle('chat-open', Boolean(currentChatId));

    // conversas mais recentes primeiro
    const conversations = getConversations().sort((a, b) => {
        const convA = conversationFor(a.id);
        const convB = conversationFor(b.id);
        const timeA = (convA && (convA.lastMessage?.time || convA.createdAt)) || Date.now();
        const timeB = (convB && (convB.lastMessage?.time || convB.createdAt)) || Date.now();
        return timeB - timeA;
    });

    const pending = getPending();

    // a animação de entrada só roda na primeira vez (não a cada atualização em tempo real)
    const animate = !chatListEntered;
    chatListEntered = true;

    const soundLabel = soundOn ? 'Som ligado (clique para desligar)' : 'Som desligado (clique para ligar)';
    const listTitle = `
        <div class="chat-list-title">
            <strong>Conversas</strong>
            <span class="title-actions">
                <span class="count">${conversations.length}</span>
                <button type="button" class="sound-toggle ${soundOn ? 'on' : ''}" onclick="toggleSound()" aria-pressed="${soundOn}" aria-label="${soundLabel}" title="${soundLabel}">${soundIcon(soundOn)}</button>
            </span>
        </div>`;

    list.innerHTML = walletBarHtml() + listTitle + conversations.map((profile, idx) => {
        const last = getLastMessage(profile.id);
        const unread = unreadFor(profile.id);
        const listConv = conversationFor(profile.id);
        const mySeen = Boolean(listConv) && listConv.otherUnread === 0;
        const presence = presenceOf(profile.id);
        const typingNow = Boolean(presence && presence.typing);
        const preview = typingNow
            ? '<b class="typing-text">digitando</b>'
            : last
                ? (last.from === 'me' ? '<b class="you">Você:</b>' + tickIcon(mySeen) : '') + escapeHtml(previewOf(last))
                : 'Comece a conversa';
        const photoOnly = Boolean(last && last.image && !last.text);
        const presenceDot = presence ? `<i class="presence-dot ${presence.online ? 'on' : 'off'}"></i>` : '';
        const tag = manPays(profile.id)
            ? `<em class="chat-tag">${myGender === 'homem' ? 'Paga' : 'Você recebe'}</em>`
            : '';

        return `
            <button class="chat-item ${currentChatId === profile.id ? 'active' : ''} ${unread ? 'has-unread' : ''} ${animate ? 'enter' : ''}" style="--i:${idx}" onclick="openChat('${profile.id}')">
                <span class="chat-avatar">
                    <img src="${profile.photo}" alt="Foto de ${profile.name}">
                    ${presenceDot}
                </span>
                <span class="chat-item-info">
                    <strong>${profile.name} ${tag}</strong>
                    <span class="${unread ? 'unread' : ''} ${photoOnly ? 'is-photo' : ''}">${preview}</span>
                </span>
                <span class="chat-item-meta">
                    ${last ? `<small title="${formatFullDate(last.time)}, ${formatTime(last.time)}">${formatListTime(last.time)}</small>` : ''}
                    ${unread ? `<span class="unread-badge">${unread}</span>` : ''}
                </span>
            </button>
        `;
    }).join('') + (pending.length
        ? `<p class="chat-note">${pending.length === 1 ? '1 pessoa que você curtiu ainda não deu' : pending.length + ' pessoas que você curtiu ainda não deram'} match. ${myGender === 'homem' ? 'Para falar antes do match, abra o perfil e use a mensagem paga.' : 'As mensagens liberam quando a curtida for recíproca.'}</p>`
        : '');
}

// Faixa com a regra da conversa (quem paga, quanto custa, saldo)
const chatLocked = id => isBlocked(id);
let renderedLockState = '';
const lockStateOf = id => `${blockedByMe.has(id) ? 1 : 0}${blockedMe.has(id) ? 1 : 0}`;

// Cartão de pessoa bloqueada (Perfil e chat)
const bkIcon = d => `<svg class="bk-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const bkAvatar = photo => `<span class="bk-av">${photo}<i>${bkIcon('M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 9l6 6M15 9l-6 6')}</i></span>`;
const bkButton = id => `<button type="button" class="bk-btn" onclick="unblockPerson('${escapeHtml(id)}')">${bkIcon('M7 11h10a2 2 0 012 2v6a2 2 0 01-2 2H7a2 2 0 01-2-2v-6a2 2 0 012-2zM8 11V7a4 4 0 017.7-1.5M12 15v2')}Desbloquear</button>`;

function chatBannerHtml(profile) {
    if (profile && blockedByMe.has(profile.id)) {
        return `<div class="bk-card bk-chat">${bkAvatar(`<img src="${profile.photo}" alt="">`)}<div><strong>Você bloqueou ${profile.name}</strong><p>A conversa está pausada. Desbloqueie para voltar a falar.</p></div>${bkButton(profile.id)}</div>`;
    }
    if (profile && chatLocked(profile.id)) {
        return `<div class="chat-banner locked"><span>${meIcon('ban')}Não é possível enviar mensagens para esta pessoa.</span></div>`;
    }
    if (!profile || !chatPair(profile.id) || isMatch(profile.id)) return '';

    if (manPays(profile.id)) {
        if (myGender === 'homem') {
            return `
                <div class="chat-banner pay">
                    <span>${profile.name} ainda não curtiu você. Cada mensagem ou foto custa <b>${formatMoney(MESSAGE_PRICE_CENTS)}</b> e vai para ela.
                    Saldo: <b>${formatMoney(walletCents)}</b></span>
                    <button type="button" onclick="openTopUp()">Adicionar saldo</button>
                </div>`;
        }
        return `
            <div class="chat-banner earn">
                <span>${profile.name} paga <b>${formatMoney(MESSAGE_PRICE_CENTS)}</b> por cada mensagem ou foto enviada para você. Responder é grátis.</span>
            </div>`;
    }

    return `<div class="chat-banner free"><span>${myGender === 'homem' ? `${profile.name} curtiu você: conversar é grátis.` : 'Conversa grátis para os dois.'}</span></div>`;
}

function updateChatBanner() {
    const box = document.getElementById('chat-banner');
    if (!box || !currentChatId) return;
    box.innerHTML = chatBannerHtml(findProfile(currentChatId));
}

function renderChatWindow() {
    const win = document.getElementById('chat-window');
    if (!win) return;

    // guarda o que a pessoa já estava digitando
    const typed = document.getElementById('chat-input')?.value || '';

    const profile = currentChatId ? findProfile(currentChatId) : null;
    renderedChatId = currentChatId;
    renderedLockState = currentChatId ? lockStateOf(currentChatId) : '';
    threadOpenedAt = Date.now();

    if (!profile) {
        win.innerHTML = `
            <div class="chat-placeholder">
                <div class="empty-ico">${meIcon('chat')}</div>
                <h2>Suas conversas</h2>
                <p>Escolha uma conversa na lista para começar.</p>
            </div>
        `;
        return;
    }

    const price = priceFor(profile.id);
    win.innerHTML = `
        <div class="chat-header">
            <button class="chat-back" onclick="closeChat()" aria-label="Voltar para as conversas"></button>
            <span class="chat-avatar">
                <img src="${profile.photo}" alt="Foto de ${profile.name}" ${blockedMe.has(profile.id) ? '' : `onclick="viewProfile('${profile.id}')"`}>
                <i class="presence-dot" id="chat-avatar-dot"></i>
            </span>
            <div class="chat-header-info">
                <div class="chat-name-row">
                    <strong>${chatNameHtml(profile)}</strong>
                </div>
                <div class="chat-status">
                    <em class="cs-state" id="chat-presence" hidden></em>
                    <span id="chat-sub">${cityLabelHtml(profile)}</span>
                </div>
            </div>
            ${blockedMe.has(profile.id) ? '' : `<button class="btn-view" onclick="viewProfile('${profile.id}')">Ver perfil</button>`}
            ${isBlocked(profile.id) ? '' : `<button type="button" class="chat-block-btn" onclick="blockPerson('${profile.id}')" title="Bloquear ${profile.name}" aria-label="Bloquear ${profile.name}">${meIcon('ban')}</button>`}
            ${(blockedMe.has(profile.id) && isBlocked(profile.id)) ? '' : `
            <div class="chat-menu-wrap">
                <button type="button" class="chat-menu-btn" onclick="toggleChatMenu(event)" aria-label="Mais opções" aria-haspopup="menu" aria-expanded="false">
                    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
                </button>
                <div class="chat-menu" role="menu" hidden>
                    ${blockedMe.has(profile.id) ? '' : `<button type="button" role="menuitem" onclick="closeChatMenu(); viewProfile('${profile.id}')"><span class="mi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></span><span class="mi-text"><b>Ver perfil</b><small>Fotos e informações</small></span></button>`}
                    <button type="button" role="menuitem" class="danger" onclick="closeChatMenu(); clearChat('${profile.id}')"><span class="mi-ico">${meIcon('trash')}</span><span class="mi-text"><b>Apagar mensagens</b><small>Limpa a conversa só para você</small></span></button>
                    ${isBlocked(profile.id) ? '' : `<button type="button" role="menuitem" class="danger" onclick="closeChatMenu(); blockPerson('${profile.id}')"><span class="mi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg></span><span class="mi-text"><b>Bloquear</b><small>Ninguém é avisado</small></span></button>`}
                </div>
            </div>`}
        </div>

        <div id="chat-banner">${chatBannerHtml(profile)}</div>

        <div class="chat-thread" id="chat-thread"></div>

        ${chatLocked(profile.id) ? `
        <div class="chat-form chat-form-locked" role="note">${meIcon('ban')}<span>${blockedByMe.has(profile.id) ? 'Conversa bloqueada por você' : 'Conversa indisponível'}</span></div>` : `
        <form class="chat-form" onsubmit="sendMessage(event)">
            <label class="chat-attach" title="Enviar foto" aria-label="Enviar foto">
                ${meIcon('image')}
                <input type="file" accept="image/*" hidden onchange="sendChatPhoto(event)">
            </label>
            <input id="chat-input" type="text" placeholder="${price ? `Mensagem · ${formatMoney(price)}` : 'Escreva uma mensagem'}" autocomplete="off" maxlength="500">
            <button type="submit" class="chat-send" aria-label="Enviar mensagem"></button>
        </form>`}
    `;

    const chatInput = document.getElementById('chat-input');
    if (chatInput) {
        chatInput.value = typed;
        chatInput.addEventListener('input', () => handleTypingInput(chatInput));
        chatInput.addEventListener('blur', () => setTyping(null));
    }
    updateThread();
    updateChatPresence();
}

// Redesenha só as mensagens (não mexe no campo de texto)
function updateThread() {
    const thread = document.getElementById('chat-thread');
    if (!thread || !currentChatId) return;

    const profile = findProfile(currentChatId);
    if (!profile) return;

    updateChatBanner();

    // minha foto para a bolha "Você" da tela de match (usada pelo messages-a.js)
    const box = document.getElementById('messages-content');
    if (box) box.dataset.myPhoto = myProfile.photo || '';

    let empty = '';
    if (!currentThread.length) {
        const price = priceFor(profile.id);
        empty = isMatch(profile.id)
            ? `Você e ${profile.name} deram match. Mande a primeira mensagem.`
            : price
                ? `Sua primeira mensagem para ${profile.name} custa ${formatMoney(price)}.`
                : `Mande a primeira mensagem para ${profile.name}.`;
    }

    let html = empty ? `<p class="thread-empty">${empty}</p>` : '';

    const GROUP_GAP = 5 * 60 * 1000; // mensagens com até 5 min de diferença ficam agrupadas

    // só as mensagens que chegaram agora animam; ao abrir uma conversa nenhuma pula
    // "visto": as últimas N mensagens minhas ainda não foram lidas (N = contador da outra pessoa)
    const viewConv = conversationFor(currentChatId);
    const unseenIdx = new Set();
    let unseenLeft = viewConv ? viewConv.otherUnread : 0;
    for (let i = currentThread.length - 1; i >= 0 && unseenLeft > 0; i--) {
        if (currentThread[i].from === 'me') { unseenIdx.add(i); unseenLeft--; }
    }

    const initialLoad = threadRenderedFor !== currentChatId || Date.now() - threadOpenedAt < 1200;
    const firstNew = initialLoad ? currentThread.length : threadRenderedCount;
    let lastDay = null;
    let prevFrom = null;
    let prevTime = 0;

    html += currentThread.map((m, i) => {
        const note = m.price
            ? `<em class="bubble-price">${m.from === 'me' ? '−' : '+'}${formatMoney(m.price)}</em>`
            : '';

        // título com dia, mês e ano quando começa um dia novo na conversa
        let dayTitle = '';
        const dayKey = new Date(m.time).toDateString();
        const newDay = dayKey !== lastDay;
        if (newDay) {
            lastDay = dayKey;
            dayTitle = `<div class="thread-day"><span>${formatDayLabel(m.time)}</span></div>`;
        }

        // agrupamento: continua a sequência da mesma pessoa?
        const time = Number(m.time) || 0;
        const continues = !newDay && prevFrom === m.from && (time - prevTime) < GROUP_GAP;
        const next = currentThread[i + 1];
        const nextTime = next ? Number(next.time) || 0 : 0;
        const nextContinues = Boolean(next)
            && new Date(next.time).toDateString() === dayKey
            && next.from === m.from
            && (nextTime - time) < GROUP_GAP;
        prevFrom = m.from;
        prevTime = time;

        const justSeen = threadRenderedFor === currentChatId && threadUnseenPrev.has(i) && !unseenIdx.has(i);
        const tick = m.from === 'me' ? tickIcon(!unseenIdx.has(i), justSeen) : '';

        const groupClass = `${continues ? 'grp-cont' : 'grp-first'} ${nextContinues ? '' : 'grp-last'}`;

        return dayTitle + `
        <div class="bubble ${m.from === 'me' ? 'me' : 'them'} ${m.image ? 'has-image' : ''} ${groupClass} ${i >= firstNew ? 'is-new' : ''}" ${m.from === 'me' ? `data-id="${m.id}"` : ''} title="${formatFullDate(m.time)}, ${formatTime(m.time)}">
            ${m.image ? `<img class="bubble-img" src="${m.image}" alt="Foto enviada" onclick="openPhoto(this.src)">` : ''}
            ${m.text ? `<span>${escapeHtml(m.text)}</span>` : ''}
            <small>${note}${m.edited ? 'editada · ' : ''}${formatTime(m.time)}${tick}</small>
        </div>`;
    }).join('');

    // troca só os balões que mudaram (redesenhar tudo fazia a conversa piscar)
    const molde = document.createElement('template');
    molde.innerHTML = html;
    const novos = Array.from(molde.content.children);
    const chave = el => el.outerHTML.replace(/\s*\b(is-new|just-seen)\b/g, '').replace(/\s+"/g, '"');
    novos.forEach((novo, i) => {
        const atual = thread.children[i];
        if (!atual) thread.appendChild(novo);
        else if (chave(atual) !== chave(novo)) atual.replaceWith(novo);
    });
    while (thread.children.length > novos.length) thread.lastElementChild.remove();
    thread.scrollTop = thread.scrollHeight;

    threadRenderedFor = currentChatId;
    threadRenderedCount = currentThread.length;
    threadUnseenPrev = unseenIdx;

    updateTypingBubble(); // o redesenho apaga a bolha "digitando": coloca de volta se ainda vale
}

function scrollThreadToEnd() {
    const thread = document.getElementById('chat-thread');
    if (thread) thread.scrollTop = thread.scrollHeight;
}

function openChat(id) {
    if (!canChat(id)) {
        showToast('Você só pode enviar mensagem depois do match.');
        return;
    }

    chatReadBlocked = false;
    currentChatId = id;
    currentThread = [];
    startThread(id);
    markCurrentChatRead();
    renderMessages();
    scrollThreadToEnd();

    // no computador, deixa o cursor pronto para digitar
    if (window.matchMedia('(min-width: 861px)').matches) {
        document.getElementById('chat-input')?.focus();
    }
}

// Menu ⋮ do cabeçalho da conversa (celular): Ver perfil e Bloquear
function closeChatMenu() {
    document.querySelectorAll('.chat-menu').forEach(menu => { menu.hidden = true; });
    document.querySelectorAll('.chat-menu-btn').forEach(btn => btn.setAttribute('aria-expanded', 'false'));
}

function toggleChatMenu(event) {
    event.stopPropagation();
    const btn = event.currentTarget;
    const menu = btn.parentElement.querySelector('.chat-menu');
    if (!menu) return;
    const willOpen = menu.hidden;
    closeChatMenu();
    menu.hidden = !willOpen;
    btn.setAttribute('aria-expanded', String(willOpen));
}

document.addEventListener('click', closeChatMenu);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeChatMenu(); });

function closeChat() {
    stopThread();
    currentChatId = null;
    renderMessages();
}

// ---------- Apagar e editar mensagens ----------
const SHEET_ICONS = {
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
    pen: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
    check: 'M5 12l5 5 9-10',
    eye: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 14.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z'
};
const sheetIcon = d => `<svg class="ms-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const sheetHead = (icon, title, text) => `<div class="ms-head"><i>${sheetIcon(icon)}</i><div><h2>${title}</h2><p>${text}</p></div></div>`;

// Painel de baixo; onAct recebe o data-act tocado ('close' também ao tocar fora ou usar Esc)
function openSheet(content, onAct) {
    const overlay = document.createElement('div');
    overlay.className = 'ms-overlay msg-menu';
    overlay.innerHTML = `<div class="ms-sheet" role="dialog" aria-modal="true"><span class="ms-grab"></span>${content}</div>`;
    const close = () => {
        document.removeEventListener('keydown', onKey);
        document.body.style.overflow = '';
        overlay.remove();
    };
    const onKey = event => { if (event.key === 'Escape') onAct('close', close, overlay); };
    overlay.addEventListener('click', event => {
        const act = event.target === overlay ? 'close' : event.target.closest('[data-act]')?.dataset.act;
        if (act) onAct(act, close, overlay);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
}
async function clearChat(otherId) {
    const newest = Math.max(0, ...currentThread.map(m => m.time), toMillis(getLastMessage(otherId)?.time) || 0);
    if (!newest) return showToast('Não há mensagens para apagar.');
    const ok = await new Promise(resolve => {
        openSheet(`
            ${sheetHead(SHEET_ICONS.trash, 'Limpar a conversa?', 'As mensagens somem só para você.')}
            <div class="ms-note">${sheetIcon(SHEET_ICONS.eye)}<span>A outra pessoa continua vendo a conversa.</span></div>
            <button type="button" class="ms-main" data-act="ok">${sheetIcon(SHEET_ICONS.trash)}Apagar mensagens</button>
            <button type="button" class="ms-line" data-act="close">Cancelar</button>`,
            (act, close) => { close(); resolve(act === 'ok'); });
    });
    if (!ok) return;
    try {
        await setDoc(doc(db, 'accounts', myId), { clearedChats: { [otherId]: newest } }, { merge: true });
        clearedChats[otherId] = newest;
        if (currentChatId === otherId) startThread(otherId);
        renderMessages();
    } catch (error) {
        console.error(error);
        showToast('Não consegui apagar agora. Tente de novo.');
    }
}

function openMessageMenu(messageId) {
    const conv = conversationFor(currentChatId);
    const index = currentThread.findIndex(m => m.id === messageId);
    const message = currentThread[index];
    if (!conv || !message || message.from !== 'me' || document.querySelector('.msg-menu')) return;
    const otherId = currentChatId;
    const isLast = index === currentThread.length - 1;
    const ref = doc(db, conv.col, conv.id, 'messages', messageId);
    const convRef = doc(db, conv.col, conv.id);
    const canEdit = message.text && !chatLocked(otherId);

    openSheet(`
        ${canEdit
            ? sheetHead(SHEET_ICONS.pen, 'Editar mensagem', 'A outra pessoa verá a marca “editada”.')
            : sheetHead(SHEET_ICONS.trash, 'Sua mensagem', 'Apagar remove para os dois.')}
        ${canEdit ? `<textarea maxlength="500" rows="2" aria-label="Texto da mensagem">${escapeHtml(message.text)}</textarea>
        <button type="button" class="ms-main" data-act="save">${sheetIcon(SHEET_ICONS.check)}Salvar alteração</button>` : ''}
        <button type="button" class="ms-line" data-act="delete">${sheetIcon(SHEET_ICONS.trash)}Apagar para os dois</button>
        <button type="button" class="ms-quiet" data-act="close">Cancelar</button>`, async (act, close, overlay) => {
        if (act === 'close') return close();
        const text = overlay.querySelector('textarea')?.value.trim();
        if (act === 'save' && !text) return showToast('A mensagem não pode ficar vazia.');
        close();
        try {
            if (act === 'save' && text !== message.text) {
                await updateDoc(ref, { text, editedAt: serverTimestamp() });
                if (isLast) await updateDoc(convRef, { 'lastMessage.text': text });
            } else if (act === 'delete') {
                await deleteDoc(ref);
                if (isLast) {
                    const prev = currentThread.filter(m => m.id !== messageId).pop();
                    await updateDoc(convRef, { lastMessage: prev ? {
                        from: prev.from === 'me' ? myId : otherId,
                        text: prev.text,
                        ...(prev.image ? { image: true } : {}),
                        time: new Date(prev.time)
                    } : null });
                }
            }
        } catch (error) {
            console.error(error);
            showToast('Não consegui alterar a mensagem. Confira se as novas regras foram publicadas.');
        }
    });
}

// toque (ou toque longo, para fotos) em uma mensagem sua
['click', 'contextmenu'].forEach(type => document.addEventListener(type, event => {
    const bubble = event.target.closest('#chat-thread .bubble.me[data-id]');
    if (!bubble || (type === 'click' && event.target.closest('.bubble-img'))) return;
    event.preventDefault();
    openMessageMenu(bubble.dataset.id);
}));

// ---------- Enviar mensagem ou foto ----------
let sendingNow = false;

// Devolve true quando a mensagem foi enviada
async function deliverMessage(otherId, { text = '', image = '' }) {
    if (sendingNow) return false;
    if (!text && !image) return false;
    if (chatLocked(otherId)) {
        showToast('Não é possível enviar mensagens para esta pessoa.');
        return false;
    }
    if (!canChat(otherId)) {
        showToast('Você só pode enviar mensagem depois do match.');
        return false;
    }

    const price = priceFor(otherId);
    if (price > 0 && walletCents < price) {
        showToast(`Saldo insuficiente. Cada mensagem custa ${formatMoney(price)}.`, 'Adicionar saldo', openTopUp);
        return false;
    }

    sendingNow = true;
    try {
        const conv = conversationFor(otherId);

        if (conv && conv.col === 'matches') {
            // match: grátis. A mensagem e o resumo da conversa (última mensagem + não lidas) entram juntos
            const batch = writeBatch(db);
            batch.set(doc(collection(db, 'matches', conv.id, 'messages')), {
                from: myId,
                text,
                ...(image ? { image } : {}),
                createdAt: serverTimestamp()
            });
            batch.update(doc(db, 'matches', conv.id), {
                lastMessage: { from: myId, text, ...(image ? { image: true } : {}), time: serverTimestamp() },
                [`unread.${otherId}`]: increment(1)
            });
            await batch.commit();
        } else {
            // sem match (homem ↔ mulher): tudo na mesma transação — a mensagem, o resumo,
            // o desconto do saldo dele e o ganho dela
            const pair = chatPair(otherId);
            const chatId = pairId(myId, otherId);
            const chatRef = doc(db, 'chats', chatId);
            const walletRef = doc(db, 'wallets', myId);
            const messageRef = doc(collection(db, 'chats', chatId, 'messages'));
            const lastMessage = { from: myId, text, ...(image ? { image: true } : {}), time: serverTimestamp() };

            await runTransaction(db, async transaction => {
                const chatSnap = await transaction.get(chatRef);

                if (price > 0) {
                    const walletSnap = await transaction.get(walletRef);
                    const balance = walletSnap.exists() ? Number(walletSnap.data().balanceCents) || 0 : 0;
                    if (balance < price) throw Object.assign(new Error('saldo'), { code: 'no-balance' });
                    transaction.update(walletRef, { balanceCents: increment(-price) });
                }

                if (chatSnap.exists()) {
                    transaction.update(chatRef, {
                        lastMessage,
                        [`unread.${otherId}`]: increment(1),
                        earnedCents: increment(price),
                        paidCount: increment(price > 0 ? 1 : 0)
                    });
                } else {
                    transaction.set(chatRef, {
                        users: [myId, otherId].sort(),
                        manId: pair.manId,
                        womanId: pair.womanId,
                        createdAt: serverTimestamp(),
                        lastMessage,
                        unread: { [myId]: 0, [otherId]: 1 },
                        earnedCents: price,
                        paidCount: price > 0 ? 1 : 0
                    });
                }

                transaction.set(messageRef, {
                    from: myId,
                    to: otherId,
                    text,
                    ...(image ? { image } : {}),
                    priceCents: price,
                    createdAt: serverTimestamp()
                });
            });
        }
        playSound('send');
        return true;
    } catch (error) {
        console.error(error);
        if (error && error.code === 'no-balance') {
            showToast(`Saldo insuficiente. Cada mensagem custa ${formatMoney(price)}.`, 'Adicionar saldo', openTopUp);
        } else if (error && error.code === 'permission-denied') {
            showToast('O Firebase recusou o envio. Publique as regras do arquivo firestore.rules.pagamentos.');
        } else {
            showToast('Mensagem não enviada. Tente de novo.');
        }
        return false;
    } finally {
        sendingNow = false;
    }
}

async function sendMessage(event) {
    event.preventDefault();

    const input = document.getElementById('chat-input');
    const text = input ? input.value.trim() : '';
    const otherId = currentChatId;
    if (!text || !otherId) return;

    input.value = '';
    clearTimeout(typingIdleTimer);
    setTyping(null);
    const ok = await deliverMessage(otherId, { text });
    if (!ok) {
        const field = document.getElementById('chat-input');
        if (field && !field.value) field.value = text; // devolve o texto para tentar de novo
    }
}

// Foto inteira dentro de uma moldura: uma cópia desfocada preenche o fundo e a foto completa fica por cima.
// Assim nada é cortado, seja a foto grande ou pequena, vertical ou horizontal.
function fitImg(src, alt, extra = '') {
    return `<img class="ph-bg" src="${src}" alt="" aria-hidden="true" draggable="false"><img class="ph-main" src="${src}" alt="${alt}" ${extra}>`;
}

// ---------- Qualidade das fotos ----------
// Abre o arquivo como imagem (sem passar por base64, bem mais leve para fotos grandes do celular)
function readImageFile(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
        image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('open')); };
        image.src = url;
    });
}

// Reduz em etapas (metade por vez) com suavização alta: fica bem mais nítido que reduzir tudo de uma vez
function scaleImage(source, targetW, targetH, background) {
    let current = source;
    let w = source.naturalWidth || source.width;
    let h = source.naturalHeight || source.height;
    while (w / 2 >= targetW && h / 2 >= targetH) {
        w = Math.round(w / 2);
        h = Math.round(h / 2);
        const step = document.createElement('canvas');
        step.width = w;
        step.height = h;
        const stepCtx = step.getContext('2d');
        stepCtx.imageSmoothingEnabled = true;
        stepCtx.imageSmoothingQuality = 'high';
        stepCtx.drawImage(current, 0, 0, w, h);
        current = step;
    }
    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(current, 0, 0, targetW, targetH);
    return out;
}

// WebP guarda mais detalhe no mesmo peso. Só usa se o navegador realmente sabe gerar (Safari antigo cai no JPEG).
const PHOTO_MIME = (() => {
    try { return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg'; }
    catch (error) { return 'image/jpeg'; }
})();

// Acha a MAIOR qualidade que ainda cabe no limite de tamanho (em vez de uma qualidade fixa)
function encodeJpegWithin(canvas, maxChars, qMax, qMin) {
    const best = canvas.toDataURL(PHOTO_MIME, qMax);
    if (best.length <= maxChars) return best;
    let result = canvas.toDataURL(PHOTO_MIME, qMin);
    if (result.length > maxChars) return '';
    let low = qMin;
    let high = qMax;
    for (let i = 0; i < 7; i++) {
        const mid = (low + high) / 2;
        const test = canvas.toDataURL(PHOTO_MIME, mid);
        if (test.length <= maxChars) { result = test; low = mid; } else { high = mid; }
    }
    return result;
}

// Tenta do maior tamanho para o menor até a foto caber no limite, sempre com a melhor qualidade possível
function fitPhoto(image, { sizes, maxChars, square = false, background = '#000', qMax = 0.92, qMin = 0.62 }) {
    const iw = image.naturalWidth || image.width;
    const ih = image.naturalHeight || image.height;
    let source = image;
    let sw = iw;
    let sh = ih;
    if (square) {
        const side = Math.min(iw, ih);
        const crop = document.createElement('canvas');
        crop.width = side;
        crop.height = side;
        crop.getContext('2d').drawImage(image, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, side, side);
        source = crop;
        sw = side;
        sh = side;
    }
    for (const size of sizes) {
        const scale = Math.min(1, size / Math.max(sw, sh)); // nunca aumenta a foto
        const w = Math.max(1, Math.round(sw * scale));
        const h = Math.max(1, Math.round(sh * scale));
        const url = encodeJpegWithin(scaleImage(source, w, h, background), maxChars, qMax, qMin);
        if (url) return url;
    }
    return '';
}

// Foto da conversa: até 1600px, no limite de 420 mil caracteres (cabe no Firestore)
async function readChatPhoto(file) {
    const image = await readImageFile(file);
    const url = fitPhoto(image, { sizes: [1600, 1400, 1200, 1000, 800], maxChars: 420000, background: '#ffffff', qMax: 0.9, qMin: 0.7 });
    if (!url) throw new Error('big');
    return url;
}

async function sendChatPhoto(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    const otherId = currentChatId;
    if (!file || !otherId) return;

    if (!file.type.startsWith('image/')) {
        showToast('Escolha um arquivo de imagem.');
        return;
    }

    let image;
    try {
        image = await readChatPhoto(file);
    } catch (error) {
        showToast(error && error.message === 'big' ? 'Essa foto é pesada demais. Escolha outra.' : 'Não consegui abrir essa imagem.');
        return;
    }

    const profile = findProfile(otherId);
    const price = priceFor(otherId);
    const ok = await askConfirm({
        title: 'Enviar esta foto?',
        message: price
            ? `Vai para ${profile ? profile.name.replace(/&amp;|&lt;|&gt;|&quot;/g, '') : 'a conversa'} e custa ${formatMoney(price)}.`
            : `Vai para ${profile ? profile.name.replace(/&amp;|&lt;|&gt;|&quot;/g, '') : 'a conversa'}.`,
        image,
        confirmText: price ? `Enviar por ${formatMoney(price)}` : 'Enviar foto',
        cancelText: 'Cancelar'
    });
    if (!ok || currentChatId !== otherId) return;

    await deliverMessage(otherId, { image });
}

// Foto em tamanho grande
function openPhoto(src) {
    if (!safeChatImage(src)) return;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay photo-viewer';
    overlay.innerHTML = `<img src="${src}" alt="Foto da conversa"><button type="button" class="pv-close" aria-label="Fechar">Fechar</button>`;

    const close = () => {
        document.removeEventListener('keydown', onKey);
        overlay.classList.remove('show');
        setTimeout(() => { overlay.remove(); document.body.style.overflow = ''; }, 180);
    };
    const onKey = event => { if (event.key === 'Escape') close(); };

    overlay.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => overlay.classList.add('show'));
}

// Galeria: foto principal + extras, com setas, teclado e arrastar
function openGallery(id, start = 0) {
    const profile = findProfile(id);
    if (!profile) return;
    const list = [profile.photo, ...(profile.photos || [])].filter(Boolean);
    let index = Math.min(Math.max(start, 0), list.length - 1);

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay photo-viewer gallery-viewer';
    overlay.innerHTML = `
        <img alt="Foto de ${profile.name}">
        <button type="button" class="gv-close pv-close" aria-label="Fechar">Fechar</button>
        ${list.length > 1 ? `
            <button type="button" class="gv-nav gv-prev" aria-label="Foto anterior">‹</button>
            <button type="button" class="gv-nav gv-next" aria-label="Próxima foto">›</button>
            <span class="gv-count"></span>
            <div class="gv-thumbs">${list.map((src, i) => `<button type="button" class="gv-thumb" data-i="${i}" aria-label="Foto ${i + 1}"><img src="${src}" alt=""></button>`).join('')}</div>` : ''}`;
    const img = overlay.querySelector('img');
    const count = overlay.querySelector('.gv-count');
    const show = n => {
        index = (n + list.length) % list.length;
        img.src = list[index];
        if (count) count.textContent = `${index + 1} / ${list.length}`;
        overlay.querySelectorAll('.gv-thumb').forEach((t, i) => {
            t.classList.toggle('on', i === index);
            if (i === index) t.scrollIntoView({ block: 'nearest', inline: 'center' });
        });
    };
    const close = () => {
        document.removeEventListener('keydown', onKey);
        overlay.classList.remove('show');
        setTimeout(() => { overlay.remove(); document.body.style.overflow = ''; }, 180);
    };
    const onKey = event => {
        if (event.key === 'Escape') close();
        else if (event.key === 'ArrowRight') show(index + 1);
        else if (event.key === 'ArrowLeft') show(index - 1);
    };
    overlay.addEventListener('click', event => {
        const thumb = event.target.closest('.gv-thumb');
        if (thumb) { show(Number(thumb.dataset.i)); return; }
        if (event.target.closest('.gv-thumbs')) return;
        if (event.target.closest('.gv-prev')) show(index - 1);
        else if (event.target.closest('.gv-next')) show(index + 1);
        else close();
    });
    let startX = null;
    overlay.addEventListener('touchstart', e => { startX = e.touches[0].clientX; }, { passive: true });
    overlay.addEventListener('touchend', e => {
        if (startX === null || list.length < 2) return;
        const dx = e.changedTouches[0].clientX - startX;
        startX = null;
        if (Math.abs(dx) > 50) { show(index + (dx < 0 ? 1 : -1)); overlay.dataset.swiped = '1'; setTimeout(() => delete overlay.dataset.swiped, 50); }
    }, { passive: true });
    overlay.addEventListener('click', e => { if (overlay.dataset.swiped) e.stopImmediatePropagation(); }, true);

    show(index);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => overlay.classList.add('show'));
}

// ---------- Saldo ----------
// MODO DE TESTE: o saldo é de mentira (nenhum dinheiro real). Para cobrar de verdade,
// troque addCredits() por um pagamento (Pix, cartão...) confirmado pelo servidor.
function openTopUp() {
    if (myGender !== 'homem') return;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="topup-title">
            <div class="modal-icon">${meIcon('plus')}</div>
            <h3 id="topup-title">Adicionar saldo</h3>
            <p>Cada mensagem para quem ainda não curtiu você custa ${formatMoney(MESSAGE_PRICE_CENTS)} e vai para ela.</p>
            <div class="topup-options">
                ${TOPUP_OPTIONS.map(cents => `<button type="button" data-cents="${cents}">${formatMoney(cents)}</button>`).join('')}
            </div>
            ${PAYMENTS_TEST_MODE ? '<p class="topup-note">Modo de teste: o saldo é de mentira e nenhum dinheiro real é cobrado.</p>' : ''}
            <div class="modal-actions"><button type="button" class="modal-cancel">Fechar</button></div>
        </div>`;

    const close = () => {
        document.removeEventListener('keydown', onKey);
        overlay.classList.remove('show');
        setTimeout(() => { overlay.remove(); document.body.style.overflow = ''; }, 180);
    };
    const onKey = event => { if (event.key === 'Escape') close(); };

    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    overlay.querySelector('.modal-cancel').addEventListener('click', close);
    overlay.querySelectorAll('[data-cents]').forEach(button => {
        button.addEventListener('click', async () => {
            close();
            await addCredits(Number(button.dataset.cents));
        });
    });
    document.addEventListener('keydown', onKey);

    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => overlay.classList.add('show'));
}

async function addCredits(cents) {
    if (!TOPUP_OPTIONS.includes(cents)) return;

    if (!PAYMENTS_TEST_MODE) {
        showToast('O pagamento ainda não está conectado.');
        return;
    }

    try {
        await setDoc(doc(db, 'wallets', myId), { balanceCents: increment(cents), updatedAt: serverTimestamp() }, { merge: true });
        showToast(`${formatMoney(cents)} de saldo de teste adicionados.`);
    } catch (error) {
        console.error(error);
        showToast(error && error.code === 'permission-denied'
            ? 'O Firebase recusou. Publique as regras do arquivo firestore.rules.pagamentos.'
            : 'Não consegui adicionar saldo agora.');
    }
}

// Abre a conversa com alguém (botões "Mensagem")
function goToMessages(id) {
    if (!canChat(id)) {
        showToast('Você só pode enviar mensagem depois do match.');
        return;
    }

    currentProfileId = null;
    previousPage = 'mensagens';
    showPage('mensagens');
    setActiveNav(2);
    openChat(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}


// ==========================================================
// Meu Perfil — dados da sua conta
// ==========================================================
function profileCompletion(profile) {
    const checks = [
        profile.name,
        profile.age,
        profile.location,
        profile.bio,
        profile.interests.length >= 3,
        profile.photo
    ];
    return Math.round(checks.filter(Boolean).length / checks.length * 100);
}

// ----- Ícones do Meu Perfil (SVG simples, herdam a cor do texto) -----
const ME_ICONS = {
    camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
    mail: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="m22 6-10 7L2 6"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    chat: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.6-.8L3 21l1.9-5.1A8.4 8.4 0 1 1 21 11.5z"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17v4M17 19h4"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'
};

const nxSvg = d => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const NX_LOCK = nxSvg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>');
const NX_CAL = nxSvg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>');
const NX_REFRESH = nxSvg('<path d="M20 11a8 8 0 10-2 6M20 4v7h-7"/>');
const NX_EXTRA = {
    coffee: nxSvg('<path d="M4 9h13v5a6 6 0 01-13 0zM17 10h1a3 3 0 010 6h-2M8 3v3M12 3v3"/>'),
    search: nxSvg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
    sun: nxSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>')
};

function meIcon(name) {
    return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ME_ICONS[name] || ''}</svg>`;
}

const INTEREST_SUGGESTIONS = ['Música', 'Viagens', 'Filmes', 'Games', 'Academia', 'Pets', 'Culinária', 'Livros', 'Séries', 'Fotografia', 'Dança', 'Café', 'Esportes', 'Tecnologia', 'Natureza', 'Arte'];

const INTEREST_ICONS = {
    'música': '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    'viagens': '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
    'filmes': '<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 8l2.5-5M9 8l2.5-5M15 8l2.5-5M21 8V3"/>',
    'games': '<rect x="2" y="7" width="20" height="11" rx="5.5"/><path d="M7 10v5M4.5 12.5h5"/><circle cx="15.5" cy="11.5" r=".9"/><circle cx="18" cy="14" r=".9"/>',
    'academia': '<path d="M6 6v12M18 6v12M3 9v6M21 9v6M6 12h12"/>',
    'pets': '<circle cx="6" cy="10" r="2"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="6" r="2"/><circle cx="18" cy="10" r="2"/><path d="M12 12c-3 0-5.5 3-5.5 5.5 0 1.6 1.4 2.5 3 2.5 1 0 1.6-.5 2.5-.5s1.5.5 2.5.5c1.6 0 3-.9 3-2.5C17.5 15 15 12 12 12z"/>',
    'culinária': '<path d="M7 3v8M4 3v5a3 3 0 0 0 3 3 3 3 0 0 0 3-3V3M7 11v10M17 21V3c-2.5 1.5-3.5 5-3.5 8H17"/>',
    'livros': '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5V21h16v-4M8 7h8"/>',
    'séries': '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>',
    'fotografia': '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
    'dança': '<circle cx="12" cy="5" r="2"/><path d="M12 8v6l-3 7M12 14l4 2 2 4M8 11l4-1 4 3"/>',
    'café': '<path d="M4 9h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 11h2a2.5 2.5 0 0 1 0 5h-2M8 3v3M12 3v3"/>',
    'esportes': '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18M5.6 5.6c3 3 3 9.8 0 12.8M18.4 5.6c-3 3-3 9.8 0 12.8"/>',
    'tecnologia': '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 20h20"/>',
    'natureza': '<path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 15"/><path d="M5 19c3-5 6-7.5 10-9"/>',
    'arte': '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.5-1-1.7-1-3 0-1 .8-2 2-2h3a3 3 0 0 0 3-3c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>'
};
// ícone de cada interesse (SVG); os que a pessoa digita usam o ícone de hashtag
function interestEmoji(name) {
    const path = INTEREST_ICONS[String(name).toLowerCase()] || '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>';
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

const BIO_IDEAS = [
    'Curto café, música e conversa boa.',
    'Procuro alguém para rir junto e sair sem pressa.',
    'Fim de semana perfeito: ',
    'Sou de poucas palavras e muitos planos.'
];
function useBioIdea(index) {
    const area = document.getElementById('me-bio-input');
    const idea = BIO_IDEAS[index];
    if (!area || !idea) return;
    const base = area.value.trim();
    area.value = (base ? base + ' ' + idea : idea).slice(0, 200);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
}

function quickInterest(text) {
    const input = document.getElementById('me-interest-input');
    if (!input) return;
    input.value = text;
    addInterest();
}

// Cápsula do topo: saldo (homem, com botão +) ou ganhos (mulher)
function syncWallet() {
    const box = document.getElementById('hd-wallet');
    if (!box) return;
    const label = document.getElementById('hd-wallet-label');
    const value = document.getElementById('hd-wallet-value');
    const plus = document.getElementById('hd-wallet-plus');
    if (myGender === 'homem') {
        box.hidden = false;
        box.dataset.mode = 'topup';
        label.textContent = 'Meu saldo';
        value.textContent = formatMoney(walletCents);
        plus.hidden = false;
        box.setAttribute('aria-label', `Meu saldo: ${formatMoney(walletCents)}. Adicionar saldo`);
    } else if (myGender === 'mulher') {
        box.hidden = false;
        box.dataset.mode = 'earn';
        label.textContent = 'Ganhos';
        value.textContent = formatMoney(earnedCents);
        plus.hidden = true;
        box.setAttribute('aria-label', `Ganhos com mensagens: ${formatMoney(earnedCents)}`);
    } else {
        box.hidden = true;
    }
}

// Menu lateral: foto, nome e @ da pessoa + interruptor de sons do chat
function syncDrawer() {
    syncWallet();
    const name = String(myProfile.name || (currentUser && currentUser.name) || '').trim();
    const photo = safePhoto(myProfile.photo);
    const initial = (name.charAt(0) || '?').toUpperCase();
    ['dw-open-avatar', 'dw-avatar'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (photo) {
            el.style.backgroundImage = `url("${photo}")`;
            el.textContent = '';
        } else {
            el.style.backgroundImage = '';
            el.textContent = initial;
        }
    });
    const nameEl = document.getElementById('dw-name');
    if (nameEl) nameEl.textContent = name || 'Meu perfil';
    const handleEl = document.getElementById('dw-handle');
    if (handleEl) handleEl.textContent = myProfile.username ? '@' + myProfile.username : 'Ver e editar perfil';
    // saldo (homem) ou ganhos (mulher)
    const wBox = document.getElementById('dw-wallet');
    if (wBox) {
        const wBtn = document.getElementById('dw-wallet-btn');
        if (myGender === 'homem' || myGender === 'mulher') {
            const isMan = myGender === 'homem';
            wBox.hidden = false;
            document.getElementById('dw-wallet-label').textContent = isMan ? 'Meu saldo' : 'Ganhos';
            document.getElementById('dw-wallet-value').textContent = formatMoney(isMan ? walletCents : earnedCents);
            if (wBtn) wBtn.hidden = !isMan;
        } else {
            wBox.hidden = true;
        }
    }

    // perfil completo + atalhos do que falta
    try {
        const pct = profileCompletion(myProfile);
        const pctEl = document.getElementById('dw-comp-pct');
        if (pctEl) pctEl.textContent = pct + '%';
        const fill = document.getElementById('dw-comp-fill');
        if (fill) fill.style.width = pct + '%';
        const todo = [];
        if (!myProfile.photo) todo.push(['me-step-4', 'Adicionar foto']);
        if (!myProfile.bio) todo.push(['me-step-2', 'Escrever bio']);
        if ((myProfile.interests || []).length < 3) todo.push(['me-step-3', 'Escolher interesses']);
        const chips = document.getElementById('dw-comp-chips');
        if (chips) {
            chips.hidden = todo.length === 0;
            chips.innerHTML = todo.map(([tab, label]) =>
                `<button type="button" class="dw-chip" data-tab="${tab}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>${label}</button>`).join('');
        }
        const photosEl = document.getElementById('dw-photos');
        if (photosEl) photosEl.textContent = `${(myProfile.photos || []).length}/${MAX_EXTRA_PHOTOS}`;
    } catch (e) { /* menu segue funcionando sem o resumo */ }

    // resumo da atividade
    try {
        const statsEl = document.getElementById('dw-stats');
        if (statsEl) {
            const items = [
                [likedProfiles.size, 'Curtidas'],
                [getMatches().length, 'Matches'],
                [getPending().length, 'Aguardando'],
                [publicProfiles().filter(likesYouNow).length, 'Te curtiram']
            ];
            statsEl.innerHTML = items.map(([n, l]) => `<div class="dw-stat"><strong>${n}</strong><span>${l}</span></div>`).join('');
        }
    } catch (e) { /* os números aparecem quando os dados chegarem */ }

    const soundEl = document.getElementById('dw-sound');
    if (soundEl) soundEl.setAttribute('aria-checked', soundOn ? 'true' : 'false');
}

function renderMyProfile() {
    syncDrawer();
    const root = document.getElementById('my-profile');
    if (!root) return;

    // Informações básicas vêm do cadastro e não são editadas aqui.
    // (Se algum campo ainda estiver vazio, como em contas antigas, ele continua liberado para preencher.)
    const lockOf = value => value ? 'readonly tabindex="-1" aria-readonly="true"' : '';
    const lockClass = value => value ? ' is-locked' : '';
    const hasLocked = Boolean(myProfile.name || myProfile.age || myProfile.username || myProfile.location);

    const lockMark = value => value ? `<span class="nx-lock" title="Não pode ser alterado">${NX_LOCK}</span>` : '';
    const campo = (cls, icon, label, body, value) => `
        <label class="nx-campo ${cls}"><span class="nx-ico">${icon}</span><span class="nx-txt"><small>${label}</small>${body}</span>${lockMark(value)}</label>`;
    const tab = (n, icon, label, extra = '') => `
        <button type="button" class="nx-tab me-tab" data-target="${n}" onclick="meJump('${n}')">${meIcon(icon)}<span>${label}</span>${extra}</button>`;
    const sug = [
        ['Café e música', 'Seus gostos', 'Curto café, música e uma boa conversa.', 'coffee'],
        ['O que eu procuro', 'Sua intenção', 'Procuro alguém para rir junto e sair sem pressa.', 'search'],
        ['Meu fim de semana', 'Sua rotina', 'Meu fim de semana perfeito tem ', 'sun']
    ];

    root.innerHTML = `
        <div class="nx-me" data-tab="${meTab}">
        <div class="nx-tela">
            <aside class="nx-capa">
                <p class="nx-previa-titulo">Prévia ao vivo</p>
                <div id="me-preview"></div>
                <div class="nx-prog">
                    <div class="nx-anel" id="nx-anel"><b id="nx-pct">0%</b></div>
                    <div class="nx-info">
                        <strong id="nx-prog-titulo">Seu perfil está quase lá</strong>
                        <div class="nx-passos">
                            <button type="button" id="nx-passo-bio" onclick="meJump('me-step-2')">+ Sobre você</button>
                            <button type="button" id="nx-passo-int" onclick="meJump('me-step-3')">+ Interesses</button>
                        </div>
                    </div>
                </div>
            </aside>

            <div class="nx-tabs" role="navigation" aria-label="Seções do perfil">
                ${tab('me-step-1', 'user', 'Básico', '<i class="nx-mark"></i>')}
                ${tab('me-step-2', 'edit', 'Sobre você', '<i class="nx-mark"></i>')}
                ${tab('me-step-3', 'heart', 'Interesses', '<i class="nx-mark"></i>')}
                <button type="button" class="nx-tab me-tab" data-target="me-step-4" onclick="meJump('me-step-4')">${meIcon('camera')}<span>Fotos <span id="me-tab-photos-count">${draftPhotos.length}/${MAX_EXTRA_PHOTOS}</span></span></button>
                ${tab('me-account', 'mail', 'Conta')}
            </div>

            <div class="nx-painel">
                <form id="nx-form" onsubmit="saveProfileForm(event)" oninput="updateMePreview()">

                    <section class="nx-step" id="me-step-1">
                        <h1>Informações básicas</h1>
                        <p class="nx-sub">${hasLocked ? 'Estas informações vieram do seu cadastro e não podem ser alteradas.' : 'Quem você é e de onde fala.'}</p>

                        ${campo('c-nome', meIcon('user'), 'Nome', `<input id="me-name-input" ${lockOf(myProfile.name)} type="text" maxlength="40" autocomplete="given-name" placeholder="Como você quer ser chamado" value="${escapeHtml(myProfile.name)}" oninput="renderMyAvatar()">`, myProfile.name)}
                        ${campo('c-idade', NX_CAL, 'Idade', `<span class="nx-linha" id="me-age-wrap"><input id="me-age-input" ${lockOf(myProfile.age)} type="number" min="18" max="99" inputmode="numeric" placeholder="18+" value="${escapeHtml(myProfile.age)}" style="width:${myProfile.age ? '2.2ch' : '4ch'}"><em>anos</em></span>`, myProfile.age)}

                        <div class="nx-campo c-user">
                            <span class="nx-ico nx-arroba">@</span>
                            <span class="nx-txt"><small>Username (o seu link no NexaMatch)</small>
                                <span class="nx-linha"><em>@</em><input id="me-username-input" ${lockOf(myProfile.username)} type="text" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="seu.username" value="${escapeHtml(myProfile.username || '')}" oninput="this.value = this.value.toLowerCase().replace(/[^a-z0-9._@]/g, ''); updateUsernameHint()"></span>
                            </span>
                            <p class="nx-hint" id="me-username-hint" aria-live="polite"></p>
                            <button type="button" class="nx-copiar" onclick="copyMyLink()" title="Copiar meu link" aria-label="Copiar meu link">${meIcon('link')}</button>
                            ${lockMark(myProfile.username)}
                        </div>

                        ${campo('c-pais', `<span id="me-country-flag">${flagHtml(myCountry() || DEFAULT_COUNTRY)}</span>`, 'País', `<select id="me-country-input" ${myProfile.country ? 'disabled aria-readonly="true"' : ''} autocomplete="country" onchange="updateCountryFlag()">${countryOptionsHtml(myCountry() || DEFAULT_COUNTRY)}</select>`, myProfile.country)}

                        <div class="c-cidade-box">
                            <div id="me-city-text">
                                ${campo('c-cidade', meIcon('pin'), 'Cidade', `<input id="me-location-input" ${lockOf(myProfile.location)} type="text" maxlength="60" autocomplete="address-level2" placeholder="Ex.: Porto Velho, RO" value="${escapeHtml(myProfile.location)}">`, myProfile.location)}
                            </div>
                            ${myProfile.location ? '' : `<div class="nx-campo c-cidade" id="me-city-pick" hidden>
                                <span class="nx-ico">${meIcon('pin')}</span>
                                <span class="nx-txt"><small>Cidade</small><span class="nx-linha">
                                    <select id="me-state-pick" aria-label="Estado"></select>
                                    <select id="me-city-pickcity" aria-label="Cidade" disabled></select>
                                </span></span>
                            </div>`}
                        </div>

                        <div class="nx-local" id="me-loc-verify">
                            <div>
                                <b>${meIcon('shield')}<span id="me-loc-verify-title"></span></b>
                                <small id="me-loc-verify-sub"></small>
                            </div>
                            <button type="button" id="me-verify-btn" onclick="verifyMyLocation()">${NX_REFRESH}<span id="me-verify-label">Confirmar</span></button>
                        </div>
                        <p class="nx-aviso" id="me-location-status" aria-live="polite"></p>
                        <p class="nx-erro" id="me-age-error" role="alert" hidden>A idade precisa estar entre 18 e 99 anos.</p>
                    </section>

                    <section class="nx-step" id="me-step-2">
                        <h1>Sobre você</h1>
                        <p class="nx-sub">É o que as pessoas leem antes de dar match. Conte algo que puxe conversa.</p>
                        <div class="nx-bio">
                            <div class="nx-cab"><span class="nx-ico">${meIcon('edit')}</span><span class="nx-txt"><label for="me-bio-input">Sua bio</label><small>Escreva do seu jeito</small></span></div>
                            <textarea id="me-bio-input" maxlength="200" placeholder="Ex.: Sou de Porto Velho, não dispenso um café da tarde e adoro música ao vivo." oninput="updateBioCount(this)">${escapeHtml(myProfile.bio)}</textarea>
                            <div class="nx-pe"><span class="nx-barra"><i id="me-bio-bar" style="width:${Math.min(100, myProfile.bio.length / 2)}%"></i></span><span id="me-bio-count">${myProfile.bio.length}/200</span></div>
                        </div>
                        <p class="nx-sug-titulo">Sem ideia de como começar? Toque em uma sugestão:</p>
                        <div class="nx-sugs">
                            ${sug.map(([t, d, txt, ic]) => `<button type="button" class="nx-sug" onclick="useBioText('${txt}')"><span class="nx-ico">${NX_EXTRA[ic]}</span><span class="nx-txt"><b>${t}</b><small>${d}</small></span><span class="nx-mais">+</span></button>`).join('')}
                        </div>
                        <p class="nx-dica">${meIcon('sparkle')}Dica: fale do que você gosta e do que procura. Duas frases já bastam.</p>
                    </section>

                    <section class="nx-step" id="me-step-3">
                        <h1>Interesses</h1>
                        <p class="nx-sub">Escolha até 8 para combinar com quem pensa parecido.</p>
                        <div class="nx-busca">
                            <span class="nx-ico">${meIcon('sparkle')}</span>
                            <input id="me-interest-input" type="text" maxlength="20" placeholder="Digite um interesse e aperte Enter" autocomplete="off" onkeydown="interestKey(event)" aria-label="Novo interesse">
                        </div>
                        <button type="button" class="btn-add nx-add" onclick="addInterest()">+ Adicionar</button>
                        <div class="nx-escolhidos"><div class="nx-lista" id="me-interests" aria-live="polite"></div></div>
                        <p class="nx-toque"><span>Toque para adicionar</span><span id="me-int-count">${draftInterests.length} de 8</span></p>
                        <div class="nx-grade" id="me-suggest"></div>
                    </section>

                    <section class="nx-step" id="me-step-4">
                        <h1>Mais fotos</h1>
                        <p class="nx-sub">Opcional. Mostre seu jeito: até ${MAX_EXTRA_PHOTOS} fotos além da principal.</p>
                        <div id="me-photos"></div>
                        <div class="nx-dicas"><span>${meIcon('user')}Rosto visível</span><span>${meIcon('sparkle')}Boa iluminação</span><span>${meIcon('check')}Sem filtros</span></div>
                        <p class="nx-nota">As fotos só aparecem depois que você tocar em <strong>Salvar perfil</strong>.</p>
                    </section>
                </form>

                <section class="nx-step" id="me-account">
                    <h1>Conta</h1>
                    <p class="nx-sub">Tudo sobre o seu acesso.</p>
                    <div class="nx-cartoes">
                        <article class="nx-cartao">
                            <div class="nx-topo"><span class="nx-ico">${meIcon('mail')}</span><span class="nx-txt"><small>E-mail de acesso</small><b>${escapeHtml(currentUser ? currentUser.email : '')}</b></span></div>
                            <span class="nx-status">● Conta conectada</span>
                            <button type="button" class="nx-acao nx-sair" onclick="logoutUser()">${meIcon('logout')}Sair da conta</button>
                        </article>
                        <article class="nx-cartao nx-perigo">
                            <div class="nx-topo"><span class="nx-ico">${meIcon('trash')}</span><span class="nx-txt"><b>Apagar minha conta</b><small>Não dá para desfazer.</small></span></div>
                            <span class="nx-perde">Você perde perfil, fotos, curtidas, matches e mensagens.</span>
                            <button type="button" class="nx-acao nx-apagar" onclick="deleteMyAccount()">${meIcon('alert')}Apagar minha conta</button>
                        </article>
                    </div>
                    <div id="me-blocked">
                        <h2>Pessoas bloqueadas</h2>
                        <p class="bk-sub">Quem está aqui não vê você nem envia mensagens.</p>
                        <div id="blocked-list"></div>
                    </div>
                </section>

                <footer class="nx-rodape">
                    <button type="button" class="nx-voltar" onclick="meStep(-1)">← Voltar</button>
                    <div class="nx-salvo"><p id="me-save-status" aria-live="polite">Tudo salvo</p><small id="me-save-sub">Seu perfil está atualizado</small></div>
                    <button type="button" class="nx-prox" onclick="meStep(1)"><span id="nx-prox-texto"></span><i>→</i></button>
                    <button type="submit" form="nx-form" class="btn-save nx-salvar"><svg aria-hidden="true" viewBox="0 0 24 24"><path fill="#fff" d="M12 21S2.5 15.2 2.5 8.6C2.5 5.5 4.9 3.5 7.6 3.5c1.9 0 3.5 1 4.4 2.5.9-1.5 2.5-2.5 4.4-2.5 2.7 0 5.1 2 5.1 5.1C21.5 15.2 12 21 12 21z"/><path fill="none" stroke="#8e1f45" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 11.2l2.7 2.7 5.3-5.4"/></svg>Salvar perfil</button>
                </footer>
            </div>
        </div>
        </div>
    `;
    meShowTab(meTab);

    renderMyAvatar();
    renderMyPhotos();
    renderBlockedList();
    renderInterestChips();
    updateProfileSummary();
    updateProfileStats();
    initMeCityPicker();
    updateLocVerifyCard();
}

// Cidade em Meu Perfil: no Brasil vem da lista de municípios (IBGE); nos outros países, texto livre.
// Só aparece enquanto a cidade ainda não foi definida (depois de salva ela fica travada).
let meCityPicker = null;
function initMeCityPicker() {
    meCityPicker = null;
    const pickerBox = document.getElementById('me-city-pick');
    const countrySelect = document.getElementById('me-country-input');
    if (!pickerBox || !countrySelect) return;
    meCityPicker = createCityPicker({
        countrySelect,
        cityInput: document.getElementById('me-location-input'),
        textBox: document.getElementById('me-city-text'),
        pickerBox,
        stateSelect: document.getElementById('me-state-pick'),
        citySelect: document.getElementById('me-city-pickcity'),
        onFallback: () => {
            const status = document.getElementById('me-location-status');
            if (status) status.textContent = 'Não consegui carregar a lista de cidades. Digite no formato Cidade, UF.';
        }
    });
}

// Prévia: mostra como seu perfil aparece para os outros (atualiza enquanto você digita)
function updateMePreview() {
    const box = document.getElementById('me-preview');
    if (!box) return;

    const val = id => (document.getElementById(id)?.value || '').trim();
    const name = val('me-name-input') || 'Seu nome';
    const age = parseInt(val('me-age-input'), 10);
    const city = val('me-location-input');
    const countryCode = cleanCountry(val('me-country-input'));
    const bio = val('me-bio-input');
    const initial = escapeHtml((name.trim()[0] || '?').toUpperCase());

    // Destaque do nome: os dois primeiros (ou só o primeiro, se o segundo for "de", "da"...)
    const partes = name.split(/\s+/);
    const curto = val('me-name-input') && partes[1] && !/^(d[aeo]s?|e)$/i.test(partes[1]) ? `${partes[0]} ${partes[1]}` : (val('me-name-input') ? partes[0] : name);

    // a polaroid e o botão servem para trocar a foto principal
    const trocar = (cls, conteudo) => `<label class="${cls}" title="Trocar foto">${conteudo}<input type="file" accept="image/*" hidden onchange="handlePhotoUpload(event)"></label>`;
    box.innerHTML = `
        ${trocar('nx-polaroid', draftPhoto ? `<img src="${escapeHtml(draftPhoto)}" alt="Sua foto">` : `<span>${initial}</span>`)}
        <h2 class="nx-nome">${escapeHtml(curto)}${age >= 18 ? `, <em>${age}</em>` : ''}</h2>
        <p class="nx-cidade">${city ? meIcon('pin') : ''}${escapeHtml(city)}${city && countryCode ? ` · ${escapeHtml(countryName(countryCode))}` : ''}</p>
        <p class="nx-previa-bio">${escapeHtml(bio || 'Sua bio aparece aqui.')}</p>
        <div class="nx-acoes">
            ${trocar('nx-trocar', `${meIcon('camera')}Trocar foto`)}
            ${draftPhoto ? '<button type="button" class="nx-remover" onclick="removeMyPhoto()">Remover foto</button>' : ''}
        </div>`;

    // anel e atalhos de progresso
    const pct = profileCompletion({ name: val('me-name-input'), age: val('me-age-input'), location: city, bio, interests: draftInterests, photo: draftPhoto });
    document.getElementById('nx-anel')?.style.setProperty('--p', pct);
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; return el; };
    set('nx-pct', pct + '%');
    set('nx-prog-titulo', pct === 100 ? 'Perfil completo' : 'Seu perfil está quase lá');
    set('nx-passo-bio', (bio ? '✓ ' : '+ ') + 'Sobre você')?.classList.toggle('feito', Boolean(bio));
    set('nx-passo-int', (draftInterests.length >= 3 ? '✓ ' : '+ ') + 'Interesses')?.classList.toggle('feito', draftInterests.length >= 3);

    // Formulário: idade inválida, passos completos e "alterações não salvas"
    const ageRaw = val('me-age-input');
    const ageOk = age >= 18 && age <= 99;
    const ageBad = ageRaw !== '' && !ageOk;
    document.getElementById('me-age-wrap')?.classList.toggle('invalid', ageBad);
    const ageError = document.getElementById('me-age-error');
    if (ageError) ageError.hidden = !ageBad;

    const done = {
        'me-step-1': Boolean(val('me-name-input') && ageOk && city),
        'me-step-2': Boolean(bio),
        'me-step-3': draftInterests.length >= 3
    };
    Object.entries(done).forEach(([id, ok]) => document.getElementById(id)?.classList.toggle('done', ok));
    document.querySelectorAll('.me-tab[data-target]').forEach(tab => tab.classList.toggle('done', Boolean(done[tab.dataset.target])));

    // Checklist ao vivo: mostra o que ainda falta para o perfil ficar completo
    const tips = document.getElementById('me-tips');
    if (tips) {
        const items = [
            [Boolean(draftPhoto), 'Adicione uma foto sua', ''],
            [done['me-step-1'], 'Preencha nome, idade e cidade', 'me-step-1'],
            [done['me-step-2'], 'Escreva uma bio curta', 'me-step-2'],
            [done['me-step-3'], 'Escolha pelo menos 3 interesses', 'me-step-3']
        ];
        // cada item que leva a uma aba vira atalho (meJump troca de aba)
        tips.innerHTML = items
            .map(([ok, text, go]) => `<li class="${ok ? 'ok' : ''}${go ? ' go' : ''}"${go ? ` onclick="meJump('${go}')" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();meJump('${go}')}"` : ''}><i>${meIcon('check')}</i><span>${text}</span>${go ? `<em aria-hidden="true">${meIcon('chevron')}</em>` : ''}</li>`)
            .join('');
        const doneCount = items.filter(item => item[0]).length;
        const tipsCount = document.getElementById('me-tips-count');
        if (tipsCount) {
            tipsCount.textContent = doneCount + '/' + items.length;
            tipsCount.classList.toggle('all', doneCount === items.length);
        }
        const tipsBar = document.getElementById('me-tips-bar');
        if (tipsBar) tipsBar.style.width = (doneCount / items.length * 100) + '%';
    }

    updateSaveState();
}

// Contador da bio: fica amarelo perto do limite e rosa quando enche
function updateBioCount(textarea) {
    const count = document.getElementById('me-bio-count');
    if (!count) return;
    const size = textarea.value.length;
    count.textContent = size + '/200';
    count.classList.toggle('warn', size >= 170 && size < 200);
    count.classList.toggle('full', size >= 200);

    const bar = document.getElementById('me-bio-bar');
    if (bar) {
        bar.style.width = Math.min(100, size / 2) + '%';
        bar.className = size >= 200 ? 'full' : size >= 170 ? 'warn' : '';
    }
    const meter = document.getElementById('me-bio-meter');
    if (meter) {
        meter.style.setProperty('--p', Math.min(100, size / 2));
        meter.classList.toggle('warn', size >= 170 && size < 200);
        meter.classList.toggle('full', size >= 200);
    }
}

// Compara o que está na tela com o que está salvo
function isProfileDirty() {
    const val = id => (document.getElementById(id)?.value || '').trim();
    const sameList = draftInterests.length === myProfile.interests.length
        && draftInterests.every((item, index) => item === myProfile.interests[index]);

    return val('me-username-input').toLowerCase().replace(/^@/, '') !== String(myProfile.username || '')
        || val('me-name-input') !== String(myProfile.name || '')
        || val('me-age-input') !== String(myProfile.age || '')
        || val('me-location-input') !== String(myProfile.location || '')
        || val('me-bio-input') !== String(myProfile.bio || '')
        || draftPhoto !== (myProfile.photo || '')
        || draftPhotos.length !== (myProfile.photos || []).length
        || draftPhotos.some((p, i) => p !== myProfile.photos[i])
        || !sameList;
}

function updateSaveState() {
    const status = document.getElementById('me-save-status');
    if (!status || savingProfile) return;
    const dirty = isProfileDirty();
    status.classList.toggle('dirty', dirty);
    status.textContent = dirty ? 'Alterações não salvas' : 'Tudo salvo';
    const sub = document.getElementById('me-save-sub');
    if (sub) sub.textContent = dirty ? 'Toque em salvar para guardar' : 'Seu perfil está atualizado';
    if (dirty) armBackGuard();
    syncUnsavedBar(dirty);
    scheduleDraftSave();
}

// Foto (ou a inicial do nome, enquanto não há foto)
function renderMyAvatar() {
    const avatar = document.getElementById('me-avatar');
    if (avatar) {
        if (draftPhoto) {
            avatar.innerHTML = `<img src="${escapeHtml(draftPhoto)}" alt="Sua foto">`;
        } else {
            const typed = document.getElementById('me-name-input')?.value || myProfile.name;
            const initial = (typed.trim()[0] || '?').toUpperCase();
            avatar.innerHTML = `<span>${escapeHtml(initial)}</span>`;
        }
    }

    const remove = document.getElementById('me-remove');
    if (remove) remove.hidden = !draftPhoto;

    updateMePreview();
}

// Topo: nome, idade, cidade e anel de perfil completo
// Abas do Meu Perfil
const ME_TABS = ['me-step-1', 'me-step-2', 'me-step-3', 'me-step-4', 'me-account'];
const ME_TAB_NAMES = ['Básico', 'Sobre você', 'Interesses', 'Fotos', 'Conta'];
let meTab = 'me-step-1';
function meShowTab(id) {
    const root = document.querySelector('.nx-me');
    const index = ME_TABS.indexOf(id);
    if (!root || index < 0) return;
    meTab = id;
    root.dataset.tab = id;
    ME_TABS.forEach(t => document.getElementById(t)?.classList.toggle('on', t === id));
    root.querySelectorAll('.nx-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.target === id);
        t.setAttribute('aria-current', t.dataset.target === id ? 'true' : 'false');
    });
    const next = document.getElementById('nx-prox-texto');
    if (next) next.textContent = 'Próximo: ' + (ME_TAB_NAMES[index + 1] || '');
}
function meJump(id) { meShowTab(id); }
function meStep(delta) { meShowTab(ME_TABS[ME_TABS.indexOf(meTab) + delta]); }

function useBioText(text) {
    const area = document.getElementById('me-bio-input');
    if (!area) return;
    const base = area.value.trim();
    area.value = (base ? base + ' ' + text : text).slice(0, 200);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.focus();
}

function updateProfileSummary() {
    const name = document.getElementById('me-name');
    if (!name) { updateMePreview(); return; }

    const details = [myProfile.age ? `${myProfile.age} anos` : '', myProfile.location].filter(Boolean).join(' · ');
    const percent = profileCompletion(myProfile);
    const circumference = 2 * Math.PI * 44;

    name.textContent = myProfile.name || 'Seu nome';
    const bits = [];
    if (myProfile.username) bits.push(`<span class="me-chip handle">@${escapeHtml(myProfile.username)}</span>`);
    if (myProfile.age) bits.push(`<span class="me-chip">${escapeHtml(myProfile.age)} anos</span>`);
    if (myProfile.location) {
        const country = myCountry();
        bits.push(`<span class="me-chip">${country ? flagHtml(country) : meIcon('pin')}${escapeHtml(myProfile.location)}${country ? ` · ${escapeHtml(countryName(country))}` : ''}${myProfile.locationVerified ? verifiedBadgeHtml() : ''}</span>`);
    }
    document.getElementById('me-sub').innerHTML = bits.join('') || 'Complete seu perfil';
    document.getElementById('me-percent').textContent = percent + '%';
    const percentText = document.getElementById('mp-percent-text');
    if (percentText) percentText.textContent = percent + '% completo';
    const barFill = document.getElementById('mp-bar-fill');
    if (barFill) barFill.style.width = percent + '%';

    const ring = document.getElementById('me-ring-fg');
    ring.style.strokeDasharray = circumference;
    ring.style.strokeDashoffset = circumference * (1 - percent / 100);

    updateSaveState();
}

// Números da sua atividade (atualizam sozinhos)
function updateProfileStats() {
    const stats = document.getElementById('me-stats');
    if (!stats) return;

    const items = [
        ['heart', 'pink', likedProfiles.size, 'Curtidas enviadas'],
        ['sparkle', 'violet', getMatches().length, 'Matches'],
        ['clock', 'gold', getPending().length, 'Aguardando'],
        ['eye', 'cyan', publicProfiles().filter(likesYouNow).length, 'Curtiram você']
    ];

    stats.innerHTML = items
        .map(([icon, tone, value, label]) => `
            <div class="me-stat ${tone}${value === 0 ? ' is-zero' : ''}">
                <i>${meIcon(icon)}</i>
                <div class="me-stat-body"><strong>${value}</strong><span>${label}</span></div>
            </div>`)
        .join('');
}

// ----- Interesses -----
const NX_INTERESTS = INTEREST_SUGGESTIONS.slice(0, 12);

function renderInterestChips() {
    const box = document.getElementById('me-interests');
    if (!box) return;
    const n = draftInterests.length;
    const atLimit = n >= 8;

    const counter = document.getElementById('me-int-count');
    if (counter) counter.textContent = n + ' de 8';

    const input = document.getElementById('me-interest-input');
    const addBtn = document.querySelector('.btn-add');
    if (input) {
        input.disabled = atLimit;
        input.placeholder = atLimit ? 'Limite de 8 interesses atingido' : 'Digite um interesse e aperte Enter';
    }
    if (addBtn) addBtn.disabled = atLimit;

    box.innerHTML = draftInterests.map((item, index) =>
        `<button type="button" onclick="removeInterest(${index})" aria-label="Remover ${escapeHtml(item)}">${escapeHtml(item)}  ×</button>`).join('');

    const grid = document.getElementById('me-suggest');
    if (grid) {
        const taken = draftInterests.map(item => item.toLowerCase());
        grid.innerHTML = NX_INTERESTS.map(item => {
            const on = taken.includes(item.toLowerCase());
            return `<button type="button" class="nx-int" aria-pressed="${on}" ${!on && atLimit ? 'disabled' : ''} onclick="toggleInterest('${item}')"><span>${meInterestIcon(item)}</span>${item}</button>`;
        }).join('');
    }

    updateMePreview();
}

function toggleInterest(item) {
    const k = draftInterests.findIndex(x => x.toLowerCase() === item.toLowerCase());
    if (k >= 0) draftInterests.splice(k, 1);
    else if (draftInterests.length < 8) draftInterests.push(item);
    renderInterestChips();
}

function meInterestIcon(item) {
    const path = INTEREST_ICONS[item.toLowerCase()] || ME_ICONS.sparkle;
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function addInterest() {
    const input = document.getElementById('me-interest-input');
    if (!input) return;

    const value = input.value.trim().slice(0, 20);
    if (!value) return;

    if (draftInterests.length >= 8) {
        showToast('Você pode ter no máximo 8 interesses.');
        return;
    }

    if (!draftInterests.some(item => item.toLowerCase() === value.toLowerCase())) {
        draftInterests.push(value);
        renderInterestChips();
    }
    input.value = '';
    input.focus();
}

function removeInterest(index) {
    draftInterests.splice(index, 1);
    renderInterestChips();
}

// Enter no campo adiciona o interesse (e não envia o formulário)
function interestKey(event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addInterest();
}

// ----- Foto -----
// Limite de peso (em caracteres) do conjunto de fotos do perfil: o Firestore aceita ~1 MB por documento
const PROFILE_PHOTO_BUDGET = 880000;
const EXTRA_PHOTO_MIN = 90000;     // reserva mínima para cada vaga de foto extra ainda vazia
const MAIN_PHOTO_MAX = 320000;

const extrasChars = () => draftPhotos.reduce((sum, p) => sum + p.length, 0);

// Quanto a foto principal pode pesar (sobra para as extras que ainda vão entrar)
function mainPhotoBudget() {
    const empty = MAX_EXTRA_PHOTOS - draftPhotos.length;
    return Math.max(150000, Math.min(MAIN_PHOTO_MAX, PROFILE_PHOTO_BUDGET - extrasChars() - EXTRA_PHOTO_MIN * empty));
}

// Quanto a próxima foto extra pode pesar: divide o que sobra entre as vagas que faltam
function extraPhotoBudget() {
    const mainSize = draftPhoto ? draftPhoto.length : 250000;
    const slotsLeft = Math.max(1, MAX_EXTRA_PHOTOS - draftPhotos.length);
    const room = PROFILE_PHOTO_BUDGET - mainSize - extrasChars();
    return Math.max(60000, Math.min(300000, Math.floor(room / slotsLeft)));
}

// Foto inteira (sem recorte), lado maior até 1280px, com a melhor qualidade que cabe no limite do perfil
async function handlePhotoUpload(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
        showToast('Escolha um arquivo de imagem.');
        return;
    }

    let image;
    try {
        image = await readImageFile(file);
    } catch (error) {
        showToast('Não consegui abrir essa imagem.');
        return;
    }

    const url = fitPhoto(image, { sizes: [1280, 1100, 960, 820, 700, 600, 480], maxChars: mainPhotoBudget(), background: '#000', qMax: 0.92, qMin: 0.6 });
    if (!url) {
        showToast('Essa foto é pesada demais. Escolha outra.');
        return;
    }

    draftPhoto = url;
    renderMyAvatar();
    showNewPhotoDialog(url);
}

// Janela de confirmação da foto nova: nada é publicado sem salvar o perfil
function showNewPhotoDialog(url) {
    document.querySelector('.nx-foto-dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.className = 'nx-foto-dialog';
    dialog.setAttribute('aria-labelledby', 'nx-foto-titulo');
    dialog.innerHTML = `
        <div class="nx-foto-faixa"></div>
        <div class="nx-foto-quadro">
            <img src="${escapeHtml(url)}" alt="Sua nova foto">
            <span aria-hidden="true">${meIcon('camera')}</span>
        </div>
        <div class="nx-foto-corpo">
            <h2 id="nx-foto-titulo">Sua nova foto</h2>
            <p>Os outros só vão vê-la<br>depois que você salvar.</p>
            <button type="button" class="nx-foto-salvar">Salvar perfil</button>
            <button type="button" class="nx-foto-depois">Agora não</button>
        </div>`;
    dialog.querySelector('.nx-foto-salvar').onclick = () => {
        dialog.close();
        saveProfileForm();
    };
    dialog.querySelector('.nx-foto-depois').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.tabIndex = -1;
    dialog.focus(); // sem contorno de foco num botão ao abrir
}

// Fotos extras: lado maior até 1080px, com a melhor qualidade que cabe em ~130 mil caracteres cada
// (5 fotos extras + a principal continuam dentro do limite de 900 mil do perfil)
async function resizeToJpeg(file, max = 1280, maxChars = extraPhotoBudget()) {
    const image = await readImageFile(file);
    const sizes = [max, 1100, 960, 840, 720, 600].filter(size => size <= max);
    const url = fitPhoto(image, { sizes, maxChars, background: '#000', qMax: 0.92, qMin: 0.58 });
    if (!url) throw new Error('big');
    return url;
}

function renderMyPhotos() {
    const box = document.getElementById('me-photos');
    if (!box) return;

    const fileInput = '<input type="file" accept="image/*" multiple hidden onchange="handleExtraPhotos(event)">';

    const invite = `
        <label class="nx-foto nx-grande me-drop">
            <span class="nx-bolha">${meIcon('camera')}</span>
            <b>Adicione suas melhores fotos</b><small>Toque ou arraste para cá</small>
            ${fileInput}
        </label>`;

    const slots = Array.from({ length: MAX_EXTRA_PHOTOS }, (_, i) => {
        const src = draftPhotos[i];
        if (src) {
            return `
            <div class="nx-vaga v${i}">
                <img src="${escapeHtml(src)}" alt="Foto ${i + 1}">
                <button type="button" class="nx-tirar" onclick="removeExtraPhoto(${i})" aria-label="Remover foto ${i + 1}">×</button>
            </div>`;
        }
        return `
            <label class="nx-foto nx-vaga v${i} ph-add">
                <span class="nx-bolha">${meIcon('plus')}</span><small>Foto ${i + 1}</small>
                ${fileInput}
            </label>`;
    }).join('');

    box.innerHTML = invite + slots;

    // arrastar e soltar imagens
    box.querySelectorAll('.me-drop, .ph-add').forEach(zone => {
        ['dragenter', 'dragover'].forEach(type => zone.addEventListener(type, event => {
            event.preventDefault();
            zone.classList.add('is-drag');
        }));
        ['dragleave', 'drop'].forEach(type => zone.addEventListener(type, () => zone.classList.remove('is-drag')));
        zone.addEventListener('drop', event => {
            event.preventDefault();
            handleExtraPhotos({ target: { files: event.dataTransfer ? event.dataTransfer.files : [], value: '' } });
        });
    });

    const count = document.getElementById('me-photos-count');
    if (count) {
        count.textContent = `${draftPhotos.length}/${MAX_EXTRA_PHOTOS}`;
        count.classList.toggle('full', draftPhotos.length >= MAX_EXTRA_PHOTOS);
    }
    const tabCount = document.getElementById('me-tab-photos-count');
    if (tabCount) tabCount.textContent = `${draftPhotos.length}/${MAX_EXTRA_PHOTOS}`;
    updateSaveState();
}

async function handleExtraPhotos(event) {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;

    const room = MAX_EXTRA_PHOTOS - draftPhotos.length;
    if (files.length > room) showToast(`Cabem só mais ${room} foto${room === 1 ? '' : 's'}. As outras foram ignoradas.`);

    let failed = 0;
    for (const file of files.slice(0, room)) {
        if (!file.type.startsWith('image/')) { failed++; continue; }
        try {
            const data = await resizeToJpeg(file);
            if (data.length > 330000) { failed++; continue; }
            draftPhotos.push(data);
        } catch (error) { failed++; }
    }
    renderMyPhotos();
    if (failed) showToast('Algumas imagens não puderam ser usadas.');
    else showToast('Foto adicionada. Clique em Salvar perfil.');
}

function removeExtraPhoto(index) {
    draftPhotos.splice(index, 1);
    renderMyPhotos();
}

function removeMyPhoto() {
    draftPhoto = '';
    renderMyAvatar();
}

let skipUnloadWarning = false; // (sem aviso nativo: o rascunho fica guardado no aparelho)

// ----- Salvar -----
// Botão "Salvar perfil" fica verde por um instante quando salva
function flashSaved() {
    const button = document.querySelector('.btn-save');
    if (!button) return;
    button.classList.remove('saved');
    void button.offsetWidth; // reinicia a animação se clicar de novo
    button.classList.add('saved');
    setTimeout(() => button.classList.remove('saved'), 1600);
}

let savingProfile = false;
async function saveProfileForm(event, auto = false) {
    if (event && event.preventDefault) event.preventDefault();
    if (savingProfile) return;
    savingProfile = true;
    const status = document.getElementById('me-save-status');
    if (auto && status) status.textContent = 'Salvando...';
    try {
        await doSaveProfile(auto);
    } finally {
        savingProfile = false;
        updateSaveState();
    }
}


async function doSaveProfile(auto) {
    const say = text => { if (!auto) showToast(text); };

    if (!(await ensureProfileLoaded(say))) return;

    const name = document.getElementById('me-name-input').value.trim();
    const age = parseInt(document.getElementById('me-age-input').value, 10);
    const location = document.getElementById('me-location-input').value.trim();
    const country = cleanCountry(document.getElementById('me-country-input')?.value) || myCountry() || DEFAULT_COUNTRY;
    const bio = document.getElementById('me-bio-input').value.trim();

    if (!name) {
        say('Coloque seu nome.');
        if (!auto) document.getElementById('me-name-input').focus();
        return;
    }

    if (!(age >= 18 && age <= 99)) {
        say('A idade precisa estar entre 18 e 99 anos.');
        if (!auto) document.getElementById('me-age-input').focus();
        return;
    }

    if (country === 'BR' && location && location !== myProfile.location && !isBrazilianPlace(location)) {
        say('Escolha o estado e a cidade (ou use o formato Cidade, UF).');
        return;
    }

    if (draftPhoto.length > 700000) {
        say('A foto ficou grande demais. Escolha outra imagem.');
        return;
    }

    if (draftPhoto.length + draftPhotos.reduce((sum, p) => sum + p.length, 0) > 900000) {
        say('As fotos somam peso demais. Remova uma das fotos extras.');
        return;
    }

    const typedUser = auto
        ? String(myProfile.username || '')
        : (document.getElementById('me-username-input')?.value || '').trim().toLowerCase().replace(/^@/, '');
    if (typedUser && (!USERNAME_RE.test(typedUser) || RESERVED_USERNAMES.includes(typedUser))) {
        say('Username inválido. Use 3 a 20 letras minúsculas, números, ponto ou _.');
        if (!auto) document.getElementById('me-username-input').focus();
        return;
    }
    const oldUsername = myProfile.username || '';

    const next = { name, age, location, country, bio, interests: [...draftInterests], photo: draftPhoto, photos: draftPhotos.filter(isOwnPhoto).slice(0, MAX_EXTRA_PHOTOS) };

    try {
        if (typedUser !== oldUsername || typedUser) {
            // reserva o username (um por pessoa) e libera o antigo, tudo junto.
            // Também confere a reserva ao salvar o mesmo username (perfis antigos sem reserva).
            const batch = writeBatch(db);
            if (typedUser) {
                const taken = await getDoc(doc(db, 'usernames', typedUser));
                if (taken.exists() && taken.data().uid !== myId) {
                    say('Esse username já está em uso. Escolha outro.');
                    if (!auto) document.getElementById('me-username-input').focus();
                    return;
                }
                if (!taken.exists()) batch.set(doc(db, 'usernames', typedUser), { uid: myId, createdAt: serverTimestamp() });
            }
            if (oldUsername && oldUsername !== typedUser) batch.delete(doc(db, 'usernames', oldUsername));
            batch.set(userRef, { ...next, username: typedUser, gender: myGender, updatedAt: serverTimestamp() }, { merge: true });
            await batch.commit();
        } else {
            await setDoc(userRef, { ...next, username: typedUser, gender: myGender, updatedAt: serverTimestamp() }, { merge: true });
        }
    } catch (error) {
        console.error(error);
        say('Não deu para salvar agora. Confira a internet e tente de novo.');
        return;
    }

    myProfile = { ...next, username: typedUser, locationVerified: myProfile.locationVerified, interestedIn: [...myProfile.interestedIn] };
    renderMatches(); // atualiza a sua foto nos cards de match
    updateUsernameHint();
    if (!auto) { showSavedCard(); flashSaved(); }
    updateProfileSummary();
}

// ----- Rotas do navegador (endereço de cada página, Voltar/Avançar e recarregar funcionam) -----
// /  → Descobrir   /matches   /mensagens   /avisos   /perfil   |   /@username → perfil de alguém (profile-link.js)
const NAV_ORDER = ['descobrir', 'matches', 'mensagens', 'notificacoes', 'perfil'];
const ROUTES = { descobrir: '/', matches: '/matches', mensagens: '/mensagens', notificacoes: '/avisos', perfil: '/perfil' };
const PAGE_TITLES = { descobrir: 'Descobrir', matches: 'Matches', mensagens: 'Mensagens', notificacoes: 'Avisos', perfil: 'Meu Perfil' };
let lastMainPage = 'descobrir';

const normalizePath = path => (String(path || '/').replace(/\/index\.html$/, '/').replace(/\/+$/, '') || '/');
function pageFromPath(path) {
    const clean = normalizePath(path);
    return NAV_ORDER.find(id => ROUTES[id] === clean) || null;
}
const navLinkFor = pageId => document.querySelectorAll('nav a')[NAV_ORDER.indexOf(pageId)];
window.nxRoutePath = () => ROUTES[lastMainPage] || '/';   // usado pelo profile-link.js ao fechar um perfil

function updateRoute(pageId, fromHistory) {
    const path = ROUTES[pageId] || '/';
    document.title = pageId === 'descobrir' ? 'NexaMatch' : PAGE_TITLES[pageId] + ' · NexaMatch';
    if (fromHistory) return;
    if (normalizePath(location.pathname) !== path) history.pushState({ nxRoute: pageId }, '', path + location.search);
}

function startRouting() {
    // links reais no menu (abrir em nova aba, ver o endereço ao passar o mouse)
    NAV_ORDER.forEach((id, index) => {
        const link = document.querySelectorAll('nav a')[index];
        if (link) link.setAttribute('href', ROUTES[id]);
    });

    let stored = null;
    try {
        stored = sessionStorage.getItem('nx_after_login');
        sessionStorage.removeItem('nx_after_login');
    } catch (error) { /* ok */ }

    const path = normalizePath(location.pathname);
    let start = pageFromPath(path);
    if (!start && path === '/' && stored) start = pageFromPath(stored);   // voltou do login

    if (start && start !== 'descobrir') {
        goToPage(start, navLinkFor(start), true);
        history.replaceState({ nxRoute: start }, '', ROUTES[start] + location.search);
    } else if (!path.startsWith('/@')) {
        // "/", "/index.html" ou endereço desconhecido: volta para a página inicial
        history.replaceState({ nxRoute: 'descobrir' }, '', '/' + location.search);
    }

    // Voltar / Avançar do navegador
    window.addEventListener('popstate', () => {
        if (backGuardArmed) return;                 // a janela de "não salvo" está decidindo
        const page = pageFromPath(location.pathname);
        if (page) goToPage(page, navLinkFor(page), true);
    });
}

// ----- Aviso bonito de "alterações não salvas" + rascunho guardado no aparelho -----
// O rascunho fica só neste navegador (localStorage), nunca vai para o Firebase sozinho:
// o perfil só é gravado de verdade em "Salvar perfil".
const DRAFT_KEY = 'nexamatch:perfil-rascunho:' + myId;
let draftSaveTimer = null;
let unsavedBar = null;

function buildNxToast({ title, text, buttons }) {
    const box = document.createElement('div');
    box.className = 'nx-unsaved';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.innerHTML = `
        <span class="nx-unsaved-icon">${meIcon('alert')}</span>
        <span class="nx-unsaved-text"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(text)}</small></span>
        <span class="nx-unsaved-actions"></span>`;
    const actions = box.querySelector('.nx-unsaved-actions');
    buttons.forEach(({ label, primary, onClick }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = primary ? 'nx-unsaved-btn primary' : 'nx-unsaved-btn';
        button.textContent = label;
        button.addEventListener('click', onClick);
        actions.appendChild(button);
    });
    document.body.appendChild(box);
    return box;
}

// ----- Cartão "Falta só salvar" / "Perfil salvo" -----
const HEART_PATH = 'M12 21S3 15 3 8.8C3 6 5.1 4 7.7 4c1.8 0 3.4 1 4.3 2.5C12.9 5 14.5 4 16.3 4 18.9 4 21 6 21 8.8 21 15 12 21 12 21Z';

function buildProfileCard({ variant, title, text, buttons }) {
    const icon = variant === 'saved'
        ? '<path fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/>'
        : `<path fill="currentColor" d="${HEART_PATH}"/>`;
    const hearts = [1, 2, 3, 4].map(n => `<svg class="nx-card-heart h${n}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${HEART_PATH}"/></svg>`).join('');
    const box = document.createElement('div');
    box.className = `nx-card nx-card-${variant}`;
    box.setAttribute('role', 'status');
    box.innerHTML = `
        <span class="nx-card-badge"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></span>
        ${hearts}
        <strong>${escapeHtml(title)}</strong>
        <p>${escapeHtml(text)}</p>`;
    buttons.forEach(({ label, primary, onClick }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = primary ? 'nx-card-btn primary' : 'nx-card-btn';
        button.textContent = label;
        button.addEventListener('click', onClick);
        box.appendChild(button);
    });
    document.body.appendChild(box);
    return box;
}

let savedCard = null;
let savedCardTimer = null;

function closeSavedCard() {
    clearTimeout(savedCardTimer);
    const card = savedCard;
    savedCard = null;
    if (!card) return;
    card.classList.remove('show');
    setTimeout(() => card.remove(), 300);
}

function showSavedCard() {
    closeSavedCard();
    savedCard = buildProfileCard({
        variant: 'saved',
        title: 'Perfil salvo!',
        text: 'Ficou lindo. Suas mudanças já estão no ar.',
        buttons: [
            { label: 'Descobrir pessoas', primary: true, onClick: () => { closeSavedCard(); goToPage('descobrir', navLinkFor('descobrir')); } },
            { label: 'Ver meu perfil', onClick: () => { closeSavedCard(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }
        ]
    });
    const card = savedCard;
    requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('show')));
    savedCardTimer = setTimeout(closeSavedCard, 8000);
}

function discardProfileChanges() {
    discardDraft();
    draftInterests = [...myProfile.interests];
    draftPhoto = myProfile.photo;
    draftPhotos = [...myProfile.photos];
    renderMyProfile();
    updateUsernameHint();
}

function syncUnsavedBar(dirty) {
    if (dirty) closeSavedCard();
    const onProfile = Boolean(document.getElementById('me-name-input'))
        && document.getElementById('page-perfil')?.style.display === 'block';
    const visible = Boolean(dirty && onProfile);
    if (visible && !unsavedBar) {
        unsavedBar = buildProfileCard({
            variant: 'pending',
            title: 'Falta só salvar',
            text: 'Salve para suas mudanças aparecerem no seu perfil.',
            buttons: [
                { label: 'Salvar perfil', primary: true, onClick: () => saveProfileForm(null) },
                { label: 'Descartar mudanças', onClick: () => { discardProfileChanges(); syncUnsavedBar(isProfileDirty()); } }
            ]
        });
    }
    if (unsavedBar) requestAnimationFrame(() => unsavedBar.classList.toggle('show', visible));
}

function readDraft() {
    try {
        const raw = localStorage.getItem(DRAFT_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (error) {
        return null;
    }
}

function writeDraftNow() {
    if (!profileLoaded) return;
    try {
        if (!document.getElementById('me-name-input') || !isProfileDirty()) {
            localStorage.removeItem(DRAFT_KEY);
            return;
        }
        const val = id => document.getElementById(id)?.value || '';
        const draft = {
            name: val('me-name-input'), age: val('me-age-input'), username: val('me-username-input'),
            location: val('me-location-input'), country: val('me-country-input'), bio: val('me-bio-input'),
            interests: draftInterests, photo: draftPhoto, photos: draftPhotos, at: Date.now()
        };
        try {
            localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
        } catch (error) {
            // espaço cheio: guarda o texto sem as fotos
            localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, photo: '', photos: [] }));
        }
    } catch (error) { /* navegador bloqueou o armazenamento: segue sem rascunho */ }
}

function scheduleDraftSave() {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(writeDraftNow, 400);
}

function discardDraft() {
    clearTimeout(draftSaveTimer);
    try { localStorage.removeItem(DRAFT_KEY); } catch (error) { /* ok */ }
}

// Devolve true se havia rascunho diferente do perfil salvo e ele foi recolocado na tela
function restoreDraft(draft) {
    if (!draft || typeof draft !== 'object' || !document.getElementById('me-name-input')) return false;

    const put = (id, value) => {
        const el = document.getElementById(id);
        if (el && !el.readOnly && typeof value === 'string') el.value = value;
    };
    put('me-name-input', draft.name);
    put('me-age-input', draft.age);
    put('me-username-input', draft.username);
    put('me-location-input', draft.location);
    if (!myProfile.country && cleanCountry(draft.country)) {
        put('me-country-input', cleanCountry(draft.country));
        updateCountryFlag();
    }
    if (meCityPicker) {
        meCityPicker.sync(false);
        if (typeof draft.location === 'string') meCityPicker.setFromValue(draft.location);
    }
    put('me-bio-input', draft.bio);
    if (Array.isArray(draft.interests)) draftInterests = draft.interests.filter(item => typeof item === 'string').slice(0, 8);
    if (typeof draft.photo === 'string' && draft.photo.length <= 700000) draftPhoto = draft.photo;
    if (Array.isArray(draft.photos)) draftPhotos = draft.photos.filter(photo => typeof photo === 'string' && isOwnPhoto(photo)).slice(0, MAX_EXTRA_PHOTOS);

    renderInterestChips();
    renderMyPhotos();
    renderMyAvatar();
    updateMePreview();
    updateUsernameHint();
    const bio = document.getElementById('me-bio-input');
    if (bio) updateBioCount(bio);
    return isProfileDirty();
}

function showDraftRestoredNotice() {
    const notice = buildNxToast({
        title: 'Rascunho recuperado',
        text: 'Você saiu sem salvar. Colocamos de volta o que estava escrito.',
        buttons: [
            { label: 'Ver e salvar', primary: true, onClick: () => { close(); document.querySelector('nav a[onclick*="perfil"]')?.click(); } },
            { label: 'Descartar', onClick: () => {
                close();
                discardProfileChanges();
            } }
        ]
    });
    function close() {
        notice.classList.remove('show');
        setTimeout(() => notice.remove(), 300);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => notice.classList.add('show')));
    setTimeout(() => { if (document.body.contains(notice)) close(); }, 12000);
}

// fechar a aba / minimizar: grava o rascunho na hora (sem esperar o intervalo)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') writeDraftNow(); });
window.addEventListener('pagehide', writeDraftNow);

// ----- Janela "alterações não salvas" (visual do app, com 3 opções) -----
// Devolve 'save', 'discard' ou 'stay'
const LOGOUT_ICONS = {
    door: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2ZM17 21v-8H7v8M7 3v5h8',
    pencil: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
    alert: 'M12 8v5M12 17h.01M10.3 4 2.5 18a2 2 0 0 0 1.7 3h15.6a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0Z'
};
const lineIcon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

function askUnsaved({ title, message, saveText = 'Salvar e continuar', discardText = 'Descartar alterações', stayText = 'Continuar editando', variant = '' }) {
    const logout = variant === 'logout';
    const icon = name => logout ? lineIcon(LOGOUT_ICONS[name]) : '';
    return new Promise(resolve => {
        const previousFocus = document.activeElement;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        overlay.innerHTML = `
            <div class="modal unsaved ${variant}" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title" aria-describedby="unsaved-text">
                <div class="modal-icon">${logout ? lineIcon(LOGOUT_ICONS.door) : meIcon('alert')}</div>
                <h3 id="unsaved-title">${escapeHtml(title)}</h3>
                <p id="unsaved-text">${escapeHtml(message)}</p>
                ${logout ? `<div class="modal-pending"><span>${lineIcon(LOGOUT_ICONS.alert)}</span><div><b>Ainda não salvo</b><small>Se sair agora, elas não entram no perfil.</small></div></div>` : ''}
                <div class="modal-actions">
                    <button type="button" class="modal-ok" data-choice="save">${icon('save')}${escapeHtml(saveText)}</button>
                    <button type="button" class="modal-cancel" data-choice="stay">${icon('pencil')}${escapeHtml(stayText)}</button>
                    <button type="button" class="modal-discard" data-choice="discard">${icon('door')}${escapeHtml(discardText)}</button>
                </div>
            </div>`;

        function close(result) {
            document.removeEventListener('keydown', onKey, true);
            overlay.classList.remove('show');
            setTimeout(() => {
                overlay.remove();
                document.body.style.overflow = '';
                if (previousFocus && previousFocus.focus) previousFocus.focus();
            }, 180);
            resolve(result);
        }
        function onKey(event) { if (event.key === 'Escape') close('stay'); }

        overlay.addEventListener('click', event => { if (event.target === overlay) close('stay'); });
        overlay.querySelectorAll('button[data-choice]').forEach(btn =>
            btn.addEventListener('click', () => close(btn.dataset.choice)));
        document.addEventListener('keydown', onKey, true);

        document.body.appendChild(overlay);
        document.body.style.overflow = 'hidden';
        requestAnimationFrame(() => overlay.classList.add('show'));
        overlay.querySelector('[data-choice="save"]').focus();
    });
}

// Se o perfil tem alterações não salvas, pergunta antes de seguir; senão segue direto
async function runWithUnsavedGuard(options, proceed) {
    const dirty = document.getElementById('me-name-input') && isProfileDirty();
    if (!dirty) { proceed(); return; }

    const choice = await askUnsaved(options);
    if (choice === 'stay') return;

    if (choice === 'save') {
        await saveProfileForm(null);
        if (isProfileDirty()) return;       // não salvou (campo inválido, sem conexão...): fica na tela
    } else {
        draftInterests = [...myProfile.interests];
        draftPhoto = myProfile.photo;
        draftPhotos = [...myProfile.photos];
        renderMyProfile();
        updateUsernameHint();
    }
    proceed();
}

// F5 / Ctrl+R / Cmd+R com alterações pendentes: usa a janela do app em vez da do navegador
document.addEventListener('keydown', event => {
    const reload = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r');
    if (!reload) return;
    if (!(document.getElementById('me-name-input') && isProfileDirty())) return;
    event.preventDefault();
    runWithUnsavedGuard({
        title: 'Atualizar a página?',
        message: 'Você mudou algo no seu perfil e ainda não salvou.',
        saveText: 'Salvar e atualizar',
        discardText: 'Atualizar sem salvar'
    }, () => { skipUnloadWarning = true; location.reload(); });
});

// Botão Voltar do navegador com alterações pendentes: também usa a janela do app.
// Quando surge a 1ª alteração, entra uma entrada extra no histórico; o Voltar "gasta" essa entrada
// e, em vez de sair, o app pergunta o que fazer.
let backGuardArmed = false;
function armBackGuard() {
    if (backGuardArmed) return;
    history.pushState({ nxGuard: true }, '', location.href);
    backGuardArmed = true;
}
window.addEventListener('popstate', () => {
    if (!backGuardArmed) return;
    backGuardArmed = false;
    if (!(document.getElementById('me-name-input') && isProfileDirty())) { history.back(); return; }
    history.pushState({ nxGuard: true }, '', location.href);   // continua na página enquanto a pessoa decide
    backGuardArmed = true;
    runWithUnsavedGuard({
        title: 'Salvar antes de voltar?',
        message: 'Você mudou algo no seu perfil e ainda não salvou.',
        saveText: 'Salvar e voltar',
        discardText: 'Voltar sem salvar'
    }, () => {
        backGuardArmed = false;
        skipUnloadWarning = true;
        setTimeout(() => { skipUnloadWarning = false; }, 1500);
        history.go(-2);
    });
});

// ----- Sair da conta -----
function logoutUser() {
    runWithUnsavedGuard({
        title: 'Antes de você ir…',
        message: 'Seu perfil tem mudanças novas. Quer guardar antes de sair da conta?',
        saveText: 'Salvar e sair',
        discardText: 'Sair sem salvar',
        variant: 'logout'
    }, () => { skipUnloadWarning = true; doLogout(); });
}

function doLogout() {
    stopPresence();
    unsubscribers.forEach(unsubscribe => unsubscribe());
    unsubscribers.length = 0;
    Auth.logout('login.html');
}

// ----- Apagar tudo -----
// ----- Janela de confirmação (substitui o confirm() do navegador) -----
// ---------- Bloquear e desbloquear ----------
const blockingNow = new Set();

async function blockPerson(id) {
    const profile = findProfile(id);
    if (!profile || blockingNow.has(id) || blockedByMe.has(id)) return;
    const name = decodeHtml(profile.name);

    const ok = await askConfirm({
        title: `Bloquear ${name}?`,
        message: 'Essa pessoa não é avisada',
        warning: 'Vocês deixam de se ver e de conversar no NexaMatch. Se mudar de ideia, desbloqueie em Meu Perfil.',
        variant: 'block',
        confirmText: 'Bloquear',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!ok) return;

    blockingNow.add(id);
    try {
        await setDoc(doc(db, 'blocks', `${myId}_${id}`), { blocker: myId, blocked: id, createdAt: serverTimestamp() });
        blockedByMe.set(id, Date.now());
        applyBlockChanges();
        showToast(`${name} foi bloqueada.`, 'Desfazer', () => unblockPerson(id));
    } catch (error) {
        console.error(error);
        showToast('Não consegui bloquear agora. Publique as regras do firestore.rules e tente de novo.');
    } finally {
        blockingNow.delete(id);
    }
}

async function unblockPerson(id) {
    if (!blockedByMe.has(id) || blockingNow.has(id)) return;
    blockingNow.add(id);
    try {
        await deleteDoc(doc(db, 'blocks', `${myId}_${id}`));
        blockedByMe.delete(id);
        applyBlockChanges();
        const person = rawProfiles.find(p => p.id === id);
        showToast(person ? `${decodeHtml(person.name)} foi desbloqueada.` : 'Pessoa desbloqueada.');
    } catch (error) {
        console.error(error);
        showToast('Não consegui desbloquear agora. Tente de novo.');
    } finally {
        blockingNow.delete(id);
    }
}

// Lista em Meu Perfil
function renderBlockedList() {
    const box = document.getElementById('blocked-list');
    if (!box) return;

    if (!blockedByMe.size) {
        box.innerHTML = `
            <div class="blocked-empty">
                <i>${meIcon('shield')}</i>
                <p><strong>Ninguém bloqueado</strong><span>Para bloquear alguém, abra o perfil da pessoa e toque em Bloquear.</span></p>
            </div>`;
        return;
    }

    box.innerHTML = [...blockedByMe.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => {
            const person = rawProfiles.find(p => p.id === id);
            const name = person ? person.name : 'Conta removida';
            const photo = person ? `<img src="${person.photo}" alt="">` : `<span>?</span>`;
            const place = person ? placeHtml(person) : '';
            return `
                <article class="bk-card">
                    ${bkAvatar(photo)}
                    <div><strong>${name}</strong>${place ? `<small>${place}</small>` : ''}</div>
                    ${bkButton(id)}
                </article>`;
        }).join('');
}

const BROKEN_HEART_ICON = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 40C12 33.5 6 27 6 18.5 6 13 10 9 15.5 9c3.8 0 6.8 2 8.5 5l-4 8 6 5-5 13Z"/><path d="M28 40c9-6.5 14-13 14-21.5C42 13 38 9 32.5 9c-2 0-3.8.6-5.3 1.7L25 16l6 8-5 5.5Z"/></svg>';

// Consequências do bloqueio, uma por linha com ícone
function blockList() {
    const rows = [
        ['M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM4 4l16 16', 'Vocês deixam de se ver'],
        ['M4 5h16v11H9l-5 4zM4 3l16 17', 'Não conversam mais no NexaMatch'],
        ['M9 7L4 12l5 5M4 12h10a6 6 0 016 6', 'Dá para desbloquear em <strong>Meu Perfil</strong>']
    ];
    return `<ul class="block-list">${rows.map(([path, text]) => `<li><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></span>${text}</li>`).join('')}</ul>`;
}

function askConfirm({ title, message, items = [], image = '', confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false, warning = '', variant = '' }) {
    return new Promise(resolve => {
        const previousFocus = document.activeElement;

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        overlay.innerHTML = `
            <div class="modal ${danger ? 'danger' : ''} ${variant}" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-text">
                ${image && safeChatImage(image)
                    ? `<img class="modal-photo" src="${image}" alt="Prévia da foto">`
                    : `<div class="modal-icon">${variant === 'block' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#ffb3c9" d="M13.5 2.2l8 3v6c0 4.9-3.1 8.6-7.6 10.4z"/><path fill="currentColor" d="M11 2l8.5 3.2v6c0 5.3-3.6 9.2-8.5 10.8-4.9-1.6-8.5-5.5-8.5-10.8v-6z"/><circle cx="11" cy="11.4" r="4.3" fill="none" stroke="#a8154c" stroke-width="2.2"/><path stroke="#a8154c" stroke-width="2.2" d="M8 14.4l6-6"/></svg>' : variant === 'unmatch' ? BROKEN_HEART_ICON : meIcon(danger ? 'trash' : 'check')}</div>`}
                <h3 id="modal-title">${escapeHtml(title)}</h3>
                <p id="modal-text">${escapeHtml(message)}</p>
                ${items.length ? `<ul class="modal-list">${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
                ${variant === 'block' ? blockList() : warning ? `<p class="modal-warning">${escapeHtml(warning)}</p>` : ''}
                <div class="modal-actions">
                    <button type="button" class="modal-cancel">${escapeHtml(cancelText)}</button>
                    <button type="button" class="modal-ok">${escapeHtml(confirmText)}</button>
                </div>
            </div>`;

        function close(result) {
            document.removeEventListener('keydown', onKey);
            overlay.classList.remove('show');
            setTimeout(() => {
                overlay.remove();
                document.body.style.overflow = '';
                if (previousFocus && previousFocus.focus) previousFocus.focus();
            }, 180);
            resolve(result);
        }

        function onKey(event) {
            if (event.key === 'Escape') close(false);
        }

        overlay.addEventListener('click', event => { if (event.target === overlay) close(false); });
        overlay.querySelector('.modal-cancel').addEventListener('click', () => close(false));
        overlay.querySelector('.modal-ok').addEventListener('click', () => close(true));
        document.addEventListener('keydown', onKey);

        document.body.appendChild(overlay);
        document.body.style.overflow = 'hidden';
        requestAnimationFrame(() => overlay.classList.add('show'));
        overlay.querySelector('.modal-cancel').focus();
    });
}

// ----- Apagar a conta -----
async function deleteMyAccount() {
    const ok = await askConfirm({
        title: 'Apagar sua conta?',
        message: 'Isso não pode ser desfeito. Vai sumir tudo que está salvo no NexaMatch:',
        items: ['Seu perfil e sua foto', 'Curtidas e matches', 'Mensagens e fotos', 'Saldo e conversas pagas'],
        confirmText: 'Sim, apagar conta',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!ok) return;

    // O Firebase só apaga a conta de quem entrou há pouco. Confere antes de apagar qualquer dado.
    const signedInAt = Date.parse((auth.currentUser && auth.currentUser.metadata.lastSignInTime) || '') || 0;
    if (Date.now() - signedInAt > 4 * 60 * 1000) {
        showToast('Por segurança, saia da conta, entre de novo e peça para apagar logo em seguida.');
        return;
    }

    try {
        stopThread();
        const matchIds = [...matchByUser.values()].map(match => match.id);
        const chatIds = [...chatByUser.values()].map(chat => chat.id);

        // 1º as curtidas (enviadas e recebidas), para nenhum match ser recriado no meio do caminho
        const [sent, received] = await Promise.all([
            getDocs(query(collection(db, 'likes'), where('from', '==', myId))),
            getDocs(query(collection(db, 'likes'), where('to', '==', myId)))
        ]);
        const likeRefs = [...sent.docs, ...received.docs].map(d => d.ref);
        for (let i = 0; i < likeRefs.length; i += 400) {
            const batch = writeBatch(db);
            likeRefs.slice(i, i + 400).forEach(ref => batch.delete(ref));
            await batch.commit();
        }

        // 2º matches e mensagens, 3º perfil e dados privados
        for (const matchId of matchIds) await deleteMatchData(matchId);
        for (const chatId of chatIds) await deleteConversationData('chats', chatId);
        // meus bloqueios (os que fizeram contra mim são apagados pela outra pessoa)
        const mine = await getDocs(query(collection(db, 'blocks'), where('blocker', '==', myId))).catch(() => null);
        if (mine) for (const d of mine.docs) await deleteDoc(d.ref).catch(() => {});
        await deleteDoc(doc(db, 'wallets', myId)).catch(() => {}); // pode nem existir
        presenceStopped = true; // não recria o documento de presença depois de apagado
        await deleteDoc(doc(db, 'presence', myId)).catch(() => {});
        if (myProfile.username) await deleteDoc(doc(db, 'usernames', myProfile.username)).catch(() => {});
        await deleteDoc(userRef);
        await deleteDoc(accountRef);

        // 4º a conta de login
        unsubscribers.forEach(unsubscribe => unsubscribe());
        unsubscribers.length = 0;
        await deleteUser(auth.currentUser);
        window.location.replace('login.html');
    } catch (error) {
        console.error(error);
        showToast('Não consegui apagar tudo. Entre de novo e tente outra vez.');
    }
}


// ---------- Confirmar localização (feita pelo servidor) ----------
// O navegador só entrega as coordenadas. Quem descobre a cidade e o país, e grava o selo no perfil,
// é a Cloud Function "verifyLocation": por isso não dá para falsificar editando a página.
function updateLocVerifyCard() {
    const card = document.getElementById('me-loc-verify');
    if (!card) return;
    const ok = myProfile.locationVerified === true;
    card.classList.toggle('is-ok', ok);
    const title = document.getElementById('me-loc-verify-title');
    const sub = document.getElementById('me-loc-verify-sub');
    const label = document.getElementById('me-verify-label');
    const country = myCountry();
    if (ok) {
        title.textContent = 'Localização confirmada';
        sub.textContent = [myProfile.location, country ? countryName(country) : ''].filter(Boolean).join(' · ');
        label.textContent = 'Atualizar';
    } else {
        title.textContent = 'Localização não confirmada';
        sub.textContent = 'Confirme para ganhar o selo e mostrar que você está mesmo aí.';
        label.textContent = 'Confirmar minha localização';
    }
}

async function verifyMyLocation() {
    const btn = document.getElementById('me-verify-btn');
    const status = document.getElementById('me-location-status');
    if (!btn) return;
    const say = text => { if (status) status.textContent = text; };

    if (!('geolocation' in navigator)) {
        say('Seu navegador não informa a localização. Tente pelo celular.');
        return;
    }

    btn.disabled = true;
    say('Procurando você...');
    try {
        const position = await new Promise((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
        );
        say('Confirmando com o servidor...');
        const { latitude, longitude, accuracy } = position.coords;
        const result = await callFunction('verifyLocation', { latitude, longitude, accuracy });
        const data = result.data || {};

        myProfile.location = String(data.location || '').slice(0, 60);
        myProfile.country = cleanCountry(data.country);
        myProfile.locationVerified = data.verified === true;
        applyVerifiedLocationToForm();
        updateLocVerifyCard();
        updateMePreview();
        updateProfileSummary();
        updateSaveState();
        showToast('Localização confirmada!');
        closeLocationPrompt();
        say('Pronto! Sua localização foi confirmada pelo servidor.');
    } catch (error) {
        const code = String(error && error.code || '');
        if (error && error.code === 1) say('Permissão negada. Libere a localização no navegador e tente de novo.');
        else if (error && error.code === 3) say('Demorou demais para achar você. Tente de novo, de preferência no celular.');
        else if (error && error.code === 2) say('Não consegui descobrir onde você está agora.');
        else if (code === 'functions/not-found' || code === 'functions/internal') say('A confirmação não está disponível agora. Tente mais tarde.');
        else say(String(error && error.message || 'Não consegui confirmar agora. Tente de novo.'));
    } finally {
        btn.disabled = false;
    }
}

// ---------- Convite para confirmar a localização (aparece depois do login) ----------
// Mostra um cartão no canto da tela para quem ainda não tem o selo. "Agora não" some por 7 dias.
// Para desligar o convite (por exemplo, enquanto a função ainda não foi publicada), troque para false.
const LOCATION_PROMPT_ENABLED = true;
const LOC_PROMPT_KEY = 'nx_loc_prompt_until';

function snoozeLocationPrompt(days) {
    try { localStorage.setItem(LOC_PROMPT_KEY, String(Date.now() + days * 86400000)); } catch (error) { /* ok */ }
}

function closeLocationPrompt() {
    const box = document.getElementById('loc-prompt');
    if (!box) return;
    box.classList.remove('show');
    setTimeout(() => box.remove(), 300);
}

function maybeShowLocationPrompt() {
    if (!LOCATION_PROMPT_ENABLED || !profileLoaded || myProfile.locationVerified) return;
    if (document.getElementById('loc-prompt')) return;
    try { if (Date.now() < Number(localStorage.getItem(LOC_PROMPT_KEY) || 0)) return; } catch (error) { /* ok */ }

    const box = document.createElement('div');
    box.id = 'loc-prompt';
    box.className = 'loc-prompt';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Confirmar localização');
    box.innerHTML = `
        <span class="loc-prompt-icon" aria-hidden="true">${meIcon('shield')}</span>
        <div class="loc-prompt-text">
            <b>Confirme sua localização</b>
            <small>Ganhe o selo de localização confirmada e mostre que você está mesmo aí.</small>
        </div>
        <div class="loc-prompt-actions">
            <button type="button" class="loc-prompt-yes">Confirmar</button>
            <button type="button" class="loc-prompt-no">Agora não</button>
        </div>`;

    box.querySelector('.loc-prompt-no').addEventListener('click', () => {
        snoozeLocationPrompt(7);
        closeLocationPrompt();
    });

    box.querySelector('.loc-prompt-yes').addEventListener('click', () => {
        snoozeLocationPrompt(1);
        closeLocationPrompt();
        // vai para Meu Perfil, mostra o cartão e já pede a localização
        const link = document.querySelector('nav a[onclick*="\'perfil\'"]');
        if (link) goToPage('perfil', link);
        setTimeout(() => {
            const card = document.getElementById('me-loc-verify');
            if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            verifyMyLocation();
        }, 300);
    });

    document.body.appendChild(box);
    requestAnimationFrame(() => box.classList.add('show'));
}

// Depois de confirmar: cidade e país passam a vir do servidor e ficam travados na tela
function applyVerifiedLocationToForm() {
    const countrySelect = document.getElementById('me-country-input');
    if (countrySelect && myProfile.country) {
        countrySelect.value = myProfile.country;
        countrySelect.disabled = true;
        countrySelect.closest('.input-wrap')?.classList.add('is-locked');
        updateCountryFlag();
    }
    const input = document.getElementById('me-location-input');
    if (input) {
        input.value = myProfile.location;
        input.readOnly = true;
        input.tabIndex = -1;
        input.closest('.input-wrap')?.classList.add('is-locked');
    }
    const pickerBox = document.getElementById('me-city-pick');
    const textBox = document.getElementById('me-city-text');
    if (pickerBox) pickerBox.hidden = true;
    if (textBox) textBox.hidden = false;
    meCityPicker = null;
}

// Troca a bandeira ao lado do país escolhido em Meu Perfil
function updateCountryFlag() {
    const select = document.getElementById('me-country-input');
    const box = document.getElementById('me-country-flag');
    if (!select || !box) return;
    box.innerHTML = flagHtml(select.value);
}

// ---------- Preencher a cidade com a localização ----------
// Só roda quando a pessoa toca no botão (o navegador pede a permissão nessa hora).
// Salvamos apenas "Cidade, UF" no campo; as coordenadas não ficam guardadas.
async function fillLocation() {
    const input = document.getElementById('me-location-input');
    const btn = document.getElementById('me-location-btn');
    const status = document.getElementById('me-location-status');
    if (!input || !btn) return;
    const say = text => { if (status) status.textContent = text; };

    if (!('geolocation' in navigator)) {
        say('Seu navegador não informa a localização. Digite a cidade.');
        return;
    }

    btn.disabled = true;
    say('Procurando sua cidade...');
    try {
        const position = await new Promise((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: false,
                timeout: 10000,
                maximumAge: 10 * 60 * 1000
            })
        );

        const { latitude, longitude } = position.coords;
        const url = 'https://api.bigdatacloud.net/data/reverse-geocode-client'
            + `?latitude=${latitude}&longitude=${longitude}&localityLanguage=pt`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!response.ok) throw new Error('geocode');

        const data = await response.json();
        const city = String(data.city || data.locality || '').trim();
        if (!city) throw new Error('geocode');
        const uf = String(data.principalSubdivisionCode || '').split('-')[1]
            || String(data.principalSubdivision || '').trim();

        const place = [city, uf].filter(Boolean).join(', ').slice(0, 60);
        const geoCountry = cleanCountry(data.countryCode);
        const countrySelect = document.getElementById('me-country-input');
        if (geoCountry && countrySelect && !countrySelect.disabled && geoCountry !== countrySelect.value) {
            countrySelect.value = geoCountry;
            updateCountryFlag();
            if (meCityPicker) meCityPicker.sync(true);
        }
        if (meCityPicker && meCityPicker.isActive()) {
            const found = await meCityPicker.setFromValue(place);
            if (!found) {
                say('Não achei sua cidade na lista. Escolha o estado e a cidade.');
                return;
            }
        } else {
            input.value = place;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        say('Cidade preenchida. Confira e salve o perfil.');
    } catch (error) {
        if (error && error.code === 1) say('Permissão negada. Libere a localização no navegador ou digite a cidade.');
        else if (error && error.code === 3) say('Demorou demais. Tente de novo ou digite a cidade.');
        else say('Não consegui descobrir sua cidade agora. Digite manualmente.');
    } finally {
        btn.disabled = false;
    }
}

// Inicia a aplicação
// Este arquivo é um módulo: as funções chamadas pelos botões do HTML (onclick="...")
// precisam ser publicadas no window.
Object.assign(window, {
    closeChatMenu, toggleChatMenu, addInterest, meJump, meStep, useBioText, toggleInterest, backToDiscover, changePage, closeChat, deleteMyAccount, goBack, goToMessages, openPhoto, openTopUp, sendChatPhoto,
    fillLocation, verifyMyLocation, updateCountryFlag, setStateFilter, setCityFilter, clearLocationFilter, handleLike, handlePhotoUpload, handleExtraPhotos, removeExtraPhoto, openGallery, interestKey, logoutUser, openChat, quickInterest, removeInterest,
    removeLike, removeMyPhoto, renderMyAvatar, saveProfileForm, selectAllGenders, sendMessage,
    showToast, toggleDiscoverGender, toggleSound, updateMePreview, updateBioCount, viewProfile,
    setNotificationFilter, blockPerson, unblockPerson, clearChat, profileKeyOf, resolveProfileKey, copyMyLink, updateUsernameHint, syncDrawer
});

const pendingDraft = readDraft();
renderMyProfile();
updateUsernameHint();
if (restoreDraft(pendingDraft)) showDraftRestoredNotice();
refreshAll();
startRealtime(); // a partir daqui tudo se atualiza sozinho
startPresence();
document.body.classList.remove('auth-pending');
setTimeout(maybeShowLocationPrompt, 3000);
startRouting();
