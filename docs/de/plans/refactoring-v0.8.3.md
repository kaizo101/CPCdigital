# v0.8.3 — Refactoring-Scope

Status: in Bearbeitung; Verhaltensänderungen bleiben außerhalb dieses Blocks.
Aktueller Fortschritt steht in der englischen Fassung.

Dieses Dokument konkretisiert den technischen Umfang der in der
[Roadmap](../../../ROADMAP.md) bewusst kompakt gehaltenen Version 0.8.3. Alle
Umbauten bleiben verhaltensneutral und werden in getrennten Commits
durchgeführt.

## Fachliche Modulgrenzen

- `game.ts`: Showdown-Logik, Player-Management und Betting-Round in eigene
  Module trennen.
- `bot-action-scoring.ts`: als kleine öffentliche Fassade erhalten;
  Preflop-, NLHE-Postflop-, PLO-Postflop-, Risiko-/Candidate-Gate- und
  gemeinsame Scoring-Verantwortlichkeiten auslagern. Parameter,
  Auswahlgrenzen und Verhalten bleiben unverändert.
- `LocalGameRunner.ts`: Sessionsteuerung, Replay-/History-Erfassung,
  Bot-Timing und Exportanbindung voneinander trennen.
- `session-debug-record.ts`: Schema, Komprimierung, JSONL-Codec und
  plattformspezifischen Download beziehungsweise Android-Streaming trennen;
  Exportformat v4 und Abwärtskompatibilität bleiben unverändert.
- `simulation.ts`: Kalibrierungsziele/-profile, Simulationslauf,
  Statistik/Invarianten und Reporting trennen, damit Release-Gates nicht mit
  Botstrategie gekoppelt bleiben.
- `TableScreen.tsx`: auf Tisch-Orchestrierung reduzieren und Replay-, Export-
  sowie Overlay-Steuerung in abgegrenzte Hooks oder Komponenten auslagern.
  `ActionButtons.tsx` anschließend nur entlang bestehender Darstellungs-,
  Betrags- und Aktionsgrenzen teilen.

## Tests und gemeinsame Helfer

- Große Bot-Tests entlang der neuen fachlichen Module aufteilen,
  insbesondere `bot-pipeline.test.ts` und `bot-action-scoring.test.ts`;
  Regressionen weder verschieben noch durch breitere Assertions ersetzen.
- NLHE-/PLO-Handevaluation auf tatsächlich gemeinsame Board-, Draw- und
  Made-Hand-Helfer prüfen. Variantenregeln bleiben getrennt, wenn sie nicht
  identisch sind.
- `bot-params.ts` bleibt zusammen, solange die Datei überwiegend deklarative
  Konfiguration enthält; Größe allein ist kein Trennungsgrund.
- Integrationstests für die durchgehende Pipeline Engine →
  `LocalGameRunner` von Blinds bis Showdown ergänzen.
- Empty-State, Bust-zu-Ende und schnelle Sessionneustarts als Randfälle
  absichern.

## Architektur- und Konventionsdokumentation

- Nach der Modultrennung den tatsächlichen Bot-Datenfluss für externe
  Entwickler anhand einer konkreten Entscheidung dokumentieren: öffentliche
  Engine-Sicht und Handverlauf, Variantenbewertung, objektiver Kontext,
  skillabhängige Wahrnehmung, Scoring/Modifier und Kandidatenauswahl. Dabei
  Datenbesitz, Informationsgrenzen und NLHE-/PLO-spezifische Annahmen benennen;
  die Kurzskizze in `DEV.md` bleibt bis dahin nur ein Einstieg.
- Die Betrags- und Zustandskonventionen der Engine an den neuen Modulgrenzen
  knapp festhalten: Geldeinheit und Rundung, Street-Gesamtbetrag eines Raise
  gegenüber zusätzlich zu zahlendem Call, live Pot gegenüber gewinnbarem Pot,
  Main-/Side-Pot-Beiträge und Zuständigkeit für Aktionsreihenfolge. Die
  Beschreibung gegen bestehende Typen und Grenzfalltests verifizieren, nicht
  allein aus Bezeichnern ableiten.

## Fachlich notwendige Bereinigung

- Veraltete Bot-Dateien wie `bot.ts` und doppelte Helfer entfernen.
- Das ruhende `server`-Paket klar vom v1-Buildpfad getrennt halten und seine
  v2-Schnittstellenannahmen dokumentieren.
- Prettier-Konfiguration in einem separaten mechanischen Commit einführen und
  dokumentierte Format- sowie Lint-Befehle ergänzen.
- Den Produktions-Bundle beim 0.8.3-Cut erneut messen. Ausgangswert im
  aktuellen Build ist ein Hauptchunk von **541,78 KB minifiziert / 149,96 KB
  gzip** (frühere 0.8.2-Messung: 522,03 / 144,55 KB) bei
  einer allgemeinen Vite-Warnschwelle von 500 KB. Nur entlang ohnehin
  entstehender fachlicher Grenzen dynamisch aufteilen und Start-/Replaypfad
  danach in Electron sowie Android prüfen. Die Warnschwelle nicht lediglich
  erhöhen; unter 500 KB zu kommen ist ohne messbaren Laufzeitnutzen kein
  eigenes Release-Gate.

## Verhaltensneutrales Gate

- Workspace-Tests, Produktionsbuild und Stake-Invarianz bleiben nach jedem
  strukturellen Commit grün.
- Der deterministische Kalibrierungs-Snapshot bleibt exakt identisch; ein
  Ergebnis lediglich innerhalb der Warn- oder Fehlertoleranzen genügt nicht.
- Öffentliche Fassaden, Debugformat v4, Replayarchive und bestehende
  Persistenzdaten bleiben kompatibel.
- Die aktionsbasierte Bet-Level-Korrektur gehört in 0.8.4, weil sie
  Entscheidungen verändern kann; sie darf nicht in einer verhaltensneutralen
  Modulverschiebung versteckt werden.

## Licence clarity and release authenticity

This part of the former German plan is superseded. See the maintained
[English scope](../../en/plans/refactoring-v0.8.3.md#licence-clarity-and-release-authenticity)
for the narrower SPDX task and optional future release practices.
