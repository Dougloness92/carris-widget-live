# carris-widget-live — Design

Data: 2026-12-21 · Autor: Douglas (com Claude)

## Objetivo

Um widget de iPhone (app Claude, WidgetKit) que, onde quer que o Douglas esteja na Área Metropolitana de Lisboa, encontra a paragem da Carris Metropolitana mais próxima e mostra os próximos autocarros dessa paragem, com o tempo até chegarem. Este repositório serve ao widget um índice das paragens dividido em quadrados de ~1 km, atualizado todas as semanas.

## Porque existe o repositório

A rede tem cerca de 12 000 paragens. A lista completa não cabe no widget (limite de 64 KB de estado e de armazenamento, 512 KB por pedido, código curto). O widget descarrega só os quadrados à volta de onde está.

## Peças

1. **Índice (`data/`)** — `data/meta.json` e `data/tiles/<y>_<x>.json`. Cada quadrado lista as paragens que estão dentro dele.
2. **Construtor (`builder/`)** — Python 3.11, só biblioteca padrão. Lê `GET https://api.carrismetropolitana.pt/v2/stops` e escreve o índice.
3. **Atualização semanal (`.github/workflows/update-tiles.yml`)** — GitHub Actions corre os testes, reconstrói o índice e faz commit só se algo mudou.
4. **Widget (`widget/`)** — `widget.js` + `widget.json`, publicado como nova versão do artefacto "Transit Cacilhas" (slug `5eab817b-0071-41c2-b402-974f2ae50e78`), para o widget já colocado no ecrã continuar a funcionar.

## Grelha

- Quadrado = 0,01° de latitude × 0,0125° de longitude (≈ 1,11 km × 1,09 km a 38,7° N).
- `y = floor(lat / 0.01)`, `x = floor(lon / 0.0125)`, id = `"<y>_<x>"` (ex.: `3868_-732`).
- O widget lê o quadrado onde está e os 8 vizinhos (3 × 3). Se nenhuma paragem ficar a menos de 1 km, alarga para 5 × 5. O widget **nunca pede um quadrado que não existe**: na iPhone um único HTTP 4xx faz o host recusar o widget inteiro. Por isso `meta.json` lista os ids dos quadrados que existem e o widget só pede esses; fora da rede não pede nenhum.

## Formato

`data/tiles/<id>.json` (`v` é um hash de 12 caracteres do conteúdo das paragens, não uma data: só muda quando a rede muda, e se o hash for igual ao de `meta.json` o construtor não escreve nada):

```json
{"v": "3f9a1c0b7d2e", "id": "3868_-732", "stops": [["021007", "Cacilhas (Terminal)", 38.687606, -9.147014, ["3001", "3005"]]]}
```

Cada paragem: `[id, nome, lat, lon, linhas]`. Coordenadas com 6 casas decimais. Paragens ordenadas por id, linhas ordenadas, JSON sem espaços. Saída determinística: os mesmos dados dão os mesmos bytes (para o commit semanal só acontecer quando há mudança real).

`data/meta.json`: `{"v", "generated_at", "source", "grid": {"lat": 0.01, "lon": 0.0125}, "stops", "tiles", "ids"}` (`ids`: ids dos quadrados que existem, ordenados). O construtor recusa escrever com menos de 8 000 paragens, ou com menos de 90 % das da execução anterior.

Campos da API usados: `id`, `long_name`, `lat`, `lon`, `line_ids`, `operational_status`. `lat`/`lon` podem vir como texto: converter para número. Paragens com `operational_status` igual a `"inactive"` (sem distinguir maiúsculas) ficam de fora.

## Comportamento do widget

1. Lê a posição com `location.current({maxAge: 120, precise: true})`. Nunca por IP.
2. Se se moveu mais de 250 m desde a última procura, ou se a última procura tem mais de 24 h, lê `https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/meta.json`, descarrega os quadrados vizinhos que existem (`.../data/tiles/<id>.json`) e guarda no estado as 5 paragens mais próximas (só isso, não os quadrados).
3. Para a paragem escolhida, pede `GET /v2/arrivals/by_stop/<id>` e `GET /v2/alerts`.
4. Cada chegada: tempo = `estimated_arrival_unix` (tempo real) ou, se nulo, `scheduled_arrival_unix` (programado). Ficam de fora chegadas com `observed_arrival_unix` preenchido ou mais de 30 s no passado.
5. Frequência por linha: mediana dos intervalos entre as chegadas programadas restantes dessa linha, mostrada só com 3 ou mais chegadas.
6. Alertas: um alerta conta se algum `informed_entity` nomeia esta paragem ou uma linha/rota que passa nela.
7. Botões: **Atualizar**, **Paragem seguinte** (passa à 2.ª, 3.ª… das 5 mais próximas, e volta à 1.ª).
8. Cada linha de autocarro abre a página da paragem em `https://www.carrismetropolitana.pt/stops/<id>`.

