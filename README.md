# carris-widget-live
Índice da rede da Carris Metropolitana em quadrados de 1 km, para um widget de iPhone que mostra as paragens mais próximas e os próximos autocarros. Dados da API pública da Carris Metropolitana, atualizados semanalmente. Projeto pessoal, não oficial.

## Como funciona

1. O widget lê a posição do iPhone e calcula o quadrado de ~1 km onde está.
2. Pede a esse quadrado e aos 8 vizinhos ao GitHub (`data/tiles/`) e guarda as 5 paragens mais próximas.
3. Para a paragem escolhida pede as chegadas e os alertas à API da Carris Metropolitana.
4. Mostra o próximo autocarro com contagem decrescente, os seguintes, a distância e os alertas. Os botões atualizam e passam à paragem seguinte.

Verde até 3 min, amarelo de 4 a 10 min, cinzento acima disso, vermelho com alerta. O tempo real distingue-se do programado pelo ícone.

## Estrutura

- `data/`: quadrados (`tiles/<y>_<x>.json`) e `meta.json`, escritos pelo GitHub Action.
- `builder/`: construtor Python (só biblioteca padrão) que lê `/v2/stops` e escreve o índice. Recusa escrever com menos de 8 000 paragens.
- `.github/`: workflow semanal (segundas-feiras) que corre os testes, reconstrói o índice e faz commit só quando há mudança.
- `widget/`: `widget.js` e `widget.json` do widget, mais os testes em `widget/test/`.
- `tests/`: testes Python e os casos da grelha partilhados com o Node.

## Dois operadores

- **Carris Metropolitana**: paragens em `data/tiles/`, chegadas em tempo real da API pública.
- **Carris (Lisboa)**: paragens e horários em `data/lisboa/`, feitos do GTFS público por `builder/lisboa.py`, duas vezes por semana. Só horário previsto: a Carris não tem tempo real aberto.

O widget mostra as paragens dos dois até 800 m.

## Privacidade

As coordenadas exatas nunca saem do iPhone. O GitHub só vê que quadrados de ~1 km foram pedidos. À Carris Metropolitana só vai o id da paragem. Os horários da Carris vêm do GitHub, que vê o id da paragem pedida.

## Correr localmente

```
python3 -m pytest
python3 -m builder.build --out data
node --test widget/test/*.test.mjs
```
