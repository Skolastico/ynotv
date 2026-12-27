# Arranque e televisão em direto no Windows

Comparação local de 27 de dezembro de 2026 sobre ynoTV 2.5.7 x64. A referência já inclui a [primeira ronda de otimizações](performance-windows.md). A interface de referência foi compilada às 17h08 e a final às 17h29 UTC. A interface também teve alterações noutra sessão durante este período. As diferenças de tempo incluem a carga das compilações em paralelo.

A aplicação tem um leitor e uma interface separados. Os testes do leitor usaram o mpv da distribuição com uma janela-pai oculta de 1280 × 720, som desligado, GPU e descodificação automática. O ensaio da interface usou o Chrome com a ponte Tauri simulada e a rede bloqueada. Os tempos das duas partes podem sobrepor-se. Não medi o tempo total desde o duplo clique no executável nem o consumo agregado de todos os processos no WebView2.

## O que mudou

- O leitor externo de Windows tenta ligar-se assim que o processo arranca. Se o canal de comunicação ainda não existir, repete a tentativa com intervalos de 10 a 80 ms, até ao limite anterior de 3,5 s.
- A interface carrega as definições, as páginas de conteúdos, o calendário e o multiecrã a pedido. Os ficheiros são locais. A primeira abertura de cada página passa a incluir a leitura do respetivo ficheiro.
- Cada mudança de canal reutiliza o tipo da fonte obtido durante a resolução do endereço. Uma resposta antiga não deve sobrepor-se à seleção mais recente nem gravar metadados do canal errado.
- No primeiro pedido de um direto HTTP(S) com extensão `.ts`, o mpv externo analisa até 0,5 s de conteúdo para identificar as pistas. Emissões com pistas tardias podem precisar de uma análise mais longa. As recuperações e os endereços alternativos usam a análise normal. O leitor respeita os parâmetros de análise do mpv configurados pelo utilizador.
- Em diretos `.ts` e `.m3u8` com timeshift desligado, a leitura antecipada fica limitada a 30 s quando não há parâmetros específicos de cache. Um ensaio confirmou que aplicar o limite durante o timeshift podia interromper a acumulação de vídeo numa pausa longa. O limite fica por isso desligado com timeshift ativo, que é a predefinição.
- Os ajustes de reprodução são locais ao ficheiro. Não se aplicam a gravações, filmes ou séries. O motor opcional libmpv beneficia das alterações na interface, mas mantém a sua configuração de vídeo.
- O mpv externo conserva a posição precisa para detetar o fim de um ficheiro. A interface recebe atualizações periódicas de posição e duração até quatro vezes por segundo e dados do timeshift até duas vezes por segundo. Mudanças de pausa, buffering e fim de emissão passam de imediato.
- Quando a posição avança, a deteção de falhas aproveita o estado já recebido. Antes consultava sete propriedades a cada segundo. Se o progresso parar, volta a verificar o estado detalhado. A indicação de inatividade durante o enchimento do buffer respeita o tempo de espera configurado.

## Resultados locais

| Medida | Referência | Otimizada | Diferença |
| --- | ---: | ---: | ---: |
| Leitor pronto para comandos | 1 035 ms | 79,5 ms | −92% |
| Mudança entre canais locais MPEG-TS | 997 ms | 892,5 ms | −10% |
| Primeira apresentação da interface | 1 102,5 ms | 994 ms | −10% |
| Pedido de inicialização do leitor pela interface | 912,5 ms | 789 ms | −14% |
| JavaScript de entrada sem compressão | 5,27 MB | 2,99 MB | −43% |
| Tempo de tarefas da interface em 6 s | 3 588 ms | 2 065 ms | −42% |
| Tempo em JavaScript dentro dessas tarefas | 1 134 ms | 231 ms | −80% |
| Memória JavaScript após recolha de lixo | 14,77 MiB | 13,21 MiB | −11% |
| Leituras da fonte durante uma mudança | 2 | 1 | −50% |

O teste do leitor reproduziu H.264 720p a 30 fps com áudio silencioso e transporte MPEG-TS a 5 Mbit/s num servidor local. A mediana usa duas inicializações e seis mudanças de canal por configuração, em ordem A, B, B, A. O arranque do leitor vai da criação do processo à confirmação dos onze observadores de propriedades. A mudança inclui a reposição do atraso de áudio, o pedido de reprodução e o tempo até ao evento `playback-restart`. A primeira abertura de cada processo foi excluída da mudança de canal. Não houve perda de fotogramas nesta série.

Na interface, a mediana do arranque inclui seis pares de amostras alternadas após aquecimento. A medição começa na navegação local e termina no segundo pedido de animação após aparecer a barra de título. Para o custo da reprodução, três pares tiveram sessões de seis segundos após 2,1 s de estabilização, com a pesquisa de canais visível. O teste reproduziu a cadência antiga e a nova de eventos de posição, duração e cache através da ponte simulada, com uma fonte a 30 fps. A métrica `TaskDuration` do Chrome inclui a execução de JavaScript. Não se devem somar os dois tempos nem extrapolá-los para percentagem de CPU do computador.

### RAM e interrupções

