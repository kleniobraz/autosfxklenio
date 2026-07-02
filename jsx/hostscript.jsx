/**
 * hostscript.jsx
 * Auto SFX Panel - lado host (ExtendScript / Premiere Pro)
 *
 * Funcoes expostas ao painel:
 *   ASFX_pickFolder()                  -> abre dialogo e retorna caminho da biblioteca
 *   ASFX_scanLibrary(path)             -> lista categorias (subpastas) e qtde de arquivos
 *   ASFX_listTracks()                  -> lista trilhas de video da sequencia ativa
 *   ASFX_randomFile(path, category)    -> caminho aleatorio de um arquivo (preview no painel)
 *   ASFX_execute(jsonParams)           -> insere os SFX e retorna relatorio
 *   ASFX_undo(jsonInserted)            -> remove tudo que a ultima execucao inseriu
 *
 * LIMITACOES CONHECIDAS DA API (documentadas, com workaround aplicado):
 * 1. O Premiere NAO expoe deteccao de "zoom in" ou "entrada de cena". A API so
 *    enxerga edit points (inicio/fim de clipes) e markers da sequencia.
 *    WORKAROUND: cortes secos usam a categoria padrao; pra qualquer outro
 *    evento voce coloca um marker na sequencia com o nome de uma categoria
 *    da biblioteca (ex: "whoosh", "impact", "glitch") ou um dos aliases
 *    mapeados no painel. O painel le os markers e insere o SFX correspondente.
 * 2. Criar trilha de audio nao existe na API oficial. Existe no QE DOM
 *    (API interna nao documentada, estavel ha anos).
 *    WORKAROUND: usamos QE com try/catch; se falhar, usamos a ultima trilha
 *    de audio vazia e avisamos no relatorio.
 * 3. Ganho do clipe nao tem setter oficial. O componente "Volume > Level"
 *    aceita setValue com a amplitude linear (10^(dB/20)).
 *    WORKAROUND: aplicamos via componente com try/catch; se a versao do
 *    Premiere mudar a estrutura, o clipe entra com 0dB e o relatorio avisa.
 * 4. Preview de audio nao toca no ExtendScript.
 *    WORKAROUND: o proprio painel (HTML5 <audio>) toca o arquivo local.
 */

// ---------------------------------------------------------------------------
// Utilitarios
// ---------------------------------------------------------------------------

var ASFX_AUDIO_EXTENSIONS = ['wav', 'mp3', 'aif', 'aiff', 'm4a', 'flac'];
var ASFX_BIN_NAME = 'AutoSFX';
var ASFX_TICKS_PER_SECOND = 254016000000; // constante interna do Premiere

function ASFX_isAudioFile(file) {
    var name = String(file.name).toLowerCase();
    var dot = name.lastIndexOf('.');
    if (dot < 0) { return false; }
    var ext = name.substring(dot + 1);
    for (var i = 0; i < ASFX_AUDIO_EXTENSIONS.length; i++) {
        if (ext === ASFX_AUDIO_EXTENSIONS[i]) { return true; }
    }
    return false;
}

// JSON nao existe nativamente em todas as versoes do ExtendScript.
// Serializador/parser minimos e seguros pro nosso payload (sem eval de dados externos).
function ASFX_escape(str) {
    return String(str)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t');
}

function ASFX_stringify(obj) {
    if (obj === null || obj === undefined) { return 'null'; }
    if (typeof obj === 'number' || typeof obj === 'boolean') { return String(obj); }
    if (typeof obj === 'string') { return '"' + ASFX_escape(obj) + '"'; }
    if (obj instanceof Array) {
        var parts = [];
        for (var i = 0; i < obj.length; i++) { parts.push(ASFX_stringify(obj[i])); }
        return '[' + parts.join(',') + ']';
    }
    var kv = [];
    for (var k in obj) {
        if (obj.hasOwnProperty(k)) {
            kv.push('"' + ASFX_escape(k) + '":' + ASFX_stringify(obj[k]));
        }
    }
    return '{' + kv.join(',') + '}';
}

