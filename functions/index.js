/**
 * NexaMatch - confirmação de localização feita pelo SERVIDOR.
 *
 * Por que existe: se o próprio navegador escrever "cidade" e "país" no perfil, qualquer pessoa
 * consegue mentir (F12, extensão, VPN). Aqui o servidor recebe as coordenadas, descobre a
 * cidade e o país sozinho e é ELE quem grava no perfil. As regras do Firestore impedem que o
 * usuário escreva o selo `locationVerified` por conta própria.
 *
 * As coordenadas NÃO são guardadas: só "Cidade, UF" (ou cidade), país e o horário.
 *
 * Limites: 5 confirmações por pessoa por dia (evita abuso e respeita o limite do serviço de mapas).
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

initializeApp();
const db = getFirestore();

// >>> TROQUE pelo e-mail de contato do seu projeto: o serviço de mapas (OpenStreetMap/Nominatim)
// exige identificar quem faz as consultas. <<<
const CONTACT = 'administrativocavalonegro@gmail.com';

const REGION = 'southamerica-east1';   // São Paulo (perto dos usuários do Brasil)
const DAILY_LIMIT = 5;
const MAX_ACCURACY_METERS = 100000;     // aceita até ~100 km de imprecisão (computador sem GPS)

const BR_UF = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']);

// plano B caso o serviço de mapas não mande o código "BR-RO"
const BR_STATE_NAMES = {
  'acre': 'AC', 'alagoas': 'AL', 'amapa': 'AP', 'amazonas': 'AM', 'bahia': 'BA', 'ceara': 'CE',
  'distrito federal': 'DF', 'espirito santo': 'ES', 'goias': 'GO', 'maranhao': 'MA', 'mato grosso': 'MT',
  'mato grosso do sul': 'MS', 'minas gerais': 'MG', 'para': 'PA', 'paraiba': 'PB', 'parana': 'PR',
  'pernambuco': 'PE', 'piaui': 'PI', 'rio de janeiro': 'RJ', 'rio grande do norte': 'RN',
  'rio grande do sul': 'RS', 'rondonia': 'RO', 'roraima': 'RR', 'santa catarina': 'SC',
  'sao paulo': 'SP', 'sergipe': 'SE', 'tocantins': 'TO'
};

const plain = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

async function reverseGeocode(lat, lng) {
  const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=10'
    + '&accept-language=pt-BR&lat=' + encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lng);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'NexaMatch/1.0 (' + CONTACT + ')', 'Accept': 'application/json' }
    });
    if (!response.ok) throw new Error('geocode ' + response.status);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

exports.verifyLocation = onCall({ region: REGION, timeoutSeconds: 20, maxInstances: 10 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Entre na sua conta para confirmar a localização.');
  const uid = request.auth.uid;

  const lat = Number(request.data && request.data.latitude);
  const lng = Number(request.data && request.data.longitude);
  const accuracy = Number(request.data && request.data.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new HttpsError('invalid-argument', 'Localização inválida.');
  }
  if (Number.isFinite(accuracy) && accuracy > MAX_ACCURACY_METERS) {
    throw new HttpsError('failed-precondition', 'A localização veio imprecisa demais. Tente no celular, com o GPS ligado.');
  }

  const userRef = db.doc('users/' + uid);
  const accountRef = db.doc('accounts/' + uid);
  const userSnap = await userRef.get();
  if (!userSnap.exists) throw new HttpsError('failed-precondition', 'Complete seu perfil antes de confirmar a localização.');

  // limite diário por pessoa
  const today = new Date().toISOString().slice(0, 10);
  const accountSnap = await accountRef.get();
  const checks = (accountSnap.exists && accountSnap.data().locationChecks) || {};
  const used = checks.day === today ? Number(checks.count) || 0 : 0;
  if (used >= DAILY_LIMIT) throw new HttpsError('resource-exhausted', 'Você já confirmou a localização várias vezes hoje. Tente amanhã.');

  let place;
  try {
    place = await reverseGeocode(lat, lng);
  } catch (error) {
    console.error('reverseGeocode', error);
    throw new HttpsError('unavailable', 'Não consegui consultar o mapa agora. Tente de novo em instantes.');
  }

  const address = (place && place.address) || {};
  const country = String(address.country_code || '').toUpperCase();
  const city = String(address.city || address.town || address.village || address.municipality || address.county || '').trim();
  if (!/^[A-Z]{2}$/.test(country) || !city) {
    throw new HttpsError('failed-precondition', 'Não consegui identificar sua cidade por essa localização.');
  }

  let location = city.slice(0, 60);
  if (country === 'BR') {
    const iso = String(address['ISO3166-2-lvl4'] || '');
    let uf = iso.startsWith('BR-') ? iso.slice(3) : '';
    if (!BR_UF.has(uf)) uf = BR_STATE_NAMES[plain(address.state)] || '';
    if (!BR_UF.has(uf)) throw new HttpsError('failed-precondition', 'Não consegui identificar seu estado.');
    location = (city.slice(0, 50) + ', ' + uf);
  }

  // só o servidor escreve estes campos (as regras do Firestore bloqueiam o navegador)
  await userRef.update({
    location,
    country,
    locationVerified: true,
    locationVerifiedAt: FieldValue.serverTimestamp()
  });
  await accountRef.set({ locationChecks: { day: today, count: used + 1 } }, { merge: true });

  return { location, country, verified: true };
});
