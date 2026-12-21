# carris-widget-live Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um índice semanal das paragens da Carris Metropolitana em quadrados de ~1 km, e um widget de iPhone que o usa para mostrar os próximos autocarros da paragem mais próxima.

**Architecture:** Um construtor Python (só stdlib) lê `/v2/stops` e escreve `data/tiles/<y>_<x>.json`; um GitHub Action corre-o todas as semanas e faz commit só quando há mudança. O widget (JavaScriptCore da app Claude) calcula o seu quadrado, lê os 9 quadrados em raw.githubusercontent.com, guarda as 5 paragens mais próximas no estado e pede chegadas e alertas à API da Carris. A matemática da grelha é partilhada por um ficheiro de casos de teste usado por Python e por Node.

**Tech Stack:** Python 3.11 (stdlib, pytest), GitHub Actions, JavaScript ES2022 (widget da app Claude), Node 20 (`node:test`, `node:vm`), skill `iphone-widget-builder` (`check.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-21-carris-widget-live-design.md`

## Global Constraints

- Grelha: `TILE_LAT = 0.01`, `TILE_LON = 0.0125`, `y = floor(lat/0.01)`, `x = floor(lon/0.0125)`, id `"<y>_<x>"`.
- Paragem no quadrado: `[id, nome, lat, lon, linhas]`, lat/lon com 6 casas, ordenadas por id, linhas ordenadas, JSON compacto (`separators=(",", ":")`, `ensure_ascii=False`).
- Fonte: `https://api.carrismetropolitana.pt/v2/stops`; campos `id`, `long_name`, `lat`, `lon`, `line_ids`, `operational_status`; excluir `operational_status` `"inactive"` (sem distinguir maiúsculas).
- O construtor recusa escrever se a API devolver menos de 8 000 paragens.
- URL dos quadrados: `https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/tiles/<id>.json`.
- Widget: `layout: 2`, `settings: []`, `location: true`, hosts `raw.githubusercontent.com`, `api.carrismetropolitana.pt`, `www.carrismetropolitana.pt`; ≤ 300 linhas; textos em português de Portugal; fuso Europe/Lisbon.
- Cores: verde ≤ 3 min, amarelo 4–10 min, cinzento > 10 min, vermelho = alerta; tempo real distinguido por forma.
- Distância só com `accuracy ≤ 150`; caminhada (80 m/min, para cima) só com `accuracy ≤ 100`.
- Reprocurar paragens se movido > 250 m ou procura com > 24 h. Guardar 5 paragens mais próximas.
- Nunca enviar coordenadas para fora do iPhone; nunca dados de demonstração apresentados como reais.

## Review Focus

1. **"Localização exata" desligada (accuracy ≈ 1 000 m):** o widget escolhe à mesma a paragem mais próxima da posição estimada, esconde distância e caminhada e diz "Localização aproximada". → teste em Task 5 (`formatDistance`) e Task 7 (estado no check).
2. **Pessoa a 20 m da borda de um quadrado:** a paragem mais próxima está no vizinho e tem de ganhar. → teste `nearestStops picks stop in neighbour tile` em Task 5.
3. **Fora da rede (ex.: Porto), 9 respostas 404:** estado "Sem paragens por perto", não erro. → teste em Task 6 (`fetchTiles treats 404 as empty`) e réplica no check em Task 7.
4. **API devolve lista parcial ou vazia na tarefa semanal:** o construtor aborta e o índice antigo fica. → teste `test_build_refuses_small_payload` em Task 3.
5. **Fim do dia, todas as chegadas já passaram:** "Sem autocarros previstos", sem linhas fantasma. → teste `buildRows drops observed and past arrivals` em Task 6.

---

### Task 1: Matemática da grelha (Python) e casos partilhados

**Files:**
- Create: `builder/__init__.py` (vazio)
- Create: `builder/grid.py`
- Create: `tests/fixtures/grid_cases.json`
- Create: `tests/test_grid.py`
- Create: `pytest.ini` (`[pytest]\ntestpaths = tests`)

**Interfaces:**
- Produces: `TILE_LAT: float = 0.01`, `TILE_LON: float = 0.0125`, `tile_id(lat: float, lon: float) -> str`, `neighbours(tid: str) -> list[str]` (9 ids, ordem: y−1..y+1, dentro x−1..x+1).
- Produces: `tests/fixtures/grid_cases.json` = `[{"lat":..,"lon":..,"id":".."}]`, lido também pelo teste Node em Task 5.

- [ ] **Step 1: Escrever `grid_cases.json`** com estes casos exatos:

```json
[
  {"lat": 38.687606, "lon": -9.147014, "id": "3868_-732"},
  {"lat": 38.70, "lon": -9.14, "id": "3870_-732"},
  {"lat": 38.6999999, "lon": -9.1375, "id": "3869_-731"},
  {"lat": 38.736946, "lon": -9.142685, "id": "3873_-732"},
  {"lat": 38.52, "lon": -8.89, "id": "3852_-712"}
]
```

- [ ] **Step 2: Escrever o teste que falha**

```python
import json, pathlib
from builder.grid import tile_id, neighbours

CASES = json.loads((pathlib.Path(__file__).parent / "fixtures/grid_cases.json").read_text())

def test_tile_id_matches_shared_cases():
    for c in CASES:
        assert tile_id(c["lat"], c["lon"]) == c["id"], c

def test_neighbours_is_3x3_in_order():
    assert neighbours("3868_-732") == [
        "3867_-733", "3867_-732", "3867_-731",
        "3868_-733", "3868_-732", "3868_-731",
        "3869_-733", "3869_-732", "3869_-731",
    ]
```

- [ ] **Step 3: Correr** `python3 -m pytest tests/test_grid.py -v` → FAIL (`ModuleNotFoundError: builder.grid`).
- [ ] **Step 4: Implementar** `tile_id` com `math.floor` e `neighbours` a partir do id. Atenção ao caso de vírgula flutuante `38.70/0.01`: usar `math.floor(round(lat / TILE_LAT, 9))` para que `38.70` dê `3870` e `38.6999999` dê `3869`; o mesmo para lon.
- [ ] **Step 5: Correr** o teste → PASS.
- [ ] **Step 6: Commit** `git add builder tests pytest.ini && git commit -m "grid: tile ids and neighbours with shared cases"`

### Task 2: Normalizar paragens e montar quadrados

**Files:**
- Create: `builder/tiles.py`
- Create: `tests/fixtures/stops_sample.json`
- Create: `tests/test_tiles.py`

**Interfaces:**
- Consumes: `tile_id` (Task 1).
- Produces: `normalize(raw: list[dict]) -> list[list]` → `[id, nome, lat, lon, linhas]`, sem inativas, ordenado por id.
- Produces: `build_tiles(stops: list[list], version: str) -> dict[str, dict]` → `{tid: {"v": version, "id": tid, "stops": [...]}}`.
- Produces: `write_index(tiles: dict, out: pathlib.Path, version: str, generated_at: str, total_stops: int) -> None` — apaga `out/tiles/*.json` que já não existem, escreve os novos e `out/meta.json`.

- [ ] **Step 1: Escrever `stops_sample.json`** com 4 paragens no formato da API: `021007` Cacilhas (lat/lon numéricos, `line_ids` `["3005","3001"]`, status `"active"`); `020429` com `lat`/`lon` como texto `"38.687900"`; `099999` com status `"INACTIVE"`; `060001` em `38.52,-8.89` sem `line_ids`.
- [ ] **Step 2: Escrever os testes que falham**

```python
def test_normalize_coerces_and_filters():
    s = normalize(SAMPLE)
    assert [x[0] for x in s] == ["020429", "021007", "060001"]
    assert s[1] == ["021007", "Cacilhas (Terminal)", 38.687606, -9.147014, ["3001", "3005"]]
    assert isinstance(s[0][2], float) and s[2][4] == []

def test_build_tiles_groups_by_tile():
    t = build_tiles(normalize(SAMPLE), "2026-12-21")
    assert set(t) == {"3868_-732", "3852_-712"}
    assert [x[0] for x in t["3868_-732"]["stops"]] == ["020429", "021007"]

def test_write_index_is_deterministic_and_prunes(tmp_path):
    t = build_tiles(normalize(SAMPLE), "2026-12-21")
    (tmp_path / "tiles").mkdir(); (tmp_path / "tiles/9999_-1.json").write_text("{}")
    write_index(t, tmp_path, "2026-12-21", "2026-12-21T04:17:00Z", 3)
    first = (tmp_path / "tiles/3868_-732.json").read_bytes()
    write_index(t, tmp_path, "2026-12-21", "2026-12-21T04:17:00Z", 3)
    assert (tmp_path / "tiles/3868_-732.json").read_bytes() == first
    assert not (tmp_path / "tiles/9999_-1.json").exists()
    meta = json.loads((tmp_path / "meta.json").read_text())
    assert meta["grid"] == {"lat": 0.01, "lon": 0.0125} and meta["tiles"] == 2 and meta["stops"] == 3
```

- [ ] **Step 3: Correr** `python3 -m pytest tests/test_tiles.py -v` → FAIL.
- [ ] **Step 4: Implementar** as três funções em `builder/tiles.py`: `round(float(x), 6)`, nome de `long_name`, JSON com `separators=(",", ":")`, `ensure_ascii=False`, `sort_keys=True` no meta, ficheiros terminados em `\n`. `meta.source = "https://api.carrismetropolitana.pt/v2/stops"`.
- [ ] **Step 5: Correr** → PASS.
- [ ] **Step 6: Commit** `git commit -m "builder: normalize stops and write tile index"`

### Task 3: CLI do construtor com proteção contra respostas más

**Files:**
- Create: `builder/build.py`
- Create: `tests/test_build.py`

**Interfaces:**
- Consumes: `normalize`, `build_tiles`, `write_index` (Task 2).
- Produces: `fetch_stops(url: str = STOPS_URL, timeout: int = 60) -> list[dict]` (urllib, `User-Agent: carris-widget-live`), `MIN_STOPS = 8000`, `main(argv: list[str] | None = None) -> int`; uso `python3 -m builder.build --out data`. Sai com 1 e não escreve nada se `len(normalize(raw)) < MIN_STOPS` ou se a resposta não for uma lista.

- [ ] **Step 1: Testes que falham**

```python
def test_build_refuses_small_payload(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    assert build.main(["--out", str(tmp_path)]) == 1
    assert not (tmp_path / "meta.json").exists()

def test_build_refuses_non_list(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: {"error": "x"})
    assert build.main(["--out", str(tmp_path)]) == 1

def test_build_writes_when_enough(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "MIN_STOPS", 3)
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    assert build.main(["--out", str(tmp_path)]) == 0
    assert json.loads((tmp_path / "meta.json").read_text())["stops"] == 3
```

- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar** `main` com `argparse`; `version` = data UTC `YYYY-MM-DD`, `generated_at` ISO com `Z`; imprimir `stops=<n> tiles=<n>`.
- [ ] **Step 4: Correr** `python3 -m pytest -v` → todos PASS.
- [ ] **Step 5: Commit** `git commit -m "builder: CLI with minimum-stops guard"`

### Task 4: Atualização semanal no GitHub Actions

**Files:**
- Create: `.github/workflows/update-tiles.yml`

**Interfaces:**
- Consumes: `python3 -m builder.build --out data` (Task 3).

- [ ] **Step 1: Escrever o workflow**: `on: schedule: - cron: "17 4 * * 1"` (segunda 04:17 UTC) e `workflow_dispatch`; `permissions: contents: write`; `concurrency: update-tiles`; passos: checkout, `actions/setup-python@v5` 3.11, `pip install pytest`, `python -m pytest -q`, `python -m builder.build --out data`, depois `git add data` e commit `"data: update tiles <data>"` como `github-actions[bot]` **só se** `git diff --cached --quiet` falhar, e `git push`.
- [ ] **Step 2: Verificar a sintaxe** localmente: `python3 -c "import yaml,sys;yaml.safe_load(open('.github/workflows/update-tiles.yml'))"` → sem erro (`pip install pyyaml --break-system-packages` se faltar).
- [ ] **Step 3: Commit e push** `git commit -m "ci: weekly tile update"`; push só com acesso de escrita confirmado.
- [ ] **Step 4: Primeira execução real**: correr o workflow à mão (`gh workflow run update-tiles.yml` ou pelo GitHub). Esperado: job verde, commit `data: update tiles …` com `data/meta.json` a mostrar `stops` > 8 000 e `tiles` > 500. Se falhar no guarda dos 8 000, ler o log antes de baixar o limite: é aqui que se confirma o formato real de `/v2/stops` e os valores de `operational_status`.
- [ ] **Step 5: Confirmar o acesso público**: `curl -s -o /dev/null -w "%{http_code}" https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/tiles/3868_-732.json` → `200` (correr a partir de uma máquina com rede aberta; o sandbox pode não chegar).

### Task 5: Núcleo geográfico do widget

**Files:**
- Create: `widget/widget.js` (só as funções desta task, no topo do ficheiro)
- Create: `widget/test/load.mjs` (carrega `widget.js` num `vm.Context` com `VStack`, `Text`, etc. como funções vazias e devolve o contexto)
- Create: `widget/test/geo.test.mjs`

**Interfaces:**
- Produces (funções de topo em `widget.js`, visíveis no contexto `vm`):
  - `tileId(lat: number, lon: number): string` e `neighbours(id: string): string[]` — mesmo contrato que Task 1.
  - `haversineM(aLat, aLon, bLat, bLon): number` (raio 6 371 000 m).
  - `nearestStops(stops: Array<[id,name,lat,lon,lines]>, lat, lon, n = 5): Array<{id,name,lat,lon,lines,d}>` ordenado por `d`.
  - `formatDistance(d: number, accuracy: number): {dist: string|null, walk: string|null}` — `"350 m"` / `"1,2 km"`; `walk` `"5 min a pé"`; nulos conforme os limites de precisão.
  - `tone(mins: number, alert: boolean): "alert"|"soon"|"near"|"far"`.

- [ ] **Step 1: Testes que falham** (`node --test widget/test/*.test.mjs`):

```js
test("tileId matches shared Python cases", () => {
  for (const c of cases) assert.equal(w.tileId(c.lat, c.lon), c.id);
});
test("neighbours is 3x3 in order", () => {
  assert.deepEqual(w.neighbours("3868_-732")[0], "3867_-733");
  assert.equal(w.neighbours("3868_-732").length, 9);
});
test("nearestStops picks stop in neighbour tile", () => {
  // pessoa a ~20 m da borda norte de 3868_-732; paragem B está em 3869_-732 a ~30 m, A em 3868_-732 a ~400 m
  const r = w.nearestStops([["A","A",38.6862,-9.1450,[]],["B","B",38.69025,-9.1450,[]]], 38.68998, -9.1450, 2);
  assert.equal(r[0].id, "B"); assert.ok(r[0].d < 40);
});
test("formatDistance hides values when location is approximate", () => {
  assert.deepEqual(w.formatDistance(350, 1000), {dist: null, walk: null});
  assert.deepEqual(w.formatDistance(350, 120), {dist: "350 m", walk: null});
  assert.deepEqual(w.formatDistance(1234, 30), {dist: "1,2 km", walk: "16 min a pé"});
});
test("tone thresholds", () => {
  assert.equal(w.tone(3, false), "soon"); assert.equal(w.tone(4, false), "near");
  assert.equal(w.tone(10, false), "near"); assert.equal(w.tone(11, false), "far");
  assert.equal(w.tone(1, true), "alert");
});
```

`cases` lê `tests/fixtures/grid_cases.json` (Task 1).

- [ ] **Step 2: Correr** `node --test widget/test/*.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** as funções; `tileId` usa o mesmo arredondamento a 9 casas que Task 1; distâncias arredondadas a 10 m abaixo de 1 km, km com vírgula decimal.
- [ ] **Step 4: Correr** → PASS. Correr também `python3 -m pytest -q` (os casos partilhados não mudaram).
- [ ] **Step 5: Commit** `git commit -m "widget: geo core with shared grid cases"`

### Task 6: Dados do widget (localização, quadrados, chegadas, alertas)

**Files:**
- Modify: `widget/widget.js`
- Create: `widget/test/data.test.mjs`

**Interfaces:**
- Consumes: funções da Task 5.
- Produces:
  - `TILE_URL = "https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/tiles/"`, `API = "https://api.carrismetropolitana.pt/v2"`, `SITE = "https://www.carrismetropolitana.pt/stops/"`.
  - `async fetchTiles(ids: string[]): Promise<Array<stop>>` — pedidos em paralelo; 404 → `[]`; outro status não-OK → `throw`.
  - `buildRows(arrivals: object[], nowMs: number, alertLines: Set<string>): Array<{line, dest, t, rt, mins, tone, freq}>` — ordenado por `t`, máx. 8.
  - `alertsFor(alerts: object, stopId: string, lines: string[], nowMs: number): Array<{lines: string[], title: string}>` — aceita `stop_id`/`stopId`, `route_id`/`routeId`, `line_id`/`lineId` em `informed_entity`/`informedEntity`; título do `header_text.translation` com `language` `"pt"`, senão o primeiro; só alertas com `active_period` a cobrir `nowMs` (ou sem período). Máx. 4.
  - `widget.load(ctx)` — preenche `ctx.state`: `here {lat, lon, acc, at}`, `near [5 paragens]`, `anchor {lat, lon, at}`, `pick` (índice), `rows`, `alerts`, `stopAt` (ms).
- State keys novos (o widget antigo usava outros): `initialState = {here: null, near: [], anchor: null, pick: 0, rows: [], alerts: [], stopAt: 0}`.

- [ ] **Step 1: Testes que falham**

```js
test("fetchTiles treats 404 as empty", async () => {
  w.fetch = async (u) => u.endsWith("3868_-732.json")
    ? {ok: true, status: 200, json: async () => ({stops: [["021007","Cacilhas",38.68,-9.14,["3001"]]]})}
    : {ok: false, status: 404};
  assert.equal((await w.fetchTiles(w.neighbours("3868_-732"))).length, 1);
});
test("fetchTiles throws on 500", async () => {
  w.fetch = async () => ({ok: false, status: 500});
  await assert.rejects(w.fetchTiles(["3868_-732"]));
});
test("buildRows drops observed and past arrivals", () => {
  const now = 1_800_000_000_000, s = now / 1000;
  const rows = w.buildRows([
    {line_id: "3001", headsign: "Almada", scheduled_arrival_unix: s - 120, estimated_arrival_unix: null, observed_arrival_unix: null},
    {line_id: "3001", headsign: "Almada", scheduled_arrival_unix: s + 60, estimated_arrival_unix: s + 90, observed_arrival_unix: s + 80},
    {line_id: "3005", headsign: "Seixal", scheduled_arrival_unix: s + 300, estimated_arrival_unix: null, observed_arrival_unix: null},
  ], now, new Set());
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].line, rows[0].rt, rows[0].mins, rows[0].tone], ["3005", false, 5, "near"]);
});
test("buildRows uses estimate when present and computes frequency", () => {
  const now = 1_800_000_000_000, s = now / 1000;
  const a = (sch, est) => ({line_id: "3001", headsign: "Almada", scheduled_arrival_unix: s + sch, estimated_arrival_unix: est == null ? null : s + est, observed_arrival_unix: null});
  const rows = w.buildRows([a(120, 150), a(900, null), a(1680, null)], now, new Set(["3001"]));
  assert.equal(rows[0].rt, true); assert.equal(rows[0].mins, 3);
  assert.equal(rows[0].tone, "alert"); assert.equal(rows[0].freq, 13);
});
test("alertsFor matches stop or its lines, both casings", () => {
  const alerts = [{informed_entity: [{route_id: "3001_0"}], header_text: {translation: [{language: "pt", text: "Desvio"}]}},
                  {informedEntity: [{stopId: "021007"}], header_text: {translation: [{language: "en", text: "Works"}]}},
                  {informed_entity: [{stop_id: "999999"}], header_text: {translation: [{text: "Outro"}]}}];
  assert.deepEqual(w.alertsFor(alerts, "021007", ["3001"], 1_800_000_000_000).map(a => a.title), ["Desvio", "Works"]);
});
```

`mins` = `Math.max(0, Math.round((t - now) / 60000))`; `freq` = mediana dos intervalos (min, arredondada) entre chegadas **programadas** restantes da mesma linha, `null` com menos de 3. Uma rota casa com uma linha se `route_id` começa por `<line>_`. A resposta de `/alerts` pode ser uma lista ou `{entity: [...]}` com o alerta em `.alert`: normalizar as duas.

- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar** as funções e `load(ctx)`:
  1. `const p = await location.current({maxAge: 120, precise: true})` — em caso de erro com dados no estado, limpar `near/rows/alerts` e voltar a lançar.
  2. Se `!anchor`, ou `haversineM(anchor, p) > 250`, ou `now - anchor.at > 86_400_000`: `near = nearestStops(await fetchTiles(neighbours(tileId(p))), p.lat, p.lon, 5)`, `anchor = {lat, lon, at: now}`, `pick = 0`. Senão, recalcular só `d` das paragens guardadas.
  3. Se `near` vazio: `rows = []`, `alerts = []`, terminar.
  4. Pedir em paralelo `API + "/arrivals/by_stop/" + id` e `API + "/alerts"`; lançar em status não-OK; `alerts = alertsFor(json, id, lines, now)`; `rows = buildRows(arrivals, now, new Set(alerts.flatMap(a => a.lines)))`.
  5. `refreshMinutes: 10`.
- [ ] **Step 4: Correr** `node --test widget/test/*.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git commit -m "widget: location, tiles, arrivals and alerts"`

### Task 7: Desenho do widget e botões (via skill iphone-widget-builder)

**Files:**
- Modify: `widget/widget.js` (render, timeline, actions, lockScreen)
- Create: `widget/widget.json`
- Create: `widget/look.json`, `widget/replies.json`, `widget/review.json` (não publicados)

**Interfaces:**
- Consumes: `ctx.state` da Task 6, `tone`, `formatDistance`.
- Produces: `actions.refresh(ctx)` → `await widget.load(ctx)`; `actions.nextStop(ctx)` → `pick = (pick + 1) % near.length`, depois pede chegadas/alertas só dessa paragem (função `loadStop(ctx)` extraída do passo 4 de `load`).

- [ ] **Step 1: Seguir a skill `iphone-widget-builder` como "change"** do artefacto `5eab817b-0071-41c2-b402-974f2ae50e78` (ler os ficheiros vivos, manter `layout: 2`, manter o estilo "Instrument numeral" e as cores do design system: fundo `#101419`, poço `#1B2229`, tinta `#F4F6F5`, cinza `#A1ABA9`, sinais verde `#A3D9A5`, amarelo `#E8DF79`, vermelho `#EF6461`). Nome novo: `"Transit Perto"`. `widget.json`: `location: true`, hosts dos Global Constraints, `settings: []`, `updates` com poll de 10 min.
- [ ] **Step 2: Conteúdo por família** (cada linha de autocarro é `Link(SITE + id)`):
  - small: nome da paragem (1 linha), número grande do próximo autocarro como timer, linha + destino; botão Paragem seguinte em ícone com `label`.
  - medium: Header com nome da paragem + distância; 3 linhas (linha, destino, minutos com marca tempo real/programado); botões Atualizar (canto) e Paragem seguinte.
  - large: herói do próximo autocarro, depois `List` das restantes com frequência ("a cada 13 min"), nota de alerta em vermelho, botão Paragem seguinte.
  - extraLarge: como large, mais um bloco "Outras paragens" com as restantes 4 das 5 mais próximas e distâncias.
  - lockScreen: inline "3001 · 4 min", retangular com 2 linhas.
- [ ] **Step 3: `replies.json`** com chaves `https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/tiles/3868_-732.json` (paragens de Cacilhas da rede), o resto dos quadrados por `*` como 404 (texto `"404: Not Found"`), chegadas de `021007` e alertas com 1 desvio na linha 3535 — formas iguais às dos testes da Task 6.
- [ ] **Step 4: Estados a ver nos sheets do check**: dados normais; `accuracy` 1 000 m ("Localização aproximada", sem distância); `near` vazio ("Sem paragens por perto"); `rows` vazio ("Sem autocarros previstos"); paragem com alerta (vermelho).
- [ ] **Step 5: Correr** `node <skill>/check.mjs /home/claude/carris-widget-live/widget` até passar sem `broken(` nem `cut(`, rever todos os sheets, escrever `review.json`, correr `--page`. Correr também `node --test widget/test/*.test.mjs` (o render não pode ter partido as funções testadas).
- [ ] **Step 6: Commit** `git add widget && git commit -m "widget: families, buttons and lock screen"` (sem `index.html`, `preview.json`, `replies.json`: adicionar ao `.gitignore`).

### Task 8: Publicar e documentar

**Files:**
- Modify: `README.md`
- Create: `.gitignore` (`widget/index.html`, `widget/preview.json`, `widget/replies.json`, `widget/sheet-*.png`, `__pycache__/`, `.pytest_cache/`)

- [ ] **Step 1: Publicar** o widget como nova versão do artefacto `5eab817b-0071-41c2-b402-974f2ae50e78`, como o `--page` indicar (nunca um segundo artefacto).
- [ ] **Step 2: README**: manter a descrição atual e acrescentar "Como funciona" (os 4 passos do widget), "Estrutura" (`data/`, `builder/`, `.github/`, `widget/`), "Privacidade" (parágrafo da spec) e "Correr localmente" (`python3 -m pytest`, `python3 -m builder.build --out data`, `node --test widget/test/*.test.mjs`).
- [ ] **Step 3: Verificação final**: `python3 -m pytest -q` e `node --test widget/test/*.test.mjs` → tudo PASS; `data/meta.json` existe com `stops` > 8 000.
- [ ] **Step 4: Commit e push** `git commit -m "docs: README and gitignore"`.
