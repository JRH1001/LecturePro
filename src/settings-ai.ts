import { App, Notice, Setting } from "obsidian";
import type LecturePro from "./main";
import { obsidianHttp } from "./ai/http";
import { cleanOutput } from "./ai/prompts";
import { AiConn, listModels, makeGenerate } from "./ai/providers";
import { MODEL_PRESETS, ProfileId, ProfilePref, detectProfile } from "./ai/profiles";
import { AiMode, Provider, Targets } from "./ai/types";
import type { ParagraphFormat, Quality } from "./ai/paragraph-types";
import { Key, t } from "./i18n";
import { defaultPython } from "./ai/local-t5";
import { ModelPickModal } from "./modals";
import { AI_KEY_ID } from "./secrets";
import { secretField } from "./ui";

const URL_DESC: Partial<Record<Provider, Key>> = {
	ollama: "aiUrlOllamaDesc",
	openai: "aiUrlOpenaiDesc",
	t5: "aiUrlT5Desc",
	t5local: "aiUrlT5LocalDesc",
};
const MODEL_DESC: Record<Provider, Key> = {
	ollama: "aiModelDescOllama",
	huggingface: "aiModelDescHf",
	openai: "aiModelDescOpenai",
	t5: "aiModelDescT5",
	t5local: "aiModelDescT5Local",
};
const TARGETS: [keyof Targets, Key][] = [
	["fact", "tgFact"],
	["example", "tgExample"],
	["heading", "tgHeading"],
	["comment", "tgComment"],
	["note", "tgNote"],
];