function ASFX_parse(json) {
    // O payload vem exclusivamente do nosso proprio painel; eval aqui e aceitavel
    // dentro do sandbox do ExtendScript. Mesmo assim, validamos o formato basico.
    if (!json || (json.charAt(0) !== '{' && json.charAt(0) !== '[')) { return null; }
    try {
        return eval('(' + json + ')');
    } catch (e) {
        return null;
    }
}

function ASFX_dbToLinear(db) {
    // Conversao dB -> amplitude linear usada pelo parametro Level do Volume.
    // 0dB = 1.0 | -6dB ~= 0.501 | -12dB ~= 0.251
    return Math.pow(10, db / 20);
}

function ASFX_getSequence() {
    if (!app.project || !app.project.activeSequence) { return null; }
    return app.project.activeSequence;
}

function ASFX_frameDurationSeconds(seq) {
    // seq.timebase = ticks por frame
    return Number(seq.timebase) / ASFX_TICKS_PER_SECOND;
}

function ASFX_pad2(n) {
    return (n < 10 ? '0' : '') + n;
}

function ASFX_formatTimecode(seconds, seq) {
    var frameDur = ASFX_frameDurationSeconds(seq);
    var fps = Math.round(1 / frameDur);
    if (fps < 1) { fps = 1; }
    var totalFrames = Math.round(seconds / frameDur);
    var ff = totalFrames % fps;
    var totalSecs = Math.floor(totalFrames / fps);
    var ss = totalSecs % 60;
    var mm = Math.floor(totalSecs / 60) % 60;
    var hh = Math.floor(totalSecs / 3600);
    return ASFX_pad2(hh) + ':' + ASFX_pad2(mm) + ':' + ASFX_pad2(ss) + ':' + ASFX_pad2(ff);
}

// Fisher-Yates: embaralha uma copia do array (base do sorteio sem repeticao)
function ASFX_shuffle(arr) {
    var copy = arr.slice(0);
    for (var i = copy.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
    }
    return copy;
}

// ---------------------------------------------------------------------------
// Biblioteca de SFX
// ---------------------------------------------------------------------------

function ASFX_pickFolder() {
    var folder = Folder.selectDialog('Selecione a pasta raiz da biblioteca de SFX');
    return folder ? folder.fsName : '';
}

function ASFX_scanLibrary(path) {
    var root = new Folder(path);
    if (!root.exists) {
        return ASFX_stringify({ ok: false, error: 'Pasta nao encontrada: ' + path });
    }
    var categories = [];
    var children = root.getFiles();
    for (var i = 0; i < children.length; i++) {
        if (children[i] instanceof Folder) {
            var files = children[i].getFiles(ASFX_isAudioFile);
            if (files.length > 0) {
                categories.push({ name: children[i].name, count: files.length });
            }
        }
    }
    return ASFX_stringify({ ok: true, categories: categories });
}

function ASFX_filesOfCategory(libPath, category) {
    var folder = new Folder(libPath + '/' + category);
    if (!folder.exists) { return []; }
    return folder.getFiles(ASFX_isAudioFile);
}

function ASFX_randomFile(libPath, category) {
    var files = ASFX_filesOfCategory(libPath, category);
    if (files.length === 0) { return ''; }
    var idx = Math.floor(Math.random() * files.length);
    return files[idx].fsName;
}

// ---------------------------------------------------------------------------
// Sequencia: trilhas e pontos de corte
// ---------------------------------------------------------------------------

function ASFX_listTracks() {
    var seq = ASFX_getSequence();
    if (!seq) { return ASFX_stringify({ ok: false, error: 'Nenhuma sequencia ativa.' }); }
    var tracks = [];
    for (var i = 0; i < seq.videoTracks.numTracks; i++) {
        tracks.push({
            index: i,
            label: 'V' + (i + 1),
            clips: seq.videoTracks[i].clips.numItems
        });
    }
    return ASFX_stringify({ ok: true, sequence: seq.name, tracks: tracks });
}

