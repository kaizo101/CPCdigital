# Projektreview vom 23. Dezember 2026

## Gesamturteil

**Die Offline-Architektur trägt das laufende Refactoring. Der Spielablauf und die Handanalyse haben unterschiedlich gelagerte Qualitätsprobleme.** Der All-in-Stillstand ist der schwerste Befund, weil er die Partie unterbricht. Replay, Text-Export und Sitzungsstatistik können dieselbe Hand unterschiedlich darstellen. Diese Abweichungen sind für ein Produkt relevant, dessen Handanalyse ausdrücklich zum Funktionsumfang gehört. Die frühere Gesamtnote von 7/10 war für den damals geprüften Ausschnitt zu pauschal.

Geprüft wurde der lokale Arbeitsstand inklusive der laufenden Änderungen für v0.8.3, auf Basis von `7d63953`. Die Paketversion steht noch auf `0.8.2`. Der Schwerpunkt lag auf Engine, lokalem Spielablauf, Bot-Kalibrierung, Replay und Build. Der inaktive Server-Prototyp war nur Teil der Build- und Testprüfung.

## Bewertung nach Bereichen

| Bereich | Bewertung und Belege |
| --- | --- |
| Pokerregeln und Auszahlungen | Für 1.200 zufällig erzeugte Showdowns mit je sechs Spielern stimmte die Gewinnerliste inklusive Splits mit einer separat implementierten Fünf-Karten-Wertung überein. Das prüft die Gewinnerermittlung. Die Ablaufprobe mit kurzen Blind-Stacks deckte dagegen 72 Stillstände auf. |
| Session und Zustandsführung | Die vorhandenen Integrationstests prüfen abgebrochene Timer beim Sessionwechsel, Ausweichaktionen bei Bot-Fehlern und die Weitergabe eines Showdowns. Eine zusätzliche 240-Hände-Session im Runner prüfte den durchgängigen Weg von Spielzügen bis zum JSONL-Roundtrip. Das UI erhält bei jeder Zustandsabfrage erneut Kopien der wachsenden Hand- und Ereignislisten. Ob das zu sichtbaren Verzögerungen führt, wurde nicht gemessen. |
| Bots und Kalibrierung | Die Referenzvergleiche stützen die Verhaltensneutralität der getesteten Änderungen. Der zusätzliche Lauf über 36.000 Hände hatte keine blockierenden Verstöße, aber 39 Abweichungen von diagnostischen Zielkorridoren. Die Simulation spielt mit Kalibrierungsprofilen. Sie misst weder die Spielstärke der individuellen Gegner noch, ob sich diese für Menschen glaubwürdig und unterscheidbar spielen. |
| Replay, Export und Statistik | Der JSONL-Debugexport überstand die große Rundreise. Im regulären Replay und Text-Export gehen dennoch Details verloren, weil Blindbeträge und Spielerstatus teilweise aus abgeleiteten Daten rekonstruiert werden. Die Tischstatistik und die Kalibrierung interpretieren einen Limp-Reraise unterschiedlich. |
| Browser, Electron und Android | Browser-Layout und Archiv-Opt-in sind per Chromium geprüft. Der lokale Electron-Produktionsbuild lud über `file:`, stellte die Preload-Brücke bereit und öffnete nach Klick auf „Spiel starten“ den Tisch. Für Android liegen hier Codebefunde und bestehende Projektdokumentation vor. Eine Geräteabnahme war nicht Teil des Reviews. |

