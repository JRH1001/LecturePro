# Lecture Pro

Zotero-Markierungen → fertige Vorlesungs-Zusammenfassung in Obsidian. 

🇬🇧 [English version](README.md) · Oberfläche und erzeugte Notizen gibt es auf **Deutsch und Englisch** (Einstellung „Sprache“, Standard: wie Obsidian).

## Installation
1. `main.js` und `manifest.json` aus dem [neuesten Release](../../releases/latest) in einen neuen Ordner `<Vault>/.obsidian/plugins/lecture-pro/` laden (oder mit [BRAT](https://github.com/TfTHacker/obsidian42-brat) über dieses Repository installieren, oder aus dem Quellcode bauen, siehe Entwicklung).
2. Obsidian: Einstellungen → Community-Plugins → *Lecture Pro* aktivieren.
3. Sprache wählen (Einstellungen → Lecture Pro → Sprache; „Automatisch“ folgt Obsidian). Sie gilt auch für die erzeugten Notizen („Bsp.:“ / „Ex.:“, Quellen-Fußzeile, Datumsformat) und die Standard-Tags/-Ordner beim ersten Start.
4. Verbindung (Plugin-Einstellungen), danach immer **„Verbindung testen“** klicken:
   - **Zotflow-Reader / Handy / Tablet:** Modus **Web**. Nur den Lese-API-Key einfügen (zotero.org/settings/keys) – die User-ID trägt der Test automatisch ein.
   - **Zotero-Dateien per WebDAV:** zusätzlich WebDAV-URL (wie in Zotero, ohne `/zotero`), Benutzer, Passwort eintragen. Nötig für Bilder im Web-Modus; der Test prüft die Datei der letzten Vorlesung auf dem Server.
   - **Zotero-Reader am PC:** Modus **Lokal**; in Zotero Einstellungen → Erweitert → „Andere Anwendungen auf diesem Computer dürfen mit Zotero kommunizieren“ aktivieren. Bilder werden von der Platte gelesen (WebDAV egal).
   - API-Key und WebDAV-Passwort liegen in Obsidians SecretStorage (pro Gerät, nicht im Vault/data.json) – am zweiten Gerät neu eintragen.

## Farben: Markierungen = Struktur, Unterstreichungen = Inhalt
Gefüllte Markierungen decken eine Seite schnell zu, Unterstreichungen lassen sie lesbar. Deshalb tragen die beiden Werkzeuge unterschiedliche Bedeutungen. Zotero hat pro Werkzeug eine eigene Farbpalette, und dieselben Ziffern (**1–8**) wechseln die Farbe in beiden. Alles ist pro Werkzeug in den Einstellungen änderbar, und jede Farbe kann jede Rolle bekommen (z. B. eine Unterstreichungsfarbe als Überschrift).

**Markierungen (Alt+1) – Struktur**
| Taste | Farbe | Rolle |
|---|---|---|
| 1 | Gelb | Überschrift 1 |
| 2 | Rot | Überschrift 2 |
| 3 | Grün | Überschrift 3 |
| 4 | Blau | Überschrift 4 |
| 5 | Violett | Fakt (Ersatz) |
| 6 | Magenta | Beispiel (Ersatz) |
| 7 | Orange | **Titel (h0)** = Haupt-Thema: gibt der Notiz den Namen (keine Überschrift im Text). Mehrere Titel in einem PDF (Buch) → im Export-Dialog unter „Abschnitte“ **auswählbar** |
| 8 | Grau | ignoriert |

**Unterstreichungen (Alt+2) – Inhalt**
| Taste | Farbe | Rolle |
|---|---|---|
| 1 | Gelb | **Fakt** → Stichpunkt (Standard) |
| 2 | Rot | **Fett** → `**wichtig**` |
| 3 | Grün | **Beispiel** → Stichpunkt mit „**Bsp.:**“ |
| 4 | Blau | **Definition** → Stichpunkt mit „**Def.:**“ |
| 5 | Violett | **Offene Frage** → Aufgabe zum Abhaken `- [ ] **Frage:** …` (mit Obsidian-Suche oder dem Tasks-Plugin sammeln) |
| 6, 7 | Magenta, Orange | Fakt |
| 8 | Grau | ignoriert |

## Workflow in der Vorlesung
1. **Alt+2** → Unterstreichen-Werkzeug, **1** → Gelb. Ab jetzt nur noch Fakten unterstreichen – das PDF bleibt lesbar.
2. Fett / Beispiel / Definition / offene Frage: Taste **2 / 3 / 4 / 5**, unterstreichen, Taste **1** zurück zu Gelb.
3. Neue Folie/Thema: **Alt+1** (Markieren), Taste **1–4** für die Überschriftsebene, Folientitel markieren, **Alt+2** zurück zum Unterstreichen. Tipp: Folientitel *vor* der Vorlesung markieren, dann verlässt du das Unterstreichen-Werkzeug nie.
4. Der Prof sagt etwas Zusätzliches: Annotation anklicken → Kommentar.
5. Abschweifung: **Alt+3** (Sticky Note) an die Stelle. Zeile 1 `!Überschrift`, dann `- Punkt` pro Zeile.
6. Bild: **Alt+5** (Rechteck) um den Ausschnitt; Kommentar = Bildunterschrift (Farbe egal).

*Die Tastenkürzel stammen aus dem Quellcode des Zotero-Readers (Zotflow-Fork) und sollten im Reader gegengetestet werden – besonders, ob sich jedes Werkzeug seine eigene Farbe merkt, wenn du zurückwechselst. Am Tablet tippst du die Farben in der Werkzeugleiste.*

Nach der Vorlesung: Ribbon-Icon 🎓 oder Befehl **„Vorlesung aus Zotero importieren“** → Enter (zuletzt bearbeitete PDF steht oben). Die Notiz wird neu angelegt, bestehende Notizen werden **nie überschrieben**.

## Export-Dialog
Nach der Auswahl der Vorlesung erscheint ein Dialog. **Enter = sofort erstellen** (eine Notiz mit allen Markierungen). Darunter, eingeklappt, **„Erweitert“**. Der **Bereich** bestimmt, was entsteht:

| Bereich | Ergebnis |
|---|---|
| **Alles** | eine Notiz. Name = einzige Titel-Markierung (Taste 7), sonst PDF-Name |
| **Seiten** | eine Notiz aus PDF-Seitenzahlen, z. B. `1-5, 8, 12-` („12-“ = bis Ende) |
| **Abschnitte** | **du wählst per Häkchen**, welche Abschnitte exportiert werden – je Abschnitt eine Notiz, Dateiname = Abschnittstitel |

**Abschnitte** stammen wahlweise aus den **Titel-Markierungen** (Taste 7; Inhalt vor dem ersten Titel = „… (Vorspann)“) oder aus dem **Inhaltsverzeichnis des PDFs** (Lesezeichen; Ebene wählbar, das PDF wird dafür geladen). Es ist nichts vorgewählt, außer es gibt nur einen Abschnitt mit Inhalt. Für **eine gemeinsame Notiz aus mehreren Kapiteln** nimm „Seiten“.

Weitere Optionen (werden als Standardwerte gemerkt): Bilder einbinden · **Bildauflösung** (Niedrig 144 dpi · Standard 216 dpi · Hoch 288 dpi · Sehr hoch 432 dpi; zu große Ausschnitte werden automatisch begrenzt) · Seitenverweise (keine / an Überschriften / an jedem Punkt) · Quellen-Fußzeile · Zotero-Tags übernehmen · Zielordner · Notiz öffnen.

## Abschnitts-Modus: Stichpunkte oder Absätze (optional)
Statt jeden Stichpunkt einzeln umzuformulieren, fasst der **Abschnitts-Modus** die markierten Stichpunkte jeder Überschrift zu **einem gegliederten Stück Notizen** zusammen – nur aus deinen Stichpunkten. Wähle *Umformulier-Modus → Pro Abschnitt* im Export-Dialog oder in den Einstellungen (braucht ein Chat-Modell: Ollama, Hugging Face, OpenAI-kompatibel; nicht T5). Die **Ausgabeform** bestimmt, was herauskommt:

- **Strukturierte Stichpunkte (Standard):** Die Notizen bleiben eine Stichpunktliste, aber eine aufgeräumte: Zusammengehöriges wird ein Oberpunkt mit Unterpunkten (Details, Bedingungen, Beispiele, deine eigenen Anmerkungen, bis zu drei Ebenen), Doppeltes wird zusammengelegt, die Reihenfolge ist logisch (Definition → Eigenschaften → Beispiel → Folgerung), definierte Begriffe sind **fett**, die Formulierung ist knapp und telegrammartig statt in ganzen Sätzen. In der Notiz sind es ganz normale Gliederungspunkte, Falten und Navigation funktionieren wie gewohnt.
- **Fließtext:** zusammenhängende Absätze (zwei bis fünf Sätze, kurze Aufzählungen bei drei oder mehr gleichartigen Punkten).

Alles Weitere (Gruppierung, Pipeline, Prüfungen, Aktivitätscenter) funktioniert für beide Formen gleich.

**Welche Stichpunkte ein Absatz werden:** Eine Überschrift oder ein Bild beendet eine Gruppe; ein langer Abschnitt wird in Gruppen von höchstens *N Stichpunkten* geteilt (Einstellung, Standard 8, bevorzugt bei einem Seitenwechsel; verschachtelte Kommentare bleiben immer bei ihrem Stichpunkt). Die Schalter „Was umformuliert werden soll“ entscheiden, welche Stichpunkte einbezogen werden; offene Fragen und ausgeschlossene Arten bleiben Stichpunkte, direkt nach dem Absatz. Winzige Gruppen bleiben unangetastet.

**Was pro Absatz passiert (mehrere Modellaufrufe):**
1. **Planen** – das Modell entscheidet, wie die Stichpunkte gruppiert und geordnet werden (z. B. Definition → Eigenschaft → Beispiel) und ob eine kurze Aufzählung passt; jeder Stichpunkt muss verwendet werden.
2. **Schreiben** – die Stichpunktliste (oder der Text) unter Beachtung der Rollen der Zeilen: definierte Begriffe **fett**, Beispiele als Beispiele eingeführt, eigene Kommentare als Anmerkung gekennzeichnet, Formeln als `$…$`, keine erfundenen Begründungen, dieselbe Sprache wie die Stichpunkte.
3. **Prüfen** – ein zweiter Aufruf beurteilt jeden Satz gegen die Stichpunkte („belegt / teilweise / nicht“) und nennt fehlende Stichpunkte.
4. **Überarbeiten** – wurde etwas gefunden, bekommt das Modell die genaue Mängelliste und schreibt neu; die beste Fassung aller Runden bleibt.

**Qualität** legt fest, wie viel davon läuft: *Schnell* (schreiben, eine Korrektur falls die Prüfungen etwas finden; 1–2 Aufrufe), *Ausgewogen* (alle vier Schritte, eine Überarbeitung; 3–5 Aufrufe), *Gründlich* (bis zu zwei Überarbeitungen; 3–7 Aufrufe). **Thinking** schaltet zusätzlich das eingebaute Reasoning des Modells ein, wo es eines hat (Qwen 3.x, Gemma 4, gpt-oss, DeepSeek-R1 …; deutlich langsamer); ohne übernimmt die Pipeline selbst das „Nachdenken“. Lehnt ein Modell das Thinking-Flag ab oder verbraucht es sein ganzes Budget damit, fällt das Plugin auf einen normalen Aufruf zurück.

**Prüfung auf Erfundenes.** Neben dem Prüf-Aufruf läuft jeder Text durch regelbasierte Checks ohne Modell: Eine Zahl, die nicht in den Stichpunkten steht, oder ein Text, der überwiegend aus neuen Wörtern besteht, **verwirft den Absatz** (deine Stichpunkte bleiben, wie sie sind); eine geänderte Formel, ein Satz aus nicht belegten Wörtern, ein ausgelassener Stichpunkt (oder eine ausgelassene Zahl/Formel) und ein deutlich längerer Text werden als **Warnungen** neben dem Ergebnis im Aktivitätscenter gezeigt und lösen eine Überarbeitung aus. Nichts wird stillschweigend erfunden oder geht verloren: Mit *Quell-Stichpunkte behalten* (Standard) folgt jedem Absatz ein eingeklapptes Callout mit den ursprünglichen Stichpunkten.

**Im Aktivitätscenter** ist jede Gruppe (Absatz oder Stichpunktliste) eine Zeile: links die Quell-Stichpunkte, rechts der Text, der aktuelle Schritt (plant / schreibt / prüft / überarbeitet), die Zahl der Modellaufrufe und die Befunde als ⚠-Zeilen. Du kannst einen Absatz von Hand bearbeiten (Strg/Cmd+Enter speichert, Enter macht einen Zeilenumbruch), ausschalten (die Stichpunkte bleiben) oder **neu schreiben lassen** (eine deutlich andere Fassung; die letzten zwei Fassungen bekommt das Modell mit). Der Absatz-Modus läuft immer im Aktivitätscenter.

## Formeln als LaTeX
Keine Zeit, in der Vorlesung perfektes LaTeX zu tippen? Tipp es schlampig (oder gar nicht) und lass das Plugin aufräumen. Beide Schritte laufen beim Export, in Markierungen, Kommentaren und Notizen:

1. **Regelbasiert, sofort, ohne KI** (Standard an, „Formeln automatisch als LaTeX setzen“): erkennt `x^{1-p}`, `\sum_{i=1}^{n} x_i`, `E = mc^2`, `p<1`, `x_i`, `(a+b)^2 = a^2 + 2ab + b^2` sowie PDF-Reste wie `x²`, `σ²`, `∑`, `≤`, `√` und schreibt sie als `$…$`. Unicode-Symbole und griechische Buchstaben werden zu LaTeX-Befehlen, ausgeschriebenes `alpha` in einer Formel zu `\alpha`, `%` zu `\%` (sonst beginnt ein MathJax-Kommentar). Fließtext, `snake_case`, Code, Links und alles, was schon in `$…$` steht, bleibt unberührt; ein zweiter Durchlauf ändert nichts.
2. **KI für den Rest** (Standard an, „Restliche Formeln per KI in LaTeX setzen“, braucht ein Chat-Modell wie Ollama / Hugging Face / OpenAI-kompatibel – nicht T5): Passagen, die danach noch Formel-Ähnliches enthalten (`alpha <= 1`, `sum x_i`, `U = R I`, vom PDF zerrissene Formeln wie `x 1−p`), gehen mit der Anweisung ans Modell, **nur die Schreibweise zu ändern**. Das funktioniert auch bei ausgeschalteter „KI-Umformulierung“ und für jede Art von Passage (offene Fragen, kurze Kommentare, …). Bleibt nichts übrig, wird kein Modell aufgerufen.

**Eigene Begriffe** (Einstellungen → Lecture Pro → Formeln): ein Eintrag pro Zeile, entweder `Begriff` oder `Begriff => \latex`, z. B. `integral => \int`, `int => \int`, `lim => \lim`, `dx`. Groß-/Kleinschreibung egal, ein Wort pro Begriff, `#` beginnt einen Kommentar. Mit LaTeX-Ziel wird der Begriff in erkannten Formeln ersetzt (`int_0^1 f(x) dx` → `$\int_0^1 f(x) dx$`) und die KI darf ihn so schreiben (`integral` = `int` = `\int` = `∫` für das Sicherheitsnetz). Ein Begriff ohne Ziel ist ein Hinweis: Passagen mit ihm gehen an die KI, in einer Formel bleibt er stehen wie getippt. Ein Begriff allein im Fließtext wird von den Regeln nie zur Formel gemacht.

**Sicherheitsnetz:** Die Antwort wird nur übernommen, wenn nach Abzug der Schreibweise (`x²` = `x^{2}`, `∑` = `\sum`, `1/n` = `\frac{1}{n}`) Wörter, Buchstaben und Zahlen identisch sind, die `$` paarig stehen und kein `$$`-Block und kein `\( \)` vorkommt. Sonst bleibt das Original. Der Prüfdialog zeigt die Änderungen wie jede andere KI-Änderung.

## KI-Umformulierung (optional)
Standardmäßig aus. Beim Export kann jeder markierte **Fakt und jedes Beispiel** einzeln umformuliert werden, damit ein mitten im Satz markiertes Bruchstück grammatikalisch korrekt und ohne das PDF verständlich wird. Aktivieren im Export-Dialog („Erweitert → KI-Umformulierung“), einrichten unter Einstellungen → Lecture Pro → KI-Umformulierung.

**Welcher Stil? (Analyse der vier Stile)**

| Stil | Entscheidung |
|---|---|
| Telegrammstil (nur Inhaltswörter) | **nicht angeboten** – verliert zu viel, Beziehungen („verursacht“, „wird begrenzt durch“) werden mehrdeutig |
| Nominalstil (Nomen statt Verben) | für **Überschriften** – ideal für Titel, versteckt aber die Beziehung in Fakten |
| Elliptischer Stil + Blockhaltestil (weglassen, was sich ergänzen lässt; Kernverb/Beziehung behalten) | **Standard für Fakten und Beispiele** („Stichpunkt“) – kompakt, korrekt, für sich verständlich |
| Vollsatz | optional – am sichersten zum eigenständigen Lesen, aber am längsten |

**Anbieter** (unter *Anbieter*; das Modell ist wählbar, „Auswählen“ listet, was der Server anbietet):
- **Ollama (lokal)** – empfohlen; alles bleibt auf deinem Rechner. Zugeschnitten auf **Qwen 3.5 35B-A3B** (`qwen3.5:35b-a3b`: schnell, weil nur etwa 3 Mrd. Parameter pro Token aktiv sind, das ganze Modell muss aber in den Speicher passen) und **Gemma 4** (`gemma4:12b`, `gemma4:26b`, `gemma4:e4b`, `gemma4:31b`) – siehe „Modellprofile“. Unter *Modell-Vorgabe* wählen, danach einmal `ollama pull <Name>`.
- **Hugging Face (Inference Providers)** – OpenAI-kompatibler Chat-Router (`router.huggingface.co/v1`), Token mit Recht „Make calls to Inference Providers“ nötig. Der markierte Text wird an Hugging Face gesendet.
- **OpenAI-kompatibler Server** – LM Studio, llama.cpp-Server, vLLM, …
- **T5 (lokal, Python-Server)** – siehe unten; lässt T5-Modelle komplett auf deinem Rechner laufen.
- **T5 / Text-zu-Text-Endpoint (experimentell)** – sendet `{"inputs": …}` an eine Endpoint-URL (`{model}` wird ersetzt), z. B. einen eigenen Hugging-Face-Inference-Endpoint. Ehrlicher Hinweis: Der kostenlose HF-Router liefert T5 meist nicht mehr aus, T5 in Ollama konnte ich nicht bestätigen, und Flan-T5 ist für Deutsch schwach und kopiert gern den Prompt – Instruktions-Chatmodelle sind für diese Aufgabe die bessere Wahl.

#### Lokale Modelle nach Hardware
Unter *Modell-Vorgabe* wählen, dann einmal mit `ollama pull <modell>` laden. Benötigt ein aktuelles Ollama (ab 0.17.1).

| RAM | Vorgabe / Modell | Download | Deutsche Zusammenfassung¹ | Deutsches Leseverständnis¹ | Erfundene Inhalte² |
|---|---|---|---|---|---|
| 4 GB | `qwen3.5:2b-q4_K_M` | 1,9 GB | 31,7 | 57,5 | nicht getestet |
| 4 GB | `granite4:micro` | 2,1 GB | **36,1** | 54,3 | nicht getestet |
| 8 GB | `qwen3:4b-instruct-2507-q4_K_M` | 2,5 GB | nicht getestet | 55,4 | nicht getestet³ |
| 8 GB | `qwen3.5:4b` | 3,4 GB | siehe⁴ | siehe⁴ | nicht getestet |
| 16 GB | `qwen3:8b` | 5,2 GB | 34,5 | 55,4 | 4,8 % |
| 16 GB | `gemma3:12b` | 8,1 GB | 34,4 | 54,8 | **4,4 %** |
| 32 GB | `mistral-small3.2:24b` | 15 GB | 36,0 | **64,9** | nicht getestet³ |

¹ [EuroEval](https://euroeval.com) Deutsch, Stand April 2026: chrF3++ auf MLSUM-de und F1 auf GermanQuAD, mehr ist besser. Gemessen an den Originalgewichten, nicht an den 4-Bit-Versionen von Ollama. Der Zusammenfassungswert misst die Nähe zu einem Referenztext, nicht die Quellentreue.
² [Halluzinations-Ranking von Vectara](https://github.com/vectara/hallucination-leaderboard), 30. November 2026, englische Zusammenfassungen, weniger ist besser.
³ Verwandte Versionen wurden getestet: das erste Qwen 3 4B mit 5,7 %, Mistral Small 2501 mit 5,1 %.
⁴ EuroEval hat Qwen 3.5 4B mit **eingeschaltetem** Denkmodus getestet; das Plugin schaltet ihn aus, die Werte gelten hier also nicht.

**Zum Einstieg:** 4 GB: Granite 4 Micro. 8 GB: Qwen 3 4B Instruct, dann mit Qwen 3.5 4B vergleichen. 16 GB: Gemma 3 12B. 32 GB: Mistral Small 3.2. Keines davon wurde an deutschen Vorlesungsnotizen gemessen, also selbst prüfen: `OLLAMA_MODEL=granite4:micro npm run compare`, danach `bench/out/` lesen.

Auf schwacher Hardware den Modus **pro Stichpunkt** nutzen und die parallelen Anfragen auf 1 setzen. Nicht den einfachen Tag `qwen3:4b` verwenden: Er denkt immer, deshalb können die Umformulierungen leer bleiben.

**Sampling je Familie** (erster Versuch / „neu schreiben“): Qwen 0,3 / 0,7, Gemma 0,3 / 1,0, Granite 0 / 0,5, Mistral Small 0,15 / 0,5. Alle mit 4096 Token Kontext pro Stichpunkt.

### Lokales T5 (eigener Rechner, keine Cloud)
Der Anbieter **„T5 (lokal, Python-Server)“** lässt ein Modell der T5-Familie auf deinem Rechner laufen. Das Plugin bringt einen kleinen Server mit (`t5_server.py`, lauscht nur auf `127.0.0.1`) und startet ihn für dich (nur Desktop-App).

1. Python 3 installieren und einmalig die Pakete: `python -m pip install transformers torch sentencepiece`
2. Einstellungen → Lecture Pro → KI-Umformulierung → Anbieter **T5 (lokal, Python-Server)**, Modell wählen (Standard `google/flan-t5-base`; besser: `google/flan-t5-large`; mehrsprachig: `bigscience/mt0-large`; oder ein lokaler Ordner mit eigenem feinabgestimmtem T5).
3. **Python-Einrichtung prüfen** (nennt das fehlende Paket), dann **Modell testen**. Der erste Start lädt das Modell einmalig herunter (flan-t5-base ≈ 1 GB, large ≈ 3 GB) – eine Fortschrittsmeldung zeigt die Zeit.
4. Mit „Server automatisch starten“ (Standard) startet der Server beim ersten Export mit KI-Umformulierung und endet mit Obsidian; sonst Starten/Beenden in den Einstellungen.

Alles bleibt auf deinem Rechner, es wird kein Text versendet. Kann der Server nicht starten (Paket fehlt, Port belegt, Modell nicht gefunden), nennt die Meldung den Grund, und die Notiz wird mit dem Originaltext exportiert. Ehrlicher Hinweis zur Qualität: Flan-T5 folgt Anweisungen, ist aber deutlich schwächer als moderne Chatmodelle, besonders auf Deutsch – probiere bei schwachen Ergebnissen `bigscience/mt0-large` oder ein Ollama-Modell. Die Schutzprüfungen (Zahlen, Formeln, Abkürzungen) gelten für jeden Anbieter.

**Modellprofile (Qwen 3 / 3.5, Gemma 4):** Der Modellname wird automatisch erkannt (überschreibbar unter *Modellprofil*), und die Anfragen sind auf die Familie abgestimmt:
- **Denkmodus aus** bei Qwen 3 / 3.5, die standardmäßig „denken“ (Ollama `think: false`; bei OpenAI-kompatiblen Servern `chat_template_kwargs.enable_thinking = false`. Lehnt ein Server solche Felder ab, wird die Anfrage schlicht mit größerem Token-Budget wiederholt). Gemma 4 denkt nur auf Wunsch, dort gibt es nichts abzuschalten.
- **Sampling:** Der erste Versuch ist fast deterministisch (Temperatur 0,3; er wird zwischengespeichert und in der Vorschau verglichen), „Neu umschreiben“ nutzt die Herstellerempfehlungen – Qwen Temperatur 0,7 / top_p 0,8 / top_k 20, Gemma 4 Temperatur 1,0 / top_p 0,95 / top_k 64. Die für Qwen empfohlene Presence-Penalty ist bewusst weggelassen: Bei einer 15-Wörter-Umformulierung würde sie das Modell davon abhalten, Begriffe der Passage selbst wiederzuverwenden.
- **Ollama:** kleiner fester Kontext (4096 Tokens; große Standardwerte verschwenden Speicher, und ein geänderter Kontext lädt das Modell neu) und das Modell bleibt 30 Minuten geladen (ein 20-GB-Modell pro Passage zu laden wäre absurd).
- In Markdown verpackte Antworten (`**…**`) werden ausgepackt. Alle anderen Modelle bekommen die Anfragen genau wie bisher.

**Was umformuliert wird:** standardmäßig Fakten und Beispiele; Überschriften (Nominalstil), Kommentare/Bildunterschriften und Sticky-Note-Zeilen lassen sich in den Einstellungen dazuschalten. Passagen unter N Wörtern (Standard 3) bleiben unverändert.

**Aktivitätscenter (standardmäßig an, „Aktivitätscenter während der KI-Arbeit“ im Export-Dialog):** Der Dialog öffnet sich, sobald die KI startet, und zeigt, was gerade passiert – die Phase (z. B. „Lokaler Server startet …“), einen Fortschrittsbalken, **verstrichene Zeit, Durchschnittszeit pro Passage, geschätzte Restzeit**, die Zähler (umformuliert / unverändert / fehlgeschlagen / von Hand) und das Modell. Alle Passagen, die ans Modell gehen, stehen vorab in der Liste und füllen sich mit ihren **Ergebnissen, sobald sie fertig sind**. Du kannst **jede Passage sofort von Hand bearbeiten**, während der Rest noch läuft – eine selbst geschriebene Passage wird dem Modell nicht mehr gegeben, und deine Formulierung wird nie überschrieben. Knöpfe: *Anhalten* (laufende Passagen werden beendet, der Rest bleibt wie er war), *Minimieren* (ein Hinweis zeigt den Fortschritt; Klick darauf oder der Befehl **Aktivitätscenter öffnen** holt den Dialog zurück), *Anhalten und speichern*. Der Befehl zeigt auch die **letzten Aktivitäten** dieser Sitzung (Notiz, Ausgang, Dauer, Zähler). Ohne Prüfung am Ende („KI-Änderungen vor dem Speichern prüfen“ aus) schließt sich der Dialog von selbst, wenn die KI fertig ist, und deine Handänderungen werden gespeichert; ist die KI nicht erreichbar, nennt er den Grund, und du kannst trotzdem die Originale samt deiner Änderungen speichern. Schaltest du das Center aus, gibt es nur einen Fortschrittshinweis und die Prüfung erst nach der KI-Arbeit.

**Prüfen vor dem Speichern (standardmäßig an):** Wenn die KI fertig ist, zeigt das Aktivitätscenter (bei ausgeschaltetem Center ein Dialog) **links das Original und rechts die KI-Fassung, Änderungen markiert** (entfernte Wörter links durchgestrichen, neue Wörter rechts hervorgehoben). Pro Passage kannst du sie **übernehmen**, **von Hand bearbeiten** oder **neu umschreiben** lassen (eine neue Formulierung, nie eine Wiederholung einer früheren). Knöpfe: *Notiz speichern*, *Originale verwenden* (KI-Ergebnis verwerfen) und *Abbrechen*. Deine Entscheidungen werden für die Sitzung gemerkt, ein erneuter Export schlägt deine endgültige Formulierung vor. Im Export-Dialog abschaltbar („KI-Änderungen vor dem Speichern prüfen“), dann wird das KI-Ergebnis direkt gespeichert.

**Sicherheitsnetz (keine erfundenen Notizen):** Das Modell bekommt jeweils eine Passage (plus nächste Überschrift als Kontext) bei Temperatur 0. Die Antwort wird nur übernommen, wenn Zahlen, Formeln, Symbole und GROSSGESCHRIEBENE Abkürzungen des Originals erhalten bleiben, keine neuen Zahlen auftauchen und sie keine Absage, kein Prompt-Echo und nicht absurd lang ist – sonst bleibt der **Originaltext**. Ist der Anbieter nicht erreichbar, wird mit den Originalen exportiert. Optional bleibt das Original als verstecktes `%%Kommentar%%` erhalten. „Modell testen“ in den Einstellungen formuliert einen Beispielsatz um. Ergebnisse werden pro Sitzung zwischengespeichert, erneute Exporte sind sofort fertig.

## Ausgabeformat (wie in den Mitschriften)
`# Überschrift 1` ist eine echte Überschrift. Ebene 2–4 sind **eingerückte Listen-Überschriften** (`- ## …`, `\t- ### …`, `\t\t- #### …`), der Inhalt rückt jeweils eine Stufe darunter – so lässt sich alles in Obsidian einklappen.

## Regeln
- Reihenfolge = Position im PDF, nicht Zeitpunkt des Markierens.
- Sticky Note `!Titel` = neue Überschrift, eine Ebene unter der aktuellen; alles danach landet darunter, bis die nächste Überschrift kommt.
- Sticky-Zeilen: `- ` am Zeilenanfang = Stichpunkt (Einrückung = Unterpunkt); `->` und andere Symbole bleiben Text; normale Zeilen werden ebenfalls Stichpunkte.
- Text-Box-Markierungen verhalten sich wie Sticky Notes.
- Eine Markierung/Unterstreichung über **mehrere Aufzählungspunkte** wird in einzelne Stichpunkte geteilt: der Text vor dem ersten Aufzählungszeichen wird zum Oberpunkt, die Punkte stehen eingerückt darunter (beginnt die Auswahl mit einem Aufzählungszeichen, entstehen gleichrangige Stichpunkte). Was PDFs doppelt oder an den Rändern abgeschnitten erfassen („A B C … A B C.“, „… Messverfahren gnetische Messverfahren“, „Doppler-basierte • Doppler-basierte Messverfahren“) wird bereinigt. Erkannt werden „•“, „●“, „▪“, „➢“ und die Symbol-/Wingdings-Aufzählungszeichen; Bindestriche, Gedankenstriche und „·“ nicht (Formeln!). Abschaltbar im Export-Dialog („Aufzählungen aufteilen“). Grenzen: Beginnt die Auswahl mitten im Wort, bleibt der Wortrest stehen („gt den …“), und ein Einleitungstext wird nur eingerückt, wenn er am Anfang der Auswahl steht.
- Einstellungen → Farben: eine Tabelle für Markierungen, eine für Unterstreichungen (Rollen: Titel, Überschrift 1–4, Fakt, fett, Definition, Beispiel, offene Frage, ignorieren). Alte Einstellungen werden übernommen; eine unveränderte alte Tabelle wird zur neuen Standardbelegung.
- Bilder werden aus dem PDF geschnitten (Attachment-Ordner nach deinen Obsidian-Einstellungen).
- Am Ende: Link zur PDF in Zotero, Datum der ersten Markierung, Seitenbereich. Zotero-Tags der PDF werden zu `#Tags`.

## Entwicklung
`npm ci && npm test && npm run build` (Details: [CONTRIBUTING.md](CONTRIBUTING.md), Änderungen: [CHANGELOG.md](CHANGELOG.md)). Lizenz: MIT.

```
.github/            CI (Tests + Build bei jedem Push), Release-Workflow, Issue-/PR-Vorlagen
src/                Plugin-Quellcode (TypeScript); src/ai/ = optionaler KI-Teil
test/               Tests, laufen ohne Obsidian; test/fixtures/ = echte PDFs und Mock-Server
tools/              t5_server.py, der optionale lokale T5-Server (steckt in main.js)
manifest.json       Plugin-Metadaten; versions.json ordnet Plugin-Version -> minimale Obsidian-Version zu
esbuild.config.mjs  Bundler (npm run dev = Watch, npm run build = Produktion)
version-bump.mjs    hält package.json, manifest.json und versions.json synchron (npm version ...)
```

Releases: `npm version patch && git push --follow-tags` – der Release-Workflow baut und hängt `main.js` + `manifest.json` an.

| Datei | Aufgabe |
|---|---|
| `core.ts` | Einstellungen, Farbrollen, Annotationen → Notiz (Markdown) |
| `sections.ts` | Seiten, Kapitel, Titel-Markierungen, Abschnittsauswahl |
| `i18n.ts` | Texte Deutsch/Englisch (Oberfläche und Notizen) |
| `ai/` | Optionale KI-Umformulierung: `profiles.ts` (Qwen-/Gemma-Anpassung), `prompts.ts` (Stile, Ausgabe-Prüfung), `rewrite.ts` (Ablauf, Cache), `providers.ts` (Ollama, Hugging Face, OpenAI-kompatibel, T5), `types.ts` |
| `math.ts` | Formel-Erkennung: regelbasiertes `latexify()` und der schreibweisen-unabhängige Vergleich, der die KI-Ausgabe prüft |
| `ai/local-t5.ts`, `tools/t5_server.py` | Lokales T5: Prozess-Manager und der mitgelieferte Python-Server |
| `diff.ts`, `ai/review.ts` | Prüfen vor dem Speichern: Wort-Diff, Übernehmen-/„Neu umschreiben“-Logik |
| `ai/paragraphs.ts`, `ai/paragraph-prompts.ts`, `ai/paragraph-types.ts` | Absatz-Modus: Gruppierung, die Pipeline Planen → Schreiben → Prüfen → Überarbeiten, Prompts und Antwort-Parsing, Einstellungen |
| `ai/ground.ts`, `ai/lexicon.ts` | Regelbasierte Treue-Prüfungen (erfundene Zahlen/Formeln, nicht belegte Sätze, ausgelassene Stichpunkte) und ihre Wortlisten |
| `activity.ts`, `activity-modal.ts`, `ai/live.ts` | Aktivitätscenter: Lauf-Modell (Zeilen, Zeit, Restzeit, Handänderungen), der Dialog mit Minimieren und Verlauf und der Live-Ablauf des KI-Schritts |
| `crop.ts` | Bildausschnitt rendern (Auflösung, Pixel-Obergrenze) |
| `outline.ts`, `zip.ts` | PDF-Inhaltsverzeichnis, WebDAV-Zip entpacken |
| `zotero.ts` | Zotero-Zugriff (lokal/Web/WebDAV), Verbindungstest |
| `pdf.ts` | PDF öffnen (Obsidians pdf.js) |
| `exporter.ts` | Notizen und Bilder ins Vault schreiben |
| `modals.ts`, `settings-tab.ts`, `main.ts` | Oberfläche und Plugin-Ablauf |

Tests (`test/`) laufen ohne Obsidian, auch gegen echte PDFs (Lesezeichen, Bildausschnitt) und Mock-Server für die Modell-Backends. Ein Test stellt sicher, dass beide Sprachen vollständig sind und kein Text fest im Code steht. Neue Sprache: Tabelle in `i18n.ts` ergänzen.
