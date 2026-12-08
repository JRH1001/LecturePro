// `npm run dev`   -> rebuilds main.js on every change (with inline source maps)
// `npm run build` -> type check + minified production build (this is what a release ships)
import esbuild from "esbuild";
import builtins from "builtin-modules";

const prod = process.argv[2] === "production";

const ctx = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	format: "cjs",
	target: "es2020",
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtins],
	outfile: "main.js",
	loader: { ".py": "text" }, // tools/t5_server.py is bundled as a string
	minify: prod,
	sourcemap: prod ? false : "inline",
	logLevel: "info",
});

if (prod) {
	await ctx.rebuild();
	process.exit(0);
} else {
	await ctx.watch();
}
