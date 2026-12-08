import { App, PluginSettingTab, Setting, TextComponent } from "obsidian";
import type LecturePro from "./main";
import { DEFAULT_ROLES, PALETTE, ROLE_LIST, Role, Settings, cloneRoles } from "./core";
import { Key, t } from "./i18n";
import { renderAiSettings } from "./settings-ai";
import { KEY_ID, PASS_ID } from "./secrets";
import { secretField } from "./ui";
import { parseTerms } from "./math";

const ROLE_LABELS: Record<Role, Key> = {
	h0: "roleH0",
	h1: "roleH1",
	h2: "roleH2",
	h3: "roleH3",
	h4: "roleH4",
	fact: "roleFact",
	bold: "roleBold",
	definition: "roleDefinition",
	example: "roleExample",
	question: "roleQuestion",
	ignore: "roleIgnore",
};

export class LectureSettings extends PluginSettingTab {
	constructor(app: App, private p: LecturePro) {
		super(app, p);
	}

	display() {
		const el = this.containerEl;
		el.empty();
		this.language(el);
		this.connection(el);
		this.general(el);
		renderAiSettings(this.app, this.p, el, () => this.display());
		this.formulas(el);
		this.colors(el);
	}

	private get s(): Settings {
		return this.p.settings;
	}

	/** Save as soon as a field changes. */
	private persist(apply: () => void) {
		return () => {
			apply();
			void this.p.save();
		};
	}

	// ---------- language ----------

	private language(el: HTMLElement) {
		new Setting(el)
			.setName(t("setLanguage"))
			.setDesc(t("setLanguageDesc"))
			.addDropdown((d) =>
				d
					.addOption("auto", t("langAuto"))
					.addOption("de", "Deutsch")
					.addOption("en", "English")
					.setValue(this.s.language)
					.onChange(async (v) => {
						this.s.language = v as Settings["language"];
						this.p.applyLanguage(this.s.language);
						await this.p.save();
						this.display(); // redraw in the new language
					})
			);
	}

	// ---------- connection ----------

	private connection(el: HTMLElement) {
		const s = this.s;
		let userIdField: TextComponent | undefined;

		new Setting(el)
			.setName(t("connName"))
			.setDesc(t("connDesc"))
			.addDropdown((d) =>
				d.addOption("local", t("modeLocal")).addOption("web", t("modeWeb")).setValue(s.mode).onChange(async (v) => {
					s.mode = v as Settings["mode"];
					await this.p.save();
					this.display();
				})
			);

		if (s.mode === "web") {
			secretField(this.app, new Setting(el).setName(t("keyName")).setDesc(t("keyDesc")), KEY_ID, true);
			new Setting(el).setName(t("userIdName")).setDesc(t("userIdDesc")).addText((tx) => {
				userIdField = tx;
				tx.setValue(s.userId).onChange(this.persist(() => (s.userId = tx.getValue().trim())));
			});
			new Setting(el)
				.setName(t("davUrlName"))
				.setDesc(t("davUrlDesc"))
				.addText((tx) => tx.setPlaceholder("https://…").setValue(s.webdavUrl).onChange(this.persist(() => (s.webdavUrl = tx.getValue()))));
			new Setting(el).setName(t("davUser")).addText((tx) => tx.setValue(s.webdavUser).onChange(this.persist(() => (s.webdavUser = tx.getValue()))));
			secretField(this.app, new Setting(el).setName(t("davPass")), PASS_ID);
		}

		const result = createDiv();
		new Setting(el)
			.setName(t("testName"))
			.setDesc(t("testDesc"))
			.addButton((b) =>
				b.setButtonText(t("testBtn")).setCta().onClick(async () => {
					b.setDisabled(true).setButtonText(t("testing"));
					result.empty();
					const checks = await this.p.client.test((id) => {
						s.userId = id;
						userIdField?.setValue(id);
						void this.p.save();
					});
					for (const c of checks)
						result.createDiv({ text: `${c.ok ? "✓" : "✗"} ${c.text}`, attr: { style: `color:var(--text-${c.ok ? "success" : "error"});margin:.2em 0` } });
					b.setDisabled(false).setButtonText(t("testBtn"));
				})
			);
		el.appendChild(result);
	}

	// ---------- general ----------

	private general(el: HTMLElement) {
		const s = this.s;
		new Setting(el).setName(t("optFolder")).addText((tx) => tx.setValue(s.folder).onChange(this.persist(() => (s.folder = tx.getValue()))));
		new Setting(el).setName(t("tagsName")).setDesc(t("tagsDesc")).addText((tx) => tx.setValue(s.tags).onChange(this.persist(() => (s.tags = tx.getValue()))));
	}

	// ---------- formulas ----------

	/** Extra notation to recognize (integrals, own abbreviations ...): one entry per line, optionally "term => \\latex". */
	private formulas(el: HTMLElement) {
		const o = this.s.export;
		new Setting(el).setName(t("formulasTitle")).setDesc(t("formulasDesc")).setHeading();
		const row = new Setting(el).setName(t("termsName")).setDesc(t("termsDesc", parseTerms(o.mathTerms).length));
		row.addTextArea((tx) => {
			tx.setPlaceholder(t("termsPlaceholder")).setValue(o.mathTerms);
			tx.inputEl.rows = 7;
			tx.inputEl.style.width = "100%";
			tx.onChange(
				this.persist(() => {
					o.mathTerms = tx.getValue();
					row.setDesc(t("termsDesc", parseTerms(o.mathTerms).length));
				})
			);
		});
		row.settingEl.style.flexWrap = "wrap";
	}

	// ---------- colors ----------

	private colors(el: HTMLElement) {
		const s = this.s;
		for (const [kind, title, desc] of [
			["highlight", "colorsHighlight", "colorsHighlightDesc"],
			["underline", "colorsUnderline", "colorsUnderlineDesc"],
		] as const) {
			new Setting(el).setName(t(title)).setDesc(t(desc)).setHeading();
			PALETTE.forEach((c, i) => {
				const row = new Setting(el).setName(t("keyLabel", i + 1, t(c.name)));
				row.nameEl.prepend(createSpan({ attr: { style: `display:inline-block;width:.8em;height:.8em;border-radius:50%;margin-right:.5em;background:${c.hex}` } }));
				row.addDropdown((d) => {
					for (const r of ROLE_LIST) d.addOption(r, t(ROLE_LABELS[r]));
					d.setValue(s.roles[kind][c.hex] ?? "fact").onChange(this.persist(() => (s.roles[kind][c.hex] = d.getValue() as Role)));
				});
			});
		}
		new Setting(el)
			.setDesc(t("colorsNote"))
			.addButton((b) =>
				b.setButtonText(t("colorsReset")).onClick(async () => {
					s.roles = cloneRoles(DEFAULT_ROLES);
					await this.p.save();
					this.display();
				})
			);
	}
}
