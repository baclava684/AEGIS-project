# Obsidian

The vault keeps its structure ([organisation](../OBSIDIAN-ORGANISATION.md)). The tree suggested for this project (`00-System`, `01-Market-Intelligence`…) was **not** applied: the vault already has
numbered folders for the same subjects, and moving them would break the links of the user.

| Suggested | Already there |
|---|---|
| 00-System | `16_Technique`, `00_Home` |
| 02-Company-Research | `01_Entreprises`, `03_Resultats` |
| 03-Macro-Intelligence | `08_Macro_Secteurs` |
| 04-News-and-Sentiment | `09_Actualites` |
| 05-Quantitative-Research | `07_Strategies`, `11_Apprentissage` |
| 07-AI-Knowledge | `01_Entreprises/AI-SUMMARY--<ticker>.md`, next to the company |
| 08-Data-Archives, 09-System-Logs | SQLite and its backups: raw data and logs do not belong in notes |

## Generated note

One note per company, rewritten in place: no pile of files. It starts with a warning, names its model, links each statement to a numbered source, and counts the statements refused. Its type is
`ai_brief`; its `HUMAN` block belongs to the user, like in every note.

The words of the model are reduced to plain text first: they can neither close a block of the note nor add a link. A vault that is closed or locked puts the note in the existing queue, and the summary
stays in the database.

## Reading

The index reads the notes and never writes in them. What AEGIS wrote and what the user wrote are two documents, with two authors. The technical folders, the templates, the archives and the generated
notes are left out.