/**
 * Coleta os eventos onde SFX serao inseridos.
 * - Cortes: inicio de cada clipe a partir do segundo clipe da trilha de video.
 * - Markers: markers da sequencia cujo nome bate com um alias mapeado
 *   (whoosh/riser) OU diretamente com o nome de uma categoria da biblioteca.
 * Retorna array de { time: segundos, category: string, source: 'cut'|'marker' }
 */
function ASFX_collectEvents(seq, videoTrackIndex, defaultCategory, markerMap, categories) {
    var events = [];
    var track = seq.videoTracks[videoTrackIndex];
    if (!track) { return events; }

    // 1) Cortes entre clipes
    for (var c = 1; c < track.clips.numItems; c++) {
        events.push({
            time: track.clips[c].start.seconds,
            category: defaultCategory,
            source: 'cut'
        });
    }

    // Lookup de categorias da biblioteca (minusculo -> nome real da pasta)
    var categoryLookup = {};
    if (categories) {
        for (var g = 0; g < categories.length; g++) {
            categoryLookup[String(categories[g]).toLowerCase()] = categories[g];
        }
    }

    // 2) Markers da sequencia: alias mapeado ou nome exato de categoria
    var marker = seq.markers.numMarkers > 0 ? seq.markers.getFirstMarker() : null;
    while (marker) {
        var mName = String(marker.name).toLowerCase();
        // replace simples de espacos nas pontas
        mName = mName.replace(/^\s+|\s+$/g, '');
        var mapped = (markerMap && markerMap[mName]) || categoryLookup[mName] || null;
        if (mapped) {
            events.push({
                time: marker.start.seconds,
                category: mapped,
                source: 'marker'
            });
        }
        try {
            marker = seq.markers.getNextMarker(marker);
        } catch (e) {
            marker = null;
        }
    }

    // Ordena por tempo
    events.sort(function (a, b) { return a.time - b.time; });

    // Remove duplicados muito proximos (marker em cima de corte): mantem o marker,
    // que e mais especifico que o corte generico.
    var deduped = [];
    var tolerance = ASFX_frameDurationSeconds(seq) / 2;
    for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        var clashIndex = -1;
        for (var j = 0; j < deduped.length; j++) {
            if (Math.abs(deduped[j].time - ev.time) < tolerance) { clashIndex = j; break; }
        }
        if (clashIndex === -1) {
            deduped.push(ev);
        } else if (ev.source === 'marker') {
            deduped[clashIndex] = ev; // marker vence o corte
        }
    }
    return deduped;
}

/**
 * Encontra trilha de audio alvo: ultima trilha totalmente vazia.
 * Se nao houver, tenta criar uma via QE DOM (workaround documentado).
 * Retorna { index, created, warning }
 */
function ASFX_resolveTargetAudioTrack(seq) {
    var result = { index: -1, created: false, warning: '' };

    for (var i = seq.audioTracks.numTracks - 1; i >= 0; i--) {
        if (seq.audioTracks[i].clips.numItems === 0) {
            result.index = i;
            return result;
        }
    }

    // Nenhuma trilha vazia: tenta criar via QE
    try {
        app.enableQE();
        var qeSeq = qe.project.getActiveSequence();
        // addTracks(numVideo, posVideo, numAudio, tipoAudio(1=stereo), posAudio, numSubAudio, tipoSubAudio)
        qeSeq.addTracks(0, 0, 1, 1, seq.audioTracks.numTracks, 0, 0);
        result.index = seq.audioTracks.numTracks - 1;
        result.created = true;
        return result;
    } catch (e) {
        result.warning = 'Nao foi possivel criar trilha de audio (QE indisponivel). ' +
            'Crie uma trilha de audio vazia manualmente e rode de novo.';
        return result;
    }
}

