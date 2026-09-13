# Manual Detalhado de Funcionamento

## 1. Identificacao

- Projeto: Alarme Setor ESP32
- Firmware: `v1.6.7_120926`
- Plataforma: ESP32 com Arduino Framework e PlatformIO
- Interface web: arquivos em SPIFFS
- Aplicativo: Android nativo com WebView

Este documento descreve o comportamento implementado em `src/main.cpp`. Os estados indicados pelo firmware representam a logica interna do ESP32. O GPIO27 envia pulsos para o rele de armar/desarmar, enquanto o GPIO14 aciona o rele de alarme. O projeto nao possui entrada de retorno fisica para confirmar o estado externo da central.

## 2. Visao Geral

O sistema possui duas entradas de setor. Quando esta armado e qualquer entrada fica em nivel baixo, o rele de alarme do GPIO14 e acionado de forma intermitente. O sistema pode ser armado e desarmado automaticamente por agenda. O comando manual de pulso aciona somente o rele GPIO27 e nao altera o estado armado.

Os reles auxiliares GPIO12 e GPIO13 possuem agendas semanais proprias. Todas as agendas dos reles iniciam desativadas e precisam ser habilitadas na pagina web, com horarios de ligar e desligar, usando o botao `Salvar Agendamento`.

```mermaid
flowchart TD
    Boot[Inicializacao] --> Config[Carrega SPIFFS, configuracao e credenciais]
    Config --> WiFi[Conecta ao Wi-Fi ou abre portal]
    WiFi --> Services[Inicia NTP, Web, mDNS e OTA]
    Services --> Loop[Loop principal]
    Loop --> Schedule[Seleciona agenda mensal, semanal ou fallback]
    Schedule -->|Entrada na janela| Arm[Pulso GPIO27 e estado armado]
    Schedule -->|Saida da janela| Disarm[Pulso GPIO27 e estado desarmado]
    Arm --> Monitor[Monitora 2 setores]
    Monitor -->|Setor em LOW| Trigger[Disparo GPIO14 intermitente]
    Trigger -->|ACK| Wait[Aguarda sensores normalizarem]
    Trigger -->|Timeout| Reset[Auto-reset do disparo]
```

## 3. Pinagem

| Funcao | GPIO | Configuracao | Estado ativo |
| --- | ---: | --- | --- |
| Rele de pulso para armar/desarmar | 27 | Saida | `HIGH` |
| Rele da buzina/alarme | 14 | Saida | `HIGH` |
| Setor 1 | 19 | `INPUT_PULLUP` | `LOW` |
| Setor 2 | 18 | `INPUT_PULLUP` | `LOW` |
| Botao ACK | 5 | `INPUT_PULLUP` | `LOW` |
| Botao reset Wi-Fi | 17 | `INPUT_PULLUP` | `LOW` por 8 s |
| LED RGB vermelho | 32 | PWM, anodo comum | PWM invertido |
| LED RGB verde | 33 | PWM, anodo comum | PWM invertido |
| LED RGB azul | 16 | PWM, anodo comum | PWM invertido |
| LED integrado | 2 | Saida | Pisca durante configuracao Wi-Fi |
| LCD SDA | 21 | I2C | - |
| LCD SCL | 23 | I2C | - |

O LCD usado e 20x4 no endereco I2C `0x27`.

## 4. Estados Internos Principais

| Estado | Significado |
| --- | --- |
| `alarmSystemArmed` | O firmware considera o sistema armado |
| `alarmTriggered` | Existe um disparo de setor ativo |
| `pulseActive` | O rele GPIO27 esta em um pulso temporizado |
| `alarmTestActive` | O teste temporizado do GPIO14 esta ativo |
| `waitSensorsNormalizationAfterAck` | Um ACK ocorreu e ainda existe setor aberto |
| `scheduleStateInitialized` | A primeira avaliacao da agenda apos o boot foi realizada |
| `previousInsideArmedWindow` | Resultado anterior da avaliacao da janela de agenda |

## 5. Sequencia de Inicializacao

Ao ligar ou reiniciar, o firmware executa esta sequencia:

1. Inicia a serial em `115200` baud e registra o motivo do reset.
2. Inicia o barramento I2C e o LCD.
3. Configura sensores e botoes com `INPUT_PULLUP`.
4. Configura os dois reles inicialmente em `LOW`.
5. Configura LEDs e canais PWM do RGB.
6. Monta o SPIFFS. Se a montagem falhar, tenta formatar e reiniciar.
7. Cria agendas padrao em RAM.
8. Carrega `/config.json` e sanitiza valores e horarios.
9. Carrega `/auth.json` e garante as credenciais em uso.
10. Tenta conectar ao Wi-Fi pelo WiFiManager.
11. Quando necessario, abre o AP `Alarme_Setor_ESP32`, senha `password`.
12. Se nao conectar em 120 segundos, reinicia o ESP32.
13. Inicia mDNS, OTA LAN, NTP, servidor web e OTA Web.
14. Entra no `loop()`.