/** "AI rewriting" section of the settings tab. `redraw` re-renders the whole tab (e.g. after switching provider). */
export function renderAiSettings(app: App, p: LecturePro, el: HTMLElement, redraw: () => void) {
	const ai = p.settings.ai;
	const save = () => void p.save();
	const conn = (): AiConn => ({ ai, apiKey: app.secretStorage.getSecret(AI_KEY_ID) ?? "" });

	new Setting(el).setName(t("aiHeading")).setHeading();
	el.createEl("p", { text: t("aiIntro"), cls: "setting-item-description" });

	new Setting(el).setName(t("aiProvider")).addDropdown((d) =>
		d
			.addOption("ollama", t("provOllama"))
			.addOption("huggingface", t("provHf"))
			.addOption("openai", t("provOpenai"))
			.addOption("t5local", t("provT5Local"))
			.addOption("t5", t("provT5"))
			.setValue(ai.provider)
			.onChange((v) => {
				ai.provider = v as Provider;
				save();
				redraw();
			})
	);

	const urlDesc = URL_DESC[ai.provider];
	if (urlDesc)
		new Setting(el).setName(t("aiUrl")).setDesc(t(urlDesc)).addText((tx) => tx.setValue(ai.urls[ai.provider]).onChange((v) => ((ai.urls[ai.provider] = v), save())));

	let modelField: { setValue(v: string): unknown } | undefined;
	const model = new Setting(el).setName(t("aiModel")).setDesc(t(MODEL_DESC[ai.provider]));
	model.addText((tx) => {
		modelField = tx;
		tx.setValue(ai.models[ai.provider]).onChange((v) => ((ai.models[ai.provider] = v.trim()), save()));
	});
	if (ai.provider !== "t5" && ai.provider !== "t5local")
		model.addButton((b) =>
			b.setButtonText(t("aiBrowse")).onClick(async () => {
				try {
					const models = await listModels(conn(), obsidianHttp);
					if (!models.length) return void new Notice(t("aiBrowseNone"));
					new ModelPickModal(app, models, (m) => {
						ai.models[ai.provider] = m;
						modelField?.setValue(m);
						save();
					}).open();
				} catch (e: any) {
					new Notice(String(e?.message ?? e), 8000);
				}
			})
		);

	if (ai.provider === "ollama")
		new Setting(el).setName(t("aiPreset")).setDesc(t("aiPresetDesc")).addDropdown((d) => {
			d.addOption("", t("aiPresetChoose"));
			for (const preset of MODEL_PRESETS) d.addOption(preset.model, `${preset.label} (${preset.model})`);
			d.setValue("").onChange((model) => {
				if (!model) return;
				ai.models.ollama = model;
				save();
				redraw();
			});
		});
	if (ai.provider !== "t5" && ai.provider !== "t5local") {
		const label: Record<ProfileId, Key> = { qwen35: "profQwen", gemma4: "profGemma", granite4: "profGranite", mistral3: "profMistral", generic: "profDefault" };
		new Setting(el).setName(t("aiProfile")).setDesc(t("aiProfileDesc")).addDropdown((d) =>
			d
				.addOption("auto", t("profAuto", t(label[detectProfile(ai.models[ai.provider])])))
				.addOption("qwen35", t("profQwen"))
				.addOption("gemma4", t("profGemma"))
				.addOption("granite4", t("profGranite"))
				.addOption("mistral3", t("profMistral"))
				.addOption("generic", t("profGeneric"))
				.setValue(ai.profile)
				.onChange((v) => ((ai.profile = v as ProfilePref), save()))
		);
	}

	if (ai.provider === "t5local") localServerSettings(p, el, redraw);
	else if (ai.provider !== "ollama") secretField(app, new Setting(el).setName(t("aiKey")).setDesc(t("aiKeyDesc")), AI_KEY_ID, true);

	new Setting(el).setName(t("optAiStyle")).setDesc(t("aiStyleDesc")).addDropdown((d) =>
		d
			.addOption("bullet", t("styleBullet"))
			.addOption("sentence", t("styleSentence"))
			.setValue(ai.style)
			.onChange((v) => ((ai.style = v as typeof ai.style), save()))
	);

	new Setting(el).setName(t("optAiMode")).setDesc(t("modeDesc")).addDropdown((d) =>
		d
			.addOption("bullets", t("modeBullets"))
			.addOption("paragraphs", t("modeParagraphs"))
			.setValue(ai.mode)
			.onChange((v) => {
				ai.mode = v as AiMode;
				save();
				redraw();
			})
	);
	if (ai.mode === "paragraphs") {
		const para = ai.paragraph;
		new Setting(el).setName(t("paraFormat")).setDesc(t("paraFormatDesc")).addDropdown((d) =>
			d
				.addOption("bullets", t("paraFormatBullets"))
				.addOption("prose", t("paraFormatProse"))
				.setValue(para.format)
				.onChange((v) => ((para.format = v as ParagraphFormat), save()))
		);
		new Setting(el).setName(t("paraQuality")).setDesc(t("paraQualityDesc")).addDropdown((d) =>
			d
				.addOption("fast", t("paraQualityFast"))
				.addOption("balanced", t("paraQualityBalanced"))
				.addOption("thorough", t("paraQualityThorough"))
				.setValue(para.quality)
				.onChange((v) => ((para.quality = v as Quality), save()))
		);
		new Setting(el).setName(t("paraThinking")).setDesc(t("paraThinkingDesc")).addToggle((tg) => tg.setValue(para.thinking).onChange((v) => ((para.thinking = v), save())));
		new Setting(el).setName(t("paraMax")).setDesc(t("paraMaxDesc")).addSlider((s) => s.setLimits(3, 20, 1).setValue(para.maxBullets).setDynamicTooltip().onChange((v) => ((para.maxBullets = v), save())));
		new Setting(el).setName(t("paraSources")).setDesc(t("paraSourcesDesc")).addToggle((tg) => tg.setValue(para.sources).onChange((v) => ((para.sources = v), save())));
	}

	new Setting(el).setName(t("aiTargets")).setHeading();
	for (const [key, label] of TARGETS)
		new Setting(el).setName(t(label)).addToggle((tg) => tg.setValue(ai.targets[key]).onChange((v) => ((ai.targets[key] = v), save())));

	new Setting(el).setName(t("aiMinWords")).setDesc(t("aiMinWordsDesc")).addSlider((s) =>
		s.setLimits(0, 10, 1).setValue(ai.minWords).setDynamicTooltip().onChange((v) => ((ai.minWords = v), save()))
	);
	new Setting(el).setName(t("aiConcurrency")).setDesc(t("aiConcurrencyDesc")).addSlider((s) =>
		s.setLimits(1, 8, 1).setValue(ai.concurrency).setDynamicTooltip().onChange((v) => ((ai.concurrency = v), save()))
	);
	new Setting(el).setName(t("aiKeepOrig")).setDesc(t("aiKeepOrigDesc")).addToggle((tg) =>
		tg.setValue(ai.keepOriginal).onChange((v) => ((ai.keepOriginal = v), save()))
	);

	const result = createDiv();
	new Setting(el).setName(t("aiTest")).setDesc(t("aiTestDesc")).addButton((b) =>
		b.setButtonText(t("testBtn")).setCta().onClick(async () => {
			b.setDisabled(true).setButtonText(t("testing"));
			result.empty();
			let text: string;
			let ok = true;
			try {
				const sample = t("aiTestSample");
				const started = Date.now();
				await p.prepareAi(); // local T5: starts the server first (the first start can take a while)
				const out = cleanOutput(await makeGenerate(conn(), obsidianHttp)({ text: sample, style: ai.style }), ai.style);
				text = t("aiTestResult", sample, out, ((Date.now() - started) / 1000).toFixed(1));
			} catch (e: any) {
				ok = false;
				text = String(e?.message ?? e);
			}
			result.createDiv({ text: `${ok ? "✓" : "✗"} ${text}`, attr: { style: `color:var(--text-${ok ? "success" : "error"});margin:.2em 0` } });
			b.setDisabled(false).setButtonText(t("testBtn"));
		})
	);
	el.appendChild(result);
}

