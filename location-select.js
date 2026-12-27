// Estado e Cidade com a mesma lista do País. Os <select> continuam guardando o valor.
(() => {
    const chevron = '<svg class="cf-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
    const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    // bandeira só no seletor de estado (imagens do pacote flags-brasil, via jsDelivr)
    const flag = (id, uf) => {
        if (id !== 'state-filter' || uf === 'all') return '';
        const img = document.createElement('img');
        img.className = 'uf-flag';
        img.src = `https://cdn.jsdelivr.net/npm/flags-brasil@0.3.0/flags/uf/${uf.toLowerCase()}.svg`;
        img.alt = '';
        return img;
    };

    ['state-filter', 'city-filter'].forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;
        const label = id === 'state-filter' ? 'estado' : 'cidade';

        const root = document.createElement('div');
        root.className = 'cf ls';
        root.innerHTML = `<button type="button" class="cf-btn" aria-haspopup="listbox" aria-expanded="false"><span class="cf-cur"><span class="cf-name"></span></span>${chevron}</button>
            <div class="cf-pop" hidden><input type="search" class="cf-search" placeholder="Buscar ${label}" aria-label="Buscar ${label}" autocomplete="off"><ul class="cf-list" role="listbox"></ul></div>`;
        select.after(root);
        select.hidden = true;

        const [btn, pop, search, list] = ['.cf-btn', '.cf-pop', '.cf-search', '.cf-list'].map(s => root.querySelector(s));

        const render = () => {
            const q = norm(search.value);
            list.replaceChildren(...[...select.options].filter(o => norm(o.text).includes(q)).map(o => {
                const li = document.createElement('li');
                const b = document.createElement('button');
                const on = o.value === select.value;
                b.type = 'button';
                b.className = 'cf-opt' + (on ? ' is-on' : '');
                b.setAttribute('role', 'option');
                b.setAttribute('aria-selected', on);
                b.dataset.value = o.value;
                b.textContent = o.text;
                b.prepend(flag(id, o.value));
                li.appendChild(b);
                return li;
            }));
        };
        const close = () => {
            pop.hidden = true;
            root.classList.remove('is-open');
            btn.setAttribute('aria-expanded', 'false');
        };
        const sync = () => {
            const text = select.selectedOptions[0]?.text || '';
            root.querySelector('.cf-name').textContent = text;
            root.querySelector('.cf-cur .uf-flag')?.remove();
            root.querySelector('.cf-cur').prepend(flag(id, select.value));
            btn.setAttribute('aria-label', `Filtrar por ${label}: ${text}`);
            btn.disabled = select.disabled;
            if (select.disabled) close();
            else if (!pop.hidden) render();
        };

        btn.addEventListener('click', () => {
            if (!pop.hidden) return close();
            search.value = '';
            search.hidden = select.options.length <= 8; // busca só em lista longa
            render();
            pop.hidden = false;
            root.classList.add('is-open');
            btn.setAttribute('aria-expanded', 'true');
            (search.hidden ? list.querySelector('.is-on') : search)?.focus({ preventScroll: true });
        });
        search.addEventListener('input', render);
        list.addEventListener('click', e => {
            const option = e.target.closest('[data-value]');
            if (!option) return;
            select.value = option.dataset.value;
            close();
            btn.focus();
            select.dispatchEvent(new Event('change'));
            sync();
        });
        document.addEventListener('click', e => { if (!e.composedPath().includes(root)) close(); });
        root.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); btn.focus(); } });

        new MutationObserver(sync).observe(select, { childList: true, attributes: true, attributeFilter: ['disabled'] });
        sync();
    });
})();
