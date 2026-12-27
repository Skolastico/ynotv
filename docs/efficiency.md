# ynoTV · CPU, memória e GPU durante a reprodução

27 de dezembro de 2026 · Windows x64 2.5.7 e Android TV 0.3.1 preview

## Como usar

Extraia todo o ZIP do Windows para uma pasta e execute `ynotv.exe`. A compilação local não tem assinatura digital. A versão Android TV tem a mesma assinatura da pré-visualização 0.3.0. Pode instalar a atualização sobre essa versão. O envio manual ou automático de contas continua a guardar a conta para escolha na TV.

O perfil predefinido do Windows continua a ser **Balanced**. Para privilegiar a memória gráfica, escolha **Settings → Playback → MPV → Picture Quality Profiles → Performance**. O perfil Performance já usava escalamento bilinear e menos processamento de imagem. Em ecrãs com resoluções diferentes da fonte, o resultado pode parecer mais suave. A aplicação mantém a resolução e a cadência pedidas ao leitor. No Windows, os ajustes do leitor aplicam-se ao motor externo predefinido, mpv.exe, a partir do próximo canal.

O retrocesso continua ativo por predefinição. Se o usar, mantenha-o ligado. A poupança de RAM associada a uma reserva de leitura mais curta só se aplica com o retrocesso desligado. Com uma rede instável, uma reserva maior pode absorver interrupções mais longas.

## Windows · interface em reprodução

O leitor mantém a última posição para a deteção de falhas de rede. A interface consulta essa posição quando volta a exibir os controlos. A barra do programa e os destaques do guia deixam de animar enquanto estão ocultos. O guia conserva as dimensões das linhas e pode reabrir sem reservar uma camada gráfica permanente para todo o ecrã.

O ensaio local usou o Chrome com uma página de 1440 × 800, o guia fechado e os controlos escondidos. Os eventos simulam o leitor e o retrocesso, sem vídeo nem ligações ao fornecedor. Comparam-se os ficheiros da edição TV Link com os desta edição. Outros trabalhos na interface podem também contribuir para as diferenças entre compilações. Cada média cobre duas janelas de oito segundos por versão, em ordem alternada e depois inversa.

| Métrica do processo da página em 8 s | Anterior | Nova |
| --- | ---: | ---: |
| Tempo total de tarefas do navegador | 2 367 ms | 552 ms |
| Tempo em JavaScript | 233 ms | 88 ms |
| Recálculos de layout | 1 436,5 | 0 |
| Recálculos de estilos | 1 485,5 | 0 |
| Memória JavaScript após recolha de lixo | 13,24 MiB | 13,12 MiB |

A redução de 76,7% no tempo de tarefas é específica deste ensaio. Os tempos de JavaScript fazem parte do total. Ao voltar a mostrar a barra, o teste exigiu a posição de 63% injetada enquanto estava oculta, a reabertura do guia e zero consultas adicionais de progresso durante a reprodução estável. Noutro ensaio, a deteção de uma interrupção temporária e a escolha do último canal quando as respostas chegam fora de ordem passaram.

### Atividade gráfica do navegador

Repetiu-se o ensaio com aceleração gráfica D3D11 explícita. Os contadores confirmaram o uso da RTX 3080. A tabela distingue o tempo de CPU dos processos e a percentagem de tempo em que o motor 3D da GPU esteve ocupado.

| Métrica em cada janela de 8 s | Anterior | Nova |
| --- | ---: | ---: |
| Tempo de CPU dos processos de renderização da página | 4 178,5 ms | 1 073,5 ms |
| Tempo de CPU do processo gráfico do navegador | 519 ms | 365,5 ms |
| Atividade média do motor 3D atribuída ao navegador | 0,141% | 0,028% |
| Memória gráfica dedicada ao processo gráfico no fim | 38,25 MiB | 46,65 MiB |

O tempo de CPU da página diminuiu 74,3%. A atividade 3D baixou cerca de 0,11 pontos percentuais, partindo de uma carga já pequena. A memória dedicada do processo gráfico aumentou 8,4 MiB. As quatro páginas correram no mesmo navegador, que pode reter recursos. Os números excluem o leitor e servem para identificar o custo dos controlos invisíveis. O consumo de uma janela real do WebView2 pode diferir.

## Windows · leitor de vídeo

