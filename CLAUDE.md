# Context Lens

Plugin per Claude Code (mod con pannello `/context-lens`) che mostra quali file di istruzioni, memoria e configurazione Claude ha nel contesto. Repository pubblico: https://github.com/Serpe/context-lens

## Struttura

- `.claude-plugin/plugin.json`: manifest del plugin (nome, versione, tipi).
- `.claude-plugin/marketplace.json`: rende il repository un marketplace installabile.
- `hooks/hooks.json`: elenca il modulo da caricare (`./register.tsx`).
- `hooks/register.tsx`: tutto il codice del mod (comando `/context-lens`, eventi, pannello).
- `hooks/register.test.tsx`: test eseguiti con `claude plugin test`.
- `types/index.d.ts`: contratto dei dati tenuti in `$.state`.
- `.claude-plugin/types/` è generata dal motore ed è ignorata da git: non va modificata né committata.

## Regole

- Lingua: testi dell'interfaccia, README e commenti in italiano.
- Il mod osserva soltanto: non deve modificare il prompt né il comportamento di Claude.
- Dopo ogni modifica al codice esegui `claude plugin validate .` e `claude plugin test .`: devono passare prima del commit.
- Se cambia il comportamento, alza `version` in `plugin.json` (semver). Senza una versione nuova `claude plugin update` non vede le modifiche.
- Repository pubblico: niente percorsi personali, email, token o chiavi nei file. Prima di una push esegui la scansione dei segreti sulla cartella.
- Commit con identità `Serpe <Serpe@users.noreply.github.com>`, già impostata in questo repository: non usare altre email.
- Non fare commit né push senza una richiesta esplicita.
- Non modificare la copia installata in `~/.claude/plugins/cache/`: si lavora solo in questa cartella.

## Aggiornare l'installazione dopo una push

```
claude plugin update context-lens@context-lens
/reload-plugins
```

Per provare una modifica prima della push: `claude --plugin-dir <questa-cartella>`.
