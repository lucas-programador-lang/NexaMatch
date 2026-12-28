// Avisos: completa o card gerado pelo script.js (sem alterar o script.js)
(() => {
    const box = document.getElementById('notifications-content');
    if (!box) return;

    const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const SEND = `<span class="pfi-c pfi-send"><svg class="pfi-nt" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21.500 2.500L3 10c-.7.3-.7 1.200 0 1.5l6.500 2.500z" fill="#f4689a"/><path d="M21.500 2.500L9.500 14l3.200 6.800c.3.700 1.200.6 1.4-.1z" fill="#b3154f"/><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="#e8447a" transform="translate(2 15) scale(.34)"/></g></svg></span>`;
    const USER = `<span class="pfi-c pfi-user"><svg class="pfi-nt" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="4" fill="#8f0f42"/><circle cx="8.200" cy="10" r="2.600" fill="#fff"/><path d="M4.300 17c.3-2.600 1.800-3.800 3.900-3.800s3.6 1.200 3.9 3.800z" fill="#fff"/><path d="M12 21C12 21 3 14.8 3 8.8 3 5.8 5.3 3.5 8.2 3.5c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1C18.7 3.5 21 5.8 21 8.8 21 14.8 12 21 12 21z" fill="#ff8ab3" transform="translate(12.500 6.200) scale(.32)"/><path d="M14 15h5M14 17.500h3" stroke="#fff" stroke-width="1.300"/></g></svg></span>`;
    const HEART = svg('<path d="M12 21C5.5 16.9 2.5 13.2 2.5 9A5 5 0 0 1 12 6.8 5 5 0 0 1 21.5 9c0 4.2-3 7.9-9.5 12Z"/>');

    // coração com degradê e reflexo (id único por card)
    let heartId = 0;
    const bigHeart = () => {
        const id = `nt-hg-${++heartId}`;
        return svg(`<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9dba"/><stop offset=".55" stop-color="#ec3a75"/><stop offset="1" stop-color="#9c0f47"/></linearGradient></defs><path d="M12 21C5.5 16.9 2.5 13.2 2.5 9A5 5 0 0 1 12 6.8 5 5 0 0 1 21.5 9c0 4.2-3 7.9-9.5 12Z" fill="url(#${id})"/><path d="M5.3 9.2c0-1.7 1.2-2.9 2.8-3" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`);
    };

    // joia rosa do selo "Novo match" (id único por card)
    let gemId = 0;
    const gem = () => `<svg class="nt-gem" viewBox="0 0 48 48" aria-hidden="true"><defs><clipPath id="nt-gem-${gemId}"><path d="M24 43C11 35 5 27 5 18a10 10 0 0 1 19-4.500A10 10 0 0 1 43 18c0 9-6 17-19 25Z"/></clipPath></defs><g clip-path="url(#nt-gem-${gemId})"><polygon points="0,0 48,0 48,48 0,48" fill="#e62e74"/><polygon points="5,18 9,9 16,15" fill="#ffd3e3"/><polygon points="9,9 19,8 16,15" fill="#ff9cc0"/><polygon points="19,8 24,13.5 16,15" fill="#ffbdd5"/><polygon points="24,13.5 29,8 32,15" fill="#ff85b0"/><polygon points="29,8 39,9 32,15" fill="#ffc9dc"/><polygon points="39,9 43,18 32,15" fill="#f45a93"/><polygon points="5,18 16,15 13,23" fill="#ff77a8"/><polygon points="16,15 24,13.5 32,15 35,23 24,27 13,23" fill="#ff9fc2"/><polygon points="16,15 24,13.5 24,27 13,23" fill="#ffc4da"/><polygon points="32,15 43,18 35,23" fill="#d81e66"/><polygon points="5,18 13,23 9,32" fill="#d41d65"/><polygon points="13,23 24,27 24,43" fill="#f04885"/><polygon points="24,27 35,23 24,43" fill="#c3145a"/><polygon points="35,23 43,18 39,32 24,43" fill="#96083f"/><polygon points="13,23 24,43 9,32" fill="#b80f53"/></g><path d="M24 43C11 35 5 27 5 18a10 10 0 0 1 19-4.500A10 10 0 0 1 43 18c0 9-6 17-19 25Z" fill="none" stroke="#fff" stroke-width="1.800"/><path d="M10 17c.5-3.500 3-5.500 6-5.500" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/><path d="M40 1l1.500 4.500L46 7l-4.500 1.500L40 13l-1.500-4.500L34 7l4.500-1.500Z" fill="#fff"/><path d="M5 33l.9 2.600 2.600.9-2.600.9L5 40l-.9-2.600-2.6-.9 2.6-.9Z" fill="#ffe3a8"/></svg>`;

    const CAKE = `<span class="pfi-c pfi-cake"><svg class="pfi-nt" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><rect x="3.500" y="11.500" width="17" height="9.500" rx="3" fill="#fff"/><path d="M3.500 15c1.4 1.600 2.8 1.600 4.2 0 1.400 1.600 2.900 1.600 4.300 0 1.400 1.600 2.900 1.600 4.3 0 1.400 1.600 2.8 1.6 4.2 0" stroke="#e8447a" stroke-width="1.600"/><path d="M12 11V8" stroke="#fff" stroke-width="2"/><path d="M12 2c2 2.300 1.800 4.200 0 4.2S10 4.300 12 2z" fill="#ffe08a"/></g></svg></span>`;
    const PIN = `<span class="pfi-c pfi-pin"><svg class="pfi-nt" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="none" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="20.500" rx="8" ry="2.600" stroke="#fff" stroke-width="1.400" opacity=".75"/><path d="M12 20.500C8.200 16.600 5 13 5 8.800a7 7 0 0114 0c0 4.200-3.200 7.800-7 11.700z" fill="#fff"/><circle cx="12" cy="8.800" r="3.600" fill="#d92c6a"/><circle cx="12" cy="8.800" r="1.400" fill="#fff"/></g></svg></span>`;

    // selos de idade e cidade: ícone em círculo e bandeira depois da cidade
    const chips = item => {
        item.querySelector('.nt-age')?.insertAdjacentHTML('afterbegin', CAKE);
        const place = item.querySelector('.nt-place');
        const text = place?.querySelector('.place-text');
        if (!text) return;
        const flag = text.previousElementSibling;
        const country = text.querySelector('.place-country');
        if (flag && country) {
            country.textContent = country.textContent.replace('·', '').trim();
            text.insertBefore(flag, country);
        }
        place.insertAdjacentHTML('afterbegin', PIN);
    };

    function decorate() {
        box.querySelectorAll('.nt-item').forEach(item => {
            if (item.querySelector('.nt-name')) return; // já está pronto

            const match = item.classList.contains('is-match');
            const avatar = item.querySelector('.nt-avatar');
            const title = item.querySelector('.nt-title');
            const person = title && title.querySelector('strong');
            if (!avatar || !person) return;

            // nome dentro da polaroid
            const name = document.createElement('span');
            name.className = 'nt-name';
            name.textContent = person.textContent;
            avatar.appendChild(name);

            // título e frase
            title.replaceChildren(...(match ? ['É um match com ', person, '!'] : [person, ' curtiu você!']));
            const sub = document.createElement('p');
            sub.className = 'nt-sub';
            sub.textContent = match ? 'O carinho foi mútuo. Que tal dar o primeiro oi e começar uma história?' : 'Curta de volta para dar match.';
            title.after(sub);

            // "Hoje, há 10 min"
            const time = item.querySelector('.nt-time');
            const day = item.closest('.nt-group')?.querySelector('.nt-day');
            if (time && day) time.textContent = `${day.textContent}, ${time.textContent}`;

            chips(item);

            if (match) gemId++;
            item.querySelector('.nt-kind')?.insertAdjacentHTML('afterbegin', match ? gem() : HEART);
            const badge = item.querySelector('.nt-type');
            if (badge) badge.innerHTML = bigHeart();

            // botões: ação principal primeiro, com ícones
            const primary = item.querySelector('.nt-primary');
            const ghost = item.querySelector('.nt-ghost');
            if (primary && ghost) {
                primary.innerHTML = match ? `${SEND}Enviar mensagem` : `${HEART}Curtir de volta`;
                ghost.innerHTML = `${USER}Ver perfil`;
                ghost.before(primary);
            }
        });
    }

    new MutationObserver(decorate).observe(box, { childList: true });
    decorate();
})();
