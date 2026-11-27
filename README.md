# Postwoman

Cliente HTTP local para Windows, acessado pelo navegador. O aplicativo usa um servidor Node.js no próprio computador; não é necessário Electron nem servidor externo.

## Executar

Requisitos: Windows, Node.js 22.12 ou superior e npm.

Execute `start.cmd` para preparar o aplicativo e criar o atalho único **Postwoman** na área de trabalho (com ícone transparente, que inicia o servidor e abre diretamente a janela da PWA quando instalada). Ele instala as dependências quando necessário, prepara o build e inicia o servidor local em segundo plano, sem manter o terminal aberto. Na primeira instalação é necessário acesso à internet. O Chrome precisa estar instalado.

Nas próximas vezes, abra pelo atalho **Postwoman** na área de trabalho ou pelo arquivo `start-hidden.vbs`: eles iniciam o servidor se necessário e abrem o aplicativo. Quando o Chrome encontrar a PWA instalada para a mesma porta, abrirá sua janela própria; caso contrário abrirá o navegador para instalação. Ao fechar a última aba ou janela da PWA do Postwoman, o servidor em segundo plano é encerrado automaticamente após alguns segundos (mantendo-se ativo em recarregamentos ou quando houver outras abas abertas). Para encerrar o servidor manualmente a qualquer momento, execute `stop.cmd` (ou `npm run stop`). Para manter o servidor sempre em segundo plano mesmo após fechar a janela, defina a variável de ambiente `POSTWOMAN_AUTO_STOP=0`. Falhas de inicialização são exibidas e registradas em `%APPDATA%\postgirl\startup.log`.

### Atualização automática via GitHub

Se a pasta do projeto for um clone Git (`git clone ...`) conectado a um branch remoto no GitHub, o Postwoman verifica automaticamente se há novos commits ao ser aberto pelo atalho **Postwoman**, por `start-hidden.vbs` ou por `start.cmd`:

1. Executa `git fetch` (com timeout de 8 segundos por padrão) e compara com o branch remoto (`@{u}`).
2. Se houver atualizações fast-forward (`git pull --ff-only`), baixa as alterações, executa `npm ci` quando `package.json` ou `package-lock.json` forem alterados, recompila com `npm run build` e reinicia automaticamente o servidor em segundo plano, se houver um ativo.
3. Se estiver sem rede, sem Git, com alterações locais não commitadas ou com branch divergente, a atualização é ignorada com segurança e o aplicativo abre normalmente na versão atual. Se o build falhar após o pull, o código é revertido automaticamente (`git reset --hard`) para o commit anterior e o motivo é registrado em `%APPDATA%\postgirl\startup.log`.
4. Para desativar a atualização automática temporariamente ou permanentemente, defina a variável de ambiente `POSTWOMAN_AUTO_UPDATE=0`.

### Instalar como aplicativo

Com o Postwoman aberto no Chrome, escolha **Instalar aplicativo**, quando esse botão aparecer, ou use a opção de instalar aplicativo no menu do navegador. Ao executar `start.cmd` (ou `create-shortcut.vbs`), o atalho único **Postwoman** na área de trabalho é configurado para iniciar o servidor e abrir a janela da PWA automaticamente, sem duplicidade de ícones. Uma instalação anterior no Edge precisa ser instalada novamente no Chrome para abrir como aplicativo.

Após uma atualização da imagem do aplicativo, o navegador pode levar algum tempo para atualizar o ícone da PWA instalada. Se o ícone antigo permanecer, feche e reabra o aplicativo ou reinstale a PWA pelo navegador.

Como alternativa, em um terminal na pasta do projeto:

```powershell
npm install
npm run build
npm start
```

Nesse modo, mantenha o terminal aberto; use `Ctrl+C` para encerrar. `npm test` executa os testes automatizados. Ao executar `start.cmd` novamente para atualizar o build, encerre antes o servidor em segundo plano pelo Gerenciador de Tarefas ou terminando a sessão do Windows.

## Uso

Crie uma collection e uma requisição, edite URL, parâmetros, headers, autenticação e body e selecione **Enviar**. Salve explicitamente para persistir outras alterações; enviar e importar também salvam o estado atual. A seção de variáveis permite criar ambientes e selecionar o ambiente ativo. Para editar variáveis de uma collection, selecione uma requisição pertencente a ela antes de abrir essa seção.

Ao selecionar requisições na collection, elas são abertas em abas; alterne entre elas sem perder as edições ou respostas. Fechar uma aba não exclui a requisição. As abas e respostas são temporárias e não são restauradas após recarregar a página; salve as alterações das requisições.

Respostas JSON são exibidas com indentação; outros conteúdos permanecem como recebidos. Arraste o canto inferior direito do corpo da resposta para ajustar sua altura. Use **Copiar conteúdo** para copiar o texto exibido.

Use as setas ao lado das collections e pastas para expandir sua hierarquia. Requisições aparecem na raiz ou dentro de suas pastas e subpastas. No menu **⋯** de cada pasta, crie requisições, renomeie, mova ou exclua a pasta. Para criar subpastas, use `/` no nome, por exemplo `Pasta / Subpasta`. O estado de expansão é temporário e as collections existentes ficam fechadas ao abrir ou recarregar a página.

Para configurar a autenticação compartilhada, expanda a collection e clique em **Autorização**. Na aba **Autenticação** de cada requisição, escolha **Herdar da collection**, uma autenticação própria ou **Nenhuma**. Novas requisições herdam a collection; requisições antigas mantêm sua configuração anterior. Salve as alterações.

