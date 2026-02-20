import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";

type NpmListOutput = {
	dependencies?: Record<string, { version?: string }>;
};

function shQuote(value: string): string {
	return `'${value.replace(/'/g, `'"'"'`)}'`;
}

async function copyToClipboard(pi: ExtensionAPI, value: string): Promise<boolean> {
	const quoted = shQuote(value);
	const commands: Array<[string, string[]]> = [
		["bash", ["-lc", `printf %s ${quoted} | pbcopy`]], // macOS
		["bash", ["-lc", `printf %s ${quoted} | wl-copy`]], // Wayland
		["bash", ["-lc", `printf %s ${quoted} | xclip -selection clipboard`]], // X11
		["bash", ["-lc", `printf %s ${quoted} | clip.exe`]], // WSL/Windows
	];

	for (const [cmd, args] of commands) {
		const result = await pi.exec(cmd, args);
		if (result.code === 0) return true;
	}
	return false;
}

async function getInstalledPiVersion(pi: ExtensionAPI): Promise<string | undefined> {
	const result = await pi.exec("npm", ["ls", "-g", "@mariozechner/pi-coding-agent", "--json", "--depth=0"]);
	if (result.code !== 0 || !result.stdout) return undefined;
	try {
		const parsed = JSON.parse(result.stdout) as NpmListOutput;
		return parsed.dependencies?.["@mariozechner/pi-coding-agent"]?.version;
	} catch {
		return undefined;
	}
}

async function getLatestPiVersion(pi: ExtensionAPI): Promise<string | undefined> {
	const result = await pi.exec("npm", ["view", "@mariozechner/pi-coding-agent", "version", "--json"]);
	if (result.code !== 0 || !result.stdout) return undefined;

	const out = result.stdout.trim();
	if (!out) return undefined;

	try {
		const parsed = JSON.parse(out) as string | string[];
		if (typeof parsed === "string") return parsed;
		if (Array.isArray(parsed) && parsed.length > 0) return parsed[parsed.length - 1];
	} catch {
		return out;
	}
	return undefined;
}

export default function updateExtension(pi: ExtensionAPI) {
	pi.registerCommand("update", {
		description: "Update pi only when a newer version is available; then copy resume command and exit",
		handler: async (_args, ctx) => {
			const currentVersion = await getInstalledPiVersion(pi);
			const latestVersion = await getLatestPiVersion(pi);

			if (!latestVersion) {
				ctx.ui.notify("Could not determine latest pi-coding-agent version from npm.", "error");
				return;
			}

			if (currentVersion === latestVersion) {
				ctx.ui.notify(`Already up to date (${latestVersion}).`, "info");
				return;
			}

			ctx.ui.notify(
				`Updating pi-coding-agent${currentVersion ? ` (${currentVersion} → ${latestVersion})` : ` (→ ${latestVersion})`}...`,
				"info",
			);

			const installResult = await pi.exec("npm", ["install", "-g", "@mariozechner/pi-coding-agent"]);
			if (installResult.code !== 0) {
				const stderr = installResult.stderr?.trim();
				const stdout = installResult.stdout?.trim();
				const reason = stderr || stdout || `exit code ${installResult.code}`;
				ctx.ui.notify(`Update failed: ${reason}`, "error");
				return;
			}

			const installedAfter = await getInstalledPiVersion(pi);
			if (installedAfter !== latestVersion) {
				ctx.ui.notify(
					`Update command completed, but installed version is ${installedAfter ?? "unknown"} (expected ${latestVersion}).`,
					"warning",
				);
				return;
			}

			const sessionRef = ctx.sessionManager.getSessionFile() ?? ctx.sessionManager.getSessionId();
			if (!sessionRef) {
				ctx.ui.notify(
					`pi updated to ${latestVersion}, but no persisted session is available. Exiting...`,
					"warning",
				);
				ctx.shutdown();
				return;
			}

			const resumeCmd = `pi --session ${sessionRef}`;
			const copied = await copyToClipboard(pi, resumeCmd);
			const message = `Resume previous pi session: ${resumeCmd}`;
			const prefix = copied ? "Copied resume command to clipboard." : "Could not copy to clipboard automatically.";

			ctx.ui.notify(`pi updated to ${latestVersion}. ${prefix} ${message}`, copied ? "info" : "warning");
			console.log(message);
			ctx.shutdown();
		},
	});
}