As medições abaixo isolam o processo mpv da distribuição. Os testes usam uma RTX 3080 com aceleração D3D11VA, janela-pai oculta de 1920 × 1080 e som silenciado. A RAM é a média das amostras do conjunto residente a cada 250 ms e a VRAM é a memória dedicada no final do intervalo. Na coluna CPU, 100% equivale a um processador lógico ocupado. Os tempos de atividade dos motores 3D e de descodificação são obtidos separadamente pelos contadores PDH do Windows. Podem sobrepor-se. A frequência da placa varia com a carga.

Em canais HTTP(S) identificados como MPEG-TS ou HLS, o leitor limita a leitura antecipada que a aplicação configura quando o retrocesso está desligado. O objetivo passa de 30 s para 24 s em Balanced e para 18 s em Performance. Mantém-se a reserva de 30 s em Quality ou no arranque de recuperação após falhas repetidas. Mantêm-se também os limites de memória do retrocesso e as definições manuais de leitura. As opções são aplicadas por ficheiro.

Em Performance, o caminho normal de vídeo acelerado reserva quatro superfícies adicionais de descodificação e simplifica a redução de escala. As superfícies necessárias ao descodificador continuam reservadas. A aplicação preserva a escolha automática em configurações com filtros temporais, interpolação ou parâmetros próprios de superfícies. Para a função destas superfícies, consulte o [manual do mpv](https://mpv.io/manual/stable/#options-hwdec-extra-frames).

### Fonte local 4K a 30 fps

MPEG-TS H.264 sintético de 3840 × 2160 com débito do transporte de 20 Mbit/s. O retrocesso estava desligado. A primeira série usou um servidor com entrega até 16 vezes mais rápida para encher a reserva e comparar os limites de leitura. Duas medições de 13 s por combinação, com inversão da ordem.

| Perfil e edição | Reserva atingida | RAM média | CPU | VRAM | 3D | Descodificação |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Balanced anterior | 30 s | 255,9 MiB | 2,76% | 573,9 MiB | 3,51% | 23,30% |
| Balanced novo | 24 s | 243,1 MiB | 2,34% | 573,9 MiB | 4,33% | 23,56% |
| Performance anterior | 30 s | 251,0 MiB | 3,72% | 444,4 MiB | 2,89% | 32,09% |
| Performance novo | 18 s | 233,3 MiB | 3,24% | 420,4 MiB | 3,40% | 33,19% |

Com a reserva cheia, a RAM média caiu 5,0% em Balanced e 7,1% em Performance. Em Performance, a VRAM caiu 24 MiB. A atividade dos motores gráficos aumentou neste teste curto.

### Rede com interrupções

O servidor entregou dados a 1,12 vezes o ritmo do vídeo e suspendeu a entrega dos 18 aos 20 s e dos 42 aos 45 s. Por série, cada versão do perfil Performance reproduziu dois períodos de 60 s. A primeira série coincidiu com compilações. Repetiu-se a experiência depois de terminarem.

| Série | RAM média | CPU | VRAM | 3D | Descodificação |
| --- | ---: | ---: | ---: | ---: | ---: |
| Com compilações, anterior | 195,5 MiB | 3,64% | 444,4 MiB | 2,69% | 30,06% |
| Com compilações, nova | 201,4 MiB | 4,29% | 420,4 MiB | 2,68% | 26,77% |
| Sem compilações, anterior | 191,8 MiB | 2,66% | 444,4 MiB | 2,82% | 25,36% |
| Sem compilações, nova | 194,3 MiB | 2,19% | 420,4 MiB | 2,62% | 26,40% |

Nas oito sessões de um minuto não houve pausas de reprodução por falta de dados nem fotogramas perdidos. A reserva final ficou entre 7,5 e 7,9 s, abaixo de ambos os limites. Na repetição sem compilações, a RAM média aumentou 2,55 MiB. A memória gráfica dedicada baixou nas duas séries. A memória gráfica partilhada manteve-se perto de 21 MiB na repetição e passou de 21 para 33 MiB durante as compilações. A redução de CPU do leitor e de atividade dos motores da GPU variou entre séries. As amostras são demasiado pequenas para garantir uma redução global.

### Emissão HLS pública com retrocesso ativo

Testei as variantes Full HD e 4K da [câmara 143b](https://143b.ch/) sem recorrer a contas privadas. Cada configuração do perfil Performance recebeu primeiro Full HD e depois 4K, em períodos de 45 s por resolução, com um limite de retrocesso de 256 MiB. O sinal de vídeo não inclui áudio. A cadência observada foi de cerca de 12 fps em Full HD e 5 fps em 4K. Um único ensaio por resolução e versão, em momentos diferentes da emissão, permite verificar o funcionamento e não isola a variação do fornecedor, da rede ou da carga da máquina.

| Imagem e edição | Até reiniciar a reprodução | RAM média | CPU | VRAM | 3D | Descodificação |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full HD anterior | 1 415 ms | 135,1 MiB | 1,11% | 147,0 MiB | 0,391% | 2,573% |
| Full HD nova | 1 017 ms | 135,5 MiB | 2,29% | 141,0 MiB | 0,082% | 1,580% |
| 4K anterior | 1 238 ms | 201,8 MiB | 0,76% | 444,4 MiB | 0,077% | 2,415% |
| 4K nova | 400 ms | 200,3 MiB | 0,87% | 420,4 MiB | 0,077% | 2,419% |

O tempo de início termina no evento `playback-restart` do mpv. Não inclui a resolução da conta pelo fornecedor nem mede o instante exato do primeiro fotograma no televisor. Nos quatro intervalos não se registaram pausas por falta de dados ou fotogramas perdidos. A VRAM baixou 6 MiB em Full HD e 24 MiB em 4K. A RAM variou +0,4 e −1,5 MiB, respetivamente. A CPU do leitor aumentou nas duas resoluções. A atividade 3D e a descodificação caíram em Full HD e ficaram praticamente iguais em 4K.

## Android TV · dados do catálogo e do guia

O catálogo reúne o número do canal e a chave de favoritos numa única entrada. As palavras normalizadas são geradas na primeira pesquisa em segundo plano. O guia reutiliza títulos repetidos com uma tabela limitada a 1 024 entradas por importação. Durante a reprodução deixam de ser redesenhados o relógio e as linhas ocultas da lista. Se o Android indicar pouca memória ao criar o leitor, o objetivo de memória do buffer passa de 32 para 20 MiB, tal como em televisores com pouca RAM.

A simulação Java usou 50 000 canais, 50 000 programas e 1 500 títulos possíveis. Foram quatro processos novos com Java 24 e Serial GC, na ordem anterior, nova, nova, anterior. Mediu-se a memória retida após recolha de lixo, descontando o valor inicial. O teste verificou o total de resultados e o último programa.

| Métrica | 0.3.0 | 0.3.1 |
| --- | ---: | ---: |
| Catálogo e guia antes da pesquisa | 42,03 MiB | 34,18 MiB |
| Após a primeira pesquisa | 42,03 MiB | 37,23 MiB |
| Duração média da primeira pesquisa | 26,65 ms | 42,95 ms |

A redução de memória foi de 18,7% antes da pesquisa e de 11,4% depois. A primeira pesquisa custou mais 16,3 ms em média. Estes valores medem estruturas Java no PC. Ficaram por medir o processo Android completo, a CPU, a GPU e o comportamento térmico numa TV física.

## Verificações e reprodução dos testes

- Interface com verificação TypeScript e 1 261 testes aprovados em 97 ficheiros.
- Rust com 130 testes aprovados e um ensaio de integração ignorado pela execução normal.
- Android com 78 testes aprovados. O lint apresentou 16 avisos e zero erros. O teste de interoperabilidade com o emissor Windows e a gravação sem ativação de conta passaram. A compilação preview passou a verificação de assinatura.
- Os resultados de cada execução estão em `output/efficiency/medicoes.json`. Os resumos da aplicação Windows referem-se aos processos medidos em separado. Não se devem somar percentagens nem interpretar um resultado isolado como consumo total do PC.

Execute a partir da raiz com os ficheiros compilados, o mpv e o FFmpeg de distribuição, Playwright, Python e psutil. Os primeiros comandos usam fontes locais. O último comando usa uma câmara pública.

```powershell
node scripts/bench-playback-ui.mjs --hidden .cache/efficiency/web .cache/tvlink/web-final
node scripts/bench-playback-ui.mjs --hidden --gpu .cache/tvlink/web-final .cache/efficiency/web
python scripts/bench-player-windows.py --mode burst --order C --size 2160 --seconds 13 --window 1920 1080 --gpu --profile default balanced previous-performance performance performance previous-performance balanced default
python scripts/bench-player-windows.py --mode stress --order C --size 2160 --seconds 60 --window 1920 1080 --gpu --profile previous-performance performance performance previous-performance
python scripts/bench-player-windows.py --mode swiss --order C --count 2 --seconds 45 --window 1920 1080 --timeshift --gpu --profile previous-performance performance
```

Para repetir o teste de memória Java, compile `scripts/CatalogueMemory.java` com as classes de depuração do Android e kxml2. Execute `pt.ynotv.tv.CatalogueMemory` numa JVM nova por amostra com `-XX:+UseSerialGC -Xms128m -Xmx192m`.
