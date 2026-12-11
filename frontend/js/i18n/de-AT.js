// All user-facing texts (Austrian German). Edit freely; keys are used in code.
// Syntax: {name} = parameter, {count:Einzahl|Mehrzahl} = word picked by the number "count".

export default {
  // --- App frame
  "app.title": "SQL-Bühne",
  "app.tagline": "Schau zu, wie deine Abfrage die Zeilen bewegt.",
  "app.demoBadge": "Demo",
  "app.demoNote": "Demo mit vorbereiteten Beispielen. Alle Daten sind erfunden.",
  "app.loading": "Beispiel wird geladen …",
  "app.loadError": "Das Beispiel konnte nicht geladen werden. Läuft die Seite über einen Webserver (nicht per Doppelklick)?",

  // --- Query panel
  "query.heading": "Abfrage",
  "query.example": "Beispiel",
  "query.editorLabel": "SQL-Abfrage (Oracle)",
  "query.run": "Ausführen",
  "query.modified": "Geändert – drück „Ausführen“, um die Abfrage abzuspielen.",
  "query.backendNeeded": "Eigene Abfragen brauchen das lokale Backend mit Oracle-Verbindung (kommt in einer späteren Version). In der Demo kannst du die Beispiele ausführen.",
  "query.matchedExample": "Das ist das Beispiel „{title}“ – wird abgespielt.",

  // --- Prediction
  "prediction.heading": "Deine Vorhersage",
  "prediction.question": "Wie viele Zeilen kommen am Ende heraus?",
  "prediction.inputLabel": "Anzahl Zeilen",
  "prediction.submit": "Tipp abgeben",
  "prediction.invalid": "Bitte gib eine ganze Zahl ab 0 ein.",
  "prediction.locked": "Dein Tipp: {guess}. Spiel die Animation bis zum Ende ab!",
  "prediction.correct": "Richtig! Es {actual:kommt|kommen} {actual} {actual:Zeile|Zeilen} heraus.",
  "prediction.wrong": "Knapp daneben: Dein Tipp war {guess}, heraus {actual:kommt|kommen} {actual} {actual:Zeile|Zeilen}.",
  "prediction.again": "Neuer Tipp",

  // --- Stage
  "stage.heading": "Bühne",
  "stage.label": "Bühne: Jede Figur ist eine Zeile.",
  "stage.more": "+{count} weitere",
  "stage.moreLabel": "{count} weitere {count:Zeile|Zeilen} nur in der Tabelle",
  "stage.shelf": "FROM {table}",
  "stage.sieve": "WHERE {condition}",
  "stage.result": "Ergebnis",
  "stage.pit": "aussortiert",
  "stage.sortAscText": "A bis Z",
  "stage.sortDescText": "Z bis A",
  "stage.sortAscNumber": "klein bis groß",
  "stage.sortDescNumber": "groß bis klein",
  "stage.cut": "nur die ersten {rows}",
  "stage.legend": "Farbe der Figuren = {column}",
  "stage.legendOther": "andere",
  "stage.legendNull": "NULL",
  "stage.figure": "{tag}",
  "stage.figureBadge": "{tag}, {column}: {badge}",
  "stage.figureRemoved": "{label} (aussortiert)",
  "stage.figureNull": "NULL – kein Partner",
  "stage.figureCount": "{label}, kommt {count}-mal vor",
  "stage.house": "Haus {label}",
  "stage.houseNull": "NULL",
  "stage.join": "{sql}",

  // --- Controls
  "controls.label": "Abspielsteuerung",
  "controls.restart": "Von vorne",
  "controls.back": "Schritt zurück",
  "controls.play": "Abspielen",
  "controls.pause": "Pause",
  "controls.forward": "Schritt vor",
  "controls.speed": "Tempo",
  "controls.speedValue": "{speed}×",
  "controls.steps": "Schritte",
  "controls.stepOf": "Schritt {current} von {total}",

  // --- Clause names on chips
  "clause.FROM": "FROM",
  "clause.JOIN": "JOIN",
  "clause.WHERE": "WHERE",
  "clause.GROUP_BY": "GROUP BY",
  "clause.HAVING": "HAVING",
  "clause.SELECT": "SELECT",
  "clause.DISTINCT": "DISTINCT",
  "clause.ORDER_BY": "ORDER BY",
  "clause.FETCH": "FETCH",

  // --- Intermediate result table
  "table.heading": "Zwischenergebnis",
  "table.caption": "Nach {clause}: {rows} {rows:Zeile|Zeilen}",
  "table.resultCaption": "Endergebnis: {rows} {rows:Zeile|Zeilen}",
  "table.status": "Status",
  "table.statusKept": "bleibt",
  "table.statusRemoved": "fällt raus",
  "table.statusUnmatched": "ohne Partner (NULL)",
  "table.droppedRight": "Nicht im Ergebnis (kein Partner): {names}",
  "table.why": "Warum?",
  "table.rowLimit": "Es werden nicht alle Zeilen angezeigt (Zeilenlimit erreicht).",
  "table.empty": "Keine Zeilen.",

  // --- Explanation
  "explain.heading": "Was passiert hier?",
  "explain.oracleHint": "Oracle-Tipp",

  // --- Step explanations (keys come from the step files)
  "step.from": "FROM holt alle {rows} {rows:Zeile|Zeilen} der Tabelle {table} auf die Bühne. Jede Figur ist eine Zeile.",
  "step.where": "WHERE prüft jede Zeile mit {condition}. Nur wenn die Bedingung wahr ist, kommt die Figur durchs Sieb: {kept} {kept:bleibt|bleiben}, {removed} {removed:fällt|fallen} raus.",
  "step.select": "SELECT legt fest, welche Spalten im Ergebnis stehen: {columns}. Die Zeilen bleiben dieselben – nur ihr Namensschild ändert sich.",
  "step.orderBy": "ORDER BY sortiert die Zeilen nach {keys}. Erst jetzt hat das Ergebnis eine feste Reihenfolge.",
  "step.fetch": "FETCH FIRST {rows} ROWS ONLY behält nur die ersten {rows} {rows:Zeile|Zeilen}; {removed} {removed:fällt|fallen} weg.",

  "step.join.inner": "INNER JOIN verbindet jede Zeile mit den passenden Zeilen aus {table} ({condition}). {matched} {matched:Paar entsteht|Paare entstehen}; {removed} {removed:Zeile|Zeilen} ohne Partner {removed:fällt|fallen} weg.",
  "step.join.left": "LEFT JOIN verbindet über {condition} und behält alle Zeilen der linken Seite: {matched} {matched:Paar|Paare}, {unmatched} {unmatched:Zeile|Zeilen} ohne Partner – dort ist {table} NULL. Zeilen aus {table} ohne Partner ({removed}) fallen weg.",
  "step.join.right": "RIGHT JOIN verbindet über {condition} und behält alle Zeilen aus {table}: {matched} {matched:Paar|Paare}, {unmatched} {unmatched:Zeile|Zeilen} aus {table} ohne Partner – dort ist die linke Seite NULL. Linke Zeilen ohne Partner ({removed}) fallen weg.",
  "step.join.full": "FULL JOIN verbindet über {condition} und behält alle Zeilen beider Seiten: {matched} {matched:Paar|Paare} und {unmatched} {unmatched:Zeile|Zeilen} ohne Partner, jeweils mit NULL auf der anderen Seite.",
  "step.join.cross": "Ohne Join-Bedingung wird jede Zeile mit jeder Zeile aus {table} kombiniert (Kreuzprodukt): {left} × {right} = {rows} Zeilen.",

  // --- Oracle hints
  "hint.where.nullComparison": "Ein Vergleich mit NULL ist weder wahr noch falsch, sondern „unbekannt“. WHERE lässt nur Zeilen durch, bei denen die Bedingung wahr ist – deshalb fällt die Zeile mit NULL raus.",
  "hint.where.isNull": "Auf NULL prüfst du mit IS NULL bzw. IS NOT NULL. „= NULL“ ist nie wahr.",
  "hint.orderBy.defaultAsc": "Ohne ASC oder DESC sortiert Oracle aufsteigend (ASC).",
  "hint.orderBy.nullsFirstDesc": "Bei DESC stellt Oracle NULL-Werte standardmäßig an den Anfang (NULLS FIRST), bei ASC ans Ende. Mit NULLS FIRST bzw. NULLS LAST kannst du das selbst festlegen.",
  "hint.orderBy.tieBreaker": "Bei gleichen Werten entscheidet die zweite Sortierspalte. Ohne sie ist die Reihenfolge gleicher Werte nicht festgelegt.",
  "hint.select.alias": "Mit AS gibst du einer Spalte einen neuen Namen (Alias). Ohne Anführungszeichen zeigt Oracle den Namen in Großbuchstaben.",
  "hint.expr.nvl": "NVL(x, ersatz) liefert den Ersatzwert, wenn x NULL ist. TO_CHAR macht aus der Zahl einen Text, damit beide Werte denselben Datentyp haben.",
  "hint.expr.case": "CASE prüft die WHEN-Zweige der Reihe nach, der erste wahre gewinnt. „note = 5“ ist bei NULL nicht wahr – deshalb braucht es den eigenen Zweig mit IS NULL.",
  "hint.fetch.oracleVersion": "FETCH FIRST gibt es in Oracle ab Version 12c. In älteren Versionen verwendet man ROWNUM.",
  "hint.fetch.orderFirst": "FETCH FIRST schneidet erst nach dem Sortieren ab. Ohne ORDER BY wäre nicht festgelegt, welche Zeilen „die ersten“ sind.",

  "hint.join.innerDrops": "INNER JOIN zeigt nur Zeilen, die auf beiden Seiten einen Partner haben. Wer keinen hat, fehlt im Ergebnis – ohne Fehlermeldung.",
  "hint.join.outerNull": "Bei einem OUTER JOIN füllt Oracle die fehlende Seite mit NULL. Dieses NULL steht nicht in der Tabelle, es heißt „kein Partner gefunden“.",
  "hint.join.full": "FULL JOIN ist LEFT JOIN und RIGHT JOIN zusammen: Niemand geht verloren.",
  "hint.join.oraclePlus": "(+) ist die alte Oracle-Schreibweise für OUTER JOINs. Das (+) steht bei der Tabelle, die mit NULL aufgefüllt wird – hier entspricht das einem LEFT JOIN. In neuem Code schreibt man besser ANSI-JOINs.",
  "hint.join.crossProduct": "Ein Komma zwischen Tabellen ohne passende Bedingung im WHERE ergibt ein Kreuzprodukt. Das ist meistens ein Fehler – die Zeilenzahl wächst sehr schnell.",
  "hint.join.joinIsInner": "Nur JOIN (ohne Zusatz) ist in Oracle ein INNER JOIN.",
  "hint.join.chain": "Bei mehreren JOINs arbeitet Oracle sie der Reihe nach ab: Das Ergebnis des ersten JOINs wird mit der nächsten Tabelle verbunden.",

  // --- Row notes
  "note.where.nullIsUnknown": "{column} ist NULL → Bedingung unbekannt",
  "note.join.noPartner": "kein Partner in {table}",

  // --- Errors
  "error.heading": "Da stimmt etwas nicht",
  "error.original": "Originalmeldung von Oracle",
  "error.noSteps": "Weil die Abfrage einen Fehler hat, gibt es nichts abzuspielen. Die markierte Stelle im SQL zeigt, wo Oracle gestolpert ist.",
  "error.fromNotFound": "Oracle hat bei {token} das Wort FROM erwartet. Meistens fehlt ein Komma zwischen zwei Spalten: Ohne Komma liest Oracle das zweite Wort als neuen Namen (Alias) für die erste Spalte.",

  // --- Values
  "value.null": "NULL",
};