// ---------------------------------------------------------------------------
// Importacao pra dentro do projeto (bin AutoSFX, sem duplicar)
// ---------------------------------------------------------------------------

function ASFX_findOrCreateBin() {
    var root = app.project.rootItem;
    for (var i = 0; i < root.children.numItems; i++) {
        var child = root.children[i];
        if (child.type === ProjectItemType.BIN && child.name === ASFX_BIN_NAME) {
            return child;
        }
    }
    return root.createBin(ASFX_BIN_NAME);
}

function ASFX_findItemInBin(bin, fileName) {
    for (var i = 0; i < bin.children.numItems; i++) {
        if (bin.children[i].name === fileName) { return bin.children[i]; }
    }
    return null;
}

function ASFX_importIfNeeded(filePath, bin) {
    var f = new File(filePath);
    var fileName = f.name;
    var existing = ASFX_findItemInBin(bin, fileName);
    if (existing) { return existing; }

    var ok = app.project.importFiles([filePath], true, bin, false);
    if (!ok) { return null; }
    // Apos importar, o item novo esta no bin com o nome do arquivo
    return ASFX_findItemInBin(bin, fileName);
}

// ---------------------------------------------------------------------------
// Ganho do clipe (workaround via componente Volume > Level)
// ---------------------------------------------------------------------------

