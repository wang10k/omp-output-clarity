import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { installThemeCommand, installThemeFile, THEME_NAME } from "./theme-install";

const THEME_FILE_NAME = `${THEME_NAME}.json`;
const OWNERSHIP_FILE_NAME = `.${THEME_NAME}.owner`;

type TestContext = {
	hasUI: boolean;
	ui: {
		getTheme(name: string): Promise<object | undefined>;
		notify(message: string, level: "info" | "warning" | "error"): void;
		setTheme(name: string): Promise<{ success: boolean; error?: string }>;
	};
};

type Command = {
	handler(args: string, ctx: TestContext): Promise<void>;
};

function theme(color: string): string {
	return `${JSON.stringify({ name: THEME_NAME, colors: { accent: color } }, null, 2)}\n`;
}

function digest(content: string): string {
	return createHash("sha256").update(content).digest("hex");
}

async function withAgentDir<T>(run: (agentDir: string) => Promise<T>): Promise<T> {
	const agentDir = await mkdtemp(join(tmpdir(), "output-clarity-theme-"));
	try {
		return await run(agentDir);
	} finally {
		await rm(agentDir, { recursive: true, force: true });
	}
}

async function readInstalledTheme(agentDir: string): Promise<string> {
	return readFile(join(agentDir, "themes", THEME_FILE_NAME), "utf8");
}

async function readOwnership(agentDir: string): Promise<{ owner: string; sha256: string }> {
	return JSON.parse(await readFile(join(agentDir, "themes", OWNERSHIP_FILE_NAME), "utf8"));
}

test("first install validates a staged file before publishing the theme", async () => {
	await withAgentDir(async agentDir => {
		const source = theme("#123456");
		let stagedName: string | undefined;
		const result = await installThemeFile({
			agentDir,
			themeText: source,
			validateTheme: async name => {
				stagedName = name;
				const staged = await readFile(join(agentDir, "themes", `${name}.json`), "utf8");
				expect(staged).toBe(source);
				return true;
			},
		});

		expect(result).toEqual({ status: "installed", themePath: join(agentDir, "themes", THEME_FILE_NAME) });
		expect(stagedName).toStartWith(`.${THEME_NAME}.`);
		expect(await readInstalledTheme(agentDir)).toBe(source);
		expect(await readOwnership(agentDir)).toEqual({ owner: "omp-output-clarity", sha256: digest(source) });
		expect(await readdir(join(agentDir, "themes"))).toEqual([OWNERSHIP_FILE_NAME, THEME_FILE_NAME]);
	});
});

test("same content is adopted idempotently without replacing the theme", async () => {
	await withAgentDir(async agentDir => {
		const source = theme("#234567");
		const themeDir = join(agentDir, "themes");
		await Bun.write(join(themeDir, THEME_FILE_NAME), source);
		let validations = 0;

		const result = await installThemeFile({
			agentDir,
			themeText: source,
			validateTheme: async () => {
				validations += 1;
				return true;
			},
		});

		expect(result.status).toBe("unchanged");
		expect(validations).toBe(0);
		expect(await readInstalledTheme(agentDir)).toBe(source);
		expect(await readOwnership(agentDir)).toEqual({ owner: "omp-output-clarity", sha256: digest(source) });
	});
});

test("a plugin-owned theme updates while a user modification is preserved", async () => {
	await withAgentDir(async agentDir => {
		const first = theme("#345678");
		const next = theme("#456789");
		await installThemeFile({ agentDir, themeText: first });

		const updated = await installThemeFile({ agentDir, themeText: next });
		expect(updated.status).toBe("updated");
		expect(await readInstalledTheme(agentDir)).toBe(next);

		const userVersion = theme("#abcdef");
		await writeFile(join(agentDir, "themes", THEME_FILE_NAME), userVersion);
		await expect(installThemeFile({ agentDir, themeText: theme("#56789a") })).rejects.toThrow(
			"检测到非本插件管理的同名主题",
		);
		expect(await readInstalledTheme(agentDir)).toBe(userVersion);
	});
});

test("an unrelated same-name theme is never overwritten", async () => {
	await withAgentDir(async agentDir => {
		const userVersion = theme("#fedcba");
		await Bun.write(join(agentDir, "themes", THEME_FILE_NAME), userVersion);

		await expect(installThemeFile({ agentDir, themeText: theme("#6789ab") })).rejects.toThrow(
			"检测到非本插件管理的同名主题",
		);
		expect(await readInstalledTheme(agentDir)).toBe(userVersion);
		expect(await readdir(join(agentDir, "themes"))).toEqual([THEME_FILE_NAME]);
	});
});

test("failed OMP validation leaves no published or staged theme", async () => {
	await withAgentDir(async agentDir => {
		await expect(
			installThemeFile({ agentDir, themeText: theme("#789abc"), validateTheme: async () => false }),
		).rejects.toThrow("内置主题未通过 OMP 主题校验");
		expect(await readdir(join(agentDir, "themes"))).toEqual([]);
	});
});

test("invalid bundled content fails before creating the themes directory", async () => {
	await withAgentDir(async agentDir => {
		await expect(installThemeFile({ agentDir, themeText: "not json" })).rejects.toThrow("内置主题不是有效 JSON");
		expect(await readdir(agentDir)).toEqual([]);
	});
});

function createCommandHarness(agentDir: string, activation: { success: boolean; error?: string } = { success: true }) {
	let command: Command | undefined;
	const notifications: Array<{ message: string; level: string }> = [];
	const loadedThemes: string[] = [];
	const activatedThemes: string[] = [];
	const pi = {
		pi: { getAgentDir: () => agentDir },
		registerCommand: (name: string, value: Command) => {
			if (name === "output-clarity-theme") command = value;
		},
	};
	const ctx: TestContext = {
		hasUI: true,
		ui: {
			getTheme: async name => {
				loadedThemes.push(name);
				return {};
			},
			notify: (message, level) => notifications.push({ message, level }),
			setTheme: async name => {
				activatedThemes.push(name);
				return activation;
			},
		},
	};
	installThemeCommand(pi as never);

	return {
		activatedThemes,
		loadedThemes,
		notifications,
		run: async () => {
			if (!command) throw new Error("theme command was not registered");
			await command.handler("", ctx);
		},
	};
}

test("the command validates, activates, and reports a successful install", async () => {
	await withAgentDir(async agentDir => {
		const harness = createCommandHarness(agentDir);
		await harness.run();

		expect(harness.loadedThemes).toHaveLength(1);
		expect(harness.loadedThemes[0]).toStartWith(`.${THEME_NAME}.`);
		expect(harness.activatedThemes).toEqual([THEME_NAME]);
		expect(harness.notifications).toEqual([
			{
				message: `已安装并启用 output-clarity 主题。 要持久使用，请运行: omp config set theme.dark ${THEME_NAME}`,
				level: "info",
			},
		]);
	});
});

test("the command reports activation failure without discarding an installed theme", async () => {
	await withAgentDir(async agentDir => {
		const harness = createCommandHarness(agentDir, { success: false, error: "terminal rejected theme" });
		await harness.run();

		expect(await readInstalledTheme(agentDir)).toContain(`"name": "${THEME_NAME}"`);
		expect(harness.notifications).toEqual([
			{ message: "主题已安装，但无法启用: terminal rejected theme", level: "warning" },
		]);
	});
});