Num teste de leitura antecipada, o servidor enviou vídeo a 16 vezes a velocidade normal. Após oito segundos, o mpv mantinha cerca de 128 s em cache na referência e 30 s com a otimização. A mediana da última amostra de RAM residente caiu de 207,6 para 150,8 MiB (−27%). A média por sessão passou de 170,4 para 147,0 MiB. Foram duas sessões por configuração, com timeshift desligado. Neste cenário, o tempo do comando até à primeira reprodução aumentou de 498 para 793 ms e a CPU do mpv de 4,19% para 4,88% de um processador lógico. O teste iniciou o carregamento logo que o leitor aceitou comandos, o que aconteceu mais cedo na versão nova.

Numa fonte local com três atrasos provocados na entrega de pacotes, o leitor interrompeu a reprodução duas vezes nas duas versões. O tempo parado foi de 2,52 s na referência e 2,53 s na versão otimizada. Não houve melhoria mensurável na duração das interrupções. Aumentar a espera de recuperação piorou o tempo total num ensaio exploratório. A versão final mantém a espera original do mpv. O benefício esperado da lógica de recuperação é evitar reiniciar ligações que ainda estejam a encher o buffer.

## Ensaios em direto

O [catálogo oficial da Caltrans](https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html) forneceu duas transmissões públicas HLS da zona de Sacramento, Pocket Road e Florin Road. Usei uma ligação de cada vez, sem abrir a conta IPTV do utilizador. Os testes não guardaram o vídeo. As câmaras permitem observar uma entrega HLS real, mas não reproduzem a carga de canais HD ou 4K de um operador, nem os seus mecanismos de autenticação.

A tabela apresenta a comparação final, com 20 segundos por canal após o início da reprodução. O teste usou primeiro as opções novas e depois a referência. CPU e RAM abrangem apenas o processo mpv. 100% de CPU corresponde a um processador lógico ocupado.

| Canal | Início anterior → novo | CPU média anterior → nova | RAM média anterior → nova | Pausas anteriores → novas | Fotogramas perdidos antes → depois |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pocket Road, primeira abertura | 2 316 → 2 476 ms | 1,87 → 1,48% | 234,7 → 235,3 MiB | 0 → 0 | 0 → 1 |
| Florin Road, mudança | 1 794 → 1 539 ms | 3,04 → 2,34% | 154,8 → 155,0 MiB | 0 → 0 | 0 → 0 |

O primeiro sinal usou nvdec-copy e o segundo d3d11va nas duas configurações. A RAM ficou praticamente igual. A variação da rede e as amostras curtas impedem extrapolar o ganho de CPU e de velocidade para outros canais. Um ensaio exploratório anterior, de 14 segundos por canal e configuração, também não registou pausas.

### Do clique à reprodução

Um ensaio adicional ligou a interface de produção ao mpv real através de uma ponte experimental Playwright/Python. O Chrome só abriu ficheiros locais. O mpv recebeu os dois sinais públicos em sequência, durante 14 s cada. A medição termina quando a interface recebe a confirmação de reprodução do mpv. A primeira abertura demorou 2 565 ms antes e 2 506 ms depois. A mudança para o segundo sinal demorou **1 545 ms antes e 1 246 ms depois**. É uma observação por configuração. A demora do fornecedor variou entre ensaios.

A ponte reproduziu os eventos principais do leitor e simulou consultas auxiliares, incluindo parte do diagnóstico da cache. Na referência, a interface pediu um novo carregamento do segundo canal após cerca de 12 s. Na versão final fez um único pedido por canal. A ponte não reproduz todos os sinais da aplicação nativa e não permite atribuir essa diferença a uma falha concreta de um operador IPTV.

## Verificação

Passaram os 125 testes Rust, os 1 261 testes Vitest da interface e a verificação de tipos TypeScript. O teste de regressão selecionou os canais 1, 2 e 3 por esta ordem, reteve a resposta do segundo até o terceiro estar selecionado e confirmou que só os endereços de 1 e 3 foram enviados ao leitor. Uma simulação de 2,2 s de buffering reativou as consultas de diagnóstico sem novo carregamento do canal. Na interface de produção, confirmei o carregamento de filmes, séries, DVR, desporto, calendário, Stremio, Nuvio e definições sem erros de execução.

A pesquisa de controlo de 7 500 canais manteve uma leitura em lote. Em cinco pares alternados, a mediana foi de 1 926 ms antes e 1 932 ms depois (+0,3%). A atividade de compilação em paralelo alterou os tempos absolutos em relação à primeira ronda.

## Repetir os testes

Na raiz do projeto, com Node, Playwright e Chrome disponíveis, defina `CHROME_PATH` se necessário. O teste com uma compilação verifica regressões. Com duas compilações, alterna a ordem de comparação.

```powershell
node scripts/bench-playback-ui.mjs .cache/playback/final
node scripts/bench-playback-ui.mjs .cache/playback/before .cache/playback/final
```

O teste do leitor requer Python no Windows com `psutil`, mpv e FFmpeg. Pode indicar a pasta dos executáveis com `--runtime`. O modo local gera um ficheiro de ensaio sem som com cerca de 94 MB em `.cache/playback/steady.ts`. Apenas o último comando usa a Internet. As opções A e B representam a referência e a versão otimizada com timeshift desligado. A referência das opções é o [manual do mpv](https://mpv.io/manual/master/).

```powershell
python scripts/bench-player-windows.py --mode steady
python scripts/bench-player-windows.py --mode jitter
python scripts/bench-player-windows.py --mode burst
python scripts/bench-player-windows.py --mode live
```
