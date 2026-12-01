# Context Lens

Un pannello per Claude Code che mostra quali file di istruzioni, memoria e configurazione Claude ha davanti mentre lavora, e quando li usa. Funziona nel terminale e nell'estensione per VS Code.

Mostra una mappa di ciò che è nel contesto, non quale file abbia influenzato una singola risposta.

## Uso

Scrivi `/context-lens` per aprire il pannello. Non si apre mai da solo. Ha tre schede (tasti 1, 2, 3):

1. **Timeline**: i file caricati ora, raggruppati per livello (utente, progetto, locale, memoria, annidati, settings, skill, subagenti), con i token e la cronologia turno per turno.
2. **Griglia**: file per turni, con un simbolo per ogni evento (caricato, annidato, letto, scritto, skill, subagente). Nelle superfici grafiche è un'immagine SVG, nel terminale è testo.
3. **Albero**: le cartelle dalla home al progetto, con lo stato di ogni file.

Cliccando un file si apre un'anteprima e il pulsante **Apri in VS Code**.

Il pannello si apre di lato solo nel terminale a schermo intero largo almeno 110 colonne; altrove (estensione VS Code, terminale classico, finestra stretta) Claude Code lo mette in basso, sopra il prompt. In quel caso il pannello è più basso e compatto: anteprima ridotta e timeline limitata agli ultimi due turni (la griglia li mostra tutti).

## Cosa traccia

- CLAUDE.md di utente, progetto e sottocartelle, CLAUDE.local.md e i file importati con `@`
- i file di memoria automatica (`~/.claude/projects/.../memory/`)
- i file `settings.json` e `.mcp.json`
- le skill caricate e i subagenti avviati
- le letture e le scritture di questi file con gli strumenti Read, Edit, Write, Bash e PowerShell

AGENTS.md compare come "presente, non caricato", perché Claude Code lo legge solo se un CLAUDE.md lo importa con `@AGENTS.md`.

## Limiti

- Lo storico vale solo per la sessione corrente.
- Nei comandi Bash e PowerShell riconosce solo i file nominati esplicitamente.
- "Apri in VS Code" richiede il comando `code` nel PATH.
- Il mod osserva soltanto: non modifica il prompt né il comportamento di Claude.

## Installazione

Ci sono due modi. Il risultato è lo stesso: scegli quello che ti è più comodo.

### Da GitHub

Da un terminale con Claude Code, scrivi al prompt:

```
/plugin install context-lens --marketplace Serpe/context-lens
```

Claude Code chiede di aggiungere il marketplace (rispondi `y`) e poi di scegliere lo scope di installazione.

Se il repository è privato, il computer deve avere accesso a GitHub con un account autorizzato a leggerlo.

### Da una cartella locale

Da una cartella locale che contiene questo mod:

```
claude plugin install context-lens --marketplace <percorso-della-cartella> --scope user
```

## Licenza

MIT, vedi il file LICENSE.
