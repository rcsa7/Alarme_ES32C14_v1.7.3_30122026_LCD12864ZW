# Alarme Setor ESP32 (PlatformIO)

Migracao do projeto original `Alarme_Setor_ESP32_v1.5.ino` para estrutura PlatformIO.

Firmware atual: `v1.7.3_28122026`.

- LCD grafico 12864ZW/ST7920 128x64 via SPI por software.
- Ligacoes: CS=GPIO4, SCK=GPIO23, SID=GPIO21.
- Botao de navegacao do LCD em GPIO2; GPIO5 continua como despertar/ACK.
- Nove telas navegaveis: imagem de boas-vindas na tela 1/9 e oito telas de informacao; o ciclo retorna a imagem e alarmes tem prioridade.
- Ao dormir, o LCD preserva a ultima tela selecionada; o primeiro toque apenas o desperta.

## Requisitos

- VS Code
- Extensao PlatformIO IDE
- Placa ESP32

## Build e Upload

1. Abra a pasta deste projeto no VS Code.
2. No PlatformIO, selecione o ambiente `esp32dev`.
3. Execute:
   - Build: `PlatformIO: Build`
   - Upload: `PlatformIO: Upload`
   - Upload SPIFFS (paginas web): `pio run -t uploadfs`
   - Monitor serial: `PlatformIO: Serial Monitor`

**Atencao:** `uploadfs` substitui a particao SPIFFS e pode apagar `/config.json` e `/auth.json`. Faca backup e preserve os arquivos do equipamento na imagem de atualizacao antes de enviar as paginas. Upload apenas do firmware nao atualiza o painel. Feche o monitor serial antes de gravar.

## Estrutura

- `platformio.ini`: configuracao de build
- `src/main.cpp`: firmware principal
- `data/index.html`: painel web do ESP32
- `android-app/`: app Android nativo (WebView) para instalar no celular
- `MANUAL_TECNICO_PROGRAMACAO.md`: arquitetura, linguagens, bibliotecas, metodos e fluxo interno do sistema
- `MANUAL_FUNCIONAMENTO.md`: operacao e uso do equipamento

## App Android

Foi adicionado um projeto Android nativo em `android-app/` para abrir o painel do ESP32 em um aplicativo instalavel.

- APK de debug gerado em `android-app/app/build/outputs/apk/debug/app-debug.apk`
- O app salva IP/URL e credenciais do painel no proprio celular
- Na primeira abertura, pode usar o atalho para `http://192.168.4.1` quando o ESP32 estiver em modo AP

## Changelog

### v1.7.3_28122026

- LCD grafico 12864ZW/ST7920 configurado em SPI por software (CS=4, SCK=23, SID=21).
- GPIO2 configurado como botao de navegacao; LED de status integrado deixa de ser controlado.
- LCD atualizado com nove telas, incluindo a imagem de boas-vindas e a agenda diaria do rele CH4/GPIO13.
- Identificacao oficial atualizada para a revisao de 28/12/2026.
- Firmware validado em ESP32 com conexao Wi-Fi, servidor web e OTA LAN.
- Manuais de funcionamento e programacao atualizados para a revisao vigente.

### v1.7.3_26122026

- OLED SH1106 substituiu o LCD 20x4.
- Conexao I2C mantida em SDA=21 e SCL=23.
- Retencao normal do OLED ajustada para 15 segundos.
- Pressionar ACK ativa o OLED por 15 segundos e executa o reconhecimento do alarme.

### v1.7.2_26122026

- Dia da semana atual exibido no painel web a partir do relogio NTP do ESP32.
- Indicador com uma cor diferente para cada dia: domingo verde e sabado azul.

### v1.7.2_21122026

- Hora atual destacada entre os horarios nas janelas J1 semanais/mensais e na agenda diaria do CH4.

### v1.7.1_091226_md6

- GPIO14: alarme intermitente com auto-reset padrao de 300 segundos.
- CH3/GPIO12: buzina auxiliar intermitente apos 300 segundos da primeira violacao, independentemente do auto-reset do GPIO14; continua ate ACK ou limpeza do estado pela agenda.
- Ciclos das buzinas: padrao de 500 ms ligado e 500 ms desligado, com temporizadores independentes e tempos compartilhados.
- Indicador CH3 na caixa Setores permanece em `ALARME ATIVO` nas pausas da intermitencia.
- CH4/GPIO13 com agenda semanal independente e testes manuais de CH3/CH4.
- OLED SH1106 128x64 com deteccao I2C em `0x3C` e `0x3D`.
- Parametros salvos pelo painel prevalecem sobre os padroes de temporizacao do codigo.

### v1.4-pio

- Versao de firmware atualizada para `v1.4-pio`.
- Energia do OLED ajustada para comportamento por evento, em vez de permanecer ligada continuamente.
- OLED ativado nos eventos de pulso manual, teste manual do rele de alarme, disparo de alarme e configuracao Wi-Fi.
- Mensagens temporarias no OLED adicionadas para eventos de pulso manual e teste de rele, com retorno automatico para a tela de status.
- Fluxo web de teste de pulso (`/api/pulse`) e teste de rele (`/api/alarm-test`) validado com atualizacao visual no OLED.

## Observacoes

- Sistema de arquivos configurado para SPIFFS.
- Interface web servida a partir de `data/index.html` e `data/diag.html`.
- WiFiManager habilitado para provisionamento Wi-Fi.
- OTA web em `/update` (principal) e diagnostico em `/diag`.
- Rotas de controle (`/api/config/update`, `/api/schedule`, `/api/pulse`, `/api/alarm-test`, `/api/relay12-test`, `/api/relay13-test`, `/api/test-sector`, `/api/ack`) e OTA web (`/update`) exigem autenticacao Basic.
- Credenciais web fixas para controle e OTA web: user=`admin` e pass=`admin`.
- Agendamento semanal (7 dias) e mensal (1..31), com ate tres janelas por dia e prioridade semanal > mensal > fallback.
- Funcoes rapidas no painel web para aplicar horarios em lote: semana inteira, dias uteis, fim de semana, mes inteiro e limpar mes.
- Credenciais de controle e OTA sao salvas em `/auth.json` no SPIFFS.
- Apenas a senha OTA LAN e gerada automaticamente quando ausente/vazia e persistida em `/auth.json`; painel e OTA web usam `admin/admin`. As credenciais ativas sao exibidas na serial no boot.
