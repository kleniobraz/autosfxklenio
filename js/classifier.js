/**
 * classifier.js
 * Classifica cada SFX numa categoria a partir do NOME do arquivo e da PASTA.
 *
 * HONESTIDADE TECNICA: o painel nao "escuta" o audio. Analise de conteudo
 * sonoro exigiria um modelo de ML rodando fora do CEP. A classificacao aqui
 * e por palavras-chave no nome do arquivo e no caminho da pasta, que na
 * pratica resolve 90% das bibliotecas comerciais (os packs ja vem nomeados:
 * "Whoosh_Fast_01.wav", "Cinematic Impact Hit.wav" etc).
 * Arquivo sem palavra-chave reconhecida cai em "outros".
 */

var SFXClassifier = (function () {
    'use strict';

    // Ordem importa: categorias mais especificas primeiro.
    // Tokens em minusculo, sem acento. PT + EN.
    var RULES = [
        { category: 'riser',      tokens: ['riser', 'rise', 'uplifter', 'uplift', 'buildup', 'build up', 'build-up', 'subida', 'tension rise'] },
        { category: 'whoosh',     tokens: ['whoosh', 'woosh', 'swoosh', 'swish', 'swipe', 'air move', 'flyby', 'fly by', 'passada'] },
        { category: 'impact',     tokens: ['impact', 'hit', 'punch', 'slam', 'boom', 'thud', 'smash', 'braam', 'stomp', 'soco', 'impacto', 'batida', 'pancada'] },
        { category: 'glitch',     tokens: ['glitch', 'stutter', 'distortion', 'distort', 'static', 'noise fx', 'datamosh', 'vhs', 'interference', 'falha'] },
        { category: 'transicao',  tokens: ['transition', 'transicao', 'sweep', 'sweeper', 'morph', 'passage', 'passagem', 'wipe'] },
        { category: 'sub/drop',   tokens: ['sub drop', 'subdrop', 'bass drop', 'drop', '808', 'sub bass', 'low end', 'grave'] },
        { category: 'reverse',    tokens: ['reverse', 'reversed', 'rever', 'backwards', 'invertido', 'reverso'] },
        { category: 'ui/click',   tokens: ['click', 'clique', 'pop', 'tick', 'beep', 'blip', 'notification', 'notificacao', 'ui ', 'button', 'botao', 'tap'] },
        { category: 'ambiente',   tokens: ['ambience', 'ambient', 'ambiente', 'atmosphere', 'atmo', 'room tone', 'background', 'fundo', 'drone', 'pad'] },
        { category: 'foley',      tokens: ['foley', 'footstep', 'passos', 'paper', 'papel', 'door', 'porta', 'cloth', 'tecido', 'keyboard', 'teclado', 'water', 'agua'] },
        { category: 'cinematic',  tokens: ['cinematic', 'trailer', 'epic', 'orchestral', 'cinematografico', 'epico'] },
        { category: 'stinger',    tokens: ['stinger', 'logo', 'ident', 'vinheta', 'intro', 'outro'] }
    ];

    var OTHER = 'outros';

    function normalize(str) {
        var s = String(str).toLowerCase();
        // Remove acentos (NFD nem sempre disponivel no CEF antigo, fallback manual)
        try {
            s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        } catch (e) {
            s = s.replace(/[\u00e1\u00e0\u00e2\u00e3]/g, 'a')
                 .replace(/[\u00e9\u00ea]/g, 'e')
                 .replace(/[\u00ed]/g, 'i')
                 .replace(/[\u00f3\u00f4\u00f5]/g, 'o')
                 .replace(/[\u00fa]/g, 'u')
                 .replace(/[\u00e7]/g, 'c');
        }
        // Separadores viram espaco pra facilitar o match
        return s.replace(/[_\-\.\(\)\[\]]/g, ' ');
    }

    /**
     * Classifica um arquivo.
     * @param {string} fileName  nome do arquivo (ex: "Whoosh_Fast_01.wav")
     * @param {string} folderRel caminho relativo da pasta dentro da biblioteca
     * @returns {string} categoria
     */
    function classify(fileName, folderRel) {
        // A pasta tem prioridade: se o Klenio ja organizou em /whoosh, confia na pasta.
        var haystacks = [normalize(folderRel || ''), normalize(fileName || '')];

        for (var h = 0; h < haystacks.length; h++) {
            var text = haystacks[h];
            if (!text) { continue; }
            for (var r = 0; r < RULES.length; r++) {
                var rule = RULES[r];
                for (var t = 0; t < rule.tokens.length; t++) {
                    if (text.indexOf(rule.tokens[t]) >= 0) {
                        return rule.category;
                    }
                }
            }
        }
        return OTHER;
    }

    function categories() {
        var list = RULES.map(function (r) { return r.category; });
        list.push(OTHER);
        return list;
    }

    return {
        classify: classify,
        categories: categories,
        normalize: normalize,
        OTHER: OTHER
    };
})();