[Engine-Handwertung](../../../packages/poker-engine/src/hand-evaluator.ts) · [Runner-Integrationstests](../../../packages/client/src/session/LocalGameRunner.integration.test.ts) · [Runner-Zustandsprojektion](../../../packages/client/src/session/LocalGameRunner.ts#L168) · [JSONL-Codec](../../../packages/client/src/session/session-debug-jsonl.ts) · [Electron-Einstieg](../../../packages/electron/src/main.ts)

## Stärken

- Die Engine liefert die legalen Aktionen und Betragsgrenzen für UI und Bots. Die Tests prüfen unter anderem Chip-Erhaltung, Side Pots, Raise-Rechte und die Trennung von öffentlichen Spielinformationen und privaten Karten. [Engine](../../../packages/poker-engine/src/betting-round.ts) · [Invarianten](../../../packages/poker-engine/src/invariant-smoke.test.ts) · [Informationsgrenzen](../../../packages/poker-engine/src/information-boundary.test.ts)
- Das Refactoring teilt fachliche Verantwortlichkeiten sinnvoll auf. Die Bewegung von Bot-Scoring, Auszahlungslogik, Aufzeichnung und UI aus ihren bisherigen großen Modulen ist anhand deterministischer Referenzläufe überprüfbar. Die Aktionsfolgen prüfen zusätzlich, ob gleichbleibende aggregierte Kennzahlen einzelne Verhaltensänderungen verdecken. [Architektur](../../../ARCHITECTURE.md) · [CI](../../../.github/workflows/ci.yml)
- Replay, strukturierter Debug-Export und gesetzte Seeds erleichtern die Diagnose konkreter Hände. Die Strategie für Tests und Release-Freigaben dokumentiert, welche Prüfungen automatisiert sind und wo manuelle Abnahme erforderlich ist. [Teststrategie](../../../testing/TESTING_STRATEGY.md) · [Kalibrierung](../../../calibration/README.md)

## Schwächen

- `PokerGame` und `LocalGameRunner` umfassen trotz der Auslagerungen rund 1.000 bzw. 900 Zeilen. Der Runner verbindet Engine-Zustand, Bot-Timer, Animationen, Rebuys und Aufzeichnung. Änderungen am Hand-Lebenszyklus haben entsprechend viele Berührungspunkte. [PokerGame](../../../packages/poker-engine/src/game.ts) · [LocalGameRunner](../../../packages/client/src/session/LocalGameRunner.ts)
- Der Formatcheck erfasst eine definierte Auswahl von Dateien. `lint` ergänzt den Client-Typecheck. Der Browser-Smoke-Test deckt Viewports und den Archiv-Opt-in ab, verwendet für die Replay-Ansicht aber einzelne Hände. Für die Navigation und Filterung eines sitzungsübergreifenden Archivs fehlen damit im vorhandenen Smoke-Test wichtige Fälle. [Skripte](../../../package.json) · [Replay-Smoke-Test](../../../scripts/responsive-smoke.mjs#L620)
- Der Client-Build erzeugt ein Hauptbundle von rund 545 kB minifiziert bzw. 151 kB gzip. Vite meldet dafür eine Größenwarnung. Die tatsächliche Startzeit wurde nicht gemessen.

## Bugs

### Hoch · Die Hand bleibt stehen, wenn beide Spieler mit den Blinds all-in sind

**Reproduziert in NLHE und PLO.** Zwei Spieler mit Stacks 8 und 15, fester Dealer auf Sitz 0, Small Blind 10, Big Blind 20. Nach `startHand()` sind beide Spieler all-in. Der Zustand bleibt bei `preflop`, `currentPlayerId` ist `null`, das Board ist leer und das Handprotokoll endet nach dem zweiten Blind. Beide Spieler können keine Aktion ausführen. Eine neue Hand wird als bereits laufend abgewiesen.

Die Engine setzt nach den Blinds eine leere Aktionsqueue, ohne die Setzrunde abzuschließen. Der Runner plant in diesem Zustand keinen Bot-Zug. Bei einer Korrektur sollte auch der Runner den direkt beim Handstart abgeschlossenen Runout und die Auszahlung erfassen und anzeigen. [Engine](../../../packages/poker-engine/src/game.ts#L515) · [Runner](../../../packages/client/src/session/LocalGameRunner.ts#L476)

In einer systematischen Probe mit Stacks von 1, 9, 10, 11, 19, 20, 21, 40 und 200 für die ersten beiden Sitze, jeweils zwei Dealerpositionen und Tischen mit 2, 3, 6 und 9 Spielern trat der Stillstand 36-mal pro Variante auf. Die übrigen 1.224 Hände endeten mit erhaltener Chip-Summe, wenn jeder Spieler checkte oder callte. An den größeren Tischen hatten die übrigen Spieler jeweils 200 Chips. Die Probe ermittelt die Bedingungen für den Fehler. Sie liefert keine Schätzung seiner Häufigkeit im normalen Spiel.

### Mittel · Der Text-Export meldet beim kurzen Blind den ausgeschriebenen Betrag

**Mit regulären Engine-Aktionen reproduziert.** Bei Blinds 10/20 und einem Big-Blind-Stack von 7 protokolliert die Engine korrekt einen Einsatz von 7. Der Text-Export meldet „posts big blind 20.00“. Er rekonstruiert die Blinds aus Sitzposition und Tischkonfiguration. Der Replay-Aufbau kennt die tatsächlichen `BlindPosted`-Ereignisse. Für neue Aufzeichnungen sollten deren Beträge bis zum Text-Export erhalten bleiben. [Text-Export](../../../packages/client/src/session/hand-replay.ts#L159) · [Replay-Aufbau](../../../packages/client/src/session/hand-replay.ts#L482)

### Mittel · Die Sitzung zählt beim Limp-Reraise weder den 3-Bet noch die Gelegenheit

**Mit regulären Engine-Aktionen reproduziert.** Drei Spieler bei Blinds 10/20. Der erste Spieler limpt auf 20, der Small Blind erhöht auf 40, der Big Blind callt, der Limper reraist legal auf 60. Die Sitzungsstatistik erfasst für den Limper VPIP und PFR, aber null 3-Bets und null Gelegenheiten. Sie berücksichtigt eine Gelegenheit nur bei der ersten eigenen Aktion der Hand. Die Kalibrierung erkennt denselben Ablauf anhand der Anzahl vorheriger Raises. Eine gemeinsame Definition würde die abweichenden Werte vermeiden. [Sitzungsstatistik](../../../packages/client/src/session/session-stats.ts#L53) · [Kalibrierungsstatistik](../../../packages/client/src/calibration-metrics.ts#L131)

### Mittel · Ein fehlgeschlagener Archiv-Schreibvorgang sieht wie eine erfolgreiche Speicherung aus

**Per gezielt ausgelöstem `QuotaExceededError` reproduziert.** Das gespeicherte Archiv enthält Hand 1. Beim Hinzufügen von Hand 2 wirft der Speicheradapter beim Schreiben einen Fehler. Die Archivfunktion liefert trotzdem beide Hände für die Anzeige. Nach erneutem Laden ist nur Hand 1 vorhanden. Die aktuelle Sitzung kann weiterhin exportiert werden. Der Fehler betrifft die Rückmeldung über dauerhafte Speicherung. Die Anwendung sollte einen fehlgeschlagenen Schreibvorgang sichtbar machen. [Archivfunktion](../../../packages/client/src/session/hand-replay.ts#L100) · [Archivaufruf](../../../packages/client/src/session/LocalGameRunner.ts#L786)

### Mittel · Archivnavigation verwechselt gleiche Handnummern aus mehreren Sitzungen

**In Chromium reproduziert.** Zwei Handsätze aus verschiedenen Sitzungen tragen dieselbe Handnummer. Beim Öffnen des zweiten Eintrags zeigt der Replayer `1/2` und deaktiviert den Zurück-Pfeil. Die Navigation sucht den ersten Treffer anhand der Handnummer, die bei jeder Sitzung neu beginnt. Die Position des tatsächlichen Eintrags in der gefilterten Liste sollte für Anzeige und beide Pfeile verwendet werden. [Replay-Navigation](../../../packages/client/src/components/HandReplayer.tsx#L391) · [Sitzungsstart](../../../packages/client/src/session/LocalGameRunner.ts#L327)

### Mittel · Der Archivfilter rechnet mit dem Big Blind der gerade geöffneten Hand

**In Chromium reproduziert.** Das Archiv enthält einen Pot von 30 bei einem Big Blind von 2 und einen Pot von 120 bei einem Big Blind von 20. Wird aus der zweiten Hand nach mindestens 10 BB gefiltert, meldet der Replayer `0 Hände`. Die erste Hand entspricht 15 BB und müsste angezeigt werden. Sowohl die Filterliste als auch die Auswahl des ersten Treffers sollten den Big Blind des jeweiligen Eintrags verwenden. [Filterliste](../../../packages/client/src/components/HandReplayer.tsx#L41) · [Erstauswahl](../../../packages/client/src/components/HandReplayer.tsx#L411)

### Niedrig · Replay-Beträge übernehmen die gewählte USD-Anzeige nicht durchgängig

**Im separaten Electron-Fenster reproduziert.** Nach Wahl von USD zeigte der gestartete Tisch Dollarbeträge, das echte Replay-Fenster mit einer Testhand Eurobeträge. Im Overlay sind laut Code Blinds und Aktionsbeträge fest auf EUR formatiert, während Tischbeträge die übergebene Währung verwenden. Dadurch können im selben Replay Euro- und Dollarzeichen erscheinen. [Fensterübergabe](../../../packages/client/src/screens/table-replay.tsx#L17) · [App-Standard](../../../packages/client/src/App.tsx#L45) · [Replay-Formatierung](../../../packages/client/src/components/HandReplayer.tsx#L27)

### Niedrig · Ein Call mit dem letzten Chip erscheint im Replay als gewöhnlicher Call

**Mit regulären Engine-Aktionen reproduziert.** Im Heads-up callt ein Spieler mit Startstack 15 nach dem Small Blind von 10 seine restlichen 5. Die Engine setzt ihn sofort auf `all-in`. Im ersten Replay-Frame hat er null Chips, steht auf `active` und die Aktion lautet `call`. Das Replay prüft den Pakettyp der Aktion, obwohl ein Call den Stack ebenfalls vollständig aufbrauchen kann. Eine vergleichbare Lücke besteht im Replay-Aufbau bei Blind-Ereignissen. [Engine-Call](../../../packages/poker-engine/src/game.ts#L392) · [Replay-Status](../../../packages/client/src/session/hand-replay.ts#L482)

Die Reproduktionen beziehen sich auf den lokalen Arbeitsstand.

## Reihenfolge für die Freigabe

1. Den Handstart mit bereits beendeter Setzrunde bis zur Auszahlung durch Engine und Runner absichern. Der Regressionstest sollte auch prüfen, dass Runout, Handprotokoll, Replay und Statistik genau einmal verarbeitet werden.
2. Blindbeträge und Spielerstatus über die Grenze zwischen Engine und Replay erhalten. Einen Test mit kurzem Blind und All-in-Call über Engine, Replay und Text-Export führen. Die 3-Bet-Definition separat mit einem Limp-Reraise abgleichen.
3. Archivnavigation mit wiederkehrenden Handnummern und Filterung mit unterschiedlichen Stakes als Browserabläufe abdecken. Den fehlgeschlagenen Schreibvorgang unter begrenztem Speicher explizit prüfen.

## Prüfungen

| Prüfung | Ergebnis |
| --- | --- |
| `npm test` | 704 bestanden, 1 als Todo markiert |
| `npm run lint` | Formatcheck und Client-Typecheck bestanden |
| `npm run build` und `npm run build:server` | Beide bestanden. Vite meldet die oben genannte Bundle-Größe. |
| `npm run test:refactor:calibration` | 24 Kombinationen mit je 300 Händen, 0 gemeldete Abweichungen |
| `npm run test:refactor:actions` | 24 Kombinationen mit je 20 Händen, 0 Abweichungen |
| `npm run test:stakes` | NLHE und PLO mit identischen Prüfwerten für Blinds 0,01/0,02 und 10/20 |
| `npm run test:responsive` | Browser-Archiv-Opt-in, vier Tisch-Viewports und drei Replay-Layouts bestanden |

### Ergänzende Prüfungen außerhalb der Testsuite

| Prüfung | Ergebnis |
| --- | --- |
| Heads-up bis Full Ring mit kurzen Blind-Stacks | 1.296 Engine-Konstellationen in NLHE und PLO. 72 Stillstände, sonst korrekte Chip-Summe. Seed `review`. |
| Unabhängige Showdown-Wertung | Je 600 NLHE- und PLO-Showdowns, darunter 41 bzw. 38 Showdowns mit geteiltem Pot, 0 Abweichungen. Die Referenz wertete alle zulässigen Fünf-Karten-Kombinationen nach Kategorie und Tie-Breakern getrennt vom Projekt-Evaluator. Seed `independent-review-showdown-2026-12-23`. |
| Runner mit 240 Händen PLO Full Ring | Spielablauf mit virtuellen Timern und Seed `review-session-01`. Der JSONL-Export ließ sich vollständig zurücklesen und enthielt 240 Hände und 3.297 Bot-Entscheidungen. Der Export hatte 14,23 MB. Der simulierte Speicheradapter mit einer Grenze von 5 MiB hielt die letzten 200 Replays. Das Archiv erreichte im Lauf rund 4,93 MB. |
| Kalibrierung mit unabhängigen Karten- und Aktionsfolgen | `CALIB_HANDS=1500` und `CALIB_SEED_SALT=independent-review-2026-12-23`, jeweils für NLHE und PLO. 12 Kombinationen und 18.000 Hände pro Variante. Keine blockierenden Verstöße. 17 Zielkorridorabweichungen in 11 NLHE-Kombinationen, 22 in allen 12 PLO-Kombinationen. |
| Lokaler Electron-Produktionsbuild | Startseite, Preload-Brücke, Übergang zum Tisch und separates Replay-Fenster mit temporärem Profil geprüft. |

Die Turn-Continuation-Bet-Quote lag 13-mal außerhalb des jeweiligen Korridors. Die zugrundeliegenden Stichproben waren unterschiedlich groß. Der NLHE-Nit am 6-max-Tisch lag mit 4 von 6 Gelegenheiten bei 66,7 % gegenüber 38–46 %. Aussagekräftiger für die weitere Überprüfung ist etwa der NLHE-LAG am Full-Ring-Tisch mit 386 Folds auf 611 Continuation Bets (63,2 % gegenüber 40–48 %). Im PLO-6-max setzte die Calling Station 36 von 175 möglichen Turn-Continuation-Bets (20,6 % gegenüber 25–32 %). Das sind Diagnosewerte aus einem Seed, keine Freigabeverstöße und keine Aussage über die Spielstärke.

Die Prüfungen liefen mit Node 24.18.1 und den lokal installierten Abhängigkeiten. Installationspakete, Android-Gerätetests, Browser außer Chromium, systematische Barrierefreiheit, Geräteleistung und Dependency-Audits wurden nicht verifiziert. Die Messung des Debugexports betrifft Dateigröße und Roundtrip. Sie ersetzt keine Speicher- oder Laufzeitmessung auf einem Mobilgerät.
