// Mural (opção A): botão de filtros no celular, painel "Sobre" e botão "Limpar filtros".
addEventListener('DOMContentLoaded', () => {
    const page = document.getElementById('page-descobrir');
    const grid = document.getElementById('profiles-grid');
    if (!page || !grid) return;
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };

    const toggle = el('button', 'da-filter-btn');
    toggle.type = 'button';
    toggle.setAttribute('aria-label', 'Filtrar por país, estado e cidade');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';
    toggle.onclick = () => toggle.setAttribute('aria-expanded', String(page.classList.toggle('da-open')));
    page.querySelector('.page-head').appendChild(toggle);

    const side = el('aside', 'da-side');
    side.hidden = true;
    page.appendChild(side);

    let last = null;
    function fill() {
        const card = grid.hidden ? null : grid.querySelector('.card.is-current');
        const name = card?.querySelector('.dc-name')?.firstChild?.textContent.trim() || '';
        const bio = card?.querySelector('.dc-bio-src')?.content.textContent || card?.querySelector('.dc-bio')?.textContent || '';
        const tags = card ? [...card.querySelectorAll('.dc-chip')].map(c => c.textContent) : [];
        const place = card?.querySelector('.dc-place')?.textContent.trim() || '';
        const photo = card?.querySelector('.dc-photo img')?.getAttribute('src') || '';
        const key = card ? JSON.stringify([name, bio, tags, place, photo]) : '';
        if (key === last) return;
        last = key;
        side.hidden = !card;
        if (side.hidden) return;
        const list = el('div', 'da-tags');
        tags.forEach(t => list.appendChild(el('span', '', t)));
        const head = el('div', 'da-who');
        const avatar = el('span', 'da-avatar', name.charAt(0).toUpperCase());
        if (photo) {
            const img = el('img', '');
            img.src = photo;
            img.alt = '';
            avatar.replaceChildren(img);
        }
        const who = el('div', '');
        who.append(el('h2', '', 'Sobre ' + name));
        if (place) who.append(el('span', 'da-place', place));
        head.append(avatar, who);

        const talk = el('button', 'da-btn da-talk', 'Começar conversa');
        talk.type = 'button';
        talk.onclick = () => page.querySelector('.swipe-act.chat')?.click();
        const more = el('button', 'da-btn da-more', 'Ver perfil completo');
        more.type = 'button';
        more.onclick = () => card.querySelector('.btn-view')?.click();

        side.replaceChildren(head, el('p', bio ? 'da-bio' : 'da-bio vazia', bio || name + ' ainda não escreveu uma descrição. Que tal puxar assunto?'));
        if (tags.length) side.append(el('strong', '', 'Interesses'), list);
        side.append(talk, more);
    }

    function setup() {
        const end = page.querySelector('.swipe-end');
        if (!end || end.querySelector('.da-btn') || typeof window.clearLocationFilter !== 'function') return;
        const clear = el('button', 'da-btn', 'Limpar filtros');
        clear.type = 'button';
        clear.onclick = () => window.clearLocationFilter();
        clear.classList.add('da-clear-end');
        const city = el('button', 'da-btn da-city', 'Mudar cidade');
        city.type = 'button';
        city.onclick = () => {
            const filterBtn = page.querySelector('.da-filter-btn');
            if (matchMedia('(max-width: 1099px)').matches && !page.classList.contains('da-open')) filterBtn?.click();
            const select = document.getElementById('city-filter');
            const target = select && !select.disabled ? select : document.getElementById('state-filter');
            target?.scrollIntoView({ block: 'center' });
            (target?.nextElementSibling?.querySelector('.cf-btn') || target)?.focus();
        };
        const icon = paths => '<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg></i>';
        city.innerHTML = icon('<path d="M3 11v10l6-2 6 2 6-2V11M9 14v5M15 14v7"/><path fill="currentColor" d="M12 14s-5-4.500-5-8a5 5 0 0 1 10 0c0 3.500-5 8-5 8z"/><circle cx="12" cy="6" r="1.6" fill="#fff" stroke="none"/>') + 'Mudar cidade';
        clear.innerHTML = icon('<path d="M4 6h16M4 12h16M4 18h16"/><g fill="#fff"><circle cx="15" cy="6" r="2.4"/><circle cx="9" cy="12" r="2.4"/><circle cx="15" cy="18" r="2.4"/></g>') + '<span>Limpar filtros</span>';
        end.append(city, clear);
    }

    setup(); fill();
    new MutationObserver(() => { setup(); fill(); })
        .observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });

    // Computador: monta o bloco de filtros do desenho e escala a tela (desenho de 1440 x 900).
    const head = page.querySelector('.page-head');
    const filters = page.querySelector('.location-filters');
    const genders = document.getElementById('discover-filter');
    const header = document.querySelector('header');
    const left = el('div', 'da-left');
    const panel = el('div', 'da-panel');
    page.insertBefore(left, head);
    left.append(head, panel, genders);
    const wide = matchMedia('(min-width: 1100px)');
    function arrange() {
        if (wide.matches) {
            const clear = el('button', 'da-clear', 'Limpar filtros');
            clear.type = 'button';
            clear.onclick = () => window.clearLocationFilter?.();
            const top = el('div', 'da-top');
            top.append(el('p', 'da-label', 'Onde procurar'), clear);
            panel.append(top, filters, el('p', 'da-label', 'Quem você quer ver'), genders);
        } else {
            head.appendChild(filters);
            left.appendChild(genders);
            panel.replaceChildren();
        }
        scale();
    }
    function scale() {
        const on = wide.matches && page.style.display !== 'none';
        const k = on ? Math.min(innerWidth / 1440, innerHeight / 900) : '';
        page.style.zoom = k;
        if (header) header.style.zoom = k;
    }
    wide.addEventListener('change', arrange);
    addEventListener('resize', scale);
    new MutationObserver(scale).observe(page, { attributes: true, attributeFilter: ['style'] });
    arrange();
});
