# Desempenho da ynoTV para Windows

Medições locais sobre a versão 2.5.7, com listas sintéticas. A versão Android TV tem código próprio e ficou fora desta comparação. A interface da versão de teste corresponde à compilação local de 27 de dezembro de 2026 às 16h56 UTC.

## Pesquisa e grelha

**A pesquisa demorou 7,91 s na versão anterior e 1,55 s na versão otimizada (5,12×).** A medição começa ao preencher o campo e acaba quando as contagens dos três separadores e o primeiro título da grelha estão visíveis. Inclui os 150 ms de espera do campo. O Chrome executou as duas versões locais de produção em ordem alternada, com um aquecimento e cinco amostras por versão, após terminar a compilação. As medianas incluem o custo da ponte simulada do Playwright. A versão de referência é a compilação anterior da interface, das 15h58 UTC.

Uma pesquisa por “Orbit” sobre 7 500 canais e 7 500 programas devolveu 5 000 canais, 2 500 programas em direto e 2 500 futuros. O teste percorreu a lista até ao último canal e confirmou que adicionar e remover favoritos em separadores diferentes atualizava o SQLite. A lista montou 9 linhas de canais ou 8 de programas numa janela de 1440 × 800.

| Operação | Antes | Depois |
| --- | ---: | ---: |
| Leituras dos canais associados a 5 000 programas distintos | 5 000 | 1 |
| Consultas para os detalhes de N itens na lista de acompanhamento | 2 × N | 2 se N > 0 |
| Consultas periódicas para os indicadores de gravação | 2 a cada 5 s | 1 a cada 5 s |
| Deslocar uma janela de 50 canais por uma linha, sem alterações no guia | 50 canais | 1 canal novo |

Ao regressar aos canais anteriores, a grelha pode reutilizar os dados de até 2 000 canais. Uma alteração do intervalo horário, dos programas, dos ajustes de horário ou das fontes invalida essa reutilização. As leituras por lotes param entre consultas quando se muda de vista. O modo de carregamento integral continua disponível.

O teste isolado de agrupamento de 5 000 programas por 5 000 canais em JavaScript passou de 590 ms para 1,89 ms (313×). Este teste modela apenas o algoritmo e verifica a ordem dos resultados. A mediana usa 21 pares alternados e exclui SQLite, comunicação entre processos e desenho da lista. O ganho desta etapa é muito superior ao da pesquisa completa.

## Arranque

O ficheiro JavaScript de entrada passou de 12,51 MB para 5,25 MB, com inglês incluído. O dicionário pt-BR acrescenta 0,28 MB quando selecionado. Os 24 idiomas continuam instalados e funcionam sem rede. Os tamanhos referem-se ao código que a aplicação tem de carregar, sem compressão. Não medem o tempo de arranque nem a memória residente.

## Importação e programação

| Operação isolada | Antes | Depois | Ganho |
| --- | ---: | ---: | ---: |
| Análise de uma lista M3U de 20 000 canais | 1 036 ms | 82 ms | 12,6× |
| M3U de 20 000 canais com atributos de reprodução de programas anteriores | 493 ms | 147 ms | 3,35× |
| M3U de 3 000 entradas sem identificador, todas com o mesmo URL | 3 388 ms | 11,8 ms | 287× |
| Consulta de cobertura usada pelo leitor de programação durante a sincronização | 314 ms | 5,13 ms | 61× |
| Consulta de canais com programação futura durante a sincronização | 258 ms | 3,47 ms | 75× |

O caso de 3 000 URL iguais força a resolução repetida de identificadores duplicados. O teste compara todos os campos com a revisão `6ebb41c`, incluindo a ordem e os identificadores. As medições M3U usam Node 24.12, dois aquecimentos e a mediana de nove pares alternados, cinco no teste de duplicados. Excluem transferência de dados, gravação e apresentação.

No SQLite 3.50.4, a amostra teve quatro fontes, 1 600 canais e 472 320 programas. As duas consultas de cobertura usaram nove pares de amostras e identificaram os mesmos 1 360 canais cobertos. O índice composto ocupou mais 13,07 MiB. A inserção isolada de 25 000 programas demorou 97,2 ms em vez de 86,7 ms (+12,2%). O primeiro arranque pode demorar mais enquanto o SQLite prepara o índice.

Com um guia suplementar e 80 640 inserções ou atualizações adicionais, o ciclo de base de dados passou de 8,99 s para 7,57 s (menos 15,8%). A fase suplementar passou de 2,02 s para 0,56 s. Sem esse guia, os tempos ficaram próximos dos originais. A atualização de uma fonte passou de 3,72 s para 3,58 s e a das quatro fontes de 4,59 s para 4,57 s. Estes ciclos incluem a remoção e reposição dos índices aplicáveis e os commits. São medianas de três pares em memória, com compilação a decorrer em paralelo. Variações pequenas podem ser ruído. Não incluem disco, rede nem análise do XML.

## Como repetir

A partir da raiz do projeto, com as dependências instaladas, Python 3 e Node 24. O teste de pesquisa usa Playwright e Chromium. A variável `CHROME_PATH` permite escolher um Chrome instalado. Para comparar duas versões, passe ao teste os diretórios dos ficheiros de produção, primeiro o novo e depois o anterior.

```powershell
node --expose-gc packages/local-adapter/bench-m3u.mjs
python scripts/bench-epg-sync.py --samples 3
node scripts/bench-ui-ynotv.mjs
node scripts/bench-guide.mjs .cache/performance/web .cache/performance/before
```

O teste da pesquisa usa uma ponte simulada e SQLite em memória. Os pedidos externos são bloqueados. O teste de sincronização usa as instruções SQL do projeto e a grelha de `scripts/bench-db-ynotv.py`. Nenhum destes testes lê os dados pessoais da aplicação.

## Verificação

Passaram 1 253 testes do frontend, 70 testes do adaptador e 29 testes do processamento nativo do guia. A verificação de tipos e a compilação Windows x64 terminaram com sucesso. A verificação do executável confirmou a arquitetura, a presença dos 38 ficheiros da interface compilada e a ausência do simulador. A mudança de idioma e a pesquisa foram exercitadas no Chrome com a ponte simulada, sem abrir a aplicação sobre a base de dados pessoal.

Os resultados não permitem estimar a velocidade da descodificação de vídeo, o tempo de mudança de canal num fornecedor real ou o consumo de memória de uma sessão longa.