Durante a primeira avaliacao da agenda, o firmware sincroniza `alarmSystemArmed` com a janela vigente sem gerar pulso no GPIO27. Isso evita um pulso alternador indevido durante o boot. Como nao existe retorno fisico da central, o estado externo deve estar coerente com a agenda nesse momento.

## 6. Horario e Agenda

### 6.1 Hora

O NTP usa `br.pool.ntp.org`, offset fixo de UTC-3 e atualizacao configurada para 60 segundos. O controle de agenda e reavaliado a cada segundo.

O offset e fixo e nao aplica horario de verao automaticamente.

### 6.2 Estrutura das regras

- Agenda semanal: 7 dias, indices `0..6`, seguindo `tm_wday` (`0` = domingo).
- Agenda mensal: 31 dias, indices internos `0..30`.
- Cada dia possui ate 3 janelas.
- Cada janela possui `enabled`, `arm_time` e `disarm_time`.
- Horarios podem ser enviados como `HH:MM` ou `HH:MM:SS`.

### 6.3 Prioridade

A selecao da agenda diaria segue esta ordem:

1. Regra mensal do dia, se houver pelo menos uma janela habilitada.
2. Regra semanal do dia da semana, se houver pelo menos uma janela habilitada.
3. Horario base, chamado `fallback`.

A fonte ativa e exposta pela API como `monthly`, `weekly` ou `fallback`.

### 6.4 Calculo da janela

- Se armar for antes de desarmar, a janela vale no mesmo dia.
- Se armar for depois de desarmar, a janela atravessa a meia-noite.
- O instante de armar e inclusivo.
- O instante de desarmar e exclusivo.
- Se os dois horarios forem iguais, a janela e considerada inativa.

Exemplo de janela noturna:

- Armar: `22:00:00`
- Desarmar: `06:00:00`
- Ativa de 22:00 ate 05:59:59.

## 7. Armamento e Desarmamento pelo GPIO27

O GPIO27 trabalha em pulso com duracao configuravel entre 1 e 60 segundos. O valor padrao e 5 segundos.

### 7.1 Armamento agendado

Quando a agenda muda de fora para dentro de uma janela:

1. `pulseActive` passa para verdadeiro.
2. O GPIO27 vai para `HIGH`.
3. `alarmSystemArmed` passa para verdadeiro.
4. Violacoes anteriores sao apagadas.
5. Um disparo anterior e cancelado e o GPIO14 vai para `LOW`.
6. O evento e registrado com a fonte da agenda.
7. Ao fim da duracao configurada, o GPIO27 volta para `LOW`.

### 7.2 Desarmamento agendado

Quando a agenda muda de dentro para fora de uma janela:

1. `alarmSystemArmed` passa para falso.
2. Violacoes e bloqueio de normalizacao sao apagados.
3. O GPIO14 e desligado.
4. O GPIO27 vai para `HIGH` e gera o pulso de desarmar.
5. Ao fim da duracao configurada, o GPIO27 volta para `LOW`.

A mesma logica atende regras mensais, semanais e fallback.

### 7.3 Pulso manual

O endpoint `/api/pulse` gera um pulso temporizado no GPIO27. Ele nao arma nem desarma o estado logico, nao limpa violacoes e nao desliga um disparo existente. Se ja existir um pulso ativo, responde com HTTP `409`.

## 8. Deteccao dos Setores

Os dois sensores sao contatos ativos em `LOW`.

A deteccao de disparo ocorre somente quando:

- `alarmSystemArmed` e verdadeiro;
- `alarmTriggered` e falso;
- nao existe bloqueio aguardando normalizacao apos ACK.

Quando um ou mais setores estao abertos:

1. O primeiro setor encontrado na ordem 1 a 2 inicia o disparo.
2. O setor, GPIO e instante sao registrados.
3. `alarmTriggered` passa para verdadeiro.
4. O GPIO14 e ligado imediatamente.
5. Enquanto o alarme estiver ativo, novos setores abertos sao adicionados a ordem de violacao.

O log de violacoes guarda os dois setores e ordena por instante. Empates sao ordenados pelo numero do setor.

## 9. Buzina e Ciclo do Alarme

O rele GPIO14 e separado do GPIO27. Ele nao confirma armamento ou desarmamento.

Durante um disparo, o GPIO14 alterna entre:

- ligado pelo tempo `cycle_on`, padrao 500 ms;
- desligado pelo tempo `cycle_off`, padrao 500 ms.

