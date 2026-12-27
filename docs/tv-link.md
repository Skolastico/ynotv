# ynoTV para Windows e Android

## Emparelhar um telemóvel, tablet ou Android TV

1. Atualiza as duas apps para a versão 2.8 ou posterior. Mantém a ynoTV aberta no Android e no PC, na mesma rede privada Wi-Fi ou Ethernet. As ligações já guardadas continuam a funcionar.
2. No PC, abre **Definições → Fontes → Android**. A lista atualiza-se automaticamente. Seleciona **Emparelhar** junto ao dispositivo pretendido.
3. Compara os cinco dígitos nos dois ecrãs. Se forem iguais, confirma em ambos no prazo de 60 segundos. Recusa qualquer pedido inesperado ou com dígitos diferentes. Não precisas de escrever o código.

A descoberta usa DNS-SD (`_ynotv._tcp`). A app Android anuncia o tipo, o modelo e o endereço do dispositivo enquanto está em primeiro plano. Uma ligação existente também permite reconhecer o dispositivo se o IP mudar. O PC testa o novo endereço antes de o guardar.

Se a rede bloquear a descoberta, consulta **Android IP address** em **Add source** ou **My source → Accounts from PC** no Android. Escolhe **Introduzir IP manualmente** no Windows e confirma os mesmos cinco dígitos. Para atualizar o endereço de uma ligação existente, usa **Testar e guardar**.

## Enviar uma conta

1. Adiciona as fontes no Windows em **Definições → Fontes** e volta ao separador **Android**.
2. Escolhe **Enviar agora** ou ativa **Automático** por conta. O modo automático começa desligado. Ao ativá-lo, o PC envia a versão atual se ainda estiver por entregar e volta a enviar quando os dados mudarem. Se o dispositivo estiver indisponível, a app do PC tenta de novo a cada 25 segundos enquanto estiver aberta. O envio manual não fica em fila.
3. No Android, abre **Accounts from PC**, escolhe uma conta e confirma **Use account**. Só esta ação inicia a importação. Uma atualização recebida durante a reprodução fica guardada para a próxima seleção. Cada conta tem os seus favoritos, histórico e canais. **Return to local library** reabre a lista original.

Para mudar de dispositivo, usa **Disconnect PC** no Android e **Esquecer dispositivo** no Windows. As contas guardadas ficam no Android até as removeres.

### Dados e rede

