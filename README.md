![Gaveta — organizador de arquivos](.github/banner.png)

# Gaveta — organizador de arquivos

[![Testes](https://github.com/CodeWhispering/file-organizer/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/file-organizer/actions/workflows/testes.yml)

Organiza pastas bagunçadas, como Downloads e Área de Trabalho, separando os arquivos por tipo: Imagens, PDFs, Documentos, Planilhas, Instaladores e assim por diante. **Primeiro mostra o que vai fazer**, nunca sobrescreve nem apaga nada e **desfaz** com um clique.

Funciona pela linha de comando e por um painel no navegador, que roda só no seu computador. É feito em Node.js, sem dependências de produção, e funciona no Windows, no Linux e no macOS.

![Gaveta — simulação com os arquivos separados em gavetas por categoria](screenshots/desktop.png)

## O problema

Organizar a pasta de Downloads à mão toma tempo. Os scripts prontos costumam ser perigosos: sobrescrevem o "foto.jpg" que já estava na pasta Imagens, movem o download que ainda não terminou, mexem no documento aberto no Excel e não têm como voltar atrás. O Gaveta trata cada um desses casos:

| Regra | Como funciona |
|---|---|
| **Simular antes** | A simulação mostra cada arquivo e para onde ele vai, agrupado por categoria, com quantidade e tamanho. Mudar uma opção apaga a simulação, então o plano na tela é sempre o que vai acontecer. Ao organizar, o plano é refeito na hora, porque a pasta pode ter mudado |
| **Nunca sobrescreve** | Se o nome já existe no destino, o arquivo ganha " (2)", " (3)"… A comparação ignora maiúsculas, como o Windows. Se aparecer um arquivo novo com o mesmo nome entre a simulação e a execução, o Gaveta escolhe outro nome |
| **Nunca apaga** | Duplicados (mesmo tamanho e mesmo SHA-256) vão para a pasta "Duplicados"; o mais antigo fica na categoria. Só é calculado o hash de arquivos com o mesmo tamanho, o que é rápido mesmo com muitas fotos |
| **Não mexe no que não deve** | Fica de fora: download em andamento (`.crdownload`, `.part`, `.tmp`), temporário do Office (`~$planilha.xlsx`, sinal de documento aberto), arquivos ocultos, `desktop.ini`/`Thumbs.db`, atalhos (links simbólicos) e o que combinar com os seus padrões de "ignorar" |
| **Pastas protegidas** | A raiz do disco, a pasta do usuário inteira e pastas de sistema ou de programas (Windows, Program Files, AppData, /usr…) são recusadas com a explicação |
| **Desfazer de verdade** | Cada execução fica registrada em `<pasta>/.gaveta/historico`. Desfazer devolve cada arquivo ao lugar de origem, só se ele ainda estiver onde foi deixado e com o mesmo tamanho, e sem sobrescrever quem ocupou o lugar. As pastas que o Gaveta criou e ficaram vazias são removidas |
| **Arquivo em uso** | Se um arquivo não pode ser movido (aberto em outro programa, sem permissão), os outros seguem e o motivo aparece |
| **Discos diferentes** | Se origem e destino estão em discos diferentes, o arquivo é copiado, o tamanho é conferido, a data original é mantida e só então a origem é apagada |
| **Data preservada** | Mover não muda a data de modificação. A opção "por data" separa cada categoria por ano (ou ano e mês) |

## Funcionalidades

- **Organizar**:
  - pasta por caminho, pelo navegador de pastas ou pelos atalhos (Downloads, Área de Trabalho, Documentos, recentes);
  - opções:
    - incluir subpastas;
    - separar duplicados;
    - deixar o desconhecido onde está (em vez de mandar para "Outros");
    - separar por data;
  - a simulação mostra gavetas por categoria, com barra de quantidade, a lista de movimentos, os nomes ajustados, os duplicados e o que fica de fora;
  - organizar e desfazer.
- **Histórico**: execuções de cada pasta, com opções usadas, data e desfazer.
- **Categorias**: editar pastas e extensões, criar novas, padrões para ignorar (`*.log`, `rascunho*`), restaurar o padrão. Nomes que o Windows não aceita e extensões em duas categorias são recusados com explicação.

## Linha de comando

```bash
npm run gaveta -- simular "C:\Users\voce\Downloads"
npm run gaveta -- organizar ~/Downloads --duplicados --por-data ano
npm run gaveta -- historico ~/Downloads
npm run gaveta -- desfazer ~/Downloads            # a última execução
```

Com `npm link`, o comando vira `gaveta simular …`.

| Comando | O que faz |
|---|---|
| `simular <pasta>` | Mostra o plano (não mexe em nada) |
| `organizar <pasta>` | Mostra o plano e pergunta antes de mover (`-s` pula a pergunta) |
| `historico <pasta>` | Execuções registradas |
| `desfazer <pasta> [id]` | Devolve os arquivos (padrão: a última execução) |
| `painel` | Abre o painel em http://localhost:3020 |

Opções: `--subpastas`, `--duplicados`, `--sem-outros`, `--por-data ano|mes`. A saída é colorida no terminal; use `NO_COLOR=1` para desligar as cores.

## Painel

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto.

```bash
npm install
npm run build
npm start        # http://localhost:3020
```

O painel **escuta só em 127.0.0.1**. Além disso, a API recusa pedidos sem o cabeçalho `X-Gaveta` e com `Host` que não seja local. Assim, um site aberto no navegador não consegue mover os seus arquivos: um pedido de outro site com cabeçalho próprio exige uma liberação (CORS) que o servidor não dá, e a checagem do Host protege contra DNS rebinding.

Para desenvolver: `npm run dev` (API em :3020 e Vite em :5173).

## Configuração

As categorias, os padrões para ignorar e as pastas recentes ficam em `~/.gaveta.json` (dá para mudar com `CONFIG_FILE`). Veja `.env.example`.

Categorias padrão: Imagens, PDFs, Documentos, Planilhas, Apresentações, Áudio, Vídeos, Compactados, Instaladores, Código (inclusive `.pas` e `.dpr`), Fontes. O resto vai para Outros.

## Tecnologias

- **Node.js 20+** (`node:fs`, `node:crypto`, `node:http`, `node:readline`). Não há dependências de produção.
- O plano é **código puro** (`server/shared/plan.js`): a simulação e a execução usam o mesmo plano, e as regras são testadas sem tocar no disco.
- Infraestrutura HTTP compartilhada pelos projetos desde o #30.
- Painel em JavaScript sem framework, com **Vite**. Fontes Plus Jakarta Sans e Sometype Mono (Fontsource).
- **Vitest** + **jsdom** nos testes.

## Estrutura

```
file-organizer/
├── bin/gaveta.js           # Linha de comando
├── server/
│   ├── shared/plan.js      # Categorias, extensões, nomes livres, duplicados, por data (puro)
│   ├── organizer.js        # Ler a pasta, mover (com EXDEV), registrar, desfazer, pastas protegidas
│   ├── app.js              # API local protegida (Host e X-Gaveta), navegador de pastas
│   └── index.js · http.js
├── src/                    # Painel: main.js, style.css, lib/
└── tests/
```

## Testes

```bash
npm test
```

41 testes:

- **Plano**:
  - categorias;
  - Outros e "deixar onde está";
  - download em andamento, temporário do Office, ocultos e de sistema;
  - **nome repetido com (2), também contra o que já existe e sem diferenciar maiúsculas**;
  - pastas já organizadas;
  - por data;
  - **duplicados**;
  - padrões para ignorar;
  - validação das categorias (nomes que o Windows recusa, extensão repetida).
- **Disco de verdade** (pastas temporárias):
  - pastas protegidas;
  - simular sem mexer;
  - **organizar preservando conteúdo e data, sem sobrescrever, e desfazer tudo**;
  - desfazer sem devolver o que mudou e sem sobrescrever;
  - subpastas, por data e duplicados;
  - atalhos ignorados;
  - **entre discos (EXDEV)**;
  - arquivo em uso;
  - categorias personalizadas.
- **API e linha de comando**:
  - **proteção contra outros sites e DNS rebinding**;
  - simular, organizar, histórico e desfazer;
  - erros explicados;
  - navegador de pastas;
  - CLI com confirmação;
  - o comando de verdade em processo separado.
- **Painel (jsdom)** contra o servidor real numa pasta Downloads de verdade:
  - simulação com duplicados;
  - opção que limpa o plano;
  - organizar e desfazer;
  - pasta perigosa;
  - navegador de pastas;
  - histórico;
  - categoria nova com erro explicado.
- **Infraestrutura HTTP** compartilhada.

## Capturas de tela

As capturas usam uma pasta Downloads de verdade, criada numa pasta temporária com arquivos fictícios. Os arquivos grandes são esparsos: têm o tamanho de verdade sem ocupar o disco.

| Organizado | Histórico | Categorias | Celular |
|---|---|---|---|
| ![Concluído com desfazer](screenshots/done.png) | ![Execuções](screenshots/history.png) | ![Editar categorias](screenshots/rules.png) | ![Simulação no celular](screenshots/mobile.png) |

## Licença

MIT