## Cores (um só significado cada)

- Verde: chega em ≤ 3 min.
- Amarelo: 4 a 10 min.
- Cinzento: mais de 10 min.
- Vermelho: há alerta ativo para a linha ou paragem.
- Tempo real vs. programado: marca de forma, não só de cor.

## Distância e caminhada

- Distância à paragem só com `accuracy ≤ 150 m`.
- Tempo a pé (80 m/min, arredondado para cima) só com `accuracy ≤ 100 m`.
- Com precisão pior, ou com uma posição com mais de 10 min, a linha de meta diz "Localização aproximada" (no widget médio, "· aprox." junto ao nome da paragem; no pequeno não há espaço).
- A hora de chegada mostra-se como "às hh:mm"; o primeiro autocarro leva contagem decrescente viva.

## Estados

- Sem paragens nos quadrados vizinhos: "Sem paragens por perto".
- Paragem sem chegadas restantes hoje: "Sem autocarros previstos".
- Localização recusada: se houver dados antigos no estado, apagá-los e **voltar sem falhar** (uma falha não grava estado, e os dados velhos ficariam no ecrã); o ecrã diz "Sem localização". Sem dados antigos, deixar `load()` falhar (o host mostra o motivo).
- Estado do widget: `{here, near, anchor, pick, deps, notes, stopAt, locOff}` (`deps` = partidas, `notes` = alertas).
- Erro de rede: deixar `load()` falhar; o último estado fica.

## Privacidade

As coordenadas exatas nunca saem do iPhone. O GitHub só vê que quadrados de ~1 km foram pedidos. À Carris só vai o id da paragem.

## Fora do widget

Planeador de viagens, pesquisa, favoritos editáveis e definições pedem texto ou ecrãs de configuração, que os widgets não têm. Ficam na página web Life OS — Transit.

## Limites a respeitar

- Widget: 100 pedidos por execução, 5 000 por dia, 10 s por pedido, 20 s por execução, 512 KB por resposta, estado ≤ 64 KB, código ≤ ~300 linhas, `settings: []`.
- Hosts do widget: `raw.githubusercontent.com`, `api.carrismetropolitana.pt`, `www.carrismetropolitana.pt`.
- Português de Portugal, fuso Europe/Lisbon.
- Nunca mostrar dados inventados como reais.

## Revisão de 2026-12-21: atualização e filtro

- `refreshMinutes: 5` (o mínimo). É um pedido: o iOS decide, na prática 15 a 60 min. O widget vive bem entre leituras: guarda até 6 partidas por linha e destino e tem imagens prontas para 2 h.
- Nova procura de paragens ao fim de 60 m (ou da precisão, até 250 m) em vez de 250 m; a lista é reordenada a cada leitura. Uma paragem escolhida à mão (`pin`) mantém-se até essa distância.
- Sem autocarros na próxima hora na paragem mais próxima, mostra a mais próxima que os tenha.
- Alertas em falha não bloqueiam as partidas. Estimativas iguais da mesma linha e destino contam como um só autocarro.
- Com 5 ou mais linhas, uma fila por linha e destino. Botão de funil: percorre as linhas e volta a todas (`only`).
- Dados com mais de 15 min mostram a idade e deixam de ter o sinal de tempo real.
- Limite de distância: só paragens a 800 m ou menos (mais o erro da posição, se passar de 150 m). Substitui o alargamento a 5 × 5 sem limite, que na Penha de França mostrava o Marquês de Pombal, a 1,8 km. A Carris (Lisboa) é outro operador e não está no índice.

## Carris (Lisboa)

- `data/lisboa/meta.json`: `ids`, `services`, `days` = `[[zero hora do dia em unix, [serviços]]]`. `stops/<id>.json`: `r` = `[[linha, destino]]`, `s` = `{serviço: [[índice em r, primeiro minuto, passos...]]}`. Os minutos passam de 1440 nas viagens depois da meia-noite.
- Ids com prefixo `L`. O destino é o nome da última paragem da viagem; a última paragem não conta como partida.
- Os dados têm de existir em `main` antes de o widget ser atualizado: um 404 faz o iPhone recusar o widget inteiro.
- Se um dos índices falhar, o outro aparece e a procura repete-se na leitura seguinte.
