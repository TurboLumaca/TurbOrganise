# TurbOrganise

Clone di Notion per uso personale. Next.js 16 (App Router), React 19, Tailwind 4, BlockNote 0.57, Prisma 6 su **Neon Postgres**.

## Database

- Il datasource Prisma è `postgresql`. Il client (`src/generated/prisma`) usa il driver adapter `@prisma/adapter-pg`
  (`engineType = "client"`): nessun query engine binario, nessun file SQLite.
- La connessione arriva **solo** dalla variabile d'ambiente server `DATABASE_URL` (connection string di Neon,
  progetto `nclone`). Non creare file `.env`: impostala nell'ambiente di esecuzione (hosting o shell).
- Migrazioni in `prisma/migrations`. Per applicarle: `DATABASE_URL=… npx prisma migrate deploy`.
- Il database parte vuoto: nessun dato demo e nessuna pagina template.

## Accesso

- Un solo proprietario. Alla prima visita `/login` chiede nome, email e password e crea il proprietario
  con un workspace personale vuoto; dopo, il setup è chiuso e si entra con email e password.
- Facoltativo: `OWNER_EMAIL` limita il setup a quella email.
- La sessione è un token casuale in un cookie `httpOnly` (`nclone_session`, 30 giorni), salvato come hash
  nella tabella `sessions`. L'id utente non arriva mai dal client.
- Profilo (nome, email, password) e «Esci» sono in Impostazioni.

## Uso in team

- Impostazioni → Membri: inviti per email con ruolo (Admin, Editor, Lettore), inviti in attesa revocabili, cambio ruolo, rimozione, «Esci» dal workspace.
- Ruoli: il Proprietario fa tutto; l'Admin gestisce membri e inviti ma non nomina altri admin; l'Editor legge e modifica le pagine condivise col workspace; il Lettore legge e commenta. Una condivisione puntuale «Può modificare» su una pagina vale anche per un lettore.
- L'invito è un link `/invite/<token>` valido 7 giorni: chi non ha account lo crea lì, chi ce l'ha accede e accetta (l'email deve coincidere).
- Email: con `RESEND_API_KEY` (e `MAIL_FROM`, es. `TurbOrganise <inviti@tuodominio.it>`) l'invito parte via Resend; senza, l'app mostra il link da copiare. `APP_URL` (facoltativa) fissa l'indirizzo usato nei link.
- Condivisione di una pagina: solo con membri del workspace, livello modificabile dal pannello Condividi.

## Funzioni aggiunte (P1)

- **Editor**: colonne 2–5 (menu «/» o trascinando un blocco sul bordo sinistro/destro di un altro),
  trascinamento di un blocco dentro un elenco espandibile (sulla sua riga), trascinamento di blocchi
  su una pagina della barra laterale (li sposta in fondo a quella pagina).
  Le colonne usano `@blocknote/xl-multi-column` (licenza GPL-3.0 o commerciale: va bene per uso personale).
- **Proprietà**: Email, Telefono, File (caricati nella tabella `files`, max 4 MB), Relazione, Formula
  (`prop("Prezzo") * prop("Quantità")`, `if`, `concat`, `round`, `dateBetween`…), Creato il, Creato da,
  Ultima modifica, ID (progressivo per database, prefisso facoltativo).
- **Viste con nome** (`pages.databaseViews`): aggiungi, rinomina, duplica, riordina (menu o trascinamento),
  elimina; ogni vista ricorda layout, filtro, ordinamento e colonne nascoste.
- **Righe e schede**: riordino con trascinamento (tabella senza ordinamento attivo, board anche tra colonne),
  selezione multipla (casella, Maiusc+clic per un intervallo, Esc per annullare) con Imposta stato, Duplica, Elimina.
- **Barra laterale**: trascina una pagina sopra/sotto un'altra per riordinare, al centro per metterla dentro.
- **Pagina**: copertina (colori, immagine caricata o link), backlink sotto il titolo,
  Indietro/Avanti con Ctrl+[ e Ctrl+] (⌘[ e ⌘] su Mac) o con le frecce in alto.

## Sviluppo

```bash
npm install
DATABASE_URL=postgresql://… npm run dev        # porta 8080
```

## Test

Usano un database **di prova vuoto**, mai quello di produzione:

```bash
DATABASE_URL=postgresql://…/db_di_prova BASE_URL=http://localhost:8080 npm test   # API
BASE_URL=http://localhost:8080 node scripts/p0-e2e.mjs                            # browser: regressioni
BASE_URL=http://localhost:8080 node scripts/p1-e2e.mjs                            # browser: funzioni P1
npx tsx scripts/formula-tests.mts                                                 # formule
```