/** Python path, auto-start, setup check and start/stop of the local T5 server. */
function localServerSettings(p: LecturePro, el: HTMLElement, redraw: () => void) {
	const ai = p.settings.ai;
	const save = () => void p.save();

	new Setting(el).setName(t("t5Python")).setDesc(t("t5PythonDesc", defaultPython())).addText((tx) =>
		tx.setPlaceholder(defaultPython()).setValue(ai.python).onChange((v) => ((ai.python = v.trim()), save()))
	);
	new Setting(el).setName(t("t5AutoStart")).setDesc(t("t5AutoStartDesc")).addToggle((tg) =>
		tg.setValue(ai.autoStart).onChange((v) => ((ai.autoStart = v), save()))
	);

	const checkResult = createDiv();
	new Setting(el).setName(t("t5Check")).setDesc(t("t5CheckDesc")).addButton((b) =>
		b.setButtonText(t("testBtn")).onClick(async () => {
			b.setDisabled(true).setButtonText(t("testing"));
			checkResult.empty();
			const r = await p.localT5.check(ai.python.trim() || defaultPython());
			checkResult.createDiv({ text: `${r.ok ? "✓" : "✗"} ${r.text}`, attr: { style: `color:var(--text-${r.ok ? "success" : "error"});margin:.2em 0` } });
			b.setDisabled(false).setButtonText(t("testBtn"));
		})
	);
	el.appendChild(checkResult);

	const { state, model } = p.localT5;
	const status = state === "running" ? t("t5StatusRunning", model) : state === "starting" ? t("t5StatusStarting") : t("t5StatusStopped");
	new Setting(el)
		.setName(t("t5Server"))
		.setDesc(status)
		.addButton((b) =>
			b.setButtonText(t("t5Start")).onClick(async () => {
				const notice = new Notice(t("t5Starting", 0), 0);
				try {
					await p.startLocalServer((m) => notice.setMessage(m));
					new Notice(t("t5Ready", ai.models.t5local), 5000);
				} catch (e: any) {
					new Notice(String(e?.message ?? e), 10000);
				} finally {
					notice.hide();
					redraw();
				}
			})
		)
		.addButton((b) =>
			b.setButtonText(t("t5Stop")).onClick(() => {
				p.localT5.stop();
				redraw();
			})
		);
}