Na pagina web, `Duracao Teste do Alarme` controla apenas o teste manual do GPIO14, e `Duracao Disparo Real` controla o timeout do disparo causado por violacao de setor. Abaixo de cada campo, a pagina mostra o valor convertido em horas, minutos e segundos. O painel de agendamento dos reles GPIO12 e GPIO13 fica recolhido e e aberto pela seta `Mostrar agendamento dos reles`.

Limites aceitos:

| Parametro | Minimo | Maximo | Padrao |
| --- | ---: | ---: | ---: |
| Pulso GPIO27 | 1 s | 60 s | 5 s |
| Ciclo ligado GPIO14 | 100 ms | 5000 ms | 500 ms |
| Ciclo desligado GPIO14 | 100 ms | 5000 ms | 500 ms |
| Timeout do disparo real | 10 s | 7200 s | 120 s |
| Duracao do teste GPIO14 | 1 s | 7200 s | 2 s |

Ao atingir o timeout do disparo real, o GPIO14 e desligado, mas o sistema permanece armado. Se o setor continuar aberto, ele pode provocar novo disparo no ciclo seguinte. A configuracao `alarm_timeout_s` controla o disparo real, enquanto `timeout_s` controla somente a duracao do teste manual do rele GPIO14.

## 10. Reconhecimento ACK

O reconhecimento pode ocorrer pelo botao GPIO5 ou pela API `/api/ack`.

Quando existe disparo:

1. Desliga o GPIO14.
2. Limpa o latch e a lista de violacoes.
3. Mantem o sistema armado.
4. Verifica todos os sensores.
5. Se algum continua aberto, bloqueia novo disparo.
6. O bloqueio e removido somente depois que todos os sensores voltam para `HIGH`.

Pressionar ACK sem disparo apenas desperta temporariamente o LCD; nao altera o estado armado.

## 11. Testes Manuais

### Teste de setor

`GET /api/test-sector?sector=N` le diretamente o GPIO do setor, independentemente de o sistema estar armado. Retorna setor, GPIO, estado booleano e descricao.

### Teste do rele GPIO14

`GET /api/alarm-test` liga o GPIO14 pela duracao configurada em `timeout_s`. O teste e bloqueado se houver alarme ativo. Um disparo real cancela o modo de teste.

### Teste do GPIO27

`GET /api/pulse` usa a duracao configurada do pulso sem alterar `alarmSystemArmed`.

### Agendamento dos reles auxiliares

Na pagina web, a tabela "Agendamento dos Relés GPIO12 e GPIO13" permite configurar cada dia da semana separadamente. Dentro da janela configurada, o respectivo rele permanece em `HIGH`; fora dela, permanece em `LOW`. As agendas dos dois reles sao independentes e comecam desativadas.

### 12.1 LED RGB

A prioridade de exibicao e:

| Prioridade | Estado | Cor | Comportamento |
| ---: | --- | --- | --- |
| 1 | Alarme disparado | Vermelho | Pisca a cada 400 ms |
| 2 | Pulso GPIO27 ativo | Verde | Pisca a cada 400 ms |
| 3 | Teste GPIO14 ativo | Violeta | Pisca a cada 400 ms |
| 4 | Sistema armado | Azul | Fixo |
| 5 | Sistema desarmado | Amarelo | Fixo |

Como o LED e anodo comum, os valores PWM sao invertidos pelo firmware. A cor violeta e produzida pela mistura de vermelho + azul; o amarelo e produzida pela mistura de vermelho + verde.

### 12.3 LCD 20x4

| Linha | Conteudo normal |
| ---: | --- |
| 1 | Versao do firmware |
| 2 | IP ou `Sem WiFi` |
| 3 | Hora atual |
| 4 | Estado, violacao ou mensagem temporaria |

O backlight fica ligado durante eventos criticos ou pelo tempo solicitado. Fora dessas condicoes, e desligado. A duracao normal de retencao e 8 segundos.

## 13. Wi-Fi e Reset

O WiFiManager tenta usar uma rede previamente salva. Sem conexao, abre o portal:

- SSID: `Alarme_Setor_ESP32`
- Senha: `password`
- IP tipico do AP: `192.168.4.1`

Durante o portal, um sensor aberto gera aviso no LCD e no log, mas nao aciona o rele GPIO14.

Para apagar as credenciais Wi-Fi, mantenha o botao GPIO17 pressionado por 8 segundos. O firmware chama `resetSettings()`, desconecta e reinicia.

## 14. Interface Web e APIs

