/**
 * places.js - Estado e cidade escolhidos numa lista oficial (IBGE) quando o país é o Brasil
 *
 * Por que: com campo de texto livre, a pessoa pode escrever qualquer coisa ("Marte, RO").
 * Para o Brasil, a cidade vem da lista de municípios do IBGE e é gravada como "Cidade, UF"
 * (o mesmo formato que o app já usa nos filtros). Para os outros países continua texto livre.
 *
 * Se a lista do IBGE não carregar (sem internet, API fora do ar), o campo volta a ser texto
 * livre e a pessoa digita "Cidade, UF" — o cadastro nunca fica travado.
 */

export const BR_STATES = [
    ['AC', 'Acre'], ['AL', 'Alagoas'], ['AP', 'Amapá'], ['AM', 'Amazonas'], ['BA', 'Bahia'],
    ['CE', 'Ceará'], ['DF', 'Distrito Federal'], ['ES', 'Espírito Santo'], ['GO', 'Goiás'],
    ['MA', 'Maranhão'], ['MT', 'Mato Grosso'], ['MS', 'Mato Grosso do Sul'], ['MG', 'Minas Gerais'],
    ['PA', 'Pará'], ['PB', 'Paraíba'], ['PR', 'Paraná'], ['PE', 'Pernambuco'], ['PI', 'Piauí'],
    ['RJ', 'Rio de Janeiro'], ['RN', 'Rio Grande do Norte'], ['RS', 'Rio Grande do Sul'],
    ['RO', 'Rondônia'], ['RR', 'Roraima'], ['SC', 'Santa Catarina'], ['SP', 'São Paulo'],
    ['SE', 'Sergipe'], ['TO', 'Tocantins']
];

const UF_SET = new Set(BR_STATES.map(([code]) => code));
const IBGE_URL = 'https://servicodados.ibge.gov.br/api/v1/localidades/estados/';
const cityCache = new Map();

const escapeText = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export const normalizePlace = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// "Porto Velho, RO" -> { city: 'Porto Velho', uf: 'RO' } (ou null se não estiver nesse formato)
export function parsePlace(value) {
    const match = String(value || '').trim().match(/^(.{2,50}),\s*([A-Za-z]{2})$/);
    if (!match) return null;
    const uf = match[2].toUpperCase();
    return UF_SET.has(uf) ? { city: match[1].trim(), uf } : null;
}

export const isBrazilianPlace = value => parsePlace(value) !== null;

export function stateOptionsHtml() {
    return '<option value="">Estado</option>'
        + BR_STATES.map(([code, name]) => `<option value="${code}">${code} · ${escapeText(name)}</option>`).join('');
}

// Cidades de um estado (cache em memória e na sessão). Dá erro se a lista não carregar.
export async function loadCities(uf) {
    const code = String(uf || '').toUpperCase();
    if (!UF_SET.has(code)) return [];
    if (cityCache.has(code)) return cityCache.get(code);

    try {
        const saved = JSON.parse(sessionStorage.getItem('nx_cities_' + code) || 'null');
        if (Array.isArray(saved) && saved.length) {
            cityCache.set(code, saved);
            return saved;
        }
    } catch (error) { /* sem sessionStorage: segue */ }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(IBGE_URL + code + '/municipios?orderBy=nome', { signal: controller.signal });
        if (!response.ok) throw new Error('ibge');
        const data = await response.json();
        const list = Array.isArray(data) ? data.map(item => String(item && item.nome || '').trim()).filter(Boolean) : [];
        if (!list.length) throw new Error('ibge');
        cityCache.set(code, list);
        try { sessionStorage.setItem('nx_cities_' + code, JSON.stringify(list)); } catch (error) { /* ok */ }
        return list;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Liga os campos: país -> (estado + cidade em listas) ou (texto livre).
 *
 *  countrySelect  <select> do país
 *  cityInput      <input> de texto que guarda o valor final ("Cidade, UF"); é ele que o app valida e salva
 *  textBox        elemento que envolve o campo de texto (some quando as listas aparecem)
 *  pickerBox      elemento com as duas listas (aparece só no Brasil)
 *  stateSelect / citySelect  as duas listas
 *  onFallback     chamado se a lista do IBGE não carregar
 */
export function createCityPicker({ countrySelect, cityInput, textBox, pickerBox, stateSelect, citySelect, onFallback }) {
    let failed = false;

    stateSelect.innerHTML = stateOptionsHtml();
    citySelect.innerHTML = '<option value="">Cidade</option>';
    citySelect.disabled = true;

    const isBrazil = () => String(countrySelect.value || '').toUpperCase() === 'BR';
    const isActive = () => isBrazil() && !failed;

    const fireInput = () => cityInput.dispatchEvent(new Event('input', { bubbles: true }));

    function commit() {
        const next = stateSelect.value && citySelect.value ? citySelect.value + ', ' + stateSelect.value : '';
        if (cityInput.value !== next) {
            cityInput.value = next;
            fireInput();
        }
    }

    function resetLists() {
        stateSelect.value = '';
        citySelect.innerHTML = '<option value="">Cidade</option>';
        citySelect.disabled = true;
    }

    // mostra as listas (Brasil) ou o texto livre (outros países)
    function sync(clear) {
        const active = isActive();
        pickerBox.hidden = !active;
        textBox.hidden = active;
        cityInput.placeholder = isBrazil() ? 'Ex.: Porto Velho, RO' : 'Ex.: Lisboa';
        if (clear) {
            const had = cityInput.value !== '';
            resetLists();
            cityInput.value = '';
            if (had) fireInput();
        }
    }

    async function fillCities(uf, wanted) {
        citySelect.disabled = true;
        citySelect.innerHTML = '<option value="">Carregando...</option>';
        try {
            const list = await loadCities(uf);
            if (stateSelect.value !== uf) return;   // a pessoa já trocou de estado
            citySelect.innerHTML = '<option value="">Cidade</option>'
                + list.map(name => `<option value="${escapeText(name)}">${escapeText(name)}</option>`).join('');
            const key = normalizePlace(wanted);
            const found = key ? list.find(name => normalizePlace(name) === key) : '';
            if (found) citySelect.value = found;
            citySelect.disabled = false;
            commit();
        } catch (error) {
            failed = true;
            resetLists();
            sync(false);
            if (typeof onFallback === 'function') onFallback();
        }
    }

    stateSelect.addEventListener('change', () => {
        citySelect.innerHTML = '<option value="">Cidade</option>';
        commit();
        if (stateSelect.value) fillCities(stateSelect.value, '');
        else citySelect.disabled = true;
    });

    citySelect.addEventListener('change', commit);
    countrySelect.addEventListener('change', () => sync(true));

    // Preenche as listas a partir de "Cidade, UF" (perfil antigo, rascunho ou localização do GPS)
    async function setFromValue(value) {
        const place = parsePlace(value);
        if (!place || !isActive()) return false;
        stateSelect.value = place.uf;
        await fillCities(place.uf, place.city);
        return Boolean(citySelect.value);
    }

    sync(false);
    return { sync, setFromValue, isActive, isBrazil };
}