function ASFX_setClipGain(trackItem, gainDb) {
    try {
        var comps = trackItem.components;
        for (var i = 0; i < comps.numItems; i++) {
            var comp = comps[i];
            var dName = String(comp.displayName).toLowerCase();
            // Cobre PT-BR ("Volume") e EN ("Volume"); fallback: procura propriedade Level/Nivel
            if (dName.indexOf('volume') >= 0) {
                for (var p = 0; p < comp.properties.numItems; p++) {
                    var prop = comp.properties[p];
                    var pName = String(prop.displayName).toLowerCase();
                    if (pName.indexOf('level') >= 0 || pName.indexOf('n\u00edvel') >= 0 || pName.indexOf('nivel') >= 0) {
                        prop.setValue(ASFX_dbToLinear(gainDb), true);
                        return true;
                    }
                }
            }
        }
        return false;
    } catch (e) {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Execucao principal
// ---------------------------------------------------------------------------

function ASFX_execute(jsonParams) {
    var params = ASFX_parse(jsonParams);
    if (!params) { return ASFX_stringify({ ok: false, error: 'Parametros invalidos.' }); }

    var seq = ASFX_getSequence();
    if (!seq) { return ASFX_stringify({ ok: false, error: 'Abra uma sequencia antes de executar.' }); }

    var libPath = params.libPath;
    var defaultCategory = params.defaultCategory;
    var markerMap = params.markerMap || {};
    var categories = params.categories || [];
    var offsetFrames = Number(params.offsetFrames) || 0;
    var gainDb = Number(params.gainDb);
    if (isNaN(gainDb)) { gainDb = 0; }
    var videoTrackIndex = Number(params.videoTrackIndex) || 0;
    var minGapFrames = Number(params.minGapFrames) || 0;
    if (minGapFrames < 0) { minGapFrames = 0; }
    var onlyInOut = params.onlyInOut === true;

    if (!libPath || !defaultCategory) {
        return ASFX_stringify({ ok: false, error: 'Defina a biblioteca e a categoria padrao.' });
    }

    var warnings = [];
    var frameDur = ASFX_frameDurationSeconds(seq);

    var events = ASFX_collectEvents(seq, videoTrackIndex, defaultCategory, markerMap, categories);
    if (events.length === 0) {
        return ASFX_stringify({ ok: false, error: 'Nenhum corte ou marker encontrado na trilha V' + (videoTrackIndex + 1) + '.' });
    }

    // Filtro In/Out: mantem so eventos dentro do intervalo marcado na sequencia
    var skippedOutside = 0;
    if (onlyInOut) {
        var inPoint = -1, outPoint = -1;
        try {
            inPoint = Number(seq.getInPoint());
            outPoint = Number(seq.getOutPoint());
        } catch (e) { /* API indisponivel nesta versao */ }
        if (!isNaN(inPoint) && !isNaN(outPoint) && outPoint > inPoint) {
            var inRange = [];
            for (var f = 0; f < events.length; f++) {
                if (events[f].time >= inPoint && events[f].time <= outPoint) {
                    inRange.push(events[f]);
                } else {
                    skippedOutside++;
                }
            }
            events = inRange;
            if (events.length === 0) {
                return ASFX_stringify({ ok: false, error: 'Nenhum corte ou marker dentro do intervalo In/Out.' });
            }
        } else {
            warnings.push('In/Out nao definidos na sequencia. Executando na timeline inteira.');
        }
    }

    // Intervalo minimo entre SFX: pula cortes muito proximos do ultimo evento
    // mantido (evita metralhar SFX em sequencias de cortes rapidos).
    // Markers sao intencionais e sempre passam.
    var skippedByGap = 0;
    if (minGapFrames > 0) {
        var minGapSeconds = minGapFrames * frameDur;
        var spaced = [];
        var lastKeptTime = -1;
        for (var s = 0; s < events.length; s++) {
            var candidate = events[s];
            if (candidate.source === 'marker' || lastKeptTime < 0 || (candidate.time - lastKeptTime) >= minGapSeconds) {
                spaced.push(candidate);
                lastKeptTime = candidate.time;
            } else {
                skippedByGap++;
            }
        }
        events = spaced;
    }

    var target = ASFX_resolveTargetAudioTrack(seq);
    if (target.index < 0) {
        return ASFX_stringify({ ok: false, error: target.warning });
    }
    var audioTrack = seq.audioTracks[target.index];

    var bin = ASFX_findOrCreateBin();
    var offsetSeconds = offsetFrames * frameDur;

    var inserted = [];
    if (target.created) { warnings.push('Trilha A' + (target.index + 1) + ' criada via QE.'); }

    // Cache de arquivos por categoria + "shuffle bag": sorteia sem repetir
    // nenhum arquivo ate a categoria inteira ser usada, ai reembaralha.
    var filesCache = {};
    var bags = {};
    var lastUsed = {};

    function nextFromBag(cat) {
        var files = filesCache[cat];
        if (!bags[cat] || bags[cat].length === 0) {
            bags[cat] = ASFX_shuffle(files);
            // Evita que o primeiro da nova rodada repita o ultimo da anterior
            var top = bags[cat].length - 1;
            if (bags[cat].length > 1 && bags[cat][top].fsName === lastUsed[cat]) {
                var tmp = bags[cat][top];
                bags[cat][top] = bags[cat][0];
                bags[cat][0] = tmp;
            }
        }
        var pick = bags[cat].pop();
        lastUsed[cat] = pick.fsName;
        return pick;
    }

    for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        var cat = ev.category;

        if (!filesCache[cat]) {
            filesCache[cat] = ASFX_filesOfCategory(libPath, cat);
        }
        if (filesCache[cat].length === 0) {
            warnings.push('Categoria "' + cat + '" vazia ou inexistente. Evento em ' + ASFX_formatTimecode(ev.time, seq) + ' pulado.');
            continue;
        }

        var pick = nextFromBag(cat);

        var item = ASFX_importIfNeeded(pick.fsName, bin);
        if (!item) {
            warnings.push('Falha ao importar: ' + pick.fsName);
            continue;
        }

        var insertTime = ev.time + offsetSeconds;
        if (insertTime < 0) { insertTime = 0; }

        try {
            // overwriteClip nao desloca os outros clipes (a trilha alvo esta vazia)
            audioTrack.overwriteClip(item, insertTime);
        } catch (e) {
            warnings.push('Falha ao inserir em ' + ASFX_formatTimecode(insertTime, seq) + ': ' + e.toString());
            continue;
        }

        // O clipe recem inserido e o ultimo da trilha cujo start bate com insertTime
        var placed = null;
        for (var c = audioTrack.clips.numItems - 1; c >= 0; c--) {
            if (Math.abs(audioTrack.clips[c].start.seconds - insertTime) < 0.001) {
                placed = audioTrack.clips[c];
                break;
            }
        }

        var gainApplied = false;
        if (placed && gainDb !== 0) {
            gainApplied = ASFX_setClipGain(placed, gainDb);
            if (!gainApplied) {
                warnings.push('Ganho nao aplicado no clipe em ' + ASFX_formatTimecode(insertTime, seq) + ' (estrutura de componentes diferente nesta versao).');
            }
        }

        inserted.push({
            trackIndex: target.index,
            start: insertTime,
            timecode: ASFX_formatTimecode(insertTime, seq),
            file: String(pick.name),
            category: cat,
            source: ev.source
        });
    }

    return ASFX_stringify({
        ok: true,
        audioTrack: 'A' + (target.index + 1),
        insertedCount: inserted.length,
        inserted: inserted,
        skippedByGap: skippedByGap,
        skippedOutside: skippedOutside,
        warnings: warnings
    });
}

// ---------------------------------------------------------------------------
// Indexacao recursiva da biblioteca (aba Buscar)
// ---------------------------------------------------------------------------

/**
 * Varre a biblioteca inteira (subpastas incluidas) e retorna a lista de
 * arquivos de audio: nome, caminho completo e pasta relativa.
 * A classificacao por categoria acontece no painel (classifier.js),
 * que tem melhor suporte a string/unicode que o ExtendScript.
 */
function ASFX_indexLibrary(rootPath) {
    var root = new Folder(rootPath);
    if (!root.exists) {
        return ASFX_stringify({ ok: false, error: 'Pasta nao encontrada: ' + rootPath });
    }

    var items = [];
    var MAX_FILES = 8000; // protecao contra bibliotecas gigantes travarem o evalScript

    function walk(folder, rel) {
        if (items.length >= MAX_FILES) { return; }
        var children = folder.getFiles();
        for (var i = 0; i < children.length; i++) {
            var child = children[i];
            if (child instanceof Folder) {
                walk(child, rel ? rel + '/' + child.name : child.name);
            } else if (ASFX_isAudioFile(child)) {
                items.push({
                    name: String(child.displayName || child.name),
                    path: child.fsName,
                    folder: rel
                });
                if (items.length >= MAX_FILES) { return; }
            }
        }
    }

    walk(root, '');
    return ASFX_stringify({
        ok: true,
        count: items.length,
        truncated: items.length >= MAX_FILES,
        items: items
    });
}

// ---------------------------------------------------------------------------
// Inserir um SFX especifico no playhead (aba Buscar)
// ---------------------------------------------------------------------------

/**
 * Insere o arquivo na posicao atual do playhead (CTI), na primeira trilha
 * de audio livre naquele ponto, de baixo pra cima. Se todas estiverem
 * ocupadas no ponto, cria uma trilha via QE.
 */
function ASFX_insertAtPlayhead(filePath, gainDb) {
    var seq = ASFX_getSequence();
    if (!seq) { return ASFX_stringify({ ok: false, error: 'Abra uma sequencia primeiro.' }); }

    var f = new File(filePath);
    if (!f.exists) { return ASFX_stringify({ ok: false, error: 'Arquivo nao encontrado: ' + filePath }); }

    var playhead = seq.getPlayerPosition().seconds;

    // Procura trilha livre NO PONTO do playhead (nao precisa estar vazia inteira)
    var trackIndex = -1;
    for (var t = seq.audioTracks.numTracks - 1; t >= 0; t--) {
        var track = seq.audioTracks[t];
        var busy = false;
        for (var c = 0; c < track.clips.numItems; c++) {
            var clip = track.clips[c];
            // Margem de 3s pra frente: espaco suficiente pra maioria dos SFX
            if (clip.end.seconds > playhead && clip.start.seconds < playhead + 3) {
                busy = true;
                break;
            }
        }
        if (!busy) { trackIndex = t; break; }
    }

    var createdTrack = false;
    if (trackIndex === -1) {
        try {
            app.enableQE();
            qe.project.getActiveSequence().addTracks(0, 0, 1, 1, seq.audioTracks.numTracks, 0, 0);
            trackIndex = seq.audioTracks.numTracks - 1;
            createdTrack = true;
        } catch (e) {
            return ASFX_stringify({ ok: false, error: 'Sem trilha livre no playhead e QE indisponivel pra criar uma.' });
        }
    }

    var bin = ASFX_findOrCreateBin();
    var item = ASFX_importIfNeeded(filePath, bin);
    if (!item) { return ASFX_stringify({ ok: false, error: 'Falha ao importar o arquivo.' }); }

    var audioTrack = seq.audioTracks[trackIndex];
    try {
        audioTrack.overwriteClip(item, playhead);
    } catch (e) {
        return ASFX_stringify({ ok: false, error: 'Falha ao inserir: ' + e.toString() });
    }

    // Aplica ganho se solicitado
    var db = Number(gainDb);
    if (!isNaN(db) && db !== 0) {
        for (var k = audioTrack.clips.numItems - 1; k >= 0; k--) {
            if (Math.abs(audioTrack.clips[k].start.seconds - playhead) < 0.001) {
                ASFX_setClipGain(audioTrack.clips[k], db);
                break;
            }
        }
    }

    return ASFX_stringify({
        ok: true,
        track: 'A' + (trackIndex + 1),
        time: playhead,
        createdTrack: createdTrack
    });
}

// ---------------------------------------------------------------------------
// Undo da ultima execucao
// ---------------------------------------------------------------------------

function ASFX_undo(jsonInserted) {
    var data = ASFX_parse(jsonInserted);
    if (!data || !(data instanceof Array) || data.length === 0) {
        return ASFX_stringify({ ok: false, error: 'Nada pra desfazer.' });
    }

    var seq = ASFX_getSequence();
    if (!seq) { return ASFX_stringify({ ok: false, error: 'Nenhuma sequencia ativa.' }); }

    var removed = 0;
    var errors = [];

    // Remove de tras pra frente pra nao bagunçar indices
    for (var i = data.length - 1; i >= 0; i--) {
        var rec = data[i];
        var track = seq.audioTracks[rec.trackIndex];
        if (!track) { errors.push('Trilha A' + (rec.trackIndex + 1) + ' nao existe mais.'); continue; }

        // Casa pelo tempo; se o nome do arquivo foi registrado, exige que bata
        // tambem (evita apagar um clipe do usuario colocado no mesmo ponto).
        var candidate = null;
        for (var c = track.clips.numItems - 1; c >= 0; c--) {
            var clip = track.clips[c];
            if (Math.abs(clip.start.seconds - rec.start) < 0.002) {
                if (rec.file && String(clip.name) === String(rec.file)) {
                    candidate = clip;
                    break;
                }
                if (!candidate) { candidate = rec.file ? null : clip; }
            }
        }

        if (candidate) {
            try {
                // remove(ripple, alinharComVideo) - sem ripple pra nao mexer no resto
                candidate.remove(false, false);
                removed++;
            } catch (e) {
                errors.push('Falha ao remover clipe em ' + Number(rec.start).toFixed(2) + 's: ' + e.toString());
            }
        } else {
            errors.push('Clipe "' + (rec.file || '?') + '" em ' + Number(rec.start).toFixed(2) + 's nao encontrado (foi movido?).');
        }
    }

    return ASFX_stringify({ ok: true, removed: removed, errors: errors });
}
