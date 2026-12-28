// Avisos: completa o card gerado pelo script.js (sem alterar o script.js)
(() => {
    const box = document.getElementById('notifications-content');
    if (!box) return;

    const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const SEND = svg('<path class="nt-soft" d="M20.5 3.5 3.2 10c-.8.3-.8 1.4 0 1.7L10 14l2.3 6.8c.3.8 1.4.8 1.7 0Z"/><path d="M10 14 20.5 3.5"/>');
    const USER = svg('<circle class="nt-soft" cx="10" cy="8" r="4.2"/><path d="M2.5 20.5c.6-4.2 3.6-6.3 7.5-6.3s6.9 2.1 7.5 6.3"/><path fill="currentColor" d="M18.5 11.2c-2.1-1.4-3.2-2.6-3.2-4a1.7 1.7 0 0 1 3.2-.8 1.7 1.7 0 0 1 3.2.8c0 1.4-1.1 2.6-3.2 4Z"/>');
    const HEART = svg('<path d="M12 21C5.5 16.9 2.5 13.2 2.5 9A5 5 0 0 1 12 6.8 5 5 0 0 1 21.5 9c0 4.2-3 7.9-9.5 12Z"/>');

    // coração com degradê e reflexo (id único por card)
    let heartId = 0;
    const bigHeart = () => {
        const id = `nt-hg-${++heartId}`;
        return svg(`<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9dba"/><stop offset=".55" stop-color="#ec3a75"/><stop offset="1" stop-color="#9c0f47"/></linearGradient></defs><path d="M12 21C5.5 16.9 2.5 13.2 2.5 9A5 5 0 0 1 12 6.8 5 5 0 0 1 21.5 9c0 4.2-3 7.9-9.5 12Z" fill="url(#${id})"/><path d="M5.3 9.2c0-1.7 1.2-2.9 2.8-3" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`);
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

            item.querySelector('.nt-kind')?.insertAdjacentHTML('afterbegin', HEART);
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
