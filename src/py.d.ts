// Python sources are bundled into main.js as text (esbuild loader ".py": "text").
declare module "*.py" {
	const source: string;
	export default source;
}
