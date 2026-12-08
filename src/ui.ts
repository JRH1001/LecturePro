import { App, Setting } from "obsidian";

/** Password field whose value lives in Obsidian's SecretStorage instead of data.json. */
export function secretField(app: App, setting: Setting, id: string, trim = false) {
	setting.addText((tx) => {
		tx.inputEl.type = "password";
		tx.setValue(app.secretStorage.getSecret(id) ?? "").onChange((v) => app.secretStorage.setSecret(id, trim ? v.trim() : v));
	});
}