- Cada PC pode estar emparelhado com um dispositivo Android de cada vez. O Android aceita até 64 contas e mantém uma ativa. A receção exige que a app esteja em primeiro plano. Usa uma rede privada de confiança, sem isolamento entre clientes. O endereço é IPv4 e a porta TCP é 49827.
- O PC envia o nome, identificador, tipo, endereço, URL do guia principal e credenciais primárias de Xtream ou MAC registado do portal Stalker. M3U por HTTP(S) também é aceite. Ficheiros locais, contas alternativas, cookies, histórico, dados de sessão e favoritos do PC ficam de fora. A app de TV utiliza a implementação própria de IPTV em direto e não importa o catálogo de filmes e séries.
- Os cinco dígitos são calculados localmente e servem para comparar os ecrãs. As chaves de sessão são independentes desse número. Cada ligação usa um desafio novo e mensagens autenticadas com AES-GCM. A TV confirma a entrega depois de substituir o ficheiro cifrado. A chave de emparelhamento no PC usa [DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata). O recetor protege os dados com uma chave do [Android Keystore](https://developer.android.com/privacy-and-security/cryptography). A ligação ao fornecedor mantém o protocolo configurado na fonte. Prefere HTTPS quando disponível.

## Medições no Windows

Estas medições anteriores usam a base Windows 2.5.7 x64 e o APK de teste 0.3.0.

O teste usa o processo mpv da distribuição, uma janela-pai oculta de 1280 × 720, áudio silenciado e descodificação H.264 por D3D11VA. A resolução indicada é a descodificada. Os valores de CPU e RAM abrangem apenas o mpv. 100% representa um processador lógico ocupado. A RAM é a média das amostras residentes, em MiB. A duração mede o intervalo entre o pedido de carregamento e o evento `playback-restart`. Não inclui a resolução de um link Stalker pelo fornecedor nem mede o instante exato do primeiro fotograma no ecrã físico.

### Mudança de canal

Cada mediana exclui o primeiro carregamento de cada processo. A ordem de comparação foi anterior, nova, nova, anterior. A referência é a [versão de desempenho anterior](playback-windows.md).

| Cenário | Mudanças por versão | Anterior | Nova | Variação |
| --- | ---: | ---: | ---: | ---: |
| MPEG-TS local, Full HD a 30 fps, retrocesso ativo | 10 | 857 ms | 605 ms | −29,4% |
| Mesmo teste, retrocesso desligado | 10 | 865 ms | 605 ms | −30,1% |
| Alternância entre variantes Full HD e 4K da mesma emissão HLS pública | 6 | 507 ms | 521,5 ms | +2,9% |

O ganho repetível apareceu nas fontes MPEG-TS locais. A alternância HLS pela Internet foi ligeiramente mais lenta. Os testes não demonstram uma melhoria em canais de todos os operadores.

### Transmissão pública em direto

A [câmara suíça 143b](https://143b.ch/) oferece duas variantes de vídeo sem áudio. O leitor confirmou 1920 × 1080 e 3840 × 2160. As cadências observadas rondam 12 e 5 fps, respetivamente. Foram três sessões por resolução, num total de 20 minutos de reprodução, mais as mudanças curtas acima. Não usei uma conta de IPTV comercial. O retrocesso estava desligado.

| Resolução | Sessão | Início | RAM média | CPU média | Pausas | Fotogramas perdidos |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Full HD | Anterior, 3 min | 931 ms | 145,6 | 4,42% | 0 | 0 |
| Full HD | Intermédia, 3 min | 1 091 ms | 137,6 | 0,55% | 0 | 0 |
| Full HD | Final, 4 min | 1 623 ms | 136,8 | 2,01% | 0 | 0 |
| 4K | Anterior, 3 min | 663 ms | 208,4 | 0,76% | 0 | 0 |
| 4K | Intermédia, 3 min | 722 ms | 196,5 | 1,01% | 0 | 0 |
| 4K | Final, 4 min | 704 ms | 194,8 | 0,61% | 0 | 0 |

A configuração intermédia ainda recolhia eventos da cache com o retrocesso desativado. A versão final dispensou esses eventos. Houve compilações e outros ensaios simultâneos nesta máquina. A variação de CPU e de rede entre sessões limita as conclusões. O arranque inicial mais lento em Full HD é um ponto a acompanhar.

### Vídeo local a 30 fps

Uma sessão de 60 segundos por resolução e versão, com entregas interrompidas durante 2 e 3 segundos e capacidade de envio de 1,12 vezes o ritmo do vídeo. Vídeo sintético H.264 com faixa AAC silenciosa, 8 Mbit/s em Full HD e 20 Mbit/s em 4K, retrocesso desligado.

| Resolução | RAM média anterior → nova | CPU média anterior → nova | Pausas anteriores → novas | Fotogramas perdidos antes → depois |
| --- | ---: | ---: | ---: | ---: |
| Full HD | 173,1 → 143,8 MiB | 5,08 → 4,82% | 0 → 0 | 70 → 0 |
| 4K | 276,7 → 207,4 MiB | 4,48 → 3,33% | 0 → 0 | 0 → 0 |

Descartar os pacotes já reproduzidos poupou cerca de 17% em Full HD e 25% em 4K neste teste. Com o retrocesso ativo, o leitor conserva o histórico conforme a capacidade configurada. As perdas de fotogramas variaram com a carga da máquina. A comparação de uma sessão por configuração não permite atribuir toda a diferença às alterações.

### Quando a rede falha repetidamente

Num teste distinto, o servidor local atrasou três entregas seguidas. A configuração anterior sofreu duas pausas num total de 2,83 s. A configuração rápida também sofreu duas pausas, num total de 2,97 s. A análise inicial mais curta deixa menos margem quando a rede falha logo a seguir.

Se o mpv sinalizar duas faltas de dados em menos de 30 segundos, a próxima mudança para o mesmo servidor nos 90 segundos seguintes pede uma reserva inicial de 3,75 s. Esta decisão é consumida uma vez e não altera as opções manuais de espera. A simulação desse carregamento esperou 3,28 s no início e depois passou pelos mesmos atrasos sem outra pausa. O evento de reinício chegou aos 1,10 s, mas o vídeo só começou a avançar aos 4,38 s. O custo é uma espera contínua no início em vez de várias paragens a meio. Uma ligação permanentemente mais lenta do que o vídeo pode esgotar qualquer reserva.

### Android TV e validação

O Media3 reutiliza ligações entre canais e mantém os cabeçalhos de cada fonte separados. O limiar inicial passou de 1 200 para 700 ms. A recuperação após uma interrupção continua a pedir 2 400 ms. O alvo de memória dos dados multimédia em dispositivos Android identificados como tendo pouca RAM passou de 32 para 20 MiB. Se o leitor ficar atrás da janela de direto, tenta regressar ao ponto atual uma vez por canal.

Os 77 testes Android passaram, incluindo a comunicação com o emissor Rust em localhost, dados fictícios, substituição de credenciais, rejeição de um remetente não autorizado, escolha explícita e separação da biblioteca local. O Android Lint terminou com 0 erros e 16 avisos. A verificação da APK confirmou o pacote `pt.ynotv.tv` e a correspondência da assinatura. Não havia uma TV física ligada ao ADB. O desempenho da TV, a rede local real, o Android Keystore físico e a compatibilidade com cada operador ainda exigem validação num aparelho.

Passaram 1 261 testes de interface, o TypeScript e 128 testes Rust. O teste Rust de interoperabilidade correu separadamente através da suíte Android. O Chrome com a ponte Tauri simulada verificou o painel de envio, a recuperação de uma pausa e a troca rápida com respostas fora de ordem. A compilação Windows foi verificada quanto à arquitetura x64, aos 62 recursos incorporados e à integridade do ZIP.

### Repetir os ensaios

Executa a partir da raiz do projeto com Python, psutil, mpv e FFmpeg locais. A opção `--runtime` indica a pasta dos executáveis. B representa a versão anterior, C a atual e P a reserva adicional. Apenas o comando com `--mode swiss` na lista seguinte contacta a câmara pública. As medições estão em `output/tvlink/medicoes.json`.

```powershell
python scripts/bench-player-windows.py --mode steady --size 1080 --order BCCB --seconds 1.6 --count 6
python scripts/bench-player-windows.py --mode steady --size 1080 --order BCCB --seconds 1.6 --count 6 --timeshift
python scripts/bench-player-windows.py --mode stress --size 1080 --order CB
python scripts/bench-player-windows.py --mode stress --size 2160 --order BC
python scripts/bench-player-windows.py --mode jitter --size 1080 --order BCP
python scripts/bench-player-windows.py --mode swiss --order BCCB --seconds 6 --count 4
python scripts/bench-player-windows.py --mode swiss --order B --seconds 180
python scripts/bench-player-windows.py --mode swiss --order C --seconds 240
```