| Metodo | Rota | Funcao | Autenticacao |
| --- | --- | --- | --- |
| GET | `/` | Painel principal | Nao |
| GET | `/diag` | Pagina de diagnostico | Nao |
| GET | `/api/status` | Estado em tempo real | Nao |
| GET | `/api/config` | Configuracao e agendas | Nao |
| GET | `/api/diag` | Diagnostico JSON | Nao |
| GET | `/api/events` | Ultimos eventos | Nao |
| POST | `/api/config/update` | Atualiza fallback e temporizacoes | Basic Auth |
| POST | `/api/schedule` | Atualiza agendas | Basic Auth |
| GET | `/api/pulse` | Pulso manual GPIO27, sem alterar o armamento | Basic Auth |
| GET | `/api/test-sector` | Leitura de um setor | Basic Auth |
| GET | `/api/alarm-test` | Teste GPIO14 | Basic Auth |
| GET | `/api/ack` | Reconhece o alarme | Basic Auth |
| GET/POST | `/update` | OTA Web | Basic Auth |

As respostas de estado e paginas usam cabecalhos para evitar cache.

Se `index.html` ou `diag.html` nao existir no SPIFFS, o firmware entrega uma pagina minima de emergencia compilada no proprio binario.

## 15. Credenciais e OTA

- Painel/API: `admin` / `admin`.
- OTA Web: `admin` / `admin`.
- OTA LAN hostname: `ota_alarme_esp32`.
- OTA LAN: senha aleatoria de 16 caracteres, persistida em `/auth.json`.

As credenciais ativas sao exibidas na serial durante o boot. Nao exponha o ESP32 diretamente a Internet usando `admin/admin`.

## 16. Persistencia

### `/config.json`

Armazena:

- horarios fallback;
- duracao do pulso;
- tempos ligado/desligado do GPIO14;
- timeout;
- agenda semanal;
- agenda mensal.

O carregamento aceita o formato atual com `windows` e o formato antigo com uma janela por dia.

### `/auth.json`

Armazena credenciais do painel, OTA Web e OTA LAN. O firmware sempre restabelece `admin/admin` para painel e OTA Web. A senha OTA LAN e preservada ou gerada se estiver vazia.

### Log de eventos

O log e circular, possui 40 entradas e fica somente em RAM. Ele e perdido ao reiniciar. Cada entrada guarda uptime, hora textual e mensagem.

### Aviso sobre `uploadfs`

O comando `pio run --target uploadfs` grava uma imagem completa do SPIFFS gerada a partir de `data/`. Isso pode apagar `/config.json` e `/auth.json`, pois esses arquivos sao criados em execucao e nao fazem parte da imagem. Depois de atualizar o SPIFFS, confirme novamente agenda, parametros e senha OTA LAN.

## 17. Aplicativo Android

O aplicativo em `android-app/` abre a mesma interface web em uma WebView. Ele salva localmente:

- endereco/IP do ESP32;
- usuario;
- senha.

O celular deve estar na mesma rede do ESP32 ou conectado ao AP do dispositivo. O aplicativo nao replica a logica do alarme; toda a decisao permanece no firmware.

## 18. Build, Upload e Monitor Serial

```powershell
# Compilar firmware
pio run

# Enviar SPIFFS
pio run --target uploadfs

# Enviar firmware
pio run --target upload

# Abrir monitor serial
pio device monitor --baud 115200
```

No VS Code, use `PIO: Upload Completo (FS + FW)` para enviar primeiro o SPIFFS e depois o firmware.

## 19. Procedimento de Teste Recomendado

1. Ligue o equipamento com todos os setores fechados.
2. Confirme versao, IP e hora no LCD/painel.
3. Confira a fonte da agenda e a janela ativa.
4. Configure uma janela curta de teste.
5. Na entrada da janela, confirme pulso no GPIO27, LED azul e estado `ARMADO`.
6. Abra cada setor individualmente e confirme setor, GPIO e disparo do GPIO14.
7. Pressione ACK com o setor ainda aberto e confirme que nao ocorre redisparo imediato.
8. Feche o setor, abra novamente e confirme novo disparo.
9. Aguarde a saida da janela e confirme novo pulso no GPIO27 e estado `DESARMADO`.
10. Teste uma regra mensal no mesmo dia e confirme que ela prevalece sobre a semanal.
11. Reinicie dentro de uma janela e confirme sincronizacao sem pulso GPIO27.
12. Consulte `/diag` e `/api/events` para validar os registros.

## 20. Limitacoes Importantes

- Nao existe entrada de feedback da central externa; o ESP32 nao confirma fisicamente se o pulso GPIO27 foi aceito.
- A sincronizacao no boot nao gera pulso GPIO27 e presume que a central externa ja esta coerente com a agenda.
- O fuso e UTC-3 fixo, sem ajuste automatico de horario de verao.
- O log de eventos nao e persistente.
- O auto-reset pode ser seguido de novo disparo se o sensor permanecer aberto.
- O pulso manual nao altera o estado interno; o armamento e o desarmamento automaticos sao controlados pela agenda.
- Atualizar o SPIFFS pode remover configuracoes criadas em execucao.
