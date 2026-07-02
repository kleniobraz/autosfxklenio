/**
 * main.js
 * Auto SFX Panel - lado painel (CEP / JavaScript)
 * Responsavel por: UI, persistencia das configuracoes, preview de audio
 * e comunicacao com o hostscript.jsx via evalScript.
 */

(function () {
    'use strict';

    var cs = new CSInterface();

    // ---- Estado ------------------------------------------------------------
    var state = {
        libPath: '',
        categories: [],
        lastRun: [] // registros da ultima execucao, usados pelo Desfazer
    };

    var STORAGE_KEY = 'autosfx.settings';
    var LASTRUN_KEY = 'autosfx.lastrun';

    // Biblioteca padrao na primeira execucao (Google Drive PC do Klenio).
    // Depois disso o painel sempre usa o que estiver salvo no localStorage.
    var DEFAULT_LIB_PATH = 'G:\\Shared drives\\SB - 01 - Marketing\\4. Grupo SB\\! Audiovisual\\! Utilit\u00e1rios\\Presets Klenio Braz\\SFX';

    // ---- Helpers de UI -----------------------------------------------------
    var $ = function (id) { return document.getElementById(id); };

    function log(message, cls) {
        var el = $('log');
        var line = document.createElement('div');
        if (cls) { line.className = cls; }
        line.textContent = message;
        el.appendChild(line);
        el.scrollTop = el.scrollHeight;
    }

    function clearLog() { $('log').innerHTML = ''; }

    function setBusy(busy) {
        $('btnRun').disabled = busy;
        $('btnPickFolder').disabled = busy;
        $('btnPreview').disabled = busy;
    }

    // Serializa string com seguranca pra dentro do evalScript
    function q(str) {
        return '"' + String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    }

    function evalJSX(script, callback) {
        cs.evalScript(script, function (result) {
            var parsed = null;
            try { parsed = JSON.parse(result); } catch (e) { /* resultado nao-JSON */ }
            callback(parsed, result);
        });
    }

    // ---- Persistencia ------------------------------------------------------
    function saveSettings() {
        var settings = {
            libPath: state.libPath,
            mapCut: $('mapCut').value,
            mapWhoosh: $('mapWhoosh').value,
            mapRiser: $('mapRiser').value,
            offsetFrames: $('offsetFrames').value,
            gainDb: $('gainDb').value,
            minGapFrames: $('minGapFrames').value,
            onlyInOut: $('onlyInOut').checked
        };
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (e) {}
    }

    function loadSettings() {
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) { return null; }
            return JSON.parse(raw);
        } catch (e) { return null; }
    }

    function saveLastRun() {
        try { localStorage.setItem(LASTRUN_KEY, JSON.stringify(state.lastRun)); } catch (e) {}
    }

    function loadLastRun() {
        try {
            var raw = localStorage.getItem(LASTRUN_KEY);
            state.lastRun = raw ? JSON.parse(raw) : [];
        } catch (e) { state.lastRun = []; }
        $('btnUndo').disabled = state.lastRun.length === 0;
    }

    // ---- Biblioteca --------------------------------------------------------
    function populateCategorySelects(saved) {
        var selects = [$('mapCut'), $('mapWhoosh'), $('mapRiser')];
        var defaults = {
            mapCut: 'impact',
            mapWhoosh: 'whoosh',
            mapRiser: 'riser'
        };

        selects.forEach(function (sel) {
            sel.innerHTML = '';
            state.categories.forEach(function (cat) {
                var opt = document.createElement('option');
                opt.value = cat.name;
                opt.textContent = cat.name + ' (' + cat.count + ')';
                sel.appendChild(opt);
            });
        });

        // Restaura valores salvos ou aplica defaults por nome de pasta
        Object.keys(defaults).forEach(function (id) {
            var sel = $(id);
            var wanted = (saved && saved[id]) ? saved[id] : defaults[id];
            for (var i = 0; i < sel.options.length; i++) {
                if (sel.options[i].value.toLowerCase() === String(wanted).toLowerCase()) {
                    sel.selectedIndex = i;
                    break;
                }
            }
        });
    }

    function scanLibrary(path, saved) {
        evalJSX('ASFX_scanLibrary(' + q(path) + ')', function (res) {
            if (!res || !res.ok) {
                $('libStatus').textContent = (res && res.error) || 'Falha ao escanear a pasta.';
                return;
            }
            state.categories = res.categories;
            if (state.categories.length === 0) {
                $('libStatus').textContent = 'Nenhuma subpasta com audio encontrada. Organize por categoria (ex: /impact, /whoosh).';
                return;
            }
            $('libStatus').textContent = state.categories.length + ' categorias carregadas.';
            populateCategorySelects(saved);
            saveSettings();
        });
    }

    function pickFolder() {
        evalJSX('ASFX_pickFolder()', function (_parsed, raw) {
            var path = raw ? String(raw).replace(/^"|"$/g, '') : '';
            if (!path || path === 'undefined' || path === 'null') { return; }
            state.libPath = path;
            $('libPath').value = path;
            scanLibrary(path, null);
            buildIndex(true); // reindexa a aba Buscar com a nova pasta
        });
    }

    // ---- Trilhas de video --------------------------------------------------
    function refreshTracks(savedIndex) {
        evalJSX('ASFX_listTracks()', function (res) {
            var sel = $('videoTrack');
            sel.innerHTML = '';
            if (!res || !res.ok) {
                var opt = document.createElement('option');
                opt.textContent = 'Sem sequencia ativa';
                opt.value = '0';
                sel.appendChild(opt);
                return;
            }
            res.tracks.forEach(function (t) {
                var opt = document.createElement('option');
                opt.value = String(t.index);
                opt.textContent = t.label + ' (' + t.clips + ' clipes)';
                sel.appendChild(opt);
            });
            if (savedIndex !== undefined && sel.options[savedIndex]) {
                sel.selectedIndex = savedIndex;
            }
        });
    }

    // ---- Preview -----------------------------------------------------------
    function previewSample() {
        if (!state.libPath) { log('Selecione a biblioteca primeiro.', 'warn'); return; }
        var category = $('mapCut').value;
        if (!category) { log('Nenhuma categoria mapeada pra corte seco.', 'warn'); return; }

        evalJSX('ASFX_randomFile(' + q(state.libPath) + ',' + q(category) + ')', function (_p, raw) {
            var path = raw ? String(raw).replace(/^"|"$/g, '') : '';
            if (!path) { log('Categoria vazia.', 'warn'); return; }
            var player = $('previewPlayer');
            player.src = 'file:///' + path.replace(/\\/g, '/');
            player.play().catch(function () {
                log('Nao consegui tocar o arquivo no painel: ' + path, 'err');
            });
            log('Tocando amostra: ' + path.split(/[\\\/]/).pop(), 'ok');
        });
    }

    // ---- Executar ----------------------------------------------------------
    function run() {
        if (!state.libPath) { log('Selecione a biblioteca de SFX primeiro.', 'err'); return; }

        clearLog();
        setBusy(true);
        log('Executando...');

        var params = {
            libPath: state.libPath,
            defaultCategory: $('mapCut').value,
            markerMap: {
                whoosh: $('mapWhoosh').value,
                riser: $('mapRiser').value
            },
            categories: state.categories.map(function (c) { return c.name; }),
            offsetFrames: parseInt($('offsetFrames').value, 10) || 0,
            gainDb: parseFloat($('gainDb').value) || 0,
            videoTrackIndex: parseInt($('videoTrack').value, 10) || 0,
            minGapFrames: parseInt($('minGapFrames').value, 10) || 0,
            onlyInOut: $('onlyInOut').checked
        };

        var script = 'ASFX_execute(' + q(JSON.stringify(params)) + ')';
        evalJSX(script, function (res, raw) {
            setBusy(false);
            if (!res) {
                log('Erro inesperado no host: ' + raw, 'err');
                return;
            }
            if (!res.ok) {
                log(res.error || 'Falha na execucao.', 'err');
                return;
            }

            state.lastRun = res.inserted || [];
            saveLastRun();
            $('btnUndo').disabled = state.lastRun.length === 0;

            log(res.insertedCount + ' SFX inseridos na trilha ' + res.audioTrack + '.', 'ok');
            if (res.skippedByGap) {
                log(res.skippedByGap + ' cortes pulados pelo intervalo minimo.');
            }
            if (res.skippedOutside) {
                log(res.skippedOutside + ' eventos fora do In/Out ignorados.');
            }

            // Detalhe por insercao: timecode, categoria e arquivo
            var DETAIL_CAP = 60;
            state.lastRun.slice(0, DETAIL_CAP).forEach(function (it) {
                var src = it.source === 'marker' ? 'marker' : 'corte';
                log((it.timecode || it.start.toFixed(2) + 's') + '  [' + it.category + '/' + src + ']  ' + it.file);
            });
            if (state.lastRun.length > DETAIL_CAP) {
                log('... e mais ' + (state.lastRun.length - DETAIL_CAP) + ' insercoes.');
            }

            (res.warnings || []).forEach(function (w) { log('Aviso: ' + w, 'warn'); });
            saveSettings();
        });
    }

    // ---- Desfazer ----------------------------------------------------------
    function undo() {
        if (state.lastRun.length === 0) { return; }
        setBusy(true);
        var script = 'ASFX_undo(' + q(JSON.stringify(state.lastRun)) + ')';
        evalJSX(script, function (res, raw) {
            setBusy(false);
            if (!res || !res.ok) {
                log((res && res.error) || ('Falha no desfazer: ' + raw), 'err');
                return;
            }
            log(res.removed + ' clipes removidos.', 'ok');
            (res.errors || []).forEach(function (e) { log('Aviso: ' + e, 'warn'); });
            state.lastRun = [];
            saveLastRun();
            $('btnUndo').disabled = true;
        });
    }

    // ---- Aba Buscar ----------------------------------------------------------
    var searchState = {
        index: [],        // [{name, path, folder, category}]
        activeCategory: '',
        nowPlaying: null  // path do arquivo tocando
    };

    var INDEX_CACHE_KEY = 'autosfx.index';

    function buildIndex(forceRescan) {
        var status = $('indexStatus');

        // Cache: biblioteca de SFX muda pouco; reindex manual pelo botao
        if (!forceRescan) {
            try {
                var cached = localStorage.getItem(INDEX_CACHE_KEY);
                if (cached) {
                    var parsed = JSON.parse(cached);
                    if (parsed.libPath === state.libPath && parsed.items && parsed.items.length) {
                        searchState.index = parsed.items;
                        status.textContent = parsed.items.length + ' SFX no indice (cache). Clique em \u21bb pra reindexar.';
                        renderChips();
                        renderResults();
                        return;
                    }
                }
            } catch (e) { /* cache invalido, segue pro scan */ }
        }

        if (!state.libPath) {
            status.textContent = 'Defina a biblioteca na aba Auto primeiro.';
            return;
        }

        status.textContent = 'Indexando ' + state.libPath + ' ...';
        $('results').innerHTML = '<div class="hint">Indexando biblioteca...</div>';

        evalJSX('ASFX_indexLibrary(' + q(state.libPath) + ')', function (res) {
            if (!res || !res.ok) {
                status.textContent = (res && res.error) || 'Falha ao indexar.';
                $('results').innerHTML = '';
                return;
            }

            // Classifica cada item por nome + pasta (classifier.js)
            searchState.index = res.items.map(function (item) {
                item.category = SFXClassifier.classify(item.name, item.folder);
                return item;
            });

            try {
                localStorage.setItem(INDEX_CACHE_KEY, JSON.stringify({
                    libPath: state.libPath,
                    items: searchState.index
                }));
            } catch (e) { /* localStorage cheio: segue sem cache */ }

            var msg = searchState.index.length + ' SFX indexados.';
            if (res.truncated) { msg += ' (limite de 8000 atingido)'; }
            status.textContent = msg;

            renderChips();
            renderResults();
        });
    }

    function categoryCounts() {
        var counts = {};
        searchState.index.forEach(function (item) {
            counts[item.category] = (counts[item.category] || 0) + 1;
        });
        return counts;
    }

    function renderChips() {
        var container = $('chips');
        container.innerHTML = '';
        var counts = categoryCounts();

        var all = document.createElement('button');
        all.className = 'chip' + (searchState.activeCategory === '' ? ' active' : '');
        all.textContent = 'todos (' + searchState.index.length + ')';
        all.addEventListener('click', function () {
            searchState.activeCategory = '';
            renderChips();
            renderResults();
        });
        container.appendChild(all);

        SFXClassifier.categories().forEach(function (cat) {
            if (!counts[cat]) { return; } // so mostra categoria com arquivo
            var chip = document.createElement('button');
            chip.className = 'chip' + (searchState.activeCategory === cat ? ' active' : '');
            chip.textContent = cat + ' (' + counts[cat] + ')';
            chip.addEventListener('click', function () {
                searchState.activeCategory = (searchState.activeCategory === cat) ? '' : cat;
                renderChips();
                renderResults();
            });
            container.appendChild(chip);
        });
    }

    function filterIndex() {
        var query = SFXClassifier.normalize($('searchInput').value).replace(/^\s+|\s+$/g, '');
        var terms = query ? query.split(/\s+/) : [];
        var cat = searchState.activeCategory;

        return searchState.index.filter(function (item) {
            if (cat && item.category !== cat) { return false; }
            if (terms.length === 0) { return true; }
            var haystack = SFXClassifier.normalize(item.name + ' ' + item.folder);
            // Todos os termos precisam aparecer (busca AND)
            for (var i = 0; i < terms.length; i++) {
                if (haystack.indexOf(terms[i]) < 0) { return false; }
            }
            return true;
        });
    }

    var RESULTS_CAP = 200;

    function renderResults() {
        var container = $('results');
        container.innerHTML = '';
        var matches = filterIndex();

        if (matches.length === 0) {
            container.innerHTML = '<div class="hint">Nenhum SFX encontrado.</div>';
            return;
        }

        var shown = matches.slice(0, RESULTS_CAP);
        shown.forEach(function (item) {
            var row = document.createElement('div');
            row.className = 'result-row';

            var btnPlay = document.createElement('button');
            btnPlay.className = 'btn-icon';
            btnPlay.innerHTML = '&#9654;';
            btnPlay.title = 'Ouvir';
            btnPlay.addEventListener('click', function () { togglePlay(item, btnPlay); });

            var info = document.createElement('div');
            info.className = 'result-info';

            var name = document.createElement('div');
            name.className = 'result-name';
            name.textContent = item.name;
            name.title = item.path;

            var meta = document.createElement('div');
            meta.className = 'result-meta';
            meta.textContent = (item.folder || 'raiz');

            var badge = document.createElement('span');
            badge.className = 'badge';
            badge.textContent = item.category;

            info.appendChild(name);
            info.appendChild(meta);

            var btnInsert = document.createElement('button');
            btnInsert.className = 'btn-icon insert';
            btnInsert.innerHTML = '&#43;';
            btnInsert.title = 'Inserir no playhead';
            btnInsert.addEventListener('click', function () { insertAtPlayhead(item, btnInsert); });

            row.appendChild(btnPlay);
            row.appendChild(info);
            row.appendChild(badge);
            row.appendChild(btnInsert);
            container.appendChild(row);
        });

        if (matches.length > RESULTS_CAP) {
            var more = document.createElement('div');
            more.className = 'hint';
            more.textContent = 'Mostrando ' + RESULTS_CAP + ' de ' + matches.length + '. Refine a busca.';
            container.appendChild(more);
        }
    }

    function togglePlay(item, btn) {
        var player = $('previewPlayer');
        var src = 'file:///' + item.path.replace(/\\/g, '/');

        // Clicou no que ja esta tocando: pausa
        if (searchState.nowPlaying === item.path && !player.paused) {
            player.pause();
            searchState.nowPlaying = null;
            btn.innerHTML = '&#9654;';
            return;
        }

        // Reseta todos os botoes de play
        document.querySelectorAll('.btn-icon:not(.insert)').forEach(function (b) {
            b.innerHTML = '&#9654;';
        });

        player.src = src;
        player.play().then(function () {
            searchState.nowPlaying = item.path;
            btn.innerHTML = '&#10074;&#10074;';
        }).catch(function () {
            btn.innerHTML = '&#9654;';
            // Arquivo provavelmente so na nuvem (Google Drive streaming)
            $('indexStatus').textContent = 'Nao consegui tocar. Arquivo offline? Marque a pasta como "Disponivel off-line" no Drive.';
        });

        player.onended = function () {
            searchState.nowPlaying = null;
            btn.innerHTML = '&#9654;';
        };
    }

    function insertAtPlayhead(item, btn) {
        btn.disabled = true;
        var gain = parseFloat($('gainDb').value) || 0;
        var script = 'ASFX_insertAtPlayhead(' + q(item.path) + ',' + gain + ')';
        evalJSX(script, function (res) {
            btn.disabled = false;
            var status = $('indexStatus');
            if (!res || !res.ok) {
                status.textContent = (res && res.error) || 'Falha ao inserir.';
                return;
            }
            status.textContent = item.name + ' inserido na ' + res.track + ' em ' + res.time.toFixed(2) + 's.';
        });
    }

    // Debounce da busca pra nao re-renderizar a cada tecla
    var searchTimer = null;
    function onSearchInput() {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(renderResults, 150);
    }

    // ---- Abas ------------------------------------------------------------
    function setupTabs() {
        document.querySelectorAll('.tab').forEach(function (tab) {
            tab.addEventListener('click', function () {
                document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
                document.querySelectorAll('.tab-content').forEach(function (c) { c.classList.remove('active'); });
                tab.classList.add('active');
                $('tab-' + tab.dataset.tab).classList.add('active');
            });
        });
    }

    // ---- Inicializacao -----------------------------------------------------
    function init() {
        var saved = loadSettings();
        if (saved) {
            if (saved.offsetFrames !== undefined) { $('offsetFrames').value = saved.offsetFrames; }
            if (saved.gainDb !== undefined) { $('gainDb').value = saved.gainDb; }
            if (saved.minGapFrames !== undefined) { $('minGapFrames').value = saved.minGapFrames; }
            if (saved.onlyInOut !== undefined) { $('onlyInOut').checked = !!saved.onlyInOut; }
            if (saved.libPath) {
                state.libPath = saved.libPath;
                $('libPath').value = saved.libPath;
                scanLibrary(saved.libPath, saved);
            }
        } else {
            // Primeira execucao: tenta a biblioteca padrao do Google Drive
            state.libPath = DEFAULT_LIB_PATH;
            $('libPath').value = DEFAULT_LIB_PATH;
            scanLibrary(DEFAULT_LIB_PATH, null);
        }

        loadLastRun();
        refreshTracks();
        setupTabs();

        $('btnPickFolder').addEventListener('click', pickFolder);
        $('btnPreview').addEventListener('click', previewSample);
        $('btnRun').addEventListener('click', run);
        $('btnUndo').addEventListener('click', undo);
        $('searchInput').addEventListener('input', onSearchInput);
        $('btnReindex').addEventListener('click', function () { buildIndex(true); });

        // Indexa a biblioteca pra aba Buscar (usa cache se existir)
        buildIndex(false);

        ['mapCut', 'mapWhoosh', 'mapRiser', 'offsetFrames', 'gainDb', 'minGapFrames', 'onlyInOut'].forEach(function (id) {
            $(id).addEventListener('change', saveSettings);
        });

        // Atualiza a lista de trilhas quando o painel ganha foco
        // (usuario pode ter trocado de sequencia)
        window.addEventListener('focus', function () { refreshTracks(); });
    }

    document.addEventListener('DOMContentLoaded', init);
})();
