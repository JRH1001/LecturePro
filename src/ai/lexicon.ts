// Word lists for the fidelity check of written paragraphs (German and English). Data only, no logic.

/**
 * Function words, connectives and structure words (4+ letters) a paragraph may use without them being in the source lines.
 * Everything else that is new counts as "not in the notes". Meant to be generous: a missed hallucination costs less than
 * a flood of false alarms (the model-based check and the user's review catch the rest).
 */
export const STOP_WORDS = new Set(
	`
	dies diese dieser dieses diesem diesen jene jener jenes jede jeder jedes jedem jeden alle aller alles allem allen
	einer eines einem einen eine kein keine keiner keines keinem keinen manche mancher mehrere einige viele wenige
	wird werden wurde wurden wurdest sind sein seine seiner seinen seinem seines ihre ihrer ihren ihrem ihres war waren
	bleibt bleiben blieb kann können konnte konnten könnte könnten muss müssen musste mussten soll sollen sollte sollten
	darf dürfen durfte hat haben hatte hatten gibt geben gilt gelten galt lässt lassen ergibt ergeben heißt heißen
	wobei wodurch womit wofür wozu worauf woraus woran worin dabei damit dafür dagegen hierbei hierfür hierzu hiermit
	davon dazu daran darauf daraus darin darüber darunter dadurch davor danach zuvor zunächst anschließend schließlich
	außerdem zudem ferner ebenso sowie jedoch allerdings hingegen vielmehr sondern während wohingegen obwohl obgleich
	falls sofern solange sobald weil denn daher deshalb deswegen darum somit folglich also dann etwa nämlich
	insbesondere besonders vor allem sehr ganz immer stets oft meist meistens häufig selten niemals auch nur noch schon
	bereits bisher wieder erneut erst nun jetzt hier dort dann dort ebenfalls gleichfalls entsprechend jeweils jeweilige
	beispiel beispiele beispielsweise definition definiert anmerkung hinweis bemerkung zusammenfassung folgt folgende
	folgenden folgender gemeint genannt sogenannte sogenannten wichtig wichtige wichtigen weitere weiteren weiterer
	sowohl weder entweder dass mit nach bei von aus für über unter durch gegen ohne zwischen innerhalb außerhalb
	dieselbe derselbe dasselbe solche solcher solchen solches welche welcher welchen welches einmal zweimal mehr weniger
	this that these those with from into over under about after before while where which when then than thus therefore
	hence also only just such each both either neither other another same more most many much some any every must should
	could would shall will have been being were does done make makes made give gives given called known example examples
	definition defined note remark however moreover furthermore instead rather because since although though whereas
	first second third finally additionally besides meanwhile otherwise indeed namely especially particularly often
	usually always never again still already their there they them what whose whom here
	`
		.split(/\s+/)
		.filter(Boolean)
);

/** Abbreviations that end with a period but not a sentence (lower case, with the final period). */
export const ABBREVIATIONS = new Set(
	"z.b. d.h. u.a. bzw. vgl. ca. etc. abb. nr. i.e. e.g. s.o. u.u. evtl. ggf. inkl. max. min. bsp. usw. sog. fig. eq. cf. vs. bzgl. sog. tab. kap. ff. u.ä. o.ä. z.t. i.d.r. d.i. dr. prof.".split(" ")
);