Variáveis usam `{{nome}}`. A prioridade é ambiente ativo, collection e global. Variáveis ausentes impedem o envio. Formulários URL-encoded e form-data são editados como pares de chave/valor. Para arquivos form-data, escolha o arquivo local antes do envio: o conteúdo fica somente na memória do navegador e precisa ser selecionado novamente após recarregar a página. O limite é 10 MiB por arquivo e 20 MiB por operação enviada ao servidor local.

OAuth 2.0 suporta Client Credentials, Password Credentials e Authorization Code com PKCE. Configure as URLs, client ID, segredo, autenticação do cliente no corpo ou no cabeçalho, e escopos; para Password Credentials, informe também usuário e senha. Por padrão, ao enviar, Client Credentials e Password Credentials obtêm um token quando ele está ausente, expirou ou foi obtido com outra configuração ou ambiente; desmarque **Obter token automaticamente** para usar somente a opção manual **Obter token**. Para Authorization Code, a obtenção automática é desativada por padrão e, se ativada, pode abrir o navegador para autorização. O navegador usa um callback `http://127.0.0.1` com porta dinâmica e caminho `/callback`; o provedor precisa permitir esse callback. A espera termina após dois minutos. O token obtido é salvo no escopo configurado. A expiração automática depende do `expires_in` informado pelo servidor; se ele não for informado ou o token for inserido manualmente, use **Obter token** para renová-lo. A aplicação não reenvia chamadas automaticamente após erro 401. Password Credentials é um fluxo legado; prefira alternativas mais seguras quando o provedor oferecer suporte.

## Importação do Postman

Importe JSON de collection Postman v2.1 ou de ambiente exportado pelo Postman. Além de selecionar um arquivo, é possível usar **Colar JSON** para importar o texto de uma collection v2.1 (até 10 MiB). Para ambientes, use a importação por arquivo. Cada importação cria uma cópia e apresenta avisos. Basic, Bearer, API Key, ausência explícita de autenticação e OAuth 2.0 nos fluxos suportados são importados na collection e nas requisições; requisições sem autenticação própria herdam a collection. Para usar uma collection OAuth importada anteriormente como não suportada, importe o JSON novamente. Variáveis da collection referenciadas pela senha, segredo do cliente ou token OAuth importado são marcadas como secretas. A autenticação explícita de uma pasta é copiada para as requisições que a herdam, sem manter vínculo com a pasta. Fluxos OAuth não suportados, envio de token na URL e parâmetros adicionais nas chamadas de autenticação não são importados e bloqueiam o envio. Scripts não são executados e respostas salvas não são importadas. Arquivos de form-data importados precisam ser selecionados novamente; parâmetros desativados presentes na URL importada devem ser conferidos. Não há compatibilidade completa com o Postman.

## Armazenamento e limites

Para preservar os dados existentes, o SQLite continua em `%APPDATA%\postgirl\postgirl.sqlite`, o local usado pelo aplicativo antes da mudança de nome. Credenciais de autenticação e valores de variáveis marcadas como secretas são criptografados com a proteção DPAPI do Windows para esse usuário. Sem essa proteção, o aplicativo apresenta erro ao salvar ou ler segredos; mover o banco para outro usuário ou computador não garante acesso aos segredos. A abertura de dados criptografados por uma instalação anterior do Electron depende da compatibilidade com DPAPI e não foi verificada nesta máquina; preserve uma cópia do banco antes de migrar.

O servidor escuta apenas em `127.0.0.1:48372` e exige uma chave de acesso, preservada entre inicializações para que o aplicativo instalado continue funcionando. Se a porta estiver ocupada, encerre a outra instância ou defina a variável de ambiente `POSTWOMAN_PORT` antes de iniciar. Mantenha a porta escolhida: ao alterá-la, será necessário instalar a PWA novamente. O endereço exibido no terminal contém a chave: não o compartilhe. Ela é protegida pelo Windows em `%APPDATA%\postgirl\session.key` e também armazenada no navegador para uso pela PWA. Extensões com acesso à página e outros processos executados pelo usuário ainda podem acessar os dados. Use apenas uma instância do Postwoman por vez para evitar conflitos de gravação.

URLs, headers, corpos, nomes e variáveis não marcadas como secretas podem ser armazenados sem criptografia. O arquivo JSON original importado não é alterado. O histórico contém apenas nome, método, horário, duração e status ou categoria de erro; não armazena URLs, headers ou corpos. Evite colocar segredos no nome da requisição.

O cliente valida TLS por padrão. Se o certificado não corresponder ao endereço ou não for confiável, prefira corrigir o endereço ou o certificado do servidor. Excepcionalmente, em **Configurações** gerais, é possível desativar a verificação TLS para todas as requisições, redirecionamentos e chamadas de token OAuth; isso permite interceptação de senhas e outros dados. Salve as alterações para manter essa opção. A autorização aberta no navegador segue as configurações de segurança do navegador. A antiga opção por requisição deixa de ser aplicada e não é automaticamente expandida para todas as chamadas.

O cliente segue até 10 redirecionamentos e não encaminha headers entre origens; redirecionamentos entre origens que preservariam um body e redirecionamentos HTTPS para HTTP são bloqueados. O tempo limite é de 30 segundos e a resposta é limitada a 10 MiB. Não há execução de scripts, sincronização, gerenciamento de cookies ou suporte garantido a respostas binárias.
