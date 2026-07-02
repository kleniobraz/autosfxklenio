# Auto SFX Panel

Painel CEP para Adobe Premiere Pro que insere SFX automaticamente nos cortes da timeline.

## Por que CEP e nao UXP

O Premiere Pro ainda nao tem suporte completo a paineis UXP em producao (UXP no Premiere esta limitado a scripts, sem UI de painel madura). CEP + ExtendScript continua sendo a stack estavel e com acesso total a timeline (QE DOM incluso).

## Arquitetura

```
Painel (HTML/CSS/JS no runtime CEP)
   |  evalScript (string JSON)
   v
hostscript.jsx (ExtendScript dentro do Premiere)
   |- escaneia biblioteca de SFX (subpastas = categorias)
   |- coleta eventos: cortes na trilha de video + markers nomeados
   |- importa arquivos pro bin "AutoSFX" (sem duplicar)
   |- insere via overwriteClip em trilha de audio vazia (cria via QE se precisar)
   |- aplica ganho via componente Volume > Level
   |- devolve relatorio JSON (lista de insercoes pro Desfazer)
```

O painel guarda a lista da ultima execucao no localStorage. O Desfazer localiza cada clipe pelo par trilha + tempo e remove.

## Estrutura do projeto

```
AutoSFXPanel/
  CSXS/manifest.xml      manifest da extensao
  .debug                 debug remoto (localhost:8088)
  index.html             UI do painel
  css/style.css          dark mode
  js/CSInterface.js      ponte CEP (subset oficial Adobe)
  js/main.js             logica do painel
  jsx/hostscript.jsx     logica no Premiere (timeline, insercao, undo)
  install.bat            instalador Windows
```

## Instalacao (Windows)

1. Feche o Premiere.
2. De dois cliques em `install.bat`. Ele habilita o `PlayerDebugMode` no registro (CSXS.9 a 12) e copia o painel pra `%APPDATA%\Adobe\CEP\extensions\AutoSFXPanel`.
3. Abra o Premiere e va em **Janela > Extensoes > Painel SFX**.

Instalacao manual (se preferir):

1. `Win + R`, digite `regedit`.
2. Em `HKEY_CURRENT_USER\Software\Adobe\CSXS.12` (e tambem `CSXS.11`), crie um valor de cadeia (REG_SZ) chamado `PlayerDebugMode` com valor `1`.
3. Copie a pasta `AutoSFXPanel` inteira pra `%APPDATA%\Adobe\CEP\extensions\`.
4. Reabra o Premiere.

## Como usar

1. Organize sua biblioteca em subpastas por categoria: `/SFX/impact`, `/SFX/whoosh`, `/SFX/riser`...
2. No painel, clique em `...` e selecione a pasta raiz (`/SFX`).
3. Mapeie: corte seco -> impact, marker "whoosh" -> whoosh, marker "riser" -> riser.
   Alem dos aliases mapeados, qualquer marker com o nome exato de uma categoria
   da biblioteca (ex: "impact", "glitch") insere um SFX daquela categoria.
4. Escolha a trilha de video que sera escaneada, o offset em frames (negativo = SFX comeca antes do corte) e o ganho em dB.
5. Opcional: defina o **intervalo minimo entre SFX** em frames (cortes muito
   proximos do ultimo SFX sao pulados; markers sempre passam; 0 = desligado) e
   marque **Somente entre In e Out** pra limitar ao intervalo marcado na sequencia.
6. Clique em **Executar**. O painel usa a primeira trilha de audio vazia de cima pra baixo, ou cria uma nova.
   O relatorio lista cada insercao com timecode, categoria e arquivo.
7. **Desfazer ultima execucao** remove exatamente os clipes inseridos (confere
   posicao e nome do arquivo antes de remover).
8. **Ouvir amostra** toca um arquivo aleatorio da categoria de corte seco direto no painel.

O sorteio usa "shuffle bag": nenhum arquivo repete ate a categoria inteira ser
usada, ai o painel reembaralha.

## Limitacoes da API e workarounds aplicados

| Limitacao | Workaround no painel |
|---|---|
| API nao detecta zoom in / entrada de cena | Markers na sequencia com nome de categoria (ou alias whoosh/riser) disparam a categoria correspondente |
| Nao existe API oficial pra criar trilha de audio | QE DOM (`qe.project.getActiveSequence().addTracks`) com fallback pra trilha vazia existente |
| Ganho do clipe sem setter oficial | Escrita direta no componente Volume > Level (amplitude linear 10^(dB/20)), com try/catch e aviso no relatorio se falhar |
| ExtendScript nao toca audio | Preview via `<audio>` HTML5 no proprio painel |
| Undo nativo do Premiere nao agrupa as insercoes em 1 passo | O painel registra cada insercao e remove tudo no botao Desfazer |

## Debug

Com o painel aberto, acesse `http://localhost:8088` num navegador Chromium pra inspecionar o painel (console, DOM, network).
