/**
 * CSInterface.js (subset essencial)
 * Baseado na biblioteca oficial Adobe CEP (CSInterface v11).
 * Contem apenas o que este painel usa: evalScript, tema da UI e info do host.
 * Se quiser a versao completa: https://github.com/Adobe-CEP/CEP-Resources
 */

function CSInterface() {}

/**
 * Executa codigo ExtendScript no host (Premiere) e devolve o resultado via callback.
 * @param {string} script   Codigo JSX a executar
 * @param {function} callback Recebe a string retornada pelo JSX
 */
CSInterface.prototype.evalScript = function (script, callback) {
    if (callback === null || callback === undefined) {
        callback = function () {};
    }
    window.__adobe_cep__.evalScript(script, callback);
};

/**
 * Retorna informacoes do ambiente do host (inclui cor de fundo do app).
 */
CSInterface.prototype.getHostEnvironment = function () {
    return JSON.parse(window.__adobe_cep__.getHostEnvironment());
};

/**
 * Registra listener de eventos CEP (usado pra reagir a troca de tema do Premiere).
 */
CSInterface.prototype.addEventListener = function (type, listener, obj) {
    window.__adobe_cep__.addEventListener(type, listener, obj);
};

/**
 * Caminho da extensao no disco.
 */
CSInterface.prototype.getSystemPath = function (pathType) {
    var path = decodeURI(window.__adobe_cep__.getSystemPath(pathType));
    var OSVersion = this.getHostEnvironment().appVersion;
    if (path.indexOf('file://') === 0) {
        path = path.substring(7);
        // Windows: remove a barra inicial sobrando (ex: /C:/...)
        if (path.indexOf(':') === 2) {
            path = path.substring(1);
        }
    }
    return path;
};

CSInterface.SystemPath = {
    EXTENSION: 'extension',
    USER_DATA: 'userData'
};

// Evento disparado pelo CEP quando o usuario muda o tema do Premiere
CSInterface.THEME_COLOR_CHANGED_EVENT = 'com.adobe.csxs.events.ThemeColorChanged';
